import Foundation

func directoryError(_ message: String) -> NSError {
    NSError(domain: "WylOps.Directory", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
}

/// A single user-selected directory. The web client only receives its random ID.
final class TransferDirectory: @unchecked Sendable {
    private let root: URL
    private let writable: Bool
    private let scoped: Bool
    private let fm = FileManager.default

    init(root: URL, writable: Bool) throws {
        self.root = root
        self.writable = writable
        scoped = root.startAccessingSecurityScopedResource()
        guard try fm.attributesOfItem(atPath: root.path)[.type] as? FileAttributeType == .typeDirectory else {
            throw directoryError("请选择普通文件夹")
        }
    }

    deinit {
        if scoped { root.stopAccessingSecurityScopedResource() }
    }

    private func resolve(_ path: String, directory: Bool = false, create: Bool = false) throws -> URL {
        if create && !writable { throw directoryError("请选择可写入的目标目录") }
        if directory && !create && path.isEmpty { return root }
        let components = path.components(separatedBy: "/")
        var url = root
        for (index, name) in components.enumerated() {
            guard !name.isEmpty, name != ".", name != "..", !name.contains("\0"), !name.contains("\\") else {
                throw directoryError("无效的目录或文件名")
            }
            url.appendPathComponent(name)
            let last = index == components.count - 1
            let attrs: [FileAttributeKey: Any]
            do { attrs = try fm.attributesOfItem(atPath: url.path) }
            catch CocoaError.fileReadNoSuchFile where last && create { return url }
            guard let type = attrs[.type] as? FileAttributeType,
                  type == (last && !directory ? .typeRegular : .typeDirectory) else {
                throw directoryError("不支持符号链接或类型冲突的文件")
            }
        }
        return url
    }

    func list(_ path: String) throws -> [String: Any] {
        let base = try resolve(path, directory: true)
        let entries = try fm.contentsOfDirectory(atPath: base.path).map { name -> [String: Any] in
            let attrs = try fm.attributesOfItem(atPath: base.appendingPathComponent(name).path)
            let type = attrs[.type] as? FileAttributeType
            return ["name": name, "type": type == .typeDirectory ? "dir" : type == .typeRegular ? "file" : "link",
                    "size": (attrs[.size] as? NSNumber)?.int64Value ?? 0,
                    "mtime": (attrs[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0]
        }
        return ["entries": entries]
    }

    func mkdir(_ path: String) throws {
        try fm.createDirectory(at: resolve(path, directory: true, create: true), withIntermediateDirectories: false)
    }

    func upload(_ path: String, remote: String, policy: String, ssh: SshSessionProtocol) async throws {
        let file = try resolve(path)
        try await ssh.sftpUpload(localPath: file.path, remotePath: remote, conflict: policy)
    }

    func download(_ path: String, remote: String, policy: String, ssh: SshSessionProtocol) async throws {
        let target = try resolve(path, create: true)
        let staged = target.deletingLastPathComponent().appendingPathComponent(".wyl-\(UUID().uuidString).part")
        defer { try? fm.removeItem(at: staged) }
        guard try await ssh.sftpDownload(remotePath: remote, localPath: staged.path) else {
            throw directoryError("下载未完成")
        }
        _ = try resolve(path, create: true)
        if policy == "overwrite" && fm.fileExists(atPath: target.path) {
            _ = try fm.replaceItemAt(target, withItemAt: staged)
        } else {
            try fm.moveItem(at: staged, to: target)
        }
    }
}
