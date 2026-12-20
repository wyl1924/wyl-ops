import Foundation
import WylOpsCore

#if canImport(Citadel)
import Citadel
import NIO
import NIOSSH

/// Production iOS native SSH/SFTP adapter powered by Citadel + Apple SwiftNIO SSH.
/// Enforces strict SHA-256 host key pinning via `HostKeyStore` BEFORE sending credentials.
final class CitadelSshProvider: SshTransportProvider, @unchecked Sendable {
    func connect(
        params: [String: Any],
        resolvedSecret: String,
        hostKeyStore: HostKeyStore,
        askHostTrust: @escaping (_ host: String, _ port: Int, _ fingerprint: String, _ keyType: String) async -> Bool
    ) async throws -> SshSessionProtocol {
        let host = (params["host"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let port = (params["port"] as? NSNumber)?.intValue ?? 22
        let user = (params["username"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let auth = (params["auth"] as? String ?? "password").lowercased()

        let authMethod: SSHAuthenticationMethod
        if auth == "password" {
            guard !resolvedSecret.isEmpty else {
                throw NSError(domain: "WylOps.SSH", code: 10, userInfo: [NSLocalizedDescriptionKey: "请输入 SSH 登录密码"])
            }
            authMethod = .passwordBased(username: user, password: resolvedSecret)
        } else if auth == "key" {
            let keyPath = (params["keyPath"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let pem = try String(contentsOfFile: keyPath, encoding: .utf8)
            authMethod = try .ed25519(username: user, privateKey: .init(fromOpenSSHPrivateKey: pem, decryptionKey: resolvedSecret.isEmpty ? nil : Data(resolvedSecret.utf8)))
        } else {
            throw NSError(domain: "WylOps.SSH", code: 11, userInfo: [NSLocalizedDescriptionKey: "不支持的认证方式：\(auth)"])
        }

        let validator = StrictHostKeyValidator(host: host, port: port, store: hostKeyStore, askHostTrust: askHostTrust)
        let client = try await SSHClient.connect(
            host: host,
            port: port,
            authenticationMethod: authMethod,
            hostKeyValidator: .custom(validator),
            reconnect: .never
        )
        return CitadelSshSession(client: client)
    }
}

private final class StrictHostKeyValidator: NIOSSHClientServerAuthenticationDelegate {
    private let host: String
    private let port: Int
    private let store: HostKeyStore
    private let askHostTrust: (_ host: String, _ port: Int, _ fingerprint: String, _ keyType: String) async -> Bool

    init(host: String, port: Int, store: HostKeyStore, askHostTrust: @escaping (_ host: String, _ port: Int, _ fingerprint: String, _ keyType: String) async -> Bool) {
        self.host = host
        self.port = port
        self.store = store
        self.askHostTrust = askHostTrust
    }

    func validateHostKey(hostKey: NIOSSHPublicKey, validationCompletePromise: EventLoopPromise<Void>) {
        var buf = ByteBufferAllocator().buffer(capacity: 256)
        _ = hostKey.write(to: &buf)
        let keyBytes = Data(buf.readableBytesView)
        Task {
            let result = await store.verify(host: host, port: port, keyType: "SSH", publicKeyBytes: keyBytes) { _, fp, kt in
                await self.askHostTrust(self.host, self.port, fp, kt)
            }
            switch result {
            case .ok:
                validationCompletePromise.succeed(())
            case .rejected:
                validationCompletePromise.fail(NSError(domain: "WylOps.HostKey", code: 1, userInfo: [NSLocalizedDescriptionKey: "未信任该主机，已取消连接"]))
            case .changed:
                validationCompletePromise.fail(NSError(domain: "WylOps.HostKey", code: 2, userInfo: [NSLocalizedDescriptionKey: "服务器主机密钥指纹发生变更，连接已阻断"]))
            }
        }
    }
}

private final class CitadelSshSession: SshSessionProtocol, @unchecked Sendable {
    private let client: SSHClient
    private var stdinWriter: ((String) async throws -> Void)?
    private var resizeHandler: ((Int, Int) async -> Void)?

    init(client: SSHClient) {
        self.client = client
    }

    func startShell(cols: Int, rows: Int, onData: @escaping (String) -> Void, onExit: @escaping (String) -> Void) async throws {
        let pty = SSHChannelRequestEvent.PseudoTerminalRequest(
            wantReply: true,
            term: "xterm-256color",
            terminalCharacterWidth: cols,
            terminalRowHeight: rows,
            terminalPixelWidth: 0,
            terminalPixelHeight: 0,
            terminalModes: .init([:])
        )
        Task {
            do {
                try await client.withPTY(pty) { inbound, outbound in
                    self.stdinWriter = { text in
                        try await outbound.write(ByteBuffer(string: text))
                    }
                    self.resizeHandler = { c, r in
                        try? await outbound.changeSize(cols: c, rows: r, pixelWidth: 0, pixelHeight: 0)
                    }
                    for try await chunk in inbound {
                        switch chunk {
                        case .stdout(let b), .stderr(let b):
                            onData(String(buffer: b))
                        }
                    }
                }
                onExit("远端终端已退出")
            } catch {
                onExit("终端会话中断：\(error.localizedDescription)")
            }
        }
    }

    func write(_ data: String) async throws {
        try await stdinWriter?(data)
    }

    func resize(cols: Int, rows: Int) async {
        await resizeHandler?(cols, rows)
    }

    func exec(command: String, timeoutMs: Int) async throws -> (stdout: String, stderr: String, code: Int) {
        let output = try await client.executeCommand(command)
        return (String(buffer: output), "", 0)
    }

    func sftpList(path: String) async throws -> [String: Any] {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        let items = try await sftp.listDirectory(atPath: path)
        let entries: [[String: Any]] = items.flatMap { $0.components }.compactMap { item in
            guard item.filename != ".", item.filename != ".." else { return nil }
            let isDir = ((item.attributes.permissions ?? 0) & 0o170000) == 0o040000
            return [
                "name": item.filename,
                "type": isDir ? "dir" : "file",
                "size": Int64(item.attributes.size ?? 0),
                "mode": String(format: "%04o", (item.attributes.permissions ?? 0o644) & 0o7777),
                "mtime": Int64(item.attributes.accessModificationTime?.modificationTime.timeIntervalSince1970 ?? 0),
            ]
        }
        return ["path": path, "entries": entries]
    }

    func sftpMkdir(path: String) async throws {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        try await sftp.createDirectory(atPath: path)
    }

    func sftpRename(from: String, to: String) async throws {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        try await sftp.rename(at: from, to: to)
    }

    func sftpRemove(path: String, isDir: Bool) async throws {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        if isDir { try await sftp.rmdir(at: path) }
        else { try await sftp.remove(at: path) }
    }

    func sftpUpload(localPath: String, remotePath: String, conflict: String) async throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: localPath))
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        let flags: SFTPFile.OpenFlags = conflict == "overwrite" ? [.write, .create, .truncate] : [.write, .create, .exclusive]
        let file = try await sftp.openFile(filePath: remotePath, flags: flags)
        defer { Task { try? await file.close() } }
        try await file.write(ByteBuffer(data: data))
    }

    func sftpDownload(remotePath: String, localPath: String) async throws -> Bool {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        let file = try await sftp.openFile(filePath: remotePath, flags: .read)
        defer { Task { try? await file.close() } }
        let buf = try await file.readAll()
        let outURL = localPath.isEmpty
            ? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
                .appendingPathComponent((remotePath as NSString).lastPathComponent)
            : URL(fileURLWithPath: localPath)
        try Data(buf.readableBytesView).write(to: outURL, options: .atomic)
        return true
    }

    func startTunnel(id: String, kind: String, port: Int, host: String?, targetPort: Int?) async throws -> String {
        throw NSError(domain: "WylOps.Tunnel", code: 1, userInfo: [NSLocalizedDescriptionKey: "iOS 前台隧道需在 Xcode 真机联调启用 NIO 转发通道"])
    }

    func stopTunnel(id: String) async throws {}

    func close() async {
        try? await client.close()
    }
}
#endif
