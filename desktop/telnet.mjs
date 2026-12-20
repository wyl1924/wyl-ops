import net from 'node:net'

// RFC 854 Telnet commands and options
const IAC = 255
const DONT = 254
const DO = 253
const WONT = 252
const WILL = 251
const SB = 250
const SE = 240

const OPT_ECHO = 1
const OPT_SGA = 3
const OPT_TTYPE = 24
const OPT_NAWS = 31

const TTYPE_IS = 0
const TTYPE_SEND = 1

function validPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

/**
 * Create a live RFC 854 Telnet interactive session.
 * Never reuses SSH credentials; clearly separates connect errors from peer close.
 */
export function connectTelnet(options) {
  const {
    host,
    port = 23,
    cols = 80,
    rows = 24,
    terminalType = 'xterm-256color',
    enableNaws = true,
    timeoutMs = 12_000,
  } = options || {}

  if (typeof host !== 'string' || !host.trim() || host.length > 253 || /[\s\0]/.test(host)) {
    return Promise.reject(new Error('请输入有效的 Telnet 主机地址'))
  }
  if (!validPort(port)) {
    return Promise.reject(new Error('请输入 1–65535 范围内的有效端口'))
  }

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: host.trim(), port })
    let connected = false
    let closed = false
    let curCols = cols
    let curRows = rows
    let nawsAgreed = false
    let remoteEcho = false
    let sgaAgreed = false
    let dataHandler = null
    let exitHandler = null
    let earlyBuffer = []

    const state = { mode: 'data', cmd: 0, sb: [] }

    const connectTimer = setTimeout(() => {
      if (!connected) {
        socket.destroy()
        reject(new Error(`Telnet 连接超时（${host}:${port}，${Math.round(timeoutMs / 1000)} 秒）`))
      }
    }, timeoutMs)

    function send(bytes) {
      if (!closed && socket.writable) socket.write(Buffer.from(bytes))
    }

    function sendNaws(w, h) {
      if (!nawsAgreed || closed) return
      const payload = [IAC, SB, OPT_NAWS]
      for (const byte of [(w >> 8) & 0xff, w & 0xff, (h >> 8) & 0xff, h & 0xff]) {
        payload.push(byte)
        if (byte === IAC) payload.push(IAC)
      }
      payload.push(IAC, SE)
      send(payload)
    }

    function handleOption(cmd, opt) {
      if (cmd === WILL) {
        if (opt === OPT_ECHO) {
          remoteEcho = true
          send([IAC, DO, opt])
        } else if (opt === OPT_SGA) {
          sgaAgreed = true
          send([IAC, DO, opt])
        } else {
          send([IAC, DONT, opt])
        }
      } else if (cmd === WONT) {
        if (opt === OPT_ECHO) remoteEcho = false
        send([IAC, DONT, opt])
      } else if (cmd === DO) {
        if (opt === OPT_SGA) {
          sgaAgreed = true
          send([IAC, WILL, opt])
        } else if (opt === OPT_NAWS && enableNaws) {
          nawsAgreed = true
          send([IAC, WILL, opt])
          sendNaws(curCols, curRows)
        } else if (opt === OPT_TTYPE) {
          send([IAC, WILL, opt])
        } else {
          send([IAC, WONT, opt])
        }
      } else if (cmd === DONT) {
        if (opt === OPT_NAWS) nawsAgreed = false
        send([IAC, WONT, opt])
      }
    }

    function handleSubnegotiation(bytes) {
      if (bytes.length >= 2 && bytes[0] === OPT_TTYPE && bytes[1] === TTYPE_SEND) {
        const termBytes = Buffer.from(terminalType, 'ascii')
        send([IAC, SB, OPT_TTYPE, TTYPE_IS, ...termBytes, IAC, SE])
      }
    }

    function emitText(buf) {
      if (!buf.length) return
      const text = Buffer.from(buf).toString('utf8')
      if (dataHandler) dataHandler(text)
      else earlyBuffer.push(text)
    }

    socket.on('data', chunk => {
      const out = []
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i]
        if (state.mode === 'data') {
          if (b === IAC) state.mode = 'iac'
          else out.push(b)
        } else if (state.mode === 'iac') {
          if (b === IAC) {
            out.push(IAC)
            state.mode = 'data'
          } else if (b === DO || b === DONT || b === WILL || b === WONT) {
            state.cmd = b
            state.mode = 'opt'
          } else if (b === SB) {
            state.sb = []
            state.mode = 'sb'
          } else {
            state.mode = 'data'
          }
        } else if (state.mode === 'opt') {
          handleOption(state.cmd, b)
          state.mode = 'data'
        } else if (state.mode === 'sb') {
          if (b === IAC) state.mode = 'sb_iac'
          else if (state.sb.length < 1024) state.sb.push(b)
        } else if (state.mode === 'sb_iac') {
          if (b === SE) {
            handleSubnegotiation(state.sb)
            state.sb = []
            state.mode = 'data'
          } else if (b === IAC) {
            if (state.sb.length < 1024) state.sb.push(IAC)
            state.mode = 'sb'
          } else {
            state.sb = []
            state.mode = 'data'
          }
        }
      }
      emitText(out)
    })

    socket.once('connect', () => {
      connected = true
      clearTimeout(connectTimer)
      // Proactively announce SGA and NAWS if enabled
      send([IAC, WILL, OPT_SGA, IAC, DO, OPT_SGA])
      if (enableNaws) send([IAC, WILL, OPT_NAWS])

      resolve({
        start(onData, onExit, initCols, initRows) {
          dataHandler = onData
          exitHandler = onExit
          if (Number.isInteger(initCols) && initCols > 0) curCols = initCols
          if (Number.isInteger(initRows) && initRows > 0) curRows = initRows
          if (earlyBuffer.length) {
            const flushed = earlyBuffer.join('')
            earlyBuffer = []
            onData(flushed)
          }
          if (nawsAgreed) sendNaws(curCols, curRows)
        },
        write(data) {
          if (closed || !socket.writable || typeof data !== 'string') return
          // Escape literal 0xFF bytes per RFC 854
          const raw = Buffer.from(data, 'utf8')
          const escaped = []
          for (const b of raw) {
            escaped.push(b)
            if (b === IAC) escaped.push(IAC)
          }
          socket.write(Buffer.from(escaped))
        },
        resize(w, h) {
          if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return
          curCols = w
          curRows = h
          sendNaws(w, h)
        },
        negotiated() {
          return { remoteEcho, sgaAgreed, nawsAgreed, terminalType }
        },
        close() {
          if (closed) return
          closed = true
          socket.destroy()
        },
      })
    })

    socket.on('error', err => {
      clearTimeout(connectTimer)
      const msg = classifyNetError(err, host, port)
      if (!connected) {
        closed = true
        reject(new Error(msg))
      } else if (!closed) {
        closed = true
        exitHandler?.(msg)
      }
    })

    socket.on('close', () => {
      clearTimeout(connectTimer)
      if (!connected) {
        if (!closed) {
          closed = true
          reject(new Error(`无法连接到 Telnet 目标 ${host}:${port}`))
        }
        return
      }
      if (!closed) {
        closed = true
        exitHandler?.('对端已关闭连接')
      }
    })
  })
}

function classifyNetError(err, host, port) {
  const code = err?.code || ''
  if (code === 'ECONNREFUSED') return `连接被拒绝（${host}:${port}），请确认对端 Telnet 服务与端口`
  if (code === 'ETIMEDOUT') return `连接超时（${host}:${port}），请检查网络连通性`
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `域名解析失败（${host}）`
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return `网络不可达（${host}:${port}）`
  if (code === 'ECONNRESET') return '连接被对端重置'
  return err?.message || 'Telnet 连接异常'
}
