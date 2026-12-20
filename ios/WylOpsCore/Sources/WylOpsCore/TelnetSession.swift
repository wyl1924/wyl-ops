import Foundation
import Network

public struct TelnetNegotiatedState: Codable, Equatable, Sendable {
    public let remoteEcho: Bool
    public let sgaAgreed: Bool
    public let nawsAgreed: Bool
    public let terminalType: String
}

/// Real RFC 854 / RFC 1073 Telnet client built on Apple Network.framework (works on both iOS and macOS).
public final class TelnetSession: @unchecked Sendable {
    private static let IAC: UInt8 = 255
    private static let DONT: UInt8 = 254
    private static let DO: UInt8 = 253
    private static let WONT: UInt8 = 252
    private static let WILL: UInt8 = 251
    private static let SB: UInt8 = 250
    private static let SE: UInt8 = 240

    private static let OPT_ECHO: UInt8 = 1
    private static let OPT_SGA: UInt8 = 3
    private static let OPT_TTYPE: UInt8 = 24
    private static let OPT_NAWS: UInt8 = 31

    private let connection: NWConnection
    private let queue = DispatchQueue(label: "cn.wyl.ops.telnet")
    private let lock = NSLock()
    private let terminalType: String
    private let enableNaws: Bool

    private var cols: UInt16 = 80
    private var rows: UInt16 = 24
    private var remoteEcho = false
    private var sgaAgreed = false
    private var nawsAgreed = false
    private var closed = false
    private var started = false
    private var onData: ((String) -> Void)?
    private var onExit: ((String) -> Void)?

    private enum ParseState { case text, iac, cmd(UInt8), sb, sbIac }
    private var parseState: ParseState = .text
    private var sbBuffer: [UInt8] = []

    private init(connection: NWConnection, terminalType: String, enableNaws: Bool) {
        self.connection = connection
        self.terminalType = terminalType
        self.enableNaws = enableNaws
    }

    public static func connect(
        host: String,
        port: Int,
        terminalType: String = "xterm-256color",
        enableNaws: Bool = true,
        timeoutSec: Double = 10.0
    ) async throws -> TelnetSession {
        let cleanHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanHost.isEmpty, port >= 1, port <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
            throw NSError(domain: "WylOps.Telnet", code: 1, userInfo: [NSLocalizedDescriptionKey: "请输入有效的 Telnet 主机与端口"])
        }
        let conn = NWConnection(host: NWEndpoint.Host(cleanHost), port: nwPort, using: .tcp)
        let q = DispatchQueue(label: "cn.wyl.ops.telnet.connect")

        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            final class Once: @unchecked Sendable {
                private let l = NSLock()
                private var done = false
                func claim() -> Bool { l.withLock { guard !done else { return false }; done = true; return true } }
            }
            let once = Once()
            @Sendable func finish(_ result: Result<Void, Error>) {
                guard once.claim() else { return }
                switch result {
                case .success: cont.resume()
                case .failure(let err):
                    conn.cancel()
                    cont.resume(throwing: err)
                }
            }

            let timer = DispatchSource.makeTimerSource(queue: q)
            timer.schedule(deadline: .now() + timeoutSec)
            timer.setEventHandler {
                finish(.failure(NSError(domain: "WylOps.Telnet", code: 2, userInfo: [
                    NSLocalizedDescriptionKey: "Telnet 连接超时（\(cleanHost):\(port)）",
                ])))
            }
            timer.resume()

            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    timer.cancel()
                    finish(.success(()))
                case .waiting(let err), .failed(let err):
                    timer.cancel()
                    let msg: String
                    if case .posix(let code) = err, code == .ECONNREFUSED {
                        msg = "Telnet 连接被拒绝（\(cleanHost):\(port)）"
                    } else {
                        msg = "Telnet 连接失败：\(err.localizedDescription)"
                    }
                    finish(.failure(NSError(domain: "WylOps.Telnet", code: 3, userInfo: [NSLocalizedDescriptionKey: msg])))
                default:
                    break
                }
            }
            conn.start(queue: q)
        }

        let session = TelnetSession(connection: conn, terminalType: terminalType, enableNaws: enableNaws)
        conn.stateUpdateHandler = { [weak session] state in
            if case .failed(let err) = state {
                session?.finish(reason: "Telnet 连接中断：\(err.localizedDescription)")
            } else if case .cancelled = state {
                session?.finish(reason: "连接已关闭")
            }
        }
        return session
    }

    public func negotiated() -> TelnetNegotiatedState {
        lock.withLock {
            TelnetNegotiatedState(
                remoteEcho: remoteEcho,
                sgaAgreed: sgaAgreed,
                nawsAgreed: nawsAgreed,
                terminalType: terminalType
            )
        }
    }

    public func start(cols: Int, rows: Int, onData: @escaping (String) -> Void, onExit: @escaping (String) -> Void) {
        let shouldStart: Bool = lock.withLock {
            self.cols = UInt16(max(20, min(500, cols)))
            self.rows = UInt16(max(10, min(200, rows)))
            self.onData = onData
            self.onExit = onExit
            guard !started, !closed else { return false }
            started = true
            return true
        }
        if shouldStart {
            pumpReceive()
        }
    }

    public func write(_ text: String) {
        let isClosed = lock.withLock { closed }
        guard !isClosed else { return }
        // Escape literal 0xFF as IAC IAC
        var bytes: [UInt8] = []
        for b in text.utf8 {
            bytes.append(b)
            if b == Self.IAC { bytes.append(Self.IAC) }
        }
        sendRaw(Data(bytes))
    }

    public func resize(cols: Int, rows: Int) {
        let shouldSendNaws: (Bool, UInt16, UInt16) = lock.withLock {
            self.cols = UInt16(max(20, min(500, cols)))
            self.rows = UInt16(max(10, min(200, rows)))
            return (nawsAgreed && !closed, self.cols, self.rows)
        }
        if shouldSendNaws.0 {
            sendNaws(cols: shouldSendNaws.1, rows: shouldSendNaws.2)
        }
    }

    public func close() {
        finish(reason: "已手动断开 Telnet 连接")
    }

    private func sendRaw(_ data: Data) {
        connection.send(content: data, completion: .contentProcessed { _ in })
    }

    private func sendCommand(_ verb: UInt8, _ opt: UInt8) {
        sendRaw(Data([Self.IAC, verb, opt]))
    }

    private func sendNaws(cols: UInt16, rows: UInt16) {
        var bytes: [UInt8] = [Self.IAC, Self.SB, Self.OPT_NAWS]
        for b in [UInt8(cols >> 8), UInt8(cols & 0xff), UInt8(rows >> 8), UInt8(rows & 0xff)] {
            bytes.append(b)
            if b == Self.IAC { bytes.append(Self.IAC) }
        }
        bytes.append(contentsOf: [Self.IAC, Self.SE])
        sendRaw(Data(bytes))
    }

    private func pumpReceive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            if let data, !data.isEmpty {
                self.processIncoming(data)
            }
            if isComplete {
                self.finish(reason: "对端已关闭 Telnet 连接")
                return
            }
            if let error {
                self.finish(reason: "Telnet 通道错误：\(error.localizedDescription)")
                return
            }
            let stillOpen = self.lock.withLock { !self.closed }
            if stillOpen {
                self.pumpReceive()
            }
        }
    }

    private func processIncoming(_ data: Data) {
        var plain: [UInt8] = []
        var replies: [Data] = []
        var sendNawsAfter = false
        var currentSize: (UInt16, UInt16) = (80, 24)

        lock.withLock {
            for b in data {
                switch parseState {
                case .text:
                    if b == Self.IAC { parseState = .iac }
                    else { plain.append(b) }
                case .iac:
                    switch b {
                    case Self.IAC:
                        plain.append(Self.IAC)
                        parseState = .text
                    case Self.WILL, Self.WONT, Self.DO, Self.DONT:
                        parseState = .cmd(b)
                    case Self.SB:
                        sbBuffer.removeAll(keepingCapacity: true)
                        parseState = .sb
                    default:
                        parseState = .text
                    }
                case .cmd(let verb):
                    parseState = .text
                    if verb == Self.WILL {
                        if b == Self.OPT_ECHO {
                            remoteEcho = true
                            replies.append(Data([Self.IAC, Self.DO, b]))
                        } else if b == Self.OPT_SGA {
                            sgaAgreed = true
                            replies.append(Data([Self.IAC, Self.DO, b]))
                        } else {
                            replies.append(Data([Self.IAC, Self.DONT, b]))
                        }
                    } else if verb == Self.WONT {
                        if b == Self.OPT_ECHO { remoteEcho = false }
                        replies.append(Data([Self.IAC, Self.DONT, b]))
                    } else if verb == Self.DO {
                        if b == Self.OPT_NAWS && enableNaws {
                            nawsAgreed = true
                            replies.append(Data([Self.IAC, Self.WILL, b]))
                            sendNawsAfter = true
                            currentSize = (cols, rows)
                        } else if b == Self.OPT_TTYPE || b == Self.OPT_SGA {
                            replies.append(Data([Self.IAC, Self.WILL, b]))
                        } else {
                            replies.append(Data([Self.IAC, Self.WONT, b]))
                        }
                    } else if verb == Self.DONT {
                        if b == Self.OPT_NAWS { nawsAgreed = false }
                        replies.append(Data([Self.IAC, Self.WONT, b]))
                    }
                case .sb:
                    if b == Self.IAC { parseState = .sbIac }
                    else if sbBuffer.count < 256 { sbBuffer.append(b) }
                case .sbIac:
                    if b == Self.SE {
                        if sbBuffer.count >= 2 && sbBuffer[0] == Self.OPT_TTYPE && sbBuffer[1] == 1 {
                            var resp: [UInt8] = [Self.IAC, Self.SB, Self.OPT_TTYPE, 0]
                            resp.append(contentsOf: terminalType.utf8)
                            resp.append(contentsOf: [Self.IAC, Self.SE])
                            replies.append(Data(resp))
                        }
                        sbBuffer.removeAll(keepingCapacity: true)
                        parseState = .text
                    } else if b == Self.IAC {
                        if sbBuffer.count < 256 { sbBuffer.append(Self.IAC) }
                        parseState = .sb
                    } else {
                        parseState = .text
                    }
                }
            }
        }

        for r in replies { sendRaw(r) }
        if sendNawsAfter { sendNaws(cols: currentSize.0, rows: currentSize.1) }
        if !plain.isEmpty {
            let text = String(decoding: plain, as: UTF8.self)
            let cb = lock.withLock { onData }
            cb?(text)
        }
    }

    private func finish(reason: String) {
        let exitCb: ((String) -> Void)? = lock.withLock {
            guard !closed else { return nil }
            closed = true
            let cb = onExit
            onExit = nil
            onData = nil
            return cb
        }
        connection.cancel()
        exitCb?(reason)
    }
}
