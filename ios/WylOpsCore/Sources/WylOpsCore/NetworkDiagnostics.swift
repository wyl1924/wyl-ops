import CryptoKit
import Foundation
import Network
import Security

/// Real native Apple Network.framework + URLSession + Darwin DNS network diagnostics for iOS / macOS (F11 + Section 3.5).
public enum NetworkDiagnostics {
    public static func tcpTest(host: String, port: Int, timeoutMs: Int = 3000) async -> [String: Any] {
        let target = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let started = Date()
        let iso = ISO8601DateFormatter().string(from: started)
        guard !target.isEmpty, port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
            return [
                "source": "本机", "target": target, "resolvedIp": "", "port": port, "protocol": "TCP",
                "ok": false, "status": "error", "statusText": "参数无效", "latencyMs": 0,
                "rawError": "请输入有效的主机与端口", "timestamp": iso,
            ]
        }

        let conn = NWConnection(host: NWEndpoint.Host(target), port: nwPort, using: .tcp)
        let q = DispatchQueue(label: "cn.wyl.ops.diag.tcp")
        let timeoutSec = max(0.5, min(30.0, Double(timeoutMs) / 1000.0))

        return await withCheckedContinuation { cont in
            final class Once: @unchecked Sendable {
                private let l = NSLock()
                private var done = false
                func claim() -> Bool { l.withLock { guard !done else { return false }; done = true; return true } }
            }
            let once = Once()
            @Sendable func finish(ok: Bool, status: String, statusText: String, rawError: String) {
                guard once.claim() else { return }
                let ms = round(Date().timeIntervalSince(started) * 10000) / 10
                conn.cancel()
                cont.resume(returning: [
                    "source": "本机",
                    "target": target,
                    "resolvedIp": target,
                    "port": port,
                    "protocol": "TCP",
                    "ok": ok,
                    "status": status,
                    "statusText": statusText,
                    "latencyMs": ms,
                    "rawError": rawError,
                    "timestamp": iso,
                ])
            }

            let timer = DispatchSource.makeTimerSource(queue: q)
            timer.schedule(deadline: .now() + timeoutSec)
            timer.setEventHandler {
                finish(ok: false, status: "timeout", statusText: "等待超时", rawError: "ETIMEDOUT (\(timeoutMs) ms)")
            }
            timer.resume()

            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    timer.cancel()
                    finish(ok: true, status: "connected", statusText: "连接成功", rawError: "")
                case .waiting(let err), .failed(let err):
                    timer.cancel()
                    if case .posix(let code) = err, code == .ECONNREFUSED {
                        finish(ok: false, status: "refused", statusText: "连接被拒绝", rawError: "ECONNREFUSED")
                    } else if case .dns(_) = err {
                        finish(ok: false, status: "dns_failed", statusText: "域名解析失败", rawError: err.localizedDescription)
                    } else {
                        finish(ok: false, status: "error", statusText: "连接失败", rawError: err.localizedDescription)
                    }
                default:
                    break
                }
            }
            conn.start(queue: q)
        }
    }

    public static func dnsQuery(domain: String, recordType: String = "A+AAAA") -> [String: Any] {
        let host = domain.trimmingCharacters(in: .whitespacesAndNewlines)
        let iso = ISO8601DateFormatter().string(from: Date())
        let types: [String] = recordType == "A" ? ["A"] : recordType == "AAAA" ? ["AAAA"] : ["A", "AAAA"]
        var records: [[String: Any]] = []

        for t in types {
            let started = Date()
            var hints = addrinfo()
            hints.ai_family = (t == "AAAA") ? AF_INET6 : AF_INET
            hints.ai_socktype = SOCK_STREAM
            var res: UnsafeMutablePointer<addrinfo>?
            let rc = getaddrinfo(host, nil, &hints, &res)
            let ms = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
            if rc == 0, let first = res {
                defer { freeaddrinfo(first) }
                var ips: [String] = []
                var ptr: UnsafeMutablePointer<addrinfo>? = first
                while let p = ptr {
                    var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                    if getnameinfo(p.pointee.ai_addr, p.pointee.ai_addrlen, &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0 {
                        let ip = String(cString: buf)
                        if !ips.contains(ip) { ips.append(ip) }
                    }
                    ptr = p.pointee.ai_next
                }
                records.append([
                    "type": t,
                    "status": ips.isEmpty ? "nodata" : "resolved",
                    "statusText": ips.isEmpty ? "无记录" : "已解析",
                    "values": ips,
                    "ttl": NSNull(),
                    "latencyMs": ms,
                    "code": "NOERROR",
                ])
            } else {
                let isNx = rc == EAI_NONAME
                records.append([
                    "type": t,
                    "status": isNx ? "nxdomain" : "error",
                    "statusText": isNx ? "域名不存在" : "查询异常",
                    "values": [],
                    "ttl": NSNull(),
                    "latencyMs": ms,
                    "code": isNx ? "NXDOMAIN" : "ERR_\(rc)",
                    "rawError": String(cString: gai_strerror(rc)),
                ])
            }
        }

        return [
            "source": "本机",
            "domain": host,
            "resolver": "iOS / macOS 系统解析器",
            "protocol": "DNS",
            "records": records,
            "timestamp": iso,
        ]
    }

    public static func httpCheck(urlString: String, method: String = "GET", timeoutMs: Int = 10_000) async -> [String: Any] {
        let iso = ISO8601DateFormatter().string(from: Date())
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https"
        else {
            return [
                "source": "本机", "url": urlString, "protocol": "HTTP",
                "statusCode": 0, "statusMessage": "无效 URL", "redirects": 0, "httpVersion": "",
                "timings": ["dnsMs": 0, "tcpMs": 0, "tlsMs": 0, "ttfbMs": 0, "totalMs": 0],
                "bodySnippet": "", "error": "仅支持 http:// 或 https:// 地址", "timestamp": iso,
            ]
        }

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: max(1.0, Double(timeoutMs) / 1000.0))
        req.httpMethod = method.uppercased() == "HEAD" ? "HEAD" : "GET"
        let started = Date()
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let totalMs = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
            let httpResp = resp as? HTTPURLResponse
            let code = httpResp?.statusCode ?? 0
            let snippet = String(decoding: data.prefix(512), as: UTF8.self)
            return [
                "source": "本机",
                "url": url.absoluteString,
                "protocol": scheme.uppercased(),
                "statusCode": code,
                "statusMessage": HTTPURLResponse.localizedString(forStatusCode: code),
                "redirects": 0,
                "httpVersion": "HTTP/1.1",
                "timings": ["dnsMs": 0, "tcpMs": 0, "tlsMs": 0, "ttfbMs": totalMs, "totalMs": totalMs],
                "bodySnippet": snippet,
                "error": "",
                "timestamp": iso,
            ]
        } catch {
            let totalMs = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
            return [
                "source": "本机",
                "url": url.absoluteString,
                "protocol": scheme.uppercased(),
                "statusCode": 0,
                "statusMessage": "请求失败",
                "redirects": 0,
                "httpVersion": "",
                "timings": ["dnsMs": 0, "tcpMs": 0, "tlsMs": 0, "ttfbMs": 0, "totalMs": totalMs],
                "bodySnippet": "",
                "error": error.localizedDescription,
                "timestamp": iso,
            ]
        }
    }

    public static func tlsCheck(host: String, port: Int = 443, timeoutMs: Int = 8000) async -> [String: Any] {
        let target = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let iso = ISO8601DateFormatter().string(from: Date())
        guard !target.isEmpty, port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
            return ["source": "本机", "host": target, "port": port, "ok": false, "authorized": false, "authError": "无效参数", "timestamp": iso]
        }

        let started = Date()
        let q = DispatchQueue(label: "cn.wyl.ops.diag.tls")
        let tlsOpts = NWProtocolTLS.Options()
        final class CertCapture: @unchecked Sendable {
            private let l = NSLock()
            var fp = ""
            var subj = ""
            var authorized = false
            var err = ""
            func set(fp: String, subj: String, authorized: Bool, err: String) {
                l.withLock { self.fp = fp; self.subj = subj; self.authorized = authorized; self.err = err }
            }
            func snap() -> (String, String, Bool, String) {
                l.withLock { (fp, subj, authorized, err) }
            }
        }
        let capture = CertCapture()

        sec_protocol_options_set_verify_block(tlsOpts.securityProtocolOptions, { _, trust, complete in
            let secTrust = sec_trust_copy_ref(trust).takeRetainedValue()
            var cfErr: CFError?
            let trusted = SecTrustEvaluateWithError(secTrust, &cfErr)
            var fp = ""
            var subj = ""
            if let chain = SecTrustCopyCertificateChain(secTrust) as? [SecCertificate], let leaf = chain.first {
                let der = SecCertificateCopyData(leaf) as Data
                let digest = SHA256.hash(data: der)
                fp = digest.map { String(format: "%02X", $0) }.joined(separator: ":")
                subj = (SecCertificateCopySubjectSummary(leaf) as String?) ?? ""
            }
            capture.set(fp: fp, subj: subj, authorized: trusted, err: cfErr?.localizedDescription ?? "")
            // Allow inspection handshake to finish so self-signed cert details are reported accurately
            complete(true)
        }, q)

        let params = NWParameters(tls: tlsOpts)
        let conn = NWConnection(host: NWEndpoint.Host(target), port: nwPort, using: params)

        return await withCheckedContinuation { cont in
            final class Once: @unchecked Sendable {
                private let l = NSLock()
                private var done = false
                func claim() -> Bool { l.withLock { guard !done else { return false }; done = true; return true } }
            }
            let once = Once()
            @Sendable func finish(ok: Bool, errMsg: String = "") {
                guard once.claim() else { return }
                let ms = max(1, Int(round(Date().timeIntervalSince(started) * 1000)))
                conn.cancel()
                let snap = capture.snap()
                cont.resume(returning: [
                    "source": "本机",
                    "host": target,
                    "port": port,
                    "ok": ok,
                    "authorized": ok ? snap.2 : false,
                    "authError": errMsg.isEmpty ? snap.3 : errMsg,
                    "subject": snap.1,
                    "issuer": "",
                    "san": "",
                    "validFrom": "",
                    "validTo": "",
                    "daysRemaining": NSNull(),
                    "protocol": "TLS",
                    "cipher": "",
                    "fingerprint256": snap.0,
                    "latencyMs": ms,
                    "timestamp": iso,
                ])
            }

            let timer = DispatchSource.makeTimerSource(queue: q)
            timer.schedule(deadline: .now() + max(1.0, Double(timeoutMs) / 1000.0))
            timer.setEventHandler { finish(ok: false, errMsg: "TLS 握手超时") }
            timer.resume()

            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    timer.cancel()
                    finish(ok: true)
                case .failed(let err), .waiting(let err):
                    timer.cancel()
                    finish(ok: false, errMsg: err.localizedDescription)
                default:
                    break
                }
            }
            conn.start(queue: q)
        }
    }
}
