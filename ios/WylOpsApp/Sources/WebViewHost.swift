#if canImport(UIKit) && canImport(WebKit) && canImport(SwiftUI)
import Foundation
import SwiftUI
import UIKit
import WebKit
import WylOpsCore

/// Serves bundled Vite `dist/` assets under `wylops://app/` so WKWebView loads ES modules cleanly without file:// CORS limits.
final class BundledWebSchemeHandler: NSObject, WKURLSchemeHandler {
    private let rootDir: URL

    init(rootDir: URL) {
        self.rootDir = rootDir.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        var rel = url.path
        if rel.isEmpty || rel == "/" { rel = "/index.html" }
        let fileURL = rootDir.appendingPathComponent(String(rel.dropFirst())).standardizedFileURL
        guard fileURL.path.hasPrefix(rootDir.path),
              let data = try? Data(contentsOf: fileURL)
        else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mime = Self.mimeType(for: fileURL.pathExtension.lowercased())
        let resp = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mime,
                "Content-Length": "\(data.count)",
                "Cache-Control": "no-cache",
            ]
        )!
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "svg": return "image/svg+xml"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

struct WylWebViewContainer: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true

        let webRoot = Bundle.main.resourceURL?.appendingPathComponent("web")
            ?? Bundle.main.bundleURL.appendingPathComponent("web")
        config.setURLSchemeHandler(BundledWebSchemeHandler(rootDir: webRoot), forURLScheme: "wylops")

        let ucc = WKUserContentController()
        ucc.add(context.coordinator, name: "wylIos")
        config.userContentController = ucc

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 14 / 255, green: 19 / 255, blue: 27 / 255, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never

        context.coordinator.attach(webView: webView)
        if let entry = URL(string: "wylops://app/index.html") {
            webView.load(URLRequest(url: entry))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        private weak var webView: WKWebView?
        private var router: BridgeRouter?
        private let docPicker = IosDocumentPickerBridge()

        func attach(webView: WKWebView) {
            self.webView = webView
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
                .appendingPathComponent("WylOps", isDirectory: true)
            try? FileManager.default.createDirectory(at: appSupport, withIntermediateDirectories: true)

            let sshProv: SshTransportProvider?
            #if canImport(Citadel)
            sshProv = CitadelSshProvider()
            #else
            sshProv = nil
            #endif

            self.router = BridgeRouter(
                dataDir: appSupport,
                vault: KeychainSecretVault(service: "cn.wyl.ops.vault"),
                sshProvider: sshProv,
                docPicker: docPicker,
                emitEvent: { [weak self] payload in
                    self?.dispatchToWeb(payload)
                }
            )
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "wylIos", let raw = message.body as? String else { return }
            router?.handleIncomingMessage(raw)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = navigationAction.request.url else { return .cancel }
            return url.scheme == "wylops" ? .allow : .cancel
        }

        private func dispatchToWeb(_ payload: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: data, encoding: .utf8)
            else { return }
            let escaped = json
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "'", with: "\\'")
                .replacingOccurrences(of: "\n", with: "\\n")
                .replacingOccurrences(of: "\r", with: "\\r")
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__wylIosReceive && window.__wylIosReceive('\(escaped)')", completionHandler: nil)
            }
        }

        deinit {
            let r = router
            Task { await r?.closeAll() }
        }
    }
}
#endif
