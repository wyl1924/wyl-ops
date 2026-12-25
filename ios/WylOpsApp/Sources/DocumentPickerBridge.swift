#if canImport(UIKit)
import CryptoKit
import Foundation
import UIKit
import UniformTypeIdentifiers
import WylOpsCore

/// Bridges iOS system "Files" picker (`UIDocumentPickerViewController`) to WYL Ops
/// for SSH private key import, software package SHA-256 inspection, and SFTP upload staging.
final class IosDocumentPickerBridge: NSObject, DocumentPickerProvider, UIDocumentPickerDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<[String: Any]?, Error>?
    private var inspectRequested = false

    func pickDirectory() async throws -> URL? {
        try await present(inspect: false, directory: true)?["url"] as? URL
    }

    func pickFile(inspect: Bool) async throws -> [String: Any]? {
        try await present(inspect: inspect, directory: false)
    }

    private var directoryRequested = false

    private func present(inspect: Bool, directory: Bool) async throws -> [String: Any]? {
        try await withCheckedThrowingContinuation { cont in
            DispatchQueue.main.async { [weak self] in
                guard let self else { cont.resume(returning: nil); return }
                guard self.lock.withLock({ self.continuation == nil }) else {
                    cont.resume(throwing: NSError(domain: "WylOps.Picker", code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "请先完成上一次文件选择"]))
                    return
                }
                self.lock.withLock {
                    self.directoryRequested = directory
                    self.continuation = cont
                    self.inspectRequested = inspect
                }
                guard let rootVC = Self.topViewController() else {
                    self.finish(with: .success(nil))
                    return
                }
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: [directory ? UTType.folder : UTType.item], asCopy: !directory)
                picker.allowsMultipleSelection = false
                picker.delegate = self
                rootVC.present(picker, animated: true)
            }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(with: .success(nil))
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else {
            finish(with: .success(nil))
            return
        }
        if lock.withLock({ directoryRequested }) {
            finish(with: .success(["url": url]))
            return
        }
        let needInspect = lock.withLock { inspectRequested }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            do {
                let name = url.lastPathComponent
                if !needInspect {
                    self?.finish(with: .success(["path": url.path, "name": name]))
                    return
                }
                let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
                let size = (attrs[.size] as? NSNumber)?.int64Value ?? 0
                let sha256 = try Self.streamingSha256(of: url)
                self?.finish(with: .success([
                    "path": url.path,
                    "name": name,
                    "size": size,
                    "sha256": sha256,
                ]))
            } catch {
                self?.finish(with: .failure(error))
            }
        }
    }

    private func finish(with result: Result<[String: Any]?, Error>) {
        let cont: CheckedContinuation<[String: Any]?, Error>? = lock.withLock {
            let c = continuation
            continuation = nil
            return c
        }
        guard let cont else { return }
        switch result {
        case .success(let val): cont.resume(returning: val)
        case .failure(let err): cont.resume(throwing: err)
        }
    }

    private static func streamingSha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while autoreleasepool(invoking: {
            let chunk = handle.readData(ofLength: 256 * 1024)
            if chunk.isEmpty { return false }
            hasher.update(data: chunk)
            return true
        }) {}
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    @MainActor private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let keyWin = scenes.flatMap { $0.windows }.first { $0.isKeyWindow }
        var top = keyWin?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}
#endif
