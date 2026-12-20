import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import { createReadStream, existsSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { join } from 'node:path'
import tls from 'node:tls'

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'

function validTarget(target) {
  return typeof target === 'string' && target.trim().length > 0 && target.trim().length <= 253
    && /^[A-Za-z0-9_.:-]+$/.test(target.trim()) && !target.trim().startsWith('-')
}

/**
 * Local TCP single-port connectivity check (TCP Ping).
 */
export async function localTcpTest({ host, port, timeoutMs = 3000 }) {
  const target = String(host || '').trim()
  const p = Number(port)
  const timeout = Math.max(500, Math.min(30_000, Number(timeoutMs) || 3000))
  if (!validTarget(target)) throw new Error('请输入有效的主机名或 IP 地址')
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('请输入 1–65535 范围内的端口')

  const startedAt = Date.now()
  let resolvedIp = net.isIP(target) ? target : ''

  if (!resolvedIp) {
    try {
      const lookup = await dns.lookup(target)
      resolvedIp = lookup.address
    } catch (err) {
      return {
        source: '本机',
        target,
        resolvedIp: '',
        port: p,
        protocol: 'TCP',
        ok: false,
        status: 'dns_failed',
        statusText: '域名解析失败',
        latencyMs: Date.now() - startedAt,
        rawError: `${err.code || 'DNS_ERROR'}: ${err.message}`,
        timestamp: new Date().toISOString(),
      }
    }
  }

  const connectStart = performance.now()
  return new Promise(resolve => {
    const socket = net.createConnection({ host: resolvedIp, port: p })
    let finished = false
    const done = payload => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket.destroy()
      resolve(payload)
    }

    const timer = setTimeout(() => {
      done({
        source: '本机',
        target,
        resolvedIp,
        port: p,
        protocol: 'TCP',
        ok: false,
        status: 'timeout',
        statusText: '等待超时',
        latencyMs: Math.round((performance.now() - connectStart) * 10) / 10,
        rawError: `ETIMEDOUT · ${resolvedIp}:${p} (${timeout} ms)`,
        timestamp: new Date().toISOString(),
      })
    }, timeout)

    socket.once('connect', () => {
      done({
        source: '本机',
        target,
        resolvedIp,
        port: p,
        protocol: 'TCP',
        ok: true,
        status: 'connected',
        statusText: '连接成功',
        latencyMs: Math.round((performance.now() - connectStart) * 10) / 10,
        rawError: '',
        timestamp: new Date().toISOString(),
      })
    })

    socket.once('error', err => {
      const code = err?.code || 'ERR'
      const refused = code === 'ECONNREFUSED'
      done({
        source: '本机',
        target,
        resolvedIp,
        port: p,
        protocol: 'TCP',
        ok: false,
        status: refused ? 'refused' : 'error',
        statusText: refused ? '连接被拒绝' : code === 'EHOSTUNREACH' || code === 'ENETUNREACH' ? '网络不可达' : '连接失败',
        latencyMs: Math.round((performance.now() - connectStart) * 10) / 10,
        rawError: `${code} · ${resolvedIp}:${p} (${err.message})`,
        timestamp: new Date().toISOString(),
      })
    })
  })
}

/**
 * Local DNS lookup for A / AAAA / CNAME / MX / TXT / NS records with optional custom DNS server IP
 * and clear NXDOMAIN / NODATA / ETIMEDOUT distinction (F11).
 */
export async function localDnsQuery({ domain, recordType = 'A+AAAA', dnsServer = '', timeoutMs = 5000 }) {
  const host = String(domain || '').trim()
  if (!validTarget(host)) throw new Error('请输入有效的域名')

  const resolver = new dns.Resolver({ timeout: Math.max(1000, Math.min(15_000, Number(timeoutMs) || 5000)), tries: 1 })
  const customSrv = String(dnsServer || '').trim()
  if (customSrv) {
    if (!net.isIP(customSrv)) throw new Error('自定义 DNS 服务器必须为有效的 IPv4 或 IPv6 地址（例如 223.5.5.5 或 8.8.8.8）')
    resolver.setServers([customSrv])
  }
  const servers = resolver.getServers()
  const allowedSingle = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'])
  const types = allowedSingle.has(recordType) ? [recordType] : ['A', 'AAAA']
  const records = []

  for (const type of types) {
    const start = performance.now()
    try {
      let values = []
      let ttl = null
      if (type === 'A') {
        const res = await resolver.resolve4(host, { ttl: true })
        values = res.map(r => r.address)
        ttl = res[0]?.ttl ?? null
      } else if (type === 'AAAA') {
        const res = await resolver.resolve6(host, { ttl: true })
        values = res.map(r => r.address)
        ttl = res[0]?.ttl ?? null
      } else if (type === 'CNAME') {
        values = await resolver.resolveCname(host)
      } else if (type === 'MX') {
        const res = await resolver.resolveMx(host)
        values = res.sort((a, b) => a.priority - b.priority).map(r => `${r.priority} ${r.exchange}`)
      } else if (type === 'TXT') {
        const res = await resolver.resolveTxt(host)
        values = res.map(chunks => chunks.join(''))
      } else if (type === 'NS') {
        values = await resolver.resolveNs(host)
      }
      const elapsed = Math.max(1, Math.round(performance.now() - start))
      if (values.length) {
        records.push({
          type,
          status: 'resolved',
          statusText: '已解析',
          values,
          ttl,
          latencyMs: elapsed,
          code: 'NOERROR',
        })
      } else {
        records.push({
          type,
          status: 'nodata',
          statusText: '无记录',
          values: [],
          ttl: null,
          latencyMs: elapsed,
          code: 'NOERROR',
        })
      }
    } catch (err) {
      const elapsed = Math.max(1, Math.round(performance.now() - start))
      const code = err?.code || 'ERROR'
      let status = 'error'
      let statusText = '查询异常'
      if (code === 'ENODATA') {
        status = 'nodata'
        statusText = '无记录'
      } else if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
        status = 'nxdomain'
        statusText = '域名不存在'
      } else if (code === 'ETIMEOUT' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN') {
        status = 'timeout'
        statusText = '查询超时'
      }
      records.push({
        type,
        status,
        statusText,
        values: [],
        ttl: null,
        latencyMs: elapsed,
        code: code === 'ENOTFOUND' ? 'NXDOMAIN' : code === 'ENODATA' ? 'NODATA' : code,
        rawError: err?.message || code,
      })
    }
  }

  return {
    source: '本机',
    domain: host,
    resolver: servers.length ? servers.join(', ') : '系统默认',
    protocol: 'DNS',
    records,
    timestamp: new Date().toISOString(),
  }
}

/**
 * Parse output of system ping (macOS / Linux / Windows) into structured statistics.
 */
export function parsePingOutput(raw, target, source = '本机') {
  const text = String(raw || '').replaceAll('\r', '')
  const samples = []
  const lines = text.split('\n')
  for (const line of lines) {
    // Unix: 64 bytes from 127.0.0.1: icmp_seq=0 ttl=64 time=0.052 ms
    const unixMatch = line.match(/from\s+([^\s:]+).*?(?:icmp_seq|seq)[=:](\d+).*?time[=<]\s*([\d.]+)\s*ms/i)
    if (unixMatch) {
      samples.push({
        seq: Number(unixMatch[2]),
        ip: unixMatch[1].replace(/[()]/g, ''),
        latencyMs: Number(unixMatch[3]),
        ok: true,
      })
      continue
    }
    // Windows: Reply from 127.0.0.1: bytes=32 time<1ms TTL=128
    const winMatch = line.match(/(?:Reply from|来自)\s+([^\s:]+).*?(?:time|时间)[=<]\s*([\d.]+)\s*ms/i)
    if (winMatch) {
      samples.push({
        seq: samples.length + 1,
        ip: winMatch[1],
        latencyMs: Number(winMatch[2]),
        ok: true,
      })
    }
  }

  let transmitted = 0
  let received = samples.length
  let lossPercent = null

  const unixStat = text.match(/(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets\s+)?received.*?([\d.]+)%\s+packet loss/i)
  if (unixStat) {
    transmitted = Number(unixStat[1])
    received = Number(unixStat[2])
    lossPercent = Number(unixStat[3])
  } else {
    const winStat = text.match(/(?:Sent|已发送)\s*=\s*(\d+).*?(?:Received|已接收)\s*=\s*(\d+).*?\((\d+)%/i)
    if (winStat) {
      transmitted = Number(winStat[1])
      received = Number(winStat[2])
      lossPercent = Number(winStat[3])
    }
  }

  const rtts = samples.map(s => s.latencyMs)
  let minMs = rtts.length ? Math.min(...rtts) : null
  let maxMs = rtts.length ? Math.max(...rtts) : null
  let avgMs = rtts.length ? Math.round((rtts.reduce((a, b) => a + b, 0) / rtts.length) * 100) / 100 : null

  const rttLine = text.match(/(?:round-trip|rtt)\s+min\/avg\/max\/[^\s=]+\s*=\s*([\d.]+)\/([\d.]+)\/([\d.]+)/i)
  if (rttLine) {
    minMs = Number(rttLine[1])
    avgMs = Number(rttLine[2])
    maxMs = Number(rttLine[3])
  }

  const dnsFailed = /cannot resolve|unknown host|Name or service not known|Temporary failure in name resolution|could not find host|找不到主机/i.test(text)
  const icmpUnavailable = /Operation not permitted|Permission denied|socket.*denied|command not found|not found/i.test(text)

  if (lossPercent === null && transmitted > 0) {
    lossPercent = Math.round(((transmitted - received) / transmitted) * 1000) / 10
  }

  let status = 'ok'
  let statusText = '可达'
  if (dnsFailed) {
    status = 'dns_failed'
    statusText = '域名解析失败'
  } else if (icmpUnavailable && received === 0) {
    status = 'icmp_unavailable'
    statusText = 'ICMP 不可用'
  } else if (received === 0) {
    status = 'no_reply'
    statusText = '未收到 ICMP 回应'
  } else if (lossPercent !== null && lossPercent > 0) {
    status = 'partial'
    statusText = `部分丢包 (${lossPercent}%)`
  }

  return {
    source,
    target,
    protocol: 'ICMP',
    status,
    statusText,
    transmitted,
    received,
    lossPercent: lossPercent ?? (transmitted ? 100 : null),
    minMs,
    avgMs,
    maxMs,
    samples,
    rawOutput: text.trim(),
    timestamp: new Date().toISOString(),
  }
}

/**
 * Run local system ping with abort support.
 */
export function localPing({ host, count = 4, intervalSec = 1, timeoutSec = 2, signal }) {
  const target = String(host || '').trim()
  if (!validTarget(target)) return Promise.reject(new Error('请输入有效的主机名或 IP 地址'))
  const n = Math.max(1, Math.min(20, Number(count) || 4))
  const iv = Math.max(0.2, Math.min(5, Number(intervalSec) || 1))
  const to = Math.max(1, Math.min(10, Number(timeoutSec) || 2))

  let bin = '/sbin/ping'
  let args
  if (isWin) {
    bin = 'ping.exe'
    args = ['-n', String(n), '-w', String(to * 1000), target]
  } else if (isMac) {
    bin = existsSync('/sbin/ping') ? '/sbin/ping' : 'ping'
    // macOS ping: -c count, -i interval, -W waittime(ms)
    args = ['-c', String(n), '-i', String(iv), '-W', String(to * 1000), target]
  } else {
    bin = existsSync('/bin/ping') ? '/bin/ping' : 'ping'
    args = ['-c', String(n), '-i', String(iv), '-W', String(to), target]
  }

  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = spawn(bin, args, { windowsHide: true, env: { ...process.env, LC_ALL: 'C' } })
    } catch (err) {
      resolve({
        source: '本机',
        target,
        protocol: 'ICMP',
        status: 'icmp_unavailable',
        statusText: 'ICMP 不可用',
        transmitted: 0,
        received: 0,
        lossPercent: null,
        minMs: null,
        avgMs: null,
        maxMs: null,
        samples: [],
        rawOutput: err.message,
        timestamp: new Date().toISOString(),
      })
      return
    }

    const onAbort = () => child.kill('SIGTERM')
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()

    const maxWait = setTimeout(() => child.kill('SIGKILL'), (n * (iv + to) + 5) * 1000)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-32_768) })
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-16_384) })

    child.once('error', err => {
      clearTimeout(maxWait)
      signal?.removeEventListener('abort', onAbort)
      resolve({
        source: '本机',
        target,
        protocol: 'ICMP',
        status: 'icmp_unavailable',
        statusText: 'ICMP 不可用',
        transmitted: 0,
        received: 0,
        lossPercent: null,
        minMs: null,
        avgMs: null,
        maxMs: null,
        samples: [],
        rawOutput: err.message,
        timestamp: new Date().toISOString(),
      })
    })

    child.once('close', () => {
      clearTimeout(maxWait)
      signal?.removeEventListener('abort', onAbort)
      const combined = [stdout, stderr].filter(Boolean).join('\n')
      const parsed = parsePingOutput(combined, target, '本机')
      if (signal?.aborted) {
        parsed.status = 'cancelled'
        parsed.statusText = '已手动停止'
      }
      resolve(parsed)
    })
  })
}

/**
 * Check if a local TCP port on 127.0.0.1 is currently free (for F09 / R29 port occupation guard).
 */
export function checkLocalPortAvailable(port, bindHost = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer()
    server.unref()
    server.once('error', err => {
      resolve({ available: false, code: err.code || 'EADDRINUSE', message: err.message })
    })
    server.listen({ host: bindHost, port, exclusive: true }, () => {
      server.close(() => resolve({ available: true, code: '', message: '' }))
    })
  })
}

/**
 * Inspect local file metadata + streaming SHA-256 digest (for F13 packages & F06 offline packages).
 */
export async function inspectLocalFile(filePath) {
  const info = await stat(filePath)
  if (!info.isFile()) throw new Error('请选择普通文件，不支持目录或特殊文件')
  const sha256 = await new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
  const name = filePath.split(/[\\/]/).pop() || filePath
  return {
    path: filePath,
    name,
    size: info.size,
    mtime: info.mtime.toISOString(),
    sha256,
  }
}

/**
 * Check system OpenSSH client availability and version (M0 Windows/macOS requirement).
 */
export function checkOpenSsh() {
  const bin = isWin
    ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    : '/usr/bin/ssh'
  if (!existsSync(bin)) {
    return Promise.resolve({ available: false, path: bin, version: '', error: '未找到系统 OpenSSH 客户端，请先安装 OpenSSH Client' })
  }
  return new Promise(resolve => {
    const child = spawn(bin, ['-V'], { windowsHide: true })
    let out = ''
    child.stderr.on('data', d => { out += d.toString('utf8') })
    child.stdout.on('data', d => { out += d.toString('utf8') })
    child.once('error', err => resolve({ available: false, path: bin, version: '', error: err.message }))
    child.once('close', () => resolve({ available: true, path: bin, version: out.trim().split('\n')[0] || 'OpenSSH', error: '' }))
  })
}

/**
 * Parse and manage wyl_ops_known_hosts records (M08/M09).
 */
export async function listKnownHosts(knownHostsFile) {
  if (!existsSync(knownHostsFile)) return []
  const text = await readFile(knownHostsFile, 'utf8')
  const entries = []
  const lines = text.split('\n')
  lines.forEach((line, idx) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const parts = trimmed.split(/\s+/)
    if (parts.length < 3) return
    const [hostSpec, keyType, keyBase64] = parts
    let fingerprint = ''
    try {
      const raw = Buffer.from(keyBase64, 'base64')
      const digest = createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')
      fingerprint = `SHA256:${digest}`
    } catch {
      fingerprint = '未知'
    }
    entries.push({
      id: `${idx}:${hostSpec}:${keyType}`,
      lineIndex: idx,
      host: hostSpec,
      keyType,
      fingerprint,
    })
  })
  return entries
}

export async function removeKnownHost(knownHostsFile, entryId) {
  if (!existsSync(knownHostsFile)) return []
  const text = await readFile(knownHostsFile, 'utf8')
  const lines = text.split('\n')
  const targetIdx = Number(String(entryId).split(':')[0])
  if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= lines.length) {
    throw new Error('未找到对应的主机信任记录')
  }
  lines.splice(targetIdx, 1)
  await writeFile(knownHostsFile, lines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + (lines.some(Boolean) ? '\n' : ''), { mode: 0o600 })
  return listKnownHosts(knownHostsFile)
}

/**
 * Section 3.5 (UI-J06): Local Traceroute with structured per-hop parsing & abort support.
 */
export function parseTracerouteOutput(raw, target, source = '本机') {
  const text = String(raw || '').replaceAll('\r', '')
  const hops = []
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(\d{1,2})\s+(.+)$/)
    if (!m) continue
    const hop = Number(m[1])
    const rest = m[2].trim()
    const rtts = [...rest.matchAll(/([\d.]+)\s*ms/gi)].map(x => Number(x[1]))
    const ipMatch = rest.match(/(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,}:[0-9a-f:]+)/i)
    const allStars = /^(\*\s*)+$/.test(rest)
    hops.push({
      hop,
      address: allStars ? '无回应' : (ipMatch?.[1] || rest.split(/\s+/)[0] || '—'),
      rtts,
      status: allStars || rtts.length === 0 ? 'timeout' : 'ok',
      raw: rest,
    })
  }
  return {
    source,
    target,
    protocol: 'Traceroute',
    hops,
    rawOutput: text.trim(),
    timestamp: new Date().toISOString(),
  }
}

export function localTraceroute({ host, maxHops = 16, probes = 3, signal }) {
  const target = String(host || '').trim()
  if (!validTarget(target)) return Promise.reject(new Error('请输入有效的主机名或 IP 地址'))
  const mh = Math.max(1, Math.min(30, Number(maxHops) || 16))
  const pq = Math.max(1, Math.min(3, Number(probes) || 3))

  const bin = isWin ? 'tracert.exe' : (existsSync('/usr/sbin/traceroute') ? '/usr/sbin/traceroute' : 'traceroute')
  const args = isWin
    ? ['-d', '-h', String(mh), '-w', '1500', target]
    : ['-n', '-m', String(mh), '-q', String(pq), '-w', '2', target]

  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = spawn(bin, args, { windowsHide: true, env: { ...process.env, LC_ALL: 'C' } })
    } catch (err) {
      resolve({
        source: '本机',
        target,
        protocol: 'Traceroute',
        hops: [],
        rawOutput: `无法启动路由跟踪：${err.message}`,
        timestamp: new Date().toISOString(),
      })
      return
    }
    const onAbort = () => child.kill('SIGTERM')
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
    const timer = setTimeout(() => child.kill('SIGKILL'), 35_000)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { stdout = (stdout + d).slice(-65_536) })
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-16_384) })
    child.once('error', err => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({
        source: '本机',
        target,
        protocol: 'Traceroute',
        hops: [],
        rawOutput: err.message,
        timestamp: new Date().toISOString(),
      })
    })
    child.once('close', () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(parseTracerouteOutput([stdout, stderr].filter(Boolean).join('\n'), target, '本机'))
    })
  })
}

/**
 * Section 3.5 (UI-J08): Local HTTP / HTTPS diagnostic with phase timings.
 */
export async function localHttpCheck({ url, method = 'GET', timeoutMs = 8000 }) {
  let parsed
  try {
    parsed = new URL(String(url || '').trim())
  } catch {
    throw new Error('请输入有效的 HTTP / HTTPS URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议')
  }
  const cleanMethod = ['GET', 'HEAD'].includes(String(method).toUpperCase()) ? String(method).toUpperCase() : 'GET'
  const timeout = Math.max(1000, Math.min(30_000, Number(timeoutMs) || 8000))

  const doOne = (targetUrl, redirectCount) =>
    new Promise((resolve, reject) => {
      const u = new URL(targetUrl)
      const isHttps = u.protocol === 'https:'
      const mod = isHttps ? https : http
      const t0 = performance.now()
      let tDns = null
      let tConnect = null
      let tTls = null
      let tFirstByte = null

      const req = mod.request(
        {
          hostname: u.hostname,
          port: u.port || (isHttps ? 443 : 80),
          path: u.pathname + u.search,
          method: cleanMethod,
          timeout,
          headers: { 'User-Agent': 'WYL-Ops-Diagnostics/0.1' },
        },
        res => {
          tFirstByte = performance.now()
          const loc = res.headers.location
          if (loc && [301, 302, 303, 307, 308].includes(res.statusCode || 0) && redirectCount < 5) {
            res.resume()
            const nextUrl = new URL(loc, targetUrl).toString()
            doOne(nextUrl, redirectCount + 1).then(resolve, reject)
            return
          }
          const chunks = []
          let bytes = 0
          res.on('data', c => {
            if (bytes < 4096) chunks.push(c)
            bytes += c.length
          })
          res.on('end', () => {
            const tEnd = performance.now()
            const dnsMs = tDns !== null ? Math.max(0, Math.round(tDns - t0)) : 0
            const tcpMs = tConnect !== null ? Math.max(0, Math.round(tConnect - (tDns ?? t0))) : 0
            const tlsMs = isHttps && tTls !== null ? Math.max(0, Math.round(tTls - (tConnect ?? t0))) : 0
            const ttfbMs = tFirstByte !== null ? Math.max(0, Math.round(tFirstByte - (tTls ?? tConnect ?? t0))) : 0
            const totalMs = Math.max(1, Math.round(tEnd - t0))
            resolve({
              source: '本机',
              url: targetUrl,
              protocol: isHttps ? 'HTTPS' : 'HTTP',
              statusCode: res.statusCode || 0,
              statusMessage: res.statusMessage || '',
              redirects: redirectCount,
              httpVersion: `HTTP/${res.httpVersion}`,
              timings: { dnsMs, tcpMs, tlsMs, ttfbMs, totalMs },
              bodySnippet: Buffer.concat(chunks).toString('utf8').slice(0, 1024),
              error: '',
              timestamp: new Date().toISOString(),
            })
          })
        },
      )

      req.on('socket', sock => {
        sock.once('lookup', () => { tDns = performance.now() })
        sock.once('connect', () => { tConnect = performance.now() })
        sock.once('secureConnect', () => { tTls = performance.now() })
      })
      req.on('timeout', () => req.destroy(new Error(`HTTP 请求超时（${timeout} ms）`)))
      req.on('error', err => reject(err))
      req.end()
    })

  try {
    return await doOne(parsed.toString(), 0)
  } catch (err) {
    return {
      source: '本机',
      url: parsed.toString(),
      protocol: parsed.protocol === 'https:' ? 'HTTPS' : 'HTTP',
      statusCode: 0,
      statusMessage: '请求失败',
      redirects: 0,
      httpVersion: '',
      timings: { dnsMs: 0, tcpMs: 0, tlsMs: 0, ttfbMs: 0, totalMs: 0 },
      bodySnippet: '',
      error: err?.message || String(err),
      timestamp: new Date().toISOString(),
    }
  }
}

/**
 * Section 3.5 (UI-J09): Local TLS Certificate inspection.
 */
export function localTlsCheck({ host, port = 443, timeoutMs = 6000 }) {
  const servername = String(host || '').trim()
  const p = Number(port) || 443
  if (!validTarget(servername)) return Promise.reject(new Error('请输入有效的域名或 IP'))
  if (!Number.isInteger(p) || p < 1 || p > 65535) return Promise.reject(new Error('无效的端口'))
  const timeout = Math.max(1000, Math.min(20_000, Number(timeoutMs) || 6000))

  return new Promise(resolve => {
    const started = performance.now()
    let settled = false
    const finish = payload => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.destroy() } catch { /* ignore */ }
      resolve(payload)
    }
    const socket = tls.connect({
      host: servername,
      port: p,
      servername: net.isIP(servername) ? undefined : servername,
      rejectUnauthorized: false, // inspect even self-signed/expired certs and report authorized status honestly
    })
    const timer = setTimeout(() => {
      finish({
        source: '本机',
        host: servername,
        port: p,
        ok: false,
        authorized: false,
        authError: `TLS 握手超时（${timeout} ms）`,
        subject: '',
        issuer: '',
        san: '',
        validFrom: '',
        validTo: '',
        daysRemaining: null,
        protocol: '',
        cipher: '',
        fingerprint256: '',
        latencyMs: Math.round(performance.now() - started),
        timestamp: new Date().toISOString(),
      })
    }, timeout)

    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(false)
      const validToDate = cert?.valid_to ? new Date(cert.valid_to) : null
      const daysRemaining = validToDate && !Number.isNaN(validToDate.getTime())
        ? Math.floor((validToDate.getTime() - Date.now()) / 86_400_000)
        : null
      finish({
        source: '本机',
        host: servername,
        port: p,
        ok: true,
        authorized: socket.authorized === true,
        authError: socket.authorizationError ? String(socket.authorizationError) : '',
        subject: cert?.subject?.CN || JSON.stringify(cert?.subject || {}),
        issuer: cert?.issuer?.CN || cert?.issuer?.O || JSON.stringify(cert?.issuer || {}),
        san: cert?.subjectaltname || '',
        validFrom: cert?.valid_from || '',
        validTo: cert?.valid_to || '',
        daysRemaining,
        protocol: socket.getProtocol() || '',
        cipher: socket.getCipher()?.name || '',
        fingerprint256: cert?.fingerprint256 || '',
        latencyMs: Math.round(performance.now() - started),
        timestamp: new Date().toISOString(),
      })
    })
    socket.once('error', err => {
      finish({
        source: '本机',
        host: servername,
        port: p,
        ok: false,
        authorized: false,
        authError: err?.message || String(err),
        subject: '',
        issuer: '',
        san: '',
        validFrom: '',
        validTo: '',
        daysRemaining: null,
        protocol: '',
        cipher: '',
        fingerprint256: '',
        latencyMs: Math.round(performance.now() - started),
        timestamp: new Date().toISOString(),
      })
    })
  })
}

/**
 * Real capability detection for Research modules (R01 serial, R21 RDP/VNC, R27 macOS SSHFS).
 * Never fakes availability.
 */
export async function probeResearchCapabilities() {
  const checkCmd = bin =>
    new Promise(resolve => {
      const cmd = isWin ? 'where' : 'which'
      const c = spawn(cmd, [bin], { windowsHide: true })
      let out = ''
      c.stdout.on('data', d => { out += d.toString('utf8') })
      c.once('error', () => resolve(''))
      c.once('close', code => resolve(code === 0 ? out.trim().split('\n')[0] : ''))
    })

  let serialDevices = []
  if (!isWin) {
    try {
      const devs = await readdir('/dev')
      serialDevices = devs
        .filter(n => /^(cu|tty)\.(usbserial|usbmodem|SLAB|wch|Bluetooth)/i.test(n) || /^tty(USB|ACM)\d+$/i.test(n))
        .slice(0, 20)
        .map(n => `/dev/${n}`)
    } catch {
      serialDevices = []
    }
  }

  const [sshfsPath, freerdpPath, vncPath] = await Promise.all([
    isMac ? checkCmd('sshfs') : Promise.resolve(''),
    checkCmd('xfreerdp').then(p => p || checkCmd('sdl-freerdp')).then(p => p || checkCmd('wlfreerdp')),
    checkCmd('vncviewer'),
  ])
  const macFuseInstalled = isMac && (existsSync('/Library/Filesystems/macfuse.fs') || existsSync('/usr/local/lib/libfuse.dylib') || existsSync('/opt/homebrew/lib/libfuse.dylib'))

  return {
    platform: process.platform,
    serialDevices,
    sshfs: {
      supportedPlatform: isMac,
      macFuseInstalled,
      sshfsPath,
      ready: isMac && macFuseInstalled && !!sshfsPath,
    },
    remoteDesktop: {
      freerdpPath,
      vncPath,
      usbRedirectionCommitted: false,
    },
  }
}
