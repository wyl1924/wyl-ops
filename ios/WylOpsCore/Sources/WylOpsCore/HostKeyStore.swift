import CryptoKit
import Foundation

public enum HostKeyCheckResult: Equatable, Sendable {
    case ok(fingerprint: String)
    case rejected(fingerprint: String)
    case changed(expected: String, actual: String)
}

public struct KnownHostRecord: Codable, Equatable, Sendable {
    public let id: String
    public let lineIndex: Int
    public let host: String
    public let keyType: String
    public let fingerprint: String
}

/// Pins one SHA-256 fingerprint per canonical `[host]:port` endpoint.
/// Matches Desktop OpenSSH `known_hosts` and Android `HostKeys.java` invariants:
/// first-connect requires explicit user approval; changed keys are ALWAYS blocked.
public final class HostKeyStore: @unchecked Sendable {
    private let fileURL: URL
    private let lock = NSLock()
    private var entries: [String: (keyType: String, fingerprint: String)] = [:]

    public init(storageDirectory: URL) {
        self.fileURL = storageDirectory.appendingPathComponent("wyl_ops_known_hosts.json")
        loadFromDisk()
    }

    public static func canonicalAddress(host: String, port: Int) -> String {
        let lower = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return port == 22 ? lower : "[\(lower)]:\(port)"
    }

    public static func sha256Fingerprint(of publicKeyBytes: Data) -> String {
        let digest = SHA256.hash(data: publicKeyBytes)
        let b64 = Data(digest).base64EncodedString()
            .replacingOccurrences(of: "=", with: "")
        return "SHA256:\(b64)"
    }

    /// Strict host key verification BEFORE authentication sends any credential.
    public func verify(
        host: String,
        port: Int,
        keyType: String,
        publicKeyBytes: Data,
        approver: (_ address: String, _ fingerprint: String, _ keyType: String) async -> Bool
    ) async -> HostKeyCheckResult {
        let address = Self.canonicalAddress(host: host, port: port)
        let actualFp = Self.sha256Fingerprint(of: publicKeyBytes)

        let existing: String? = lock.withLock { entries[address]?.fingerprint }
        if let expected = existing {
            return expected == actualFp
                ? .ok(fingerprint: actualFp)
                : .changed(expected: expected, actual: actualFp)
        }

        let approved = await approver(address, actualFp, keyType)
        guard approved else { return .rejected(fingerprint: actualFp) }

        lock.withLock {
            entries[address] = (keyType: keyType.isEmpty ? "SSH" : keyType, fingerprint: actualFp)
            saveToDiskLocked()
        }
        return .ok(fingerprint: actualFp)
    }

    public func listEntries() -> [KnownHostRecord] {
        lock.withLock {
            entries.keys.sorted().enumerated().compactMap { idx, key in
                guard let item = entries[key] else { return nil }
                return KnownHostRecord(
                    id: key,
                    lineIndex: idx,
                    host: key,
                    keyType: item.keyType,
                    fingerprint: item.fingerprint
                )
            }
        }
    }

    @discardableResult
    public func removeEntry(id: String) -> [KnownHostRecord] {
        lock.withLock {
            entries.removeValue(forKey: id)
            saveToDiskLocked()
        }
        return listEntries()
    }

    private struct DiskEntry: Codable {
        let keyType: String
        let fingerprint: String
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: DiskEntry].self, from: data)
        else { return }
        lock.withLock {
            for (k, v) in decoded {
                entries[k] = (keyType: v.keyType, fingerprint: v.fingerprint)
            }
        }
    }

    private func saveToDiskLocked() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var payload: [String: DiskEntry] = [:]
        for (k, v) in entries {
            payload[k] = DiskEntry(keyType: v.keyType, fingerprint: v.fingerprint)
        }
        guard let data = try? JSONEncoder().encode(payload) else { return }
        try? data.write(to: fileURL, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
    }
}
