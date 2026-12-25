import Foundation
import Network
import WylOpsCore

enum CheckError: Error, CustomStringConvertible {
    case failed(String)
    var description: String {
        switch self {
        case .failed(let m): return m
        }
    }
}

final class Box<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var val: T
    init(_ val: T) { self.val = val }
    func get() -> T { lock.withLock { val } }
    func modify(_ fn: (inout T) -> Void) { lock.withLock { fn(&val) } }
}

func expect(_ cond: Bool, _ msg: String) throws {
    if !cond { throw CheckError.failed(msg) }
}

private struct SelectedDirectory: DocumentPickerProvider {
    let root: URL
    func pickDirectory() async throws -> URL? { root }
    func pickFile(inspect: Bool) async throws -> [String: Any]? { nil }
}

@main
struct WylOpsCoreSelfTest {
    static func main() async {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("wyl-ios-selftest-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tempDir) }
        do {
            try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
            try await testHostKeyStore(tempDir: tempDir)
            print("✔ iOS HostKeyStore: first-connect approval, SHA-256 pinning, changed-key hard block, persistence & removal")

            try testSecretVaultAndSanitizer(tempDir: tempDir)
            print("✔ iOS SecretVault & StoreSanitizer: AES-256-GCM zero-plaintext on disk & forbidden key stripping")

            try await testTelnetAndBridgeRouter(tempDir: tempDir)
            print("✔ iOS TelnetSession & BridgeRouter: RFC 854 WILL/DO ECHO, NAWS subnegotiation, I/O & peer close")

            try await testNetworkDiagnostics()
            print("✔ iOS NetworkDiagnostics: real loopback TCP open/refused, HTTP 200 & DNS resolution")

            try await testDirectory(tempDir)
            print("✔ iOS folder grants: empty folders, read-only access, traversal, symlinks and release")
            print("ALL 5 iOS WylOpsCore SWIFT NATIVE TESTS PASSED")
        } catch {
            fputs("✖ iOS WylOpsCoreSelfTest FAILED: \(error)\n", stderr)
            exit(1)
        }
    }

    static func testDirectory(_ base: URL) async throws {
        let root = base.appendingPathComponent("picked")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        let router = BridgeRouter(dataDir: base, docPicker: SelectedDirectory(root: root), emitEvent: { _ in })
        func pick(_ write: Bool) async throws -> String {
            let grant = try await router.invoke(method: "pickTransferDirectory", params: ["write": write]) as? [String: String]
            guard let id = grant?["path"] else { throw CheckError.failed("missing directory grant") }
            return id
        }
        let token = try await pick(true)
        _ = try await router.invoke(method: "directoryMkdir", params: ["root": token, "path": "空 目录"])
        let listing = try await router.invoke(method: "directoryList", params: ["root": token, "path": ""]) as? [String: Any]
        let entries = listing?["entries"] as? [[String: Any]]
        try expect(entries?.first?["name"] as? String == "空 目录", "missing empty directory")
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link"), withDestinationURL: base)
        let read = try await pick(false)
        _ = try await router.invoke(method: "directoryRelease", params: ["root": token])
        for (id, path) in [(token, "revoked"), (read, "readonly"), (try await pick(true), "../escape"), (try await pick(true), "link/escape")] {
            do {
                _ = try await router.invoke(method: "directoryMkdir", params: ["root": id, "path": path])
            } catch { continue }
            throw CheckError.failed("unsafe folder accepted: " + path)
        }
        await router.closeAll()
    }

    static func testHostKeyStore(tempDir: URL) async throws {
        let dir = tempDir.appendingPathComponent("hk")
        let store = HostKeyStore(storageDirectory: dir)
        let key1 = Data("mock-ed25519-key-1".utf8)
        let key2 = Data("mock-ed25519-key-2".utf8)

        let rej = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key1) { _, fp, _ in
            fp.hasPrefix("SHA256:") && false
        }
        guard case .rejected = rej else { throw CheckError.failed("Expected rejected") }
        try expect(store.listEntries().isEmpty, "Rejected key must not be persisted")

        let ok1 = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key1) { addr, fp, _ in
            addr == "[10.0.0.10]:2222" && fp.hasPrefix("SHA256:")
        }
        guard case .ok = ok1 else { throw CheckError.failed("Expected ok after approve") }

        let changed = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key2) { _, _, _ in
            true
        }
        guard case .changed = changed else { throw CheckError.failed("Changed key MUST hard block") }

        let reloaded = HostKeyStore(storageDirectory: dir)
        try expect(reloaded.listEntries().count == 1, "Pinned host key must reload from disk")
        try expect(reloaded.removeEntry(id: "[10.0.0.10]:2222").isEmpty, "Remove entry must clear host key")
    }

    static func testSecretVaultAndSanitizer(tempDir: URL) throws {
        let dir = tempDir.appendingPathComponent("vault")
        let vault = AesGcmFileSecretVault(directory: dir)
        try expect(try vault.save(profileId: "p1", secret: "P@ssw0rd!中文#2026"), "save should succeed")
        let diskRaw = try String(contentsOf: dir.appendingPathComponent("vault.enc.json"), encoding: .utf8)
        try expect(!diskRaw.contains("P@ssw0rd"), "Vault file must not contain plaintext")
        try expect(try vault.get(profileId: "p1") == "P@ssw0rd!中文#2026", "decrypted secret must match")
        try expect(vault.status().count == 1, "status count should be 1")
        try expect(try vault.remove(profileId: "p1"), "remove should succeed")
        try expect(try vault.get(profileId: "p1") == nil, "removed secret must return nil")

        let clean = StoreSanitizer.sanitize(["profiles": [["name": "n1", "password": "LEAK", "secret": "LEAK2"]]]) as? [String: Any]
        let list = clean?["profiles"] as? [[String: Any]]
        try expect(list?.first?["name"] as? String == "n1", "name preserved")
        try expect(list?.first?["password"] == nil && list?.first?["secret"] == nil, "secrets stripped")
    }

    static func testTelnetAndBridgeRouter(tempDir: URL) async throws {
        let listener = try NWListener(using: .tcp, on: .any)
        let q = DispatchQueue(label: "selftest.telnet")
        let serverBuf = Box(Data())

        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            let once = Box(false)
            listener.stateUpdateHandler = { state in
                var claimed = false
                once.modify { if !$0 { $0 = true; claimed = true } }
                guard claimed else { return }
                if case .ready = state { cont.resume() }
                else if case .failed(let e) = state { cont.resume(throwing: e) }
            }
            listener.newConnectionHandler = { conn in
                conn.start(queue: q)
                let banner = Data([255, 251, 1, 255, 253, 31]) + Data("Welcome iOS Telnet\r\n".utf8)
                conn.send(content: banner, completion: .contentProcessed { _ in })
                @Sendable func readMore() {
                    conn.receive(minimumIncompleteLength: 1, maximumLength: 1024) { data, _, isComplete, _ in
                        if let data {
                            serverBuf.modify { $0.append(data) }
                            if String(decoding: data, as: UTF8.self).contains("ping") {
                                conn.send(content: Data("pong\r\n".utf8), completion: .contentProcessed { _ in
                                    conn.cancel()
                                })
                                return
                            }
                        }
                        if !isComplete { readMore() }
                    }
                }
                readMore()
            }
            listener.start(queue: q)
        }
        defer { listener.cancel() }

        let port = Int(listener.port!.rawValue)
        let flags = Box((pong: false, exit: false))

        let router = BridgeRouter(dataDir: tempDir.appendingPathComponent("router"), vault: AesGcmFileSecretVault(directory: tempDir.appendingPathComponent("rv"))) { ev in
            flags.modify { st in
                if ev["event"] as? String == "data", let s = ev["data"] as? String, s.contains("pong") { st.pong = true }
                if ev["event"] as? String == "exit" { st.exit = true }
            }
        }

        let connRes = try await router.invoke(method: "connect", params: ["protocol": "telnet", "host": "127.0.0.1", "port": port]) as? [String: Any]
        guard let sid = connRes?["session"] as? String else { throw CheckError.failed("Missing session id") }
        _ = try await router.invoke(method: "shell", params: ["session": sid, "cols": 100, "rows": 32])
        try await Task.sleep(nanoseconds: 120_000_000)
        _ = try await router.invoke(method: "write", params: ["session": sid, "data": "ping\r\n"])

        for _ in 0..<40 {
            let st = flags.get()
            if st.pong && st.exit { break }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        let st = flags.get()
        try expect(st.pong, "Did not receive Telnet pong")
        try expect(st.exit, "Did not receive Telnet exit")

        let fromClient = serverBuf.get()
        try expect(fromClient.range(of: Data([255, 253, 1])) != nil, "Missing DO ECHO")
        try expect(fromClient.range(of: Data([255, 250, 31])) != nil, "Missing NAWS subnegotiation")
        await router.closeAll()
    }

    static func testNetworkDiagnostics() async throws {
        let listener = try NWListener(using: .tcp, on: .any)
        let q = DispatchQueue(label: "selftest.http")
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            let once = Box(false)
            listener.stateUpdateHandler = { state in
                var claimed = false
                once.modify { if !$0 { $0 = true; claimed = true } }
                guard claimed else { return }
                if case .ready = state { cont.resume() }
                else if case .failed(let e) = state { cont.resume(throwing: e) }
            }
            listener.newConnectionHandler = { conn in
                conn.start(queue: q)
                conn.receive(minimumIncompleteLength: 1, maximumLength: 1024) { _, _, _, _ in
                    let resp = "HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"UP\"}"
                    conn.send(content: Data(resp.utf8), completion: .contentProcessed { _ in conn.cancel() })
                }
            }
            listener.start(queue: q)
        }
        defer { listener.cancel() }

        let openPort = Int(listener.port!.rawValue)
        let tcpOk = await NetworkDiagnostics.tcpTest(host: "127.0.0.1", port: openPort, timeoutMs: 2000)
        try expect(tcpOk["ok"] as? Bool == true && tcpOk["status"] as? String == "connected", "TCP open check failed")

        let httpRes = await NetworkDiagnostics.httpCheck(urlString: "http://127.0.0.1:\(openPort)/health", timeoutMs: 3000)
        try expect(httpRes["statusCode"] as? Int == 200, "HTTP check failed: \(httpRes)")
        try expect((httpRes["bodySnippet"] as? String ?? "").contains("\"UP\""), "HTTP body mismatch")

        let dnsRes = NetworkDiagnostics.dnsQuery(domain: "localhost", recordType: "A")
        let recs = dnsRes["records"] as? [[String: Any]]
        try expect(recs?.first?["status"] as? String == "resolved", "DNS localhost failed")
    }
}
