import Foundation
import Network
import XCTest
@testable import WylOpsCore

final class WylOpsCoreTests: XCTestCase {
    private var tempDir: URL!

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("wyl-ios-core-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        if let tempDir { try? FileManager.default.removeItem(at: tempDir) }
    }

    func testHostKeyStoreStrictPinningAndChangedKeyBlock() async throws {
        let store = HostKeyStore(storageDirectory: tempDir)
        let key1 = Data("mock-ed25519-public-key-1".utf8)
        let key2 = Data("mock-ed25519-public-key-2".utf8)

        // First connect rejected -> must NOT pin
        let rejected = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key1) { _, fp, _ in
            XCTAssertTrue(fp.hasPrefix("SHA256:"))
            return false
        }
        if case .rejected = rejected {} else { XCTFail("Expected .rejected, got \(rejected)") }
        XCTAssertEqual(store.listEntries().count, 0)

        // First connect approved -> pins canonical [host]:port
        let ok1 = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key1) { addr, _, _ in
            XCTAssertEqual(addr, "[10.0.0.10]:2222")
            return true
        }
        if case .ok = ok1 {} else { XCTFail("Expected .ok") }
        XCTAssertEqual(store.listEntries().count, 1)

        // Second connect with SAME key succeeds without prompting
        let ok2 = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key1) { _, _, _ in
            XCTFail("Should not prompt for already pinned key")
            return false
        }
        if case .ok = ok2 {} else { XCTFail("Expected .ok") }

        // Key change MUST hard-block even if approver would return true
        let changed = await store.verify(host: "10.0.0.10", port: 2222, keyType: "ssh-ed25519", publicKeyBytes: key2) { _, _, _ in
            XCTFail("Changed host key MUST NEVER prompt or auto-approve")
            return true
        }
        if case .changed = changed {} else { XCTFail("Expected .changed") }

        // Reload from disk verifies persistence & removal
        let reloaded = HostKeyStore(storageDirectory: tempDir)
        XCTAssertEqual(reloaded.listEntries().count, 1)
        let afterRemove = reloaded.removeEntry(id: "[10.0.0.10]:2222")
        XCTAssertEqual(afterRemove.count, 0)
    }

    func testEncryptedSecretVaultAndStoreSanitization() throws {
        let vault = AesGcmFileSecretVault(directory: tempDir)
        XCTAssertTrue(try vault.save(profileId: "host-1", secret: "P@ssw0rd!中文2026"))
        let diskRaw = try String(contentsOf: tempDir.appendingPathComponent("vault.enc.json"), encoding: .utf8)
        XCTAssertFalse(diskRaw.contains("P@ssw0rd"), "Vault on disk must NEVER store plaintext password")
        XCTAssertEqual(try vault.get(profileId: "host-1"), "P@ssw0rd!中文2026")
        XCTAssertEqual(vault.status().count, 1)

        XCTAssertTrue(try vault.remove(profileId: "host-1"))
        XCTAssertNil(try vault.get(profileId: "host-1"))

        XCTAssertTrue(try vault.save(profileId: "host-2", secret: "sec2"))
        XCTAssertTrue(try vault.clearAll())
        XCTAssertEqual(vault.status().count, 0)

        let dirty: [String: Any] = [
            "profiles": [
                ["name": "app-1", "password": "LEAK", "secret": "LEAK2", "passphrase": "LEAK3"],
            ],
        ]
        let clean = StoreSanitizer.sanitize(dirty) as? [String: Any]
        let profiles = clean?["profiles"] as? [[String: Any]]
        XCTAssertEqual(profiles?.first?["name"] as? String, "app-1")
        XCTAssertNil(profiles?.first?["password"])
        XCTAssertNil(profiles?.first?["secret"])
        XCTAssertNil(profiles?.first?["passphrase"])
    }

    func testTelnetNegotiationAndBridgeRouterLoopback() async throws {
        let listener = try NWListener(using: .tcp, on: .any)
        let q = DispatchQueue(label: "test.telnet.srv")
        let serverReceived = NSMutableData()
        let serverLock = NSLock()

        let portReady = XCTestExpectation(description: "listener ready")
        listener.stateUpdateHandler = { state in
            if case .ready = state { portReady.fulfill() }
        }
        listener.newConnectionHandler = { conn in
            conn.start(queue: q)
            // Send WILL ECHO + DO NAWS + Welcome banner
            let initBytes = Data([255, 251, 1, 255, 253, 31]) + Data("Welcome iOS Telnet\r\n".utf8)
            conn.send(content: initBytes, completion: .contentProcessed { _ in })

            func readLoop() {
                conn.receive(minimumIncompleteLength: 1, maximumLength: 1024) { data, _, isComplete, _ in
                    if let data {
                        serverLock.withLock { serverReceived.append(data) }
                        if String(decoding: data, as: UTF8.self).contains("ping") {
                            conn.send(content: Data("pong\r\n".utf8), completion: .contentProcessed { _ in
                                conn.cancel()
                            })
                            return
                        }
                    }
                    if !isComplete { readLoop() }
                }
            }
            readLoop()
        }
        listener.start(queue: q)
        await fulfillment(of: [portReady], timeout: 5.0)
        defer { listener.cancel() }

        let port = Int(listener.port!.rawValue)
        var events: [[String: Any]] = []
        let evLock = NSLock()
        let gotPong = XCTestExpectation(description: "received pong")
        let gotExit = XCTestExpectation(description: "received exit")

        let router = BridgeRouter(dataDir: tempDir, vault: AesGcmFileSecretVault(directory: tempDir)) { ev in
            evLock.withLock { events.append(ev) }
            if ev["event"] as? String == "data", let s = ev["data"] as? String, s.contains("pong") {
                gotPong.fulfill()
            }
            if ev["event"] as? String == "exit" {
                gotExit.fulfill()
            }
        }

        let connRes = try await router.invoke(method: "connect", params: [
            "protocol": "telnet", "host": "127.0.0.1", "port": port,
        ]) as? [String: Any]
        let sid = try XCTUnwrap(connRes?["session"] as? String)
        _ = try await router.invoke(method: "shell", params: ["session": sid, "cols": 100, "rows": 32])
        try await Task.sleep(nanoseconds: 120_000_000)
        _ = try await router.invoke(method: "write", params: ["session": sid, "data": "ping\r\n"])

        await fulfillment(of: [gotPong, gotExit], timeout: 5.0)
        let bytesFromClient = serverLock.withLock { Data(referencing: serverReceived) }
        XCTAssertTrue(bytesFromClient.range(of: Data([255, 253, 1])) != nil, "Client must reply DO ECHO")
        XCTAssertTrue(bytesFromClient.range(of: Data([255, 250, 31])) != nil, "Client must send NAWS subnegotiation")
        await router.closeAll()
    }

    func testNetworkDiagnosticsTcpDnsAndHttp() async throws {
        // 1. Open TCP port
        let tcpListener = try NWListener(using: .tcp, on: .any)
        let q = DispatchQueue(label: "test.diag.tcp")
        let readyExp = XCTestExpectation(description: "tcp listener ready")
        tcpListener.stateUpdateHandler = { if case .ready = $0 { readyExp.fulfill() } }
        tcpListener.newConnectionHandler = { conn in
            conn.start(queue: q)
            conn.receive(minimumIncompleteLength: 1, maximumLength: 1024) { _, _, _, _ in
                let resp = "HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"UP\"}"
                conn.send(content: Data(resp.utf8), completion: .contentProcessed { _ in conn.cancel() })
            }
        }
        tcpListener.start(queue: q)
        await fulfillment(of: [readyExp], timeout: 5.0)
        defer { tcpListener.cancel() }

        let openPort = Int(tcpListener.port!.rawValue)
        let okTcp = await NetworkDiagnostics.tcpTest(host: "127.0.0.1", port: openPort, timeoutMs: 2000)
        XCTAssertEqual(okTcp["ok"] as? Bool, true)
        XCTAssertEqual(okTcp["status"] as? String, "connected")

        // 2. Local HTTP 200 check against loopback server
        let httpRes = await NetworkDiagnostics.httpCheck(urlString: "http://127.0.0.1:\(openPort)/health", timeoutMs: 3000)
        XCTAssertEqual(httpRes["statusCode"] as? Int, 200)
        XCTAssertTrue((httpRes["bodySnippet"] as? String ?? "").contains("\"UP\""))

        // 3. DNS localhost check
        let dnsRes = NetworkDiagnostics.dnsQuery(domain: "localhost", recordType: "A")
        let recs = try XCTUnwrap(dnsRes["records"] as? [[String: Any]])
        XCTAssertEqual(recs.first?["status"] as? String, "resolved")
    }
}
