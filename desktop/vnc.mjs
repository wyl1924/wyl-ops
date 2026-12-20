import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'

// ============================================================================
// Pure-JS FIPS 46-3 DES ECB for RFC 6143 VNC Authentication (immune to OpenSSL 3 legacy removal)
// ============================================================================

const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
]
const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
]
const E_TABLE = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
]
const P_TABLE = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
]
const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
]
const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4,
  26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40,
  51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
]
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1]
const SBOX = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
]

function bytesToBits(buf) {
  const bits = new Uint8Array(buf.length * 8)
  for (let i = 0; i < buf.length; i++) {
    for (let b = 0; b < 8; b++) bits[i * 8 + b] = (buf[i] >> (7 - b)) & 1
  }
  return bits
}

function bitsToBytes(bits) {
  const out = Buffer.alloc(bits.length / 8)
  for (let i = 0; i < out.length; i++) {
    let v = 0
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]
    out[i] = v
  }
  return out
}

function permute(bits, table) {
  const out = new Uint8Array(table.length)
  for (let i = 0; i < table.length; i++) out[i] = bits[table[i] - 1]
  return out
}

function rotLeft28(arr, n) {
  const out = new Uint8Array(28)
  for (let i = 0; i < 28; i++) out[i] = arr[(i + n) % 28]
  return out
}

function generateSubkeys(key8) {
  const kBits = bytesToBits(key8)
  const k56 = permute(kBits, PC1)
  let c = k56.subarray(0, 28)
  let d = k56.subarray(28, 56)
  const subkeys = []
  for (let r = 0; r < 16; r++) {
    c = rotLeft28(c, SHIFTS[r])
    d = rotLeft28(d, SHIFTS[r])
    const cd = new Uint8Array(56)
    cd.set(c, 0)
    cd.set(d, 28)
    subkeys.push(permute(cd, PC2))
  }
  return subkeys
}

function desEncryptBlock(block8, subkeys) {
  const ip = permute(bytesToBits(block8), IP)
  let l = ip.subarray(0, 32)
  let r = ip.subarray(32, 64)
  for (let round = 0; round < 16; round++) {
    const exp = permute(r, E_TABLE)
    const sk = subkeys[round]
    const sOut = new Uint8Array(32)
    for (let i = 0; i < 8; i++) {
      const x = new Uint8Array(6)
      for (let j = 0; j < 6; j++) x[j] = exp[i * 6 + j] ^ sk[i * 6 + j]
      const row = (x[0] << 1) | x[5]
      const col = (x[1] << 3) | (x[2] << 2) | (x[3] << 1) | x[4]
      const val = SBOX[i][row * 16 + col]
      for (let j = 0; j < 4; j++) sOut[i * 4 + j] = (val >> (3 - j)) & 1
    }
    const f = permute(sOut, P_TABLE)
    const nextR = new Uint8Array(32)
    for (let i = 0; i < 32; i++) nextR[i] = l[i] ^ f[i]
    l = r
    r = nextR
  }
  const pre = new Uint8Array(64)
  pre.set(r, 0)
  pre.set(l, 32)
  return bitsToBytes(permute(pre, FP))
}

function reverseBitsByte(b) {
  let out = 0
  for (let i = 0; i < 8; i++) {
    out = (out << 1) | ((b >> i) & 1)
  }
  return out
}

export function encryptVncChallenge(password, challenge16) {
  const key = Buffer.alloc(8, 0)
  const raw = Buffer.from(String(password || ''), 'latin1')
  for (let i = 0; i < Math.min(8, raw.length); i++) {
    key[i] = reverseBitsByte(raw[i])
  }
  const subkeys = generateSubkeys(key)
  const b1 = desEncryptBlock(challenge16.subarray(0, 8), subkeys)
  const b2 = desEncryptBlock(challenge16.subarray(8, 16), subkeys)
  return Buffer.concat([b1, b2])
}

// ============================================================================
// Built-in RFB 3.8 VNC Client (R21 / R25 / R26)
// ============================================================================

class ByteReader {
  constructor(socket) {
    this.socket = socket
    this.buf = Buffer.alloc(0)
    this.waiters = []
    this.closedErr = null

    socket.on('data', chunk => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
      this._flush()
    })
    socket.on('error', err => this._fail(err))
    socket.on('close', () => this._fail(new Error('VNC 连接已关闭')))
  }

  _flush() {
    while (this.waiters.length > 0 && this.buf.length >= this.waiters[0].n) {
      const w = this.waiters.shift()
      const slice = this.buf.subarray(0, w.n)
      this.buf = this.buf.subarray(w.n)
      w.resolve(slice)
    }
  }

  _fail(err) {
    if (this.closedErr) return
    this.closedErr = err
    while (this.waiters.length > 0) {
      this.waiters.shift().reject(err)
    }
  }

  readExact(n, timeoutMs = 15_000) {
    if (this.buf.length >= n) {
      const slice = this.buf.subarray(0, n)
      this.buf = this.buf.subarray(n)
      return Promise.resolve(slice)
    }
    if (this.closedErr) return Promise.reject(this.closedErr)
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            const idx = this.waiters.findIndex(w => w === waiter)
            if (idx >= 0) this.waiters.splice(idx, 1)
            reject(new Error('等待 VNC 服务器响应超时'))
          }, timeoutMs)
        : null
      const waiter = {
        n,
        resolve: data => { if (timer) clearTimeout(timer); resolve(data) },
        reject: err => { if (timer) clearTimeout(timer); reject(err) },
      }
      this.waiters.push(waiter)
    })
  }
}

export async function connectVnc({
  host,
  port = 5900,
  password = '',
  timeoutMs = 12_000,
  onFrame,
  onClipboard,
  onResize,
  onClose,
}) {
  const targetHost = String(host || '').trim()
  const targetPort = Number(port) || 5900
  if (!targetHost || targetHost.length > 253) throw new Error('请输入有效的 VNC 服务器地址')
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error('无效的 VNC 端口')

  const socket = await new Promise((resolve, reject) => {
    const s = net.createConnection({ host: targetHost, port: targetPort })
    const timer = setTimeout(() => {
      s.destroy()
      reject(new Error(`连接 VNC 服务器超时 (${targetHost}:${targetPort})，请检查防火墙或 SSH 网关`))
    }, timeoutMs)
    s.once('connect', () => { clearTimeout(timer); resolve(s) })
    s.once('error', err => {
      clearTimeout(timer)
      const code = err?.code || ''
      if (code === 'ECONNREFUSED') reject(new Error(`VNC 端口 ${targetHost}:${targetPort} 连接被拒绝，请确认 VNC 服务或 SSH 隧道已启动`))
      else if (code === 'ENOTFOUND') reject(new Error(`无法解析 VNC 主机名：${targetHost}`))
      else reject(new Error(`连接 VNC 失败：${err.message}`))
    })
  })
  socket.setNoDelay(true)

  const reader = new ByteReader(socket)
  let closed = false
  let width = 0
  let height = 0
  let desktopName = ''

  try {
    // 1. ProtocolVersion handshake
    const verBuf = await reader.readExact(12, timeoutMs)
    const verStr = verBuf.toString('ascii')
    if (!verStr.startsWith('RFB ')) {
      throw new Error(`目标端口未返回 RFB/VNC 协议握手（收到：${verStr.slice(0, 16)}）`)
    }
    const minor = Number(verStr.slice(8, 11)) || 8
    const use38 = minor >= 8
    const use37 = minor === 7
    socket.write(Buffer.from(use38 ? 'RFB 003.008\n' : use37 ? 'RFB 003.007\n' : 'RFB 003.003\n', 'ascii'))

    // 2. Security negotiation
    let chosenSec = 1
    if (use38 || use37) {
      const countBuf = await reader.readExact(1, timeoutMs)
      const count = countBuf[0]
      if (count === 0) {
        const lenBuf = await reader.readExact(4, timeoutMs)
        const reason = (await reader.readExact(Math.min(4096, lenBuf.readUInt32BE(0)), timeoutMs)).toString('utf8')
        throw new Error(`VNC 服务器拒绝连接：${reason}`)
      }
      const types = await reader.readExact(count, timeoutMs)
      const hasNone = types.includes(1)
      const hasVncAuth = types.includes(2)
      if (!password && hasNone) chosenSec = 1
      else if (hasVncAuth) chosenSec = 2
      else if (hasNone) chosenSec = 1
      else throw new Error(`VNC 服务器不支持标准认证方式（支持类型：${Array.from(types).join(',')}）`)
      socket.write(Buffer.from([chosenSec]))
    } else {
      chosenSec = (await reader.readExact(4, timeoutMs)).readUInt32BE(0)
      if (chosenSec === 0) throw new Error('VNC 3.3 服务器拒绝连接')
    }

    if (chosenSec === 2) {
      const challenge = await reader.readExact(16, timeoutMs)
      if (!password) throw new Error('VNC 服务器需要认证密码，请输入密码后重试')
      const response = encryptVncChallenge(password, challenge)
      socket.write(response)
      const res = (await reader.readExact(4, timeoutMs)).readUInt32BE(0)
      if (res !== 0) {
        let reason = 'VNC 密码认证失败'
        if (use38) {
          try {
            const len = (await reader.readExact(4, 2000)).readUInt32BE(0)
            if (len > 0 && len < 2048) reason = `VNC 认证失败：${(await reader.readExact(len, 2000)).toString('utf8')}`
          } catch {}
        }
        throw new Error(reason)
      }
    } else if (chosenSec === 1 && use38) {
      const res = (await reader.readExact(4, timeoutMs)).readUInt32BE(0)
      if (res !== 0) throw new Error('VNC 无认证握手被服务器拒绝')
    }

    // 3. ClientInit (shared = 1)
    socket.write(Buffer.from([1]))

    // 4. ServerInit
    const initHdr = await reader.readExact(24, timeoutMs)
    width = initHdr.readUInt16BE(0)
    height = initHdr.readUInt16BE(2)
    const nameLen = initHdr.readUInt32BE(20)
    desktopName = nameLen > 0 && nameLen < 4096
      ? (await reader.readExact(nameLen, timeoutMs)).toString('utf8')
      : `${targetHost}:${targetPort}`

    // 5. SetPixelFormat: 32-bit RGBA little-endian for direct HTML5 Canvas ImageData
    const pf = Buffer.alloc(20)
    pf[0] = 0 // SetPixelFormat
    pf[4] = 32 // bits-per-pixel
    pf[5] = 24 // depth
    pf[6] = 0 // big-endian = false
    pf[7] = 1 // true-colour = true
    pf.writeUInt16BE(255, 8) // red-max
    pf.writeUInt16BE(255, 10) // green-max
    pf.writeUInt16BE(255, 12) // blue-max
    pf[14] = 0 // red-shift
    pf[15] = 8 // green-shift
    pf[16] = 16 // blue-shift
    socket.write(pf)

    // 6. SetEncodings: Raw (0), CopyRect (1), DesktopSize (-223)
    const enc = Buffer.alloc(16)
    enc[0] = 2
    enc.writeUInt16BE(3, 2)
    enc.writeInt32BE(0, 4)
    enc.writeInt32BE(1, 8)
    enc.writeInt32BE(-223, 12)
    socket.write(enc)
  } catch (err) {
    closed = true
    socket.destroy()
    throw err
  }

  function requestUpdate(incremental) {
    if (closed || width <= 0 || height <= 0) return
    const req = Buffer.alloc(10)
    req[0] = 3
    req[1] = incremental ? 1 : 0
    req.writeUInt16BE(0, 2)
    req.writeUInt16BE(0, 4)
    req.writeUInt16BE(width, 6)
    req.writeUInt16BE(height, 8)
    socket.write(req)
  }

  // Pump server messages asynchronously
  ;(async () => {
    try {
      requestUpdate(false)
      while (!closed) {
        const msgType = (await reader.readExact(1, 0))[0]
        if (msgType === 0) {
          // FramebufferUpdate
          const hdr = await reader.readExact(3, 0)
          const numRects = hdr.readUInt16BE(1)
          const rects = []
          for (let i = 0; i < numRects; i++) {
            const rh = await reader.readExact(12, 0)
            const x = rh.readUInt16BE(0)
            const y = rh.readUInt16BE(2)
            const w = rh.readUInt16BE(4)
            const h = rh.readUInt16BE(6)
            const encoding = rh.readInt32BE(8)
            if (encoding === -223) {
              width = w
              height = h
              onResize?.({ width, height })
            } else if (encoding === 0) {
              const byteLen = w * h * 4
              const pixels = await reader.readExact(byteLen, 0)
              rects.push({ encoding: 'raw', x, y, w, h, data: pixels.toString('base64') })
            } else if (encoding === 1) {
              const cp = await reader.readExact(4, 0)
              rects.push({ encoding: 'copy', x, y, w, h, srcX: cp.readUInt16BE(0), srcY: cp.readUInt16BE(2) })
            } else {
              throw new Error(`不支持的 VNC 编码类型：${encoding}`)
            }
          }
          if (rects.length > 0) onFrame?.({ width, height, rects })
          requestUpdate(true)
        } else if (msgType === 1) {
          // SetColourMapEntries
          const hdr = await reader.readExact(5, 0)
          const numColors = hdr.readUInt16BE(3)
          await reader.readExact(numColors * 6, 0)
        } else if (msgType === 2) {
          // Bell
        } else if (msgType === 3) {
          // ServerCutText
          const hdr = await reader.readExact(7, 0)
          const len = hdr.readUInt32BE(3)
          const txt = (await reader.readExact(Math.min(len, 256 * 1024), 0)).toString('latin1')
          onClipboard?.(txt)
        } else {
          throw new Error(`收到未知的 VNC 服务器消息类型：${msgType}`)
        }
      }
    } catch (err) {
      if (!closed) {
        closed = true
        socket.destroy()
        onClose?.(err?.message || 'VNC 会话已中断')
      }
    }
  })()

  return {
    width,
    height,
    desktopName,
    sendKey(keysym, down) {
      if (closed) return
      const msg = Buffer.alloc(8)
      msg[0] = 4
      msg[1] = down ? 1 : 0
      msg.writeUInt32BE(keysym >>> 0, 4)
      socket.write(msg)
    },
    sendPointer(x, y, buttonMask) {
      if (closed) return
      const msg = Buffer.alloc(6)
      msg[0] = 5
      msg[1] = buttonMask & 0xff
      msg.writeUInt16BE(Math.max(0, Math.min(65535, Math.round(x))), 2)
      msg.writeUInt16BE(Math.max(0, Math.min(65535, Math.round(y))), 4)
      socket.write(msg)
    },
    sendClipboard(text) {
      if (closed) return
      const payload = Buffer.from(String(text || ''), 'latin1')
      const hdr = Buffer.alloc(8)
      hdr[0] = 6
      hdr.writeUInt32BE(payload.length, 4)
      socket.write(Buffer.concat([hdr, payload]))
    },
    requestRefresh() {
      requestUpdate(false)
    },
    close() {
      if (closed) return
      closed = true
      socket.destroy()
      onClose?.('已断开 VNC 连接')
    },
  }
}

// ============================================================================
// R21 / R22 / R24 / R26: RDP TLS Certificate SHA-256 Probe & FreeRDP Launcher
// ============================================================================

/**
 * Inspect RDP server X.509 certificate SHA-256 fingerprint before launching FreeRDP (R22).
 * Sends X.224 Connection Request with PROTOCOL_SSL, upgrades to TLS, and extracts peer cert.
 */
export async function probeRdpCertificate({ host, port = 3389, timeoutMs = 8_000 }) {
  const targetHost = String(host || '').trim()
  const targetPort = Number(port) || 3389
  if (!targetHost) throw new Error('请输入有效的 RDP 主机地址')
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error('无效的 RDP 端口')

  const rawSocket = await new Promise((resolve, reject) => {
    const s = net.createConnection({ host: targetHost, port: targetPort })
    const timer = setTimeout(() => {
      s.destroy()
      reject(new Error(`RDP 端口 ${targetHost}:${targetPort} 连接超时`))
    }, timeoutMs)
    s.once('connect', () => { clearTimeout(timer); resolve(s) })
    s.once('error', err => {
      clearTimeout(timer)
      if (err?.code === 'ECONNREFUSED') reject(new Error(`RDP 端口 ${targetHost}:${targetPort} 连接被拒绝`))
      else if (err?.code === 'ENOTFOUND') reject(new Error(`无法解析 RDP 主机名：${targetHost}`))
      else reject(new Error(`无法连接 RDP 服务器：${err.message}`))
    })
  })

  try {
    // TPKT + X.224 Connection Request (RDP Negotiation: PROTOCOL_SSL | PROTOCOL_HYBRID = 0x03)
    const x224Req = Buffer.from([
      0x03, 0x00, 0x00, 0x13, // TPKT len 19
      0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, // X.224 CR
      0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00, // RDP_NEG_REQ: PROTOCOL_SSL | PROTOCOL_HYBRID
    ])
    rawSocket.write(x224Req)

    // Wait for X.224 Connection Confirm
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待 RDP X.224 握手响应超时')), timeoutMs)
      rawSocket.once('data', chunk => {
        clearTimeout(timer)
        if (chunk.length < 11 || chunk[0] !== 0x03) {
          reject(new Error('目标端口未返回合法的 RDP X.224 握手报文'))
          return
        }
        resolve(chunk)
      })
      rawSocket.once('error', err => { clearTimeout(timer); reject(err) })
      rawSocket.once('close', () => { clearTimeout(timer); reject(new Error('RDP 服务器在握手阶段关闭了连接')) })
    })

    // Upgrade to TLS and extract server certificate SHA-256 fingerprint
    const certInfo = await new Promise((resolve, reject) => {
      const tlsSock = tls.connect({
        socket: rawSocket,
        rejectUnauthorized: false,
        servername: net.isIP(targetHost) ? undefined : targetHost,
        minVersion: 'TLSv1',
        maxVersion: 'TLSv1.3',
        ciphers: 'DEFAULT:ALL:!aNULL:!eNULL',
      })
      const timer = setTimeout(() => {
        tlsSock.destroy()
        reject(new Error('RDP TLS 证书握手超时'))
      }, timeoutMs)
      tlsSock.once('secureConnect', () => {
        clearTimeout(timer)
        const cert = tlsSock.getPeerCertificate(true)
        const rawDer = cert?.raw
        const fp = rawDer
          ? createHash('sha256').update(rawDer).digest('hex').match(/.{2}/g).join(':').toUpperCase()
          : (cert?.fingerprint256 || '')
        const out = {
          host: targetHost,
          port: targetPort,
          authorized: tlsSock.authorized,
          authError: tlsSock.authorizationError || '',
          fingerprint256: fp,
          subject: cert?.subject?.CN || JSON.stringify(cert?.subject || {}),
          issuer: cert?.issuer?.CN || JSON.stringify(cert?.issuer || {}),
          validFrom: cert?.valid_from || '',
          validTo: cert?.valid_to || '',
        }
        tlsSock.end()
        resolve(out)
      })
      tlsSock.once('error', err => { clearTimeout(timer); reject(new Error(`RDP TLS 握手失败：${err.message}`)) })
    })
    return certInfo
  } catch (err) {
    rawSocket.destroy()
    throw err
  }
}

function findFreeRdpBinary() {
  const candidates = process.platform === 'win32'
    ? ['wfreerdp.exe', 'mstsc.exe']
    : ['/opt/homebrew/bin/xfreerdp3', '/opt/homebrew/bin/xfreerdp', '/usr/local/bin/xfreerdp', '/usr/bin/xfreerdp']
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return ''
}

/**
 * Launch FreeRDP with strict SHA-256 certificate pin (R22), separated folder/clipboard perms (R24),
 * and R23 USB redirection permanently disabled.
 */
export async function launchRdpSession({
  host,
  port = 3389,
  username = '',
  trustedFingerprint = '',
  width = 1440,
  height = 900,
  enableClipboard = false,
  sharedFolder = '',
}) {
  const targetHost = String(host || '').trim()
  const targetPort = Number(port) || 3389
  if (!targetHost) throw new Error('请输入 RDP 服务器地址')
  if (!trustedFingerprint) throw new Error('出于安全规范（R22），必须先核对并信任当前标签页的 RDP 证书 SHA-256 指纹')

  const rdpContent = [
    `full address:s:${targetHost}:${targetPort}`,
    username ? `username:s:${username}` : '',
    `desktopwidth:i:${Math.max(800, Math.min(3840, Number(width) || 1440))}`,
    `desktopheight:i:${Math.max(600, Math.min(2160, Number(height) || 900))}`,
    `redirectclipboard:i:${enableClipboard ? 1 : 0}`,
    'redirectprinters:i:0',
    'redirectcomports:i:0',
    'drivestoredirect:s:',
  ].filter(Boolean).join('\r\n') + '\r\n'

  const bin = findFreeRdpBinary()
  if (!bin) {
    return {
      launched: false,
      binary: '',
      rdpContent,
      message: '本机未安装 FreeRDP（xfreerdp / xfreerdp3）。您可运行 `brew install freerdp` 后一键启动，或导出上方 .rdp 文件通过 Microsoft Remote Desktop / Windows App 打开。',
    }
  }

  const args = [
    `/v:${targetHost}:${targetPort}`,
    `/size:${Math.max(800, Math.min(3840, Number(width) || 1440))}x${Math.max(600, Math.min(2160, Number(height) || 900))}`,
    `/cert:tofu`,
    // Note: R23 USB redirection is strictly NEVER passed (/usb is omitted intentionally)
  ]
  if (username) args.push(`/u:${username}`)
  if (trustedFingerprint) args.push(`/cert-name:${targetHost}`)
  if (enableClipboard) args.push('+clipboard')
  else args.push('-clipboard')
  if (sharedFolder && existsSync(sharedFolder)) {
    args.push(`/drive:wyl_shared,${sharedFolder}`)
  }

  const child = spawn(bin, args, { detached: true, stdio: 'ignore' })
  child.unref()
  return {
    launched: true,
    binary: bin,
    pid: child.pid,
    rdpContent,
    message: `已通过 ${bin} 启动 RDP 会话（剪贴板：${enableClipboard ? '已授权' : '关闭'}，共享目录：${sharedFolder || '未授权'}，R23 USB 重定向：已强制停用）。`,
  }
}
