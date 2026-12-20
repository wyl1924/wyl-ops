import CryptoKit
import Foundation
import Security

public struct SecretVaultStatus: Codable, Equatable, Sendable {
    public let backend: String
    public let count: Int
    public let ids: [String]
}

public protocol SecretVaultProtocol: Sendable {
    func save(profileId: String, secret: String) throws -> Bool
    func get(profileId: String) throws -> String?
    func remove(profileId: String) throws -> Bool
    func clearAll() throws -> Bool
    func status() -> SecretVaultStatus
}

/// Strips forbidden credential keys recursively before persisting store JSON to disk.
public enum StoreSanitizer {
    private static let forbiddenKeys: Set<String> = [
        "password", "secret", "passphrase", "privateKey", "privateKeyContent",
    ]

    public static func sanitize(_ value: Any) -> Any {
        if let arr = value as? [Any] {
            return arr.map { sanitize($0) }
        }
        if let dict = value as? [String: Any] {
            var clean: [String: Any] = [:]
            for (k, v) in dict {
                if forbiddenKeys.contains(k) { continue }
                clean[k] = sanitize(v)
            }
            return clean
        }
        return value
    }
}

/// Production iOS/macOS Keychain Services vault (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`, no iCloud sync).
public final class KeychainSecretVault: SecretVaultProtocol, @unchecked Sendable {
    private let service: String
    private let lock = NSLock()

    public init(service: String = "cn.wyl.ops.vault") {
        self.service = service
    }

    public func save(profileId: String, secret: String) throws -> Bool {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty, !secret.isEmpty else { return false }
        let data = Data(secret.utf8)
        return try lock.withLock {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: id,
            ]
            SecItemDelete(query as CFDictionary)
            var attrs = query
            attrs[kSecValueData as String] = data
            attrs[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            let status = SecItemAdd(attrs as CFDictionary, nil)
            guard status == errSecSuccess else {
                throw NSError(domain: "WylOps.Keychain", code: Int(status), userInfo: [
                    NSLocalizedDescriptionKey: "写入 iOS Keychain 失败（OSStatus=\(status)）",
                ])
            }
            return true
        }
    }

    public func get(profileId: String) throws -> String? {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return nil }
        return lock.withLock {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: id,
                kSecReturnData as String: true,
                kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            var result: AnyObject?
            let status = SecItemCopyMatching(query as CFDictionary, &result)
            guard status == errSecSuccess, let data = result as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
    }

    public func remove(profileId: String) throws -> Bool {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return true }
        return lock.withLock {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: id,
            ]
            let status = SecItemDelete(query as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
    }

    public func clearAll() throws -> Bool {
        lock.withLock {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
            ]
            let status = SecItemDelete(query as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
    }

    public func status() -> SecretVaultStatus {
        let ids: [String] = lock.withLock {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecReturnAttributes as String: true,
                kSecMatchLimit as String: kSecMatchLimitAll,
            ]
            var result: AnyObject?
            let status = SecItemCopyMatching(query as CFDictionary, &result)
            guard status == errSecSuccess, let items = result as? [[String: Any]] else { return [] }
            return items.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()
        }
        return SecretVaultStatus(backend: "Apple Keychain (仅本设备)", count: ids.count, ids: ids)
    }
}

/// AES-256-GCM file-backed encrypted vault (CryptoKit) used in headless CI / unit tests and fallback.
public final class AesGcmFileSecretVault: SecretVaultProtocol, @unchecked Sendable {
    private let dir: URL
    private let keyFile: URL
    private let vaultFile: URL
    private let lock = NSLock()

    public init(directory: URL) {
        self.dir = directory
        self.keyFile = directory.appendingPathComponent(".vault.key")
        self.vaultFile = directory.appendingPathComponent("vault.enc.json")
    }

    private func loadOrCreateKeyLocked() throws -> SymmetricKey {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let raw = try? Data(contentsOf: keyFile), raw.count == 32 {
            return SymmetricKey(data: raw)
        }
        let key = SymmetricKey(size: .bits256)
        let raw = key.withUnsafeBytes { Data($0) }
        try raw.write(to: keyFile, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: keyFile.path)
        return key
    }

    private func readMapLocked() -> [String: String] {
        guard let data = try? Data(contentsOf: vaultFile),
              let decoded = try? JSONDecoder().decode([String: String].self, from: data)
        else { return [:] }
        return decoded
    }

    private func writeMapLocked(_ map: [String: String]) throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(map)
        try data.write(to: vaultFile, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: vaultFile.path)
    }

    public func save(profileId: String, secret: String) throws -> Bool {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty, !secret.isEmpty else { return false }
        return try lock.withLock {
            let key = try loadOrCreateKeyLocked()
            let sealed = try AES.GCM.seal(Data(secret.utf8), using: key)
            guard let combined = sealed.combined else { return false }
            var map = readMapLocked()
            map[id] = combined.base64EncodedString()
            try writeMapLocked(map)
            return true
        }
    }

    public func get(profileId: String) throws -> String? {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return nil }
        return try lock.withLock {
            let map = readMapLocked()
            guard let b64 = map[id], let combined = Data(base64Encoded: b64) else { return nil }
            let key = try loadOrCreateKeyLocked()
            let box = try AES.GCM.SealedBox(combined: combined)
            let plain = try AES.GCM.open(box, using: key)
            return String(data: plain, encoding: .utf8)
        }
    }

    public func remove(profileId: String) throws -> Bool {
        let id = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        return try lock.withLock {
            var map = readMapLocked()
            map.removeValue(forKey: id)
            try writeMapLocked(map)
            return true
        }
    }

    public func clearAll() throws -> Bool {
        try lock.withLock {
            try writeMapLocked([:])
            return true
        }
    }

    public func status() -> SecretVaultStatus {
        let ids = lock.withLock { readMapLocked().keys.sorted() }
        return SecretVaultStatus(backend: "CryptoKit AES-256-GCM 本地加密保险库", count: ids.count, ids: ids)
    }
}
