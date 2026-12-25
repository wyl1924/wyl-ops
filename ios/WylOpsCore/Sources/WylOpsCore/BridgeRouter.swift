import Foundation

/// Abstract SSH/SFTP session interface so iOS can plug in Citadel (`swift-nio-ssh`) in Xcode
/// while `WylOpsCore` stays 100% testable with zero external network dependencies.
public protocol SshSessionProtocol: Sendable {
    func startShell(cols: Int, rows: Int, onData: @escaping (String) -> Void, onExit: @escaping (String) -> Void) async throws
    func write(_ data: String) async throws
    func resize(cols: Int, rows: Int) async
    func exec(command: String, timeoutMs: Int) async throws -> (stdout: String, stderr: String, code: Int)
    func sftpList(path: String) async throws -> [String: Any]
    func sftpMkdir(path: String) async throws
    func sftpRename(from: String, to: String) async throws
    func sftpRemove(path: String, isDir: Bool) async throws
    func sftpUpload(localPath: String, remotePath: String, conflict: String) async throws
    func sftpDownload(remotePath: String, localPath: String) async throws -> Bool
    func startTunnel(id: String, kind: String, port: Int, host: String?, targetPort: Int?) async throws -> String
    func stopTunnel(id: String) async throws
    func close() async
}

public protocol SshTransportProvider: Sendable {
    func connect(
        params: [String: Any],
        resolvedSecret: String,
        hostKeyStore: HostKeyStore,
        askHostTrust: @escaping (_ host: String, _ port: Int, _ fingerprint: String, _ keyType: String) async -> Bool
    ) async throws -> SshSessionProtocol
}

public protocol DocumentPickerProvider: Sendable {
    func pickFile(inspect: Bool) async throws -> [String: Any]?
    func pickDirectory() async throws -> URL?
}

/// Complete JSON-RPC router shared by iOS WKWebView host and SwiftPM unit tests.
/// Matches every method in `src/platform/bridge.ts`.
public final class BridgeRouter: @unchecked Sendable {
    private let dataDir: URL
    private let hostKeyStore: HostKeyStore
    private let vault: SecretVaultProtocol
    private let sshProvider: SshTransportProvider?
    private let docPicker: DocumentPickerProvider?
    private let emitEvent: ([String: Any]) -> Void

    private let lock = NSLock()
    private var directories: [String: TransferDirectory] = [:]
    private var telnetSessions: [String: TelnetSession] = [:]
    private var sshSessions: [String: SshSessionProtocol] = [:]
    private var pendingTrust: [String: CheckedContinuation<Bool, Never>] = [:]

    public init(
        dataDir: URL,
        vault: SecretVaultProtocol? = nil,
        sshProvider: SshTransportProvider? = nil,
        docPicker: DocumentPickerProvider? = nil,
        emitEvent: @escaping ([String: Any]) -> Void
    ) {
        self.dataDir = dataDir
        self.hostKeyStore = HostKeyStore(storageDirectory: dataDir)
        self.vault = vault ?? KeychainSecretVault()
        self.sshProvider = sshProvider
        self.docPicker = docPicker
        self.emitEvent = emitEvent
    }

    private var storeURL: URL { dataDir.appendingPathComponent("wyl-ops-store.json") }

    public func handleIncomingMessage(_ rawJson: String) {
        guard let data = rawJson.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = obj["id"] as? String,
              let method = obj["method"] as? String
        else { return }
        let params = obj["params"] as? [String: Any] ?? [:]

        Task {
            do {
                let result = try await invoke(method: method, params: params)
                emitEvent(["id": id, "result": result ?? NSNull()])
            } catch {
                emitEvent(["id": id, "error": error.localizedDescription])
            }
        }
    }

    public func invoke(method: String, params: [String: Any] = [:]) async throws -> Any? {
        switch method {
        case "appInfo":
            return [
                "platform": "ios",
                "osName": "iOS",
                "version": "1.0.1",
                "homeDir": "",
                "downloadsDir": "系统“文件”应用",
                "dataDir": dataDir.path,
                "openssh": [
                    "available": sshProvider != nil,
                    "path": "SwiftNIO SSH / Citadel",
                    "version": "iOS Native",
                    "error": sshProvider == nil ? "请在 Xcode 中启用 Citadel SwiftPM 依赖以启用 iOS 原生 SSH" : "",
                ],
            ]

        case "storeLoad":
            guard let data = try? Data(contentsOf: storeURL) else { return NSNull() }
            return try? JSONSerialization.jsonObject(with: data)

        case "storeSave":
            try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
            let clean = StoreSanitizer.sanitize(params["state"] ?? [:])
            let data = try JSONSerialization.data(withJSONObject: clean, options: [.prettyPrinted])
            try data.write(to: storeURL, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: storeURL.path)
            return ["saved": true]

        case "secretSave":
            let ok = try vault.save(profileId: params["profileId"] as? String ?? "", secret: params["secret"] as? String ?? "")
            return ["saved": ok]

        case "secretDelete":
            let ok = try vault.remove(profileId: params["profileId"] as? String ?? "")
            return ["removed": ok]

        case "secretClearAll":
            let ok = try vault.clearAll()
            return ["cleared": ok]

        case "secretStatus":
            let st = vault.status()
            return ["backend": st.backend, "count": st.count, "ids": st.ids]

        case "knownHostsList":
            return hostKeyStore.listEntries().map {
                ["id": $0.id, "lineIndex": $0.lineIndex, "host": $0.host, "keyType": $0.keyType, "fingerprint": $0.fingerprint]
            }

        case "knownHostsRemove":
            let list = hostKeyStore.removeEntry(id: params["id"] as? String ?? "")
            return list.map {
                ["id": $0.id, "lineIndex": $0.lineIndex, "host": $0.host, "keyType": $0.keyType, "fingerprint": $0.fingerprint]
            }

        case "respondHostTrust":
            let reqId = params["requestId"] as? String ?? ""
            let approved = params["approved"] as? Bool ?? false
            let cont: CheckedContinuation<Bool, Never>? = lock.withLock { pendingTrust.removeValue(forKey: reqId) }
            cont?.resume(returning: approved)
            return ["ok": true]

        case "pickFile":
            guard let picker = docPicker else {
                throw NSError(domain: "WylOps.Files", code: 1, userInfo: [NSLocalizedDescriptionKey: "当前环境未接入 iOS 文件选择器"])
            }
            return try await picker.pickFile(inspect: params["inspect"] as? Bool ?? false)

        case "pickTransferDirectory":
            guard let picker = docPicker else { throw directoryError("文件选择器不可用") }
            guard let url = try await picker.pickDirectory() else { return nil }
            let id = UUID().uuidString
            let folder = try TransferDirectory(root: url, writable: params["write"] as? Bool == true)
            lock.withLock { directories[id] = folder }
            return ["path": id, "name": url.lastPathComponent]

        case "directoryRelease":
            _ = lock.withLock { directories.removeValue(forKey: params["root"] as? String ?? "") }
            return nil

        case "directoryList", "directoryMkdir", "directoryUpload", "directoryDownload":
            guard let id = params["root"] as? String, let path = params["path"] as? String,
                  let folder = lock.withLock({ directories[id] }) else { throw directoryError("请重新选择目录") }
            if method == "directoryList" { return try folder.list(path) }
            if method == "directoryMkdir" { try folder.mkdir(path); return nil }
            guard let sid = params["session"] as? String, let ssh = lock.withLock({ sshSessions[sid] }),
                  let remote = params["remotePath"] as? String else { throw directoryError("请重新连接 SSH 会话") }
            let policy = params["conflict"] as? String ?? "error"
            if method == "directoryUpload" {
                try await folder.upload(path, remote: remote, policy: policy, ssh: ssh)
            } else {
                try await folder.download(path, remote: remote, policy: policy, ssh: ssh)
            }
            return nil

        case "directoryRelay":
            guard let src = params["sourceSession"] as? String, let dst = params["targetSession"] as? String,
                  let source = lock.withLock({ sshSessions[src] }), let destination = lock.withLock({ sshSessions[dst] }),
                  let from = params["sourcePath"] as? String, let to = params["targetPath"] as? String else {
                throw directoryError("中转需要两个在线的 SSH 会话")
            }
            let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: temp) }
            guard try await source.sftpDownload(remotePath: from, localPath: temp.path) else {
                throw directoryError("中转下载未完成")
            }
            try await destination.sftpUpload(localPath: temp.path, remotePath: to, conflict: params["conflict"] as? String ?? "error")
            return nil

        case "devices":
            // iOS does not expose generic USB-TTL serial or classic Bluetooth SPP without MFi/ExternalAccessory entitlement
            return []

        case "diagTcp":
            return await NetworkDiagnostics.tcpTest(
                host: params["host"] as? String ?? "",
                port: (params["port"] as? NSNumber)?.intValue ?? 0,
                timeoutMs: (params["timeoutMs"] as? NSNumber)?.intValue ?? 3000
            )

        case "diagDns":
            return NetworkDiagnostics.dnsQuery(
                domain: params["domain"] as? String ?? "",
                recordType: params["recordType"] as? String ?? "A+AAAA"
            )

        case "diagHttp":
            return await NetworkDiagnostics.httpCheck(
                urlString: params["url"] as? String ?? "",
                method: params["method"] as? String ?? "GET",
                timeoutMs: (params["timeoutMs"] as? NSNumber)?.intValue ?? 10_000
            )

        case "diagTls":
            return await NetworkDiagnostics.tlsCheck(
                host: params["host"] as? String ?? "",
                port: (params["port"] as? NSNumber)?.intValue ?? 443,
                timeoutMs: (params["timeoutMs"] as? NSNumber)?.intValue ?? 8000
            )

        case "diagPing":
            return [
                "source": "本机",
                "target": params["host"] as? String ?? "",
                "protocol": "ICMP",
                "status": "icmp_unavailable",
                "statusText": "iOS 沙箱限制原始 ICMP，请改用 TCP 端口测试或从远端 Linux 主机发起 Ping",
                "transmitted": 0, "received": 0, "lossPercent": NSNull(),
                "minMs": NSNull(), "avgMs": NSNull(), "maxMs": NSNull(),
                "samples": [], "rawOutput": "iOS sandbox restricts raw ICMP sockets",
                "timestamp": ISO8601DateFormatter().string(from: Date()),
            ]

        case "connect":
            let proto = (params["protocol"] as? String ?? "ssh").lowercased()
            let sessionId = UUID().uuidString
            let started = Date()
            if proto == "telnet" {
                let sess = try await TelnetSession.connect(
                    host: params["host"] as? String ?? "",
                    port: (params["port"] as? NSNumber)?.intValue ?? 23,
                    terminalType: params["terminalType"] as? String ?? "xterm-256color",
                    enableNaws: (params["enableNaws"] as? Bool) ?? true
                )
                lock.withLock { telnetSessions[sessionId] = sess }
                let ms = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
                let neg = sess.negotiated()
                return [
                    "session": sessionId,
                    "latencyMs": ms,
                    "protocol": "telnet",
                    "negotiated": [
                        "remoteEcho": neg.remoteEcho,
                        "sgaAgreed": neg.sgaAgreed,
                        "nawsAgreed": neg.nawsAgreed,
                        "terminalType": neg.terminalType,
                    ],
                ]
            }
            if proto == "ssh" {
                guard let provider = sshProvider else {
                    throw NSError(domain: "WylOps.SSH", code: 1, userInfo: [
                        NSLocalizedDescriptionKey: "当前构建未链接 Citadel/SwiftNIO SSH 依赖，请通过 Xcode 打开 ios/WylOpsApp 编译完整 iOS 应用",
                    ])
                }
                var secret = params["secret"] as? String ?? ""
                if secret.isEmpty && ((params["useSavedSecret"] as? Bool) ?? false),
                   let pid = params["profileId"] as? String,
                   let stored = try vault.get(profileId: pid) {
                    secret = stored
                }
                let sess = try await provider.connect(
                    params: params,
                    resolvedSecret: secret,
                    hostKeyStore: hostKeyStore,
                    askHostTrust: { [weak self] host, port, fp, keyType in
                        guard let self else { return false }
                        let reqId = UUID().uuidString
                        return await withCheckedContinuation { cont in
                            self.lock.withLock { self.pendingTrust[reqId] = cont }
                            self.emitEvent([
                                "event": "host-trust-request",
                                "requestId": reqId,
                                "host": host,
                                "port": port,
                                "fingerprint": fp,
                                "keyType": keyType,
                            ])
                        }
                    }
                )
                lock.withLock { sshSessions[sessionId] = sess }
                let ms = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
                return ["session": sessionId, "latencyMs": ms, "protocol": "ssh"]
            }
            throw NSError(domain: "WylOps.Connect", code: 2, userInfo: [NSLocalizedDescriptionKey: "iOS 暂不支持直连协议：\(proto)"])

        case "shell":
            let sid = params["session"] as? String ?? ""
            let cols = (params["cols"] as? NSNumber)?.intValue ?? 80
            let rows = (params["rows"] as? NSNumber)?.intValue ?? 24
            if let telnet = lock.withLock({ telnetSessions[sid] }) {
                telnet.start(
                    cols: cols,
                    rows: rows,
                    onData: { [weak self] text in self?.emitEvent(["event": "data", "session": sid, "data": text]) },
                    onExit: { [weak self] reason in self?.emitEvent(["event": "exit", "session": sid, "data": reason]) }
                )
                return ["started": true]
            }
            if let ssh = lock.withLock({ sshSessions[sid] }) {
                try await ssh.startShell(
                    cols: cols,
                    rows: rows,
                    onData: { [weak self] text in self?.emitEvent(["event": "data", "session": sid, "data": text]) },
                    onExit: { [weak self] reason in self?.emitEvent(["event": "exit", "session": sid, "data": reason]) }
                )
                return ["started": true]
            }
            throw NSError(domain: "WylOps.Shell", code: 1, userInfo: [NSLocalizedDescriptionKey: "会话已关闭"])

        case "write":
            let sid = params["session"] as? String ?? ""
            let text = params["data"] as? String ?? ""
            if let telnet = lock.withLock({ telnetSessions[sid] }) { telnet.write(text); return nil }
            if let ssh = lock.withLock({ sshSessions[sid] }) { try await ssh.write(text); return nil }
            throw NSError(domain: "WylOps.Write", code: 1, userInfo: [NSLocalizedDescriptionKey: "会话已关闭"])

        case "resize":
            let sid = params["session"] as? String ?? ""
            let cols = (params["cols"] as? NSNumber)?.intValue ?? 80
            let rows = (params["rows"] as? NSNumber)?.intValue ?? 24
            if let telnet = lock.withLock({ telnetSessions[sid] }) { telnet.resize(cols: cols, rows: rows); return nil }
            if let ssh = lock.withLock({ sshSessions[sid] }) { await ssh.resize(cols: cols, rows: rows); return nil }
            return nil

        case "exec":
            let sid = params["session"] as? String ?? ""
            guard let ssh = lock.withLock({ sshSessions[sid] }) else {
                throw NSError(domain: "WylOps.Exec", code: 1, userInfo: [NSLocalizedDescriptionKey: "仅已连接的 SSH 会话支持命令执行"])
            }
            let res = try await ssh.exec(
                command: params["command"] as? String ?? "",
                timeoutMs: (params["timeoutMs"] as? NSNumber)?.intValue ?? 60_000
            )
            return ["stdout": res.stdout, "stderr": res.stderr, "code": res.code]

        case "list", "mkdir", "rename", "remove", "upload", "download", "tunnel", "stopTunnel":
            let sid = params["session"] as? String ?? ""
            guard let ssh = lock.withLock({ sshSessions[sid] }) else {
                throw NSError(domain: "WylOps.SSH", code: 2, userInfo: [NSLocalizedDescriptionKey: "仅已连接的 SSH 会话支持此操作"])
            }
            switch method {
            case "list": return try await ssh.sftpList(path: params["path"] as? String ?? ".")
            case "mkdir": try await ssh.sftpMkdir(path: params["path"] as? String ?? ""); return nil
            case "rename": try await ssh.sftpRename(from: params["path"] as? String ?? "", to: params["to"] as? String ?? ""); return nil
            case "remove": try await ssh.sftpRemove(path: params["path"] as? String ?? "", isDir: (params["isDir"] as? Bool) ?? false); return nil
            case "upload":
                try await ssh.sftpUpload(
                    localPath: params["localPath"] as? String ?? "",
                    remotePath: params["remotePath"] as? String ?? "",
                    conflict: params["conflict"] as? String ?? "error"
                )
                return nil
            case "download":
                return try await ssh.sftpDownload(remotePath: params["remotePath"] as? String ?? "", localPath: params["localPath"] as? String ?? "")
            case "tunnel":
                let bind = try await ssh.startTunnel(
                    id: params["id"] as? String ?? "",
                    kind: params["kind"] as? String ?? "local",
                    port: (params["port"] as? NSNumber)?.intValue ?? 0,
                    host: params["host"] as? String,
                    targetPort: (params["targetPort"] as? NSNumber)?.intValue
                )
                return ["id": params["id"] as? String ?? "", "status": "running", "actualBind": bind]
            case "stopTunnel":
                try await ssh.stopTunnel(id: params["id"] as? String ?? "")
                return nil
            default:
                return nil
            }

        case "close":
            let sid = params["session"] as? String ?? ""
            if let telnet = lock.withLock({ telnetSessions.removeValue(forKey: sid) }) { telnet.close() }
            if let ssh = lock.withLock({ sshSessions.removeValue(forKey: sid) }) { await ssh.close() }
            return nil

        default:
            throw NSError(domain: "WylOps.Bridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "iOS 桥接不支持的方法：\(method)"])
        }
    }

    public func closeAll() async {
        let (telnets, sshs) = lock.withLock {
            let t = Array(telnetSessions.values)
            let s = Array(sshSessions.values)
            directories.removeAll()
            telnetSessions.removeAll()
            sshSessions.removeAll()
            return (t, s)
        }
        for t in telnets { t.close() }
        for s in sshs { await s.close() }
    }
}
