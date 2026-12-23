import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

// ============================================================================
// RDCleanPath ASN.1 DER Codec (VERSION_1 = 3390)
// Compatible with IronRDP (ironrdp-wasm / ironrdp-rdcleanpath)
// ============================================================================

export const RDCLEANPATH_VERSION = 3390

const TAG_SEQUENCE = 0x30
const TAG_INTEGER = 0x02
const TAG_OCTET_STRING = 0x04
const TAG_UTF8STRING = 0x0c
const TAG_CTX = n => 0xa0 + n

function derEncodeLength(length) {
  if (length < 0x80) return Buffer.from([length])
  const bytes = []
  let temp = length
  while (temp > 0) {
    bytes.unshift(temp & 0xff)
    temp >>>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function derWrap(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derEncodeLength(content.length), content])
}

function derEncodeInteger(value) {
  if (value === 0) return derWrap(TAG_INTEGER, Buffer.from([0]))
  const bytes = []
  let temp = value >>> 0
  while (temp > 0) {
    bytes.unshift(temp & 0xff)
    temp >>>= 8
  }
  if (bytes[0] & 0x80) bytes.unshift(0)
  return derWrap(TAG_INTEGER, Buffer.from(bytes))
}

function derEncodeUtf8String(str) {
  return derWrap(TAG_UTF8STRING, Buffer.from(String(str), 'utf8'))
}

function derEncodeOctetString(buf) {
  return derWrap(TAG_OCTET_STRING, Buffer.isBuffer(buf) ? buf : Buffer.from(buf))
}

function derWrapContext(tagNum, content) {
  return derWrap(TAG_CTX(tagNum), content)
}

function derDecodeLength(buf, offset) {
  if (offset >= buf.length) throw new Error('ASN.1 DER 长度越界')
  const first = buf[offset]
  if (first < 0x80) return { length: first, bytesRead: 1 }
  const numBytes = first & 0x7f
  if (numBytes === 0 || numBytes > 4 || offset + 1 + numBytes > buf.length) {
    throw new Error('无效的 ASN.1 DER 长度编码')
  }
  let length = 0
  for (let i = 0; i < numBytes; i++) {
    length = (length << 8) | buf[offset + 1 + i]
  }
  return { length, bytesRead: 1 + numBytes }
}

function derDecodeTLV(buf, offset) {
  if (offset >= buf.length) throw new Error('ASN.1 DER TLV 越界')
  const tag = buf[offset]
  const { length, bytesRead } = derDecodeLength(buf, offset + 1)
  const headerLen = 1 + bytesRead
  if (offset + headerLen + length > buf.length) {
    throw new Error('ASN.1 DER 数据截断')
  }
  const value = buf.subarray(offset + headerLen, offset + headerLen + length)
  return { tag, value, totalLength: headerLen + length }
}

function derDecodeInteger(buf) {
  let val = 0
  for (let i = 0; i < buf.length; i++) {
    val = val * 256 + buf[i]
  }
  return val
}

function derDecodeChildren(buf) {
  const children = []
  let offset = 0
  while (offset < buf.length) {
    const tlv = derDecodeTLV(buf, offset)
    children.push(tlv)
    offset += tlv.totalLength
  }
  return children
}

export function parseRDCleanPathRequest(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  const outer = derDecodeTLV(buf, 0)
  if (outer.tag !== TAG_SEQUENCE) {
    throw new Error(`期望 ASN.1 SEQUENCE (0x30)，实际收到 0x${outer.tag.toString(16)}`)
  }
  let version = null
  let destination = null
  let proxyAuth = null
  let preconnectionBlob = null
  let x224ConnectionRequest = null

  for (const child of derDecodeChildren(outer.value)) {
    const ctxTag = child.tag & 0x1f
    switch (ctxTag) {
      case 0: {
        const intTlv = derDecodeTLV(child.value, 0)
        version = derDecodeInteger(intTlv.value)
        break
      }
      case 2: {
        const strTlv = derDecodeTLV(child.value, 0)
        destination = strTlv.value.toString('utf8')
        break
      }
      case 3: {
        const strTlv = derDecodeTLV(child.value, 0)
        proxyAuth = strTlv.value.toString('utf8')
        break
      }
      case 5: {
        const strTlv = derDecodeTLV(child.value, 0)
        preconnectionBlob = strTlv.value.toString('utf8')
        break
      }
      case 6: {
        const octTlv = derDecodeTLV(child.value, 0)
        x224ConnectionRequest = Buffer.from(octTlv.value)
        break
      }
    }
  }

  if (version !== RDCLEANPATH_VERSION) {
    throw new Error(`不支持的 RDCleanPath 协议版本：${version}（期望 ${RDCLEANPATH_VERSION}）`)
  }
  if (!destination) throw new Error('RDCleanPath 请求缺少目标地址 destination')
  if (!x224ConnectionRequest) throw new Error('RDCleanPath 请求缺少 x224_connection_pdu')
  return { version, destination, proxyAuth, preconnectionBlob, x224ConnectionRequest }
}

export function buildRDCleanPathResponse(serverAddr, x224Response, certChain) {
  const parts = []
  parts.push(derWrapContext(0, derEncodeInteger(RDCLEANPATH_VERSION)))
  parts.push(derWrapContext(6, derEncodeOctetString(x224Response)))
  const certOctets = certChain.map(cert => derEncodeOctetString(cert))
  const certSeq = derWrap(TAG_SEQUENCE, Buffer.concat(certOctets))
  parts.push(derWrapContext(7, certSeq))
  parts.push(derWrapContext(9, derEncodeUtf8String(serverAddr)))
  return derWrap(TAG_SEQUENCE, Buffer.concat(parts))
}

export function buildRDCleanPathError(errorCode, { httpStatusCode, wsaLastError, tlsAlertCode } = {}) {
  const errParts = [derWrapContext(0, derEncodeInteger(errorCode || 1))]
  if (httpStatusCode != null) errParts.push(derWrapContext(1, derEncodeInteger(httpStatusCode)))
  if (wsaLastError != null) errParts.push(derWrapContext(2, derEncodeInteger(wsaLastError)))
  if (tlsAlertCode != null) errParts.push(derWrapContext(3, derEncodeInteger(tlsAlertCode)))
  const errSeq = derWrap(TAG_SEQUENCE, Buffer.concat(errParts))
  const parts = [
    derWrapContext(0, derEncodeInteger(RDCLEANPATH_VERSION)),
    derWrapContext(1, errSeq),
  ]
  return derWrap(TAG_SEQUENCE, Buffer.concat(parts))
}

export function normalizeFingerprint(fp) {
  return String(fp || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase()
}

export function formatFingerprint(rawDer) {
  return createHash('sha256')
    .update(rawDer)
    .digest('hex')
    .match(/.{2}/g)
    .join(':')
    .toUpperCase()
}

function extractCertChain(peerCert) {
  const certs = []
  if (!peerCert || !peerCert.raw) return certs
  const seen = new Set()
  let current = peerCert
  while (current && current.raw) {
    const key = current.fingerprint256 || current.raw.toString('hex')
    if (seen.has(key)) break
    seen.add(key)
    certs.push(Buffer.from(current.raw))
    if (current.issuerCertificate && current.issuerCertificate !== current) {
      current = current.issuerCertificate
    } else {
      break
    }
  }
  return certs
}

function formatServerAddr(remoteAddress, fallbackHost, port) {
  let addr = String(remoteAddress || fallbackHost || '127.0.0.1').trim()
  if (addr.startsWith('::ffff:')) addr = addr.slice(7)
  if (addr.includes(':') && !addr.startsWith('[')) return `[${addr}]:${port}`
  return `${addr}:${port}`
}

const RDP_NEG_FAILURE_REASONS = {
  0x01: '服务器要求使用 TLS 安全层（SSL_REQUIRED_BY_SERVER）',
  0x02: '服务器禁止使用 TLS 安全层（SSL_NOT_ALLOWED_BY_SERVER）',
  0x03: '服务器未配置有效证书（SSL_CERT_NOT_ON_SERVER）',
  0x04: '安全协议协商标志不一致（INCONSISTENT_FLAGS）',
  0x05: '服务器强制要求网络级别身份验证 NLA/CredSSP（HYBRID_REQUIRED_BY_SERVER）',
  0x06: '服务器要求启用带用户认证的 SSL（SSL_WITH_USER_AUTH_REQUIRED_BY_SERVER）',
}

function parseX224Negotiation(packet) {
  if (packet.length < 11 || packet[0] !== 0x03) {
    throw new Error('目标端口未返回合法的 RDP TPKT/X.224 握手报文')
  }
  if (packet[5] !== 0xd0) {
    throw new Error(`RDP X.224 响应类型异常（0x${packet[5].toString(16)}）`)
  }
  if (packet.length >= 19) {
    const negType = packet[11]
    if (negType === 0x03) {
      const code = packet.readUInt32LE(15)
      const reason = RDP_NEG_FAILURE_REASONS[code] || `RDP 协商失败（错误码 0x${code.toString(16)}）`
      const err = new Error(reason)
      err.rdpNegFailureCode = code
      throw err
    }
    if (negType === 0x02) {
      return { selectedProtocol: packet.readUInt32LE(15) }
    }
  }
  return { selectedProtocol: 0 }
}

// RDCleanPath carries network failures as Winsock codes. Protocol errors and
// certificate failures must not look like a retryable network interruption.
const WSA_CODES = {
  ENETDOWN: 10050, ENETUNREACH: 10051, ENETRESET: 10052,
  ECONNABORTED: 10053, ECONNRESET: 10054, EPIPE: 10054,
  ETIMEDOUT: 10060, ECONNREFUSED: 10061, EHOSTDOWN: 10064, EHOSTUNREACH: 10065,
  ENOTFOUND: 11001, EAI_AGAIN: 11002,
}

function socketError(code, message, cause) {
  const err = new Error(message, { cause })
  err.code = code
  if (WSA_CODES[code]) err.wsaCode = WSA_CODES[code]
  return err
}

/**
 * Read a complete TPKT frame (4-byte header + payload) over raw TCP before TLS upgrade.
 */
function readTpktFrame(socket, timeoutMs = 12_000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const cleanup = () => {
      clearTimeout(timer)
      socket.removeListener('data', onData)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(socketError('ETIMEDOUT', '等待 RDP 服务器 X.224 握手响应超时'))
    }, timeoutMs)

    const onError = err => {
      cleanup()
      reject(socketError(err.code, err.message, err))
    }
    const onClose = () => {
      cleanup()
      reject(socketError('ECONNRESET', 'RDP 服务器在 X.224 握手阶段关闭了连接（ECONNRESET）'))
    }
    const onData = chunk => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      if (buf.length < 4) return
      if (buf[0] !== 0x03) {
        cleanup()
        reject(new Error('目标端口未返回合法的 RDP TPKT 报文头，请确认端口为 RDP 服务'))
        return
      }
      const expectedLen = buf.readUInt16BE(2)
      if (expectedLen < 7 || expectedLen > 4096) {
        cleanup()
        reject(new Error(`非法的 RDP TPKT 报文长度：${expectedLen}`))
        return
      }
      if (buf.length >= expectedLen) {
        cleanup()
        const packet = Buffer.from(buf.subarray(0, expectedLen))
        const rest = buf.length > expectedLen ? Buffer.from(buf.subarray(expectedLen)) : null
        resolve({ packet, rest })
      }
    }

    socket.on('data', onData)
    socket.once('error', onError)
    socket.once('close', onClose)
  })
}

function connectTcp(host, port, timeoutMs = 12_000) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host, port })
    const timer = setTimeout(() => {
      s.destroy()
      reject(socketError('ETIMEDOUT', `RDP 端口 ${host}:${port} 连接超时（${Math.round(timeoutMs / 1000)}s），请检查目标是否开启远程桌面、防火墙或 SSH 跳板机`))
    }, timeoutMs)
    s.once('connect', () => {
      clearTimeout(timer)
      s.setNoDelay(true)
      s.setKeepAlive(true, 60_000)
      resolve(s)
    })
    s.once('error', err => {
      clearTimeout(timer)
      const code = err?.code || ''
      let message
      if (code === 'ECONNREFUSED') {
        message = `RDP 端口 ${host}:${port} 连接被拒绝，请确认目标 Windows 已开启远程桌面或 SSH 隧道正常`
      } else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        message = `无法解析 RDP 主机名：${host}（${code}）`
      } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
        message = `无法路由至 RDP 服务器 ${host}:${port}（${code}）`
      } else {
        message = `无法连接 RDP 服务器：${err.message}`
      }
      reject(socketError(code, message, err))
    })
  })
}

/**
 * Build TLS client options compatible with BOTH modern Windows 10/11/Server 2019–2025 (TLS 1.2/1.3)
 * and legacy Windows 7 / Server 2008 R2 / Server 2012 RDP servers (TLS 1.0/1.1).
 * Works across Electron's BoringSSL and standard Node.js OpenSSL 3.
 */
let cachedRdpCiphers = null
function getRdpTlsCiphers() {
  if (cachedRdpCiphers) return cachedRdpCiphers
  try {
    tls.createSecureContext({ minVersion: 'TLSv1', maxVersion: 'TLSv1.3', ciphers: 'DEFAULT:ALL:!aNULL:!eNULL:@SECLEVEL=0' })
    cachedRdpCiphers = 'DEFAULT:ALL:!aNULL:!eNULL:@SECLEVEL=0'
  } catch {
    // BoringSSL (Electron) rejects OpenSSL @SECLEVEL syntax; DEFAULT:ALL:!aNULL:!eNULL supports TLS 1.0–1.3 directly.
    cachedRdpCiphers = 'DEFAULT:ALL:!aNULL:!eNULL'
  }
  return cachedRdpCiphers
}

const KEY_USAGE_ERROR = 'ERR_SSL_KEY_USAGE_BIT_INCORRECT'
const RDP_KEY_USAGE_ERROR_CODE = 0x4001 // RDCleanPath implementation-specific code
const RDP_RSA_CONFIRMATION_REQUIRED = 0x4002
const ECDHE_RETRY = {
  minVersion: 'TLSv1.2', maxVersion: 'TLSv1.3',
  ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384',
}
const RSA_RETRY = {
  minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
  ciphers: 'AES256-GCM-SHA384:AES128-GCM-SHA256',
}

function tlsHandshakeError(socket, cause) {
  if (WSA_CODES[cause.code]) {
    return socketError(cause.code, `RDP TLS 握手时连接中断（${cause.code}）：${cause.message}`, cause)
  }
  if (cause.code !== KEY_USAGE_ERROR) {
    const err = new Error(`RDP TLS 握手失败：${cause.message}`, { cause })
    err.tlsAlertCode = 40
    return err
  }

  // BoringSSL exposes these synchronously in the error event, before the TLS
  // handle is released. Missing details must never trigger a speculative retry.
  let cipher = ''
  let fingerprint = ''
  try {
    cipher = socket.getCipher()?.standardName || ''
    const raw = socket.getPeerCertificate()?.raw
    if (raw) fingerprint = formatFingerprint(raw)
  } catch { /* handle already closed */ }
  const usage = cipher.startsWith('TLS_RSA_WITH_') ? '密钥加密（keyEncipherment）'
    : cipher ? '数字签名（digitalSignature）' : '所需密钥用途（Key Usage）'
  const err = new Error(`RDP TLS 握手失败：KEY_USAGE_BIT_INCORRECT，远程桌面证书不允许 ${cipher || '当前 TLS 套件'} 的${usage}。请检查服务器 RDP 侦听器绑定的证书。`, { cause })
  err.code = KEY_USAGE_ERROR
  err.tlsAlertCode = 40
  err.cipher = cipher
  err.fingerprint = fingerprint
  return err
}

function upgradeRdpTls(socket, host, timeoutMs, retryOptions) {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket,
      // RDP commonly uses self-signed certificates. The session checks the
      // user-confirmed leaf fingerprint before handing the stream to IronRDP.
      rejectUnauthorized: false,
      servername: net.isIP(host) ? undefined : host,
      minVersion: retryOptions?.minVersion ?? 'TLSv1',
      maxVersion: retryOptions?.maxVersion ?? 'TLSv1.3',
      ciphers: retryOptions?.ciphers ?? getRdpTlsCiphers(),
    })
    const timer = setTimeout(() => {
      tlsSocket.destroy()
      reject(socketError('ETIMEDOUT', 'RDP TLS 握手超时'))
    }, timeoutMs)
    const onClose = () => {
      clearTimeout(timer)
      reject(socketError('ECONNRESET', 'RDP 服务器在 TLS 握手阶段关闭了连接（ECONNRESET）'))
    }
    tlsSocket.once('close', onClose)
    tlsSocket.once('secureConnect', () => {
      clearTimeout(timer)
      tlsSocket.removeListener('close', onClose)
      resolve(tlsSocket)
    })
    tlsSocket.once('error', cause => {
      clearTimeout(timer)
      reject(tlsHandshakeError(tlsSocket, cause))
    })
  })
}

function checkFingerprint(expected, actual) {
  if (expected && normalizeFingerprint(expected) !== normalizeFingerprint(actual)) {
    const err = new Error('RDP 服务器证书 SHA-256 指纹已变更，已中止连接，请重新核对服务器证书')
    err.tlsAlertCode = 42
    throw err
  }
}

async function connectRdpOnce({ host, port, timeoutMs, x224Request, trustedFingerprint, allowRsaRetry }, retry) {
  const tcpSocket = await connectTcp(host, port, timeoutMs)
  let tlsSocket
  let selectedProtocol
  try {
    const serverAddr = formatServerAddr(tcpSocket.remoteAddress, host, port)
    const waitFrame = readTpktFrame(tcpSocket, timeoutMs)
    tcpSocket.write(x224Request)
    const { packet: x224Response } = await waitFrame
    selectedProtocol = parseX224Negotiation(x224Response).selectedProtocol
    if (!selectedProtocol || (retry && selectedProtocol !== retry.selectedProtocol)) {
      const err = new Error(retry ? 'RDP 重试时服务器选择的安全协议发生变化，已中止连接' : '目标 RDP 服务器未启用 TLS/NLA 安全层，请开启 TLS/NLA 远程桌面')
      err.rdpNegFailureCode = 1
      throw err
    }

    tlsSocket = await upgradeRdpTls(tcpSocket, host, timeoutMs, retry?.tlsOptions)
    const cert = tlsSocket.getPeerCertificate(true)
    const certChain = extractCertChain(cert)
    if (!certChain.length) throw new Error('未从 RDP 服务器获取到 X.509 证书链')
    const fingerprint = formatFingerprint(certChain[0])
    checkFingerprint(trustedFingerprint, fingerprint)
    checkFingerprint(retry?.fingerprint, fingerprint)
    // The server may change its cipher preference between the probe and login,
    // even with the same leaf. Never relay data over unconfirmed RSA transport.
    const rsaKeyExchange = tlsSocket.getCipher()?.standardName?.startsWith('TLS_RSA_WITH_') === true
    if (rsaKeyExchange && !allowRsaRetry) {
      const err = new Error('RDP 服务器选择了未经确认的 RSA 密钥交换，请重新检查证书')
      err.rdpErrorCode = RDP_RSA_CONFIRMATION_REQUIRED
      throw err
    }
    return { x224Response, certChain, tlsSocket, serverAddr, cert, fingerprint, selectedProtocol, rsaKeyExchange }
  } catch (err) {
    const socket = tlsSocket || tcpSocket
    socket.destroy()
    if (err.code === KEY_USAGE_ERROR) {
      err.selectedProtocol = selectedProtocol
      if (err.fingerprint) {
        checkFingerprint(trustedFingerprint, err.fingerprint)
        checkFingerprint(retry?.fingerprint, err.fingerprint)
      }
    }
    throw err
  }
}

async function connectRdp(options) {
  try {
    return await connectRdpOnce(options)
  } catch (err) {
    if (err.code !== KEY_USAGE_ERROR || !err.fingerprint || !err.selectedProtocol) throw err
    // Server 2019 can select ECDHE-RSA with an encryption-only leaf. BoringSSL
    // must still enforce keyEncipherment on the new connection. Only the probe
    // and a session approved for that fingerprint can request RSA key exchange.
    let tlsOptions
    if (err.cipher.startsWith('TLS_RSA_WITH_')) tlsOptions = ECDHE_RETRY
    else if (options.allowRsaRetry && err.cipher.startsWith('TLS_ECDHE_RSA_WITH_')) tlsOptions = RSA_RETRY
    else throw err
    const mode = tlsOptions === RSA_RETRY ? 'TLS 1.2 RSA AES-GCM' : 'ECDHE'
    try {
      return await connectRdpOnce(options, {
        tlsOptions, fingerprint: err.fingerprint, selectedProtocol: err.selectedProtocol,
      })
    } catch (retryError) {
      if (retryError.tlsAlertCode === 42 || retryError.rdpNegFailureCode) throw retryError
      if (retryError.wsaCode) {
        retryError.message = `${mode} 重试期间网络中断：${retryError.message}。首次握手：${err.message}`
        throw retryError
      }
      err.message += ` 使用 ${mode} 重试失败：${retryError.message}`
      throw err
    }
  }
}

// TPKT + X.224 CR with PROTOCOL_SSL | PROTOCOL_HYBRID to support NLA-required hosts.
const RDP_PROBE_REQUEST = Buffer.from([
  0x03, 0x00, 0x00, 0x13,
  0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00,
])

export async function probeRdpCertificate({ host, port = 3389, timeoutMs = 10_000 }) {
  const targetHost = String(host || '').trim()
  const targetPort = Number(port) || 3389
  if (!targetHost || targetHost.length > 253) throw new Error('请输入有效的 RDP 主机地址')
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error('无效的 RDP 端口')

  const { tlsSocket, cert, fingerprint, selectedProtocol, rsaKeyExchange } = await connectRdp({
    host: targetHost, port: targetPort, timeoutMs, x224Request: RDP_PROBE_REQUEST, allowRsaRetry: true,
  })
  try {
    return {
      host: targetHost,
      port: targetPort,
      authorized: tlsSocket.authorized === true,
      authError: tlsSocket.authorizationError ? String(tlsSocket.authorizationError) : '',
      fingerprint256: fingerprint,
      subject: cert.subject?.CN || JSON.stringify(cert.subject || {}),
      issuer: cert.issuer?.CN || cert.issuer?.O || JSON.stringify(cert.issuer || {}),
      validFrom: cert.valid_from || '',
      validTo: cert.valid_to || '',
      selectedProtocol,
      tlsProtocol: tlsSocket.getProtocol() || '',
      rsaKeyExchange,
    }
  } finally {
    tlsSocket.end()
  }
}

export async function performRdpUpstreamHandshake({
  host,
  port,
  x224Request,
  trustedFingerprint = '',
  allowRsaRetry = false,
  timeoutMs = 15_000,
}) {
  const { x224Response, certChain, tlsSocket, serverAddr } = await connectRdp({
    host, port, timeoutMs, x224Request, trustedFingerprint,
    allowRsaRetry: allowRsaRetry === true && Boolean(trustedFingerprint),
  })
  return { x224Response, certChain, tlsSocket, serverAddr }
}

// ============================================================================
// Minimal Zero-Dependency RFC 6455 WebSocket Connection Wrapper
// ============================================================================

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function encodeWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || [])
  const len = payload.length
  let header
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

class WsConnection {
  constructor(socket, head) {
    this.socket = socket
    this.closed = false
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0)
    this.fragOpcode = null
    this.fragChunks = []
    this.onMessage = null
    this.onClose = null

    socket.setNoDelay(true)
    socket.on('data', chunk => {
      if (this.closed) return
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
      this._drain()
    })
    socket.on('end', () => this._emitClose())
    socket.on('close', () => this._emitClose())
    socket.on('error', () => this._emitClose())

    if (this.buf.length > 0) {
      queueMicrotask(() => this._drain())
    }
  }

  _emitClose() {
    if (this.closed) return
    this.closed = true
    try { this.onClose?.() } catch { /* ignore */ }
  }

  _drain() {
    while (!this.closed && this.buf.length >= 2) {
      const b0 = this.buf[0]
      const b1 = this.buf[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let payloadLen = b1 & 0x7f
      let offset = 2

      if (payloadLen === 126) {
        if (this.buf.length < 4) return
        payloadLen = this.buf.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (this.buf.length < 10) return
        const big = this.buf.readBigUInt64BE(2)
        if (big > 64n * 1024n * 1024n) {
          this.close(1009)
          return
        }
        payloadLen = Number(big)
        offset = 10
      }

      const maskLen = masked ? 4 : 0
      if (this.buf.length < offset + maskLen + payloadLen) return

      let payload
      if (masked) {
        const mask = this.buf.subarray(offset, offset + 4)
        const raw = this.buf.subarray(offset + 4, offset + 4 + payloadLen)
        payload = Buffer.allocUnsafe(payloadLen)
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ mask[i & 3]
        }
      } else {
        payload = Buffer.from(this.buf.subarray(offset, offset + payloadLen))
      }

      const consumed = offset + maskLen + payloadLen
      this.buf = consumed === this.buf.length ? Buffer.alloc(0) : this.buf.subarray(consumed)

      if (opcode === 0x8) {
        // Close
        this.close(1000)
        return
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        if (!this.closed && !this.socket.destroyed) {
          this.socket.write(encodeWsFrame(0x0a, payload))
        }
        continue
      }
      if (opcode === 0x0a) {
        // Pong
        continue
      }

      if (opcode === 0x0) {
        // Continuation
        if (this.fragOpcode === null) continue
        this.fragChunks.push(payload)
        if (fin) {
          const full = Buffer.concat(this.fragChunks)
          this.fragOpcode = null
          this.fragChunks = []
          this.onMessage?.(full)
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.onMessage?.(payload)
        } else {
          this.fragOpcode = opcode
          this.fragChunks = [payload]
        }
      }
    }
  }

  sendBinary(buf) {
    if (this.closed || this.socket.destroyed) return
    this.socket.write(encodeWsFrame(0x02, buf))
  }

  close(code = 1000) {
    if (this.closed) return
    this.closed = true
    try {
      if (!this.socket.destroyed) {
        const payload = Buffer.alloc(2)
        payload.writeUInt16BE(code, 0)
        this.socket.write(encodeWsFrame(0x08, payload))
        this.socket.end()
        const sock = this.socket
        setTimeout(() => {
          if (!sock.destroyed) sock.destroy()
        }, 50).unref()
      }
    } catch {
      try { this.socket.destroy() } catch { /* ignore */ }
    }
    try { this.onClose?.() } catch { /* ignore */ }
  }
}

// ============================================================================
// Local Authenticated Loopback RDCleanPath WebSocket Proxy Server
// ============================================================================

export function createLocalRdpProxyServer() {
  let server = null
  let listenPort = 0
  const tickets = new Map() // token -> { sessionId, host, port, trustedFingerprint, expiresAt, onCleanup }
  const activeSessions = new Map() // sessionId -> { close() }
  const openWsSockets = new Set() // track upgraded sockets so closeAll() always tears down cleanly

  function matchTicket(authToken) {
    if (typeof authToken !== 'string' || !authToken) return null
    const now = Date.now()
    for (const [k, t] of tickets) {
      if (t.expiresAt < now) {
        tickets.delete(k)
        try { t.onCleanup?.() } catch { /* ignore */ }
      }
    }
    const candidateBuf = Buffer.from(authToken, 'utf8')
    for (const [tokenKey, ticket] of tickets) {
      const keyBuf = Buffer.from(tokenKey, 'utf8')
      if (keyBuf.length === candidateBuf.length && timingSafeEqual(keyBuf, candidateBuf)) {
        tickets.delete(tokenKey)
        return ticket
      }
    }
    return null
  }

  function handleUpgrade(req, socket, head) {
    openWsSockets.add(socket)
    socket.once('close', () => openWsSockets.delete(socket))
    const key = req.headers['sec-websocket-key']
    if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    const accept = createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64')
    const protoHdr = req.headers['sec-websocket-protocol']
    const firstProto = protoHdr ? String(protoHdr).split(',')[0].trim() : ''
    const respLines = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ]
    if (firstProto) respLines.push(`Sec-WebSocket-Protocol: ${firstProto}`)
    socket.write(respLines.join('\r\n') + '\r\n\r\n')

    const ws = new WsConnection(socket, head)
    let handshakeDone = false
    let tlsSocket = null
    let boundTicket = null
    let cleanedUp = false

    const teardown = () => {
      if (cleanedUp) return
      cleanedUp = true
      if (boundTicket) {
        activeSessions.delete(boundTicket.sessionId)
        const cleanupFn = boundTicket.onCleanup
        boundTicket.onCleanup = null
        try { cleanupFn?.() } catch { /* ignore */ }
      }
      if (tlsSocket && !tlsSocket.destroyed) {
        try { tlsSocket.destroy() } catch { /* ignore */ }
      }
      ws.close(1000)
    }

    ws.onClose = teardown

    ws.onMessage = async data => {
      if (handshakeDone) {
        if (tlsSocket && !tlsSocket.destroyed) {
          try { tlsSocket.write(data) } catch { teardown() }
        }
        return
      }
      handshakeDone = true
      try {
        const parsed = parseRDCleanPathRequest(data)
        const ticket = matchTicket(parsed.proxyAuth)
        if (!ticket) {
          ws.sendBinary(buildRDCleanPathError(1, { httpStatusCode: 403 }))
          teardown()
          return
        }
        boundTicket = ticket
        activeSessions.set(ticket.sessionId, { close: teardown })

        const res = await performRdpUpstreamHandshake({
          host: ticket.host,
          port: ticket.port,
          x224Request: parsed.x224ConnectionRequest,
          trustedFingerprint: ticket.trustedFingerprint,
          allowRsaRetry: ticket.allowRsaRetry,
          timeoutMs: ticket.timeoutMs || 15_000,
        })
        if (cleanedUp) {
          res.tlsSocket.destroy()
          return
        }
        tlsSocket = res.tlsSocket
        const respPdu = buildRDCleanPathResponse(res.serverAddr, res.x224Response, res.certChain)
        ws.sendBinary(respPdu)

        tlsSocket.on('data', chunk => {
          ws.sendBinary(chunk)
        })
        tlsSocket.on('end', teardown)
        tlsSocket.on('close', teardown)
        tlsSocket.on('error', teardown)
      } catch (err) {
        // Code 1 + HTTP 502 without more detail is treated as a transient
        // transport failure by older clients. Malformed TPKT, X.224 and
        // RDCleanPath messages must instead be reported as protocol errors.
        const errorCode = err?.rdpErrorCode === RDP_RSA_CONFIRMATION_REQUIRED ? RDP_RSA_CONFIRMATION_REQUIRED
          : err?.code === KEY_USAGE_ERROR ? RDP_KEY_USAGE_ERROR_CODE
          : err?.wsaCode || err?.tlsAlertCode === 42 ? 1 : 2
        try {
          ws.sendBinary(buildRDCleanPathError(errorCode, {
            httpStatusCode: err?.httpStatusCode ?? 502,
            wsaLastError: err?.wsaCode,
            tlsAlertCode: err?.tlsAlertCode,
          }))
        } catch { /* ignore */ }
        teardown()
      }
    }
  }

  async function ensureStarted() {
    if (server && listenPort > 0) return { port: listenPort }
    server = http.createServer((_req, res) => {
      res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('WYL Ops Local RDP Proxy (WebSocket Upgrade Required)')
    })
    server.on('upgrade', handleUpgrade)
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject)
        const addr = server.address()
        listenPort = typeof addr === 'object' && addr ? addr.port : 0
        resolve()
      })
    })
    return { port: listenPort }
  }

  async function issueTicket({ host, port = 3389, trustedFingerprint = '', allowRsaRetry = false, timeoutMs = 15_000, onCleanup = null }) {
    const { port: p } = await ensureStarted()
    const sessionId = randomUUID()
    const authToken = randomBytes(24).toString('hex')
    tickets.set(authToken, {
      sessionId,
      host: String(host).trim(),
      port: Number(port) || 3389,
      trustedFingerprint: String(trustedFingerprint || ''),
      allowRsaRetry: allowRsaRetry === true,
      timeoutMs,
      expiresAt: Date.now() + 60_000,
      onCleanup,
    })
    activeSessions.set(sessionId, {
      close: () => {
        const pending = tickets.get(authToken)
        if (pending) {
          tickets.delete(authToken)
          try { pending.onCleanup?.() } catch { /* ignore */ }
        }
        activeSessions.delete(sessionId)
      },
    })
    return {
      sessionId,
      proxyUrl: `ws://127.0.0.1:${p}`,
      authToken,
      destination: `${String(host).trim()}:${Number(port) || 3389}`,
    }
  }

  function closeSession(sessionId) {
    const entry = activeSessions.get(sessionId)
    if (entry) {
      activeSessions.delete(sessionId)
      try { entry.close() } catch { /* ignore */ }
    }
  }

  async function closeAll() {
    for (const [, t] of tickets) {
      try { t.onCleanup?.() } catch { /* ignore */ }
    }
    tickets.clear()
    for (const [, s] of activeSessions) {
      try { s.close() } catch { /* ignore */ }
    }
    activeSessions.clear()
    for (const sock of openWsSockets) {
      try { sock.destroy() } catch { /* ignore */ }
    }
    openWsSockets.clear()
    if (server) {
      const srv = server
      server = null
      listenPort = 0
      try { srv.closeAllConnections?.() } catch { /* ignore */ }
      await new Promise(resolve => srv.close(() => resolve()))
    }
  }

  return { ensureStarted, issueTicket, closeSession, closeAll }
}
