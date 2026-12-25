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
            authMethod = try .ed25519(username: user, privateKey: .init(sshEd25519: pem, decryptionKey: resolvedSecret.isEmpty ? nil : Data(resolvedSecret.utf8)))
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
        // Let the web terminal take focus only once its first keystroke can be written.
        try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
            Task {
                var started = false
                do {
                    try await client.withPTY(pty) { inbound, outbound in
                        self.stdinWriter = { text in
                            try await outbound.write(ByteBuffer(string: text))
                        }
                        self.resizeHandler = { c, r in
                            try? await outbound.changeSize(cols: c, rows: r, pixelWidth: 0, pixelHeight: 0)
                        }
                        started = true
                        ready.resume()
                        for try await chunk in inbound {
                            switch chunk {
                            case .stdout(let b), .stderr(let b):
                                onData(String(buffer: b))
                            }
                        }
                    }
                    onExit("远端终端已退出")
                } catch {
                    if started { onExit("终端会话中断：\(error.localizedDescription)") }
                    else { ready.resume(throwing: error) }
                }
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
        let resolved = try await sftp.getRealPath(atPath: path)
        let items = try await sftp.listDirectory(atPath: resolved)
        let entries: [[String: Any]] = items.flatMap { $0.components }.compactMap { item in
            guard item.filename != ".", item.filename != ".." else { return nil }
            let mode = (item.attributes.permissions ?? 0) & 0o170000
            return [
                "name": item.filename,
                "type": mode == 0o040000 ? "dir" : mode == 0o100000 ? "file" : "link",
                "size": Int64(item.attributes.size ?? 0),
                "mode": String(format: "%04o", (item.attributes.permissions ?? 0o644) & 0o7777),
                "mtime": Int64(item.attributes.accessModificationTime?.modificationTime.timeIntervalSince1970 ?? 0),
            ]
        }
        return ["path": resolved, "entries": entries]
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
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        let parent = (remotePath as NSString).deletingLastPathComponent
        let staged = (parent as NSString).appendingPathComponent(".wyl-\(UUID().uuidString).part")
        do {
            try await sftp.withFile(filePath: staged, flags: [.write, .create, .forceCreate]) { file in
                let input = try FileHandle(forReadingFrom: URL(fileURLWithPath: localPath))
                defer { try? input.close() }
                var offset: UInt64 = 0
                while let chunk = try input.read(upToCount: 256 * 1024), !chunk.isEmpty {
                    try await file.write(ByteBuffer(bytes: chunk), at: offset)
                    offset += UInt64(chunk.count)
                }
            }
            // Standard SFTP v3 rename refuses existing targets. On an explicit
            // replacement keep the old file until the staged file is committed.
            do {
                try await sftp.rename(at: staged, to: remotePath)
            } catch {
                let name = (remotePath as NSString).lastPathComponent
                let entries = try await sftp.listDirectory(atPath: parent.isEmpty ? "." : parent)
                guard let old = entries.flatMap({ $0.components }).first(where: { $0.filename == name }) else { throw error }
                guard conflict == "overwrite", ((old.attributes.permissions ?? 0) & 0o170000) == 0o100000 else {
                    throw NSError(domain: "WylOps.SFTP", code: 1, userInfo: [NSLocalizedDescriptionKey: "目标文件已存在"])
                }
                let backup = staged + ".bak"
                try await sftp.rename(at: remotePath, to: backup)
                do { try await sftp.rename(at: staged, to: remotePath) }
                catch {
                    try await sftp.rename(at: backup, to: remotePath)
                    throw error
                }
                try? await sftp.remove(at: backup)
            }
        } catch {
            try? await sftp.remove(at: staged)
            throw error
        }
    }

    func sftpDownload(remotePath: String, localPath: String) async throws -> Bool {
        let sftp = try await client.openSFTP()
        defer { Task { try? await sftp.close() } }
        let outURL = localPath.isEmpty
            ? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
                .appendingPathComponent((remotePath as NSString).lastPathComponent)
            : URL(fileURLWithPath: localPath)
        let staging = outURL.deletingLastPathComponent().appendingPathComponent(".wyl-\(UUID().uuidString).part")
        let fm = FileManager.default
        try Data().write(to: staging, options: .withoutOverwriting)
        defer { try? fm.removeItem(at: staging) }
        try await sftp.withFile(filePath: remotePath, flags: .read) { file in
            let output = try FileHandle(forWritingTo: staging)
            defer { try? output.close() }
            guard let size = try await file.readAttributes().size else { throw CocoaError(.fileReadUnknown) }
            var offset: UInt64 = 0
            while offset < size {
                let chunk = try await file.read(from: offset, length: UInt32(min(32_000, size - offset)))
                guard chunk.readableBytes > 0 else { throw CocoaError(.fileReadCorruptFile) }
                try output.write(contentsOf: Data(chunk.readableBytesView))
                offset += UInt64(chunk.readableBytes)
            }
            try output.synchronize()
        }
        if localPath.isEmpty && fm.fileExists(atPath: outURL.path) {
            _ = try fm.replaceItemAt(outURL, withItemAt: staging)
        } else {
            try fm.moveItem(at: staging, to: outURL)
        }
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
