import { shQuote, validateHostToken } from './remoteOps.ts'
import { formatTimestamp, uid } from './store.ts'
import type {
  AlertEvent,
  AlertRule,
  DetailedMonitorSnapshot,
  DiagHttpResult,
  DiagMtrResult,
  DiagTlsResult,
  DiagTracerouteResult,
  HostGroup,
  HostProfile,
  RecordingEvent,
  RemoteNetDetails,
  TerminalRecording,
} from './types.ts'

// ============================================================================
// R04: Semantic Log Classification (read-only styling; copy stays plain text)
// ============================================================================

export function classifyLogLine(line: string): 'error' | 'warn' | 'ok' | 'dim' | 'normal' {
  if (/\b(ERROR|FATAL|CRIT|CRITICAL|FAIL|FAILED|EXCEPTION|PANIC|ECONNREFUSED|EACCES)\b|失败|异常|拒绝/i.test(line)) {
    return 'error'
  }
  if (/\b(WARN|WARNING|TIMEOUT|TIMED OUT|RETRY|DEPRECATED)\b|警告|超时|降级/i.test(line)) {
    return 'warn'
  }
  if (/\b(INFO|OK|UP|ACTIVE|RUNNING|SUCCESS|PASSED|READY|200)\b|成功|运行中|通过/i.test(line)) {
    return 'ok'
  }
  if (/^\s*(#|\/\/|Loaded:|Main PID:|Docs:)/.test(line)) {
    return 'dim'
  }
  return 'normal'
}

// ============================================================================
// R36: asciinema v2 Serialization / Import & Styled RTF Export
// ============================================================================

export function serializeAsciicastV2(rec: TerminalRecording): string {
  const header = {
    version: 2,
    width: Math.max(20, rec.width || 100),
    height: Math.max(8, rec.height || 30),
    timestamp: Math.floor(new Date(rec.startedAt).getTime() / 1000) || Math.floor(Date.now() / 1000),
    title: rec.title || `${rec.hostName} 终端录制`,
  }
  const lines = [JSON.stringify(header)]
  for (const ev of rec.events) {
    lines.push(JSON.stringify([Math.round(ev.time * 1000) / 1000, ev.type, ev.data]))
  }
  return lines.join('\n') + '\n'
}

export function parseAsciicastV2(raw: string, fallbackTitle = '导入的录制'): TerminalRecording {
  const lines = raw.replaceAll('\r', '').split('\n').map(l => l.trim()).filter(Boolean)
  if (!lines.length) throw new Error('asciinema 文件为空')
  let header: Record<string, unknown>
  try {
    header = JSON.parse(lines[0]) as Record<string, unknown>
  } catch {
    throw new Error('无法解析 asciinema v2 文件头（JSON 格式错误）')
  }
  if (header.version !== 2) throw new Error(`不支持的 asciinema 版本：${String(header.version)}（仅支持 v2）`)
  const events: RecordingEvent[] = []
  let maxTime = 0
  for (let i = 1; i < lines.length; i++) {
    let row: unknown
    try {
      row = JSON.parse(lines[i])
    } catch {
      continue
    }
    if (!Array.isArray(row) || row.length < 3 || typeof row[0] !== 'number' || typeof row[2] !== 'string') continue
    const t = Math.max(0, row[0])
    const type = row[1] === 'i' ? 'i' : 'o'
    events.push({ time: t, type, data: row[2] })
    if (t > maxTime) maxTime = t
  }
  const ts = typeof header.timestamp === 'number' ? new Date(header.timestamp * 1000) : new Date()
  return {
    id: uid('rec'),
    title: typeof header.title === 'string' && header.title.trim() ? header.title.trim() : fallbackTitle,
    hostName: '导入记录',
    width: typeof header.width === 'number' && header.width > 0 ? header.width : 100,
    height: typeof header.height === 'number' && header.height > 0 ? header.height : 30,
    startedAt: formatTimestamp(ts),
    durationSec: Math.round(maxTime * 10) / 10,
    events,
  }
}

function escapeRtfText(str: string): string {
  let out = ''
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    const code = str.charCodeAt(i)
    if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch
    else if (ch === '\n') out += '\\line\n'
    else if (ch === '\r') continue
    else if (code < 128) out += ch
    else out += `\\u${code > 32767 ? code - 65536 : code}?`
  }
  return out
}

export function exportRecordingToRtf(rec: TerminalRecording): string {
  // RTF color table: 1=fg, 2=green, 3=amber, 4=red, 5=blue, 6=muted
  const header =
    '{\\rtf1\\ansi\\deff0'
    + '{\\fonttbl{\\f0\\fmodern Menlo;}}'
    + '{\\colortbl;\\red235\\green240\\blue247;\\red89\\green223\\blue184;\\red245\\green192\\blue109;\\red255\\green133\\blue137;\\red127\\green178\\blue252;\\red150\\green166\\blue187;}'
    + '\\f0\\fs20\\cf1 '

  const fullText = rec.events.filter(e => e.type === 'o').map(e => e.data).join('')
  // Map basic ANSI SGR codes to RTF \cfN while stripping unsupported CSI sequences
  const parts = fullText.split(/(\x1b\[[0-9;]*[A-Za-z])/g)
  let body = ''
  let currentColor = 1
  for (const part of parts) {
    const sgr = part.match(/^\x1b\[([0-9;]*)m$/)
    if (sgr) {
      const codes = sgr[1].split(';').map(Number)
      if (codes.includes(0) || sgr[1] === '') currentColor = 1
      else if (codes.some(c => c === 32 || c === 92)) currentColor = 2
      else if (codes.some(c => c === 33 || c === 93)) currentColor = 3
      else if (codes.some(c => c === 31 || c === 91)) currentColor = 4
      else if (codes.some(c => c === 34 || c === 94)) currentColor = 5
      else if (codes.some(c => c === 90)) currentColor = 6
      body += `\\cf${currentColor} `
    } else if (part.startsWith('\x1b[')) {
      // Strip non-SGR control codes
    } else {
      body += escapeRtfText(part)
    }
  }
  return `${header}${body}}`
}

// ============================================================================
// R38: True Effective Transfer Rate & ETA (excludes paused time & resumed prefix)
// ============================================================================

export function computeEffectiveTransferMetrics(input: {
  startedAtMs: number
  pausedTotalMs: number
  nowMs: number
  baseBytes: number
  currentBytes: number
  totalBytes: number
}): { effectiveBytes: number; activeSeconds: number; speedBps: number; etaSec: number | null } {
  const effectiveBytes = Math.max(0, input.currentBytes - Math.max(0, input.baseBytes))
  const activeMs = Math.max(1, input.nowMs - input.startedAtMs - Math.max(0, input.pausedTotalMs))
  const activeSeconds = activeMs / 1000
  const speedBps = Math.round(effectiveBytes / activeSeconds)
  const remaining = Math.max(0, input.totalBytes - input.currentBytes)
  const etaSec = speedBps > 0 ? Math.ceil(remaining / speedBps) : null
  return { effectiveBytes, activeSeconds, speedBps, etaSec }
}

// ============================================================================
// R40: Batch Session Export / Import + R30: XTerminal Clipboard Parser
// ============================================================================

export interface ImportPreviewItem {
  index: number
  name: string
  protocol: 'ssh' | 'telnet' | 'rdp'
  host: string
  port: number
  username: string
  auth: 'password' | 'key'
  groupName: string
  tags: string[]
  jump: string
  status: 'valid' | 'duplicate' | 'tag_conflict' | 'invalid'
  reason: string
  action: 'add' | 'merge_tags' | 'skip'
  existingId?: string
}

export function exportSessionsSanitizedJson(profiles: HostProfile[], groups: HostGroup[]): string {
  const groupMap = new Map(groups.map(g => [g.id, g.name]))
  const sanitized = {
    format: 'wyl-ops-sessions-v1',
    exportedAt: formatTimestamp(),
    note: '已自动排除密码、私钥内容、私钥口令与命令历史。',
    sessions: profiles.map(p => ({
      name: p.name,
      protocol: p.protocol,
      host: p.host,
      port: p.port,
      username: p.username,
      auth: p.auth,
      group: groupMap.get(p.groupId) || '默认分组',
      tags: p.tags,
      jump: p.jump || '',
    })),
  }
  return JSON.stringify(sanitized, null, 2)
}

export function previewBatchSessionImport(rawJson: string, existingProfiles: HostProfile[]): ImportPreviewItem[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('JSON 文件格式无法解析，请核对文件内容')
  }
  const rows: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { sessions?: unknown[] })?.sessions)
      ? (parsed as { sessions: unknown[] }).sessions
      : []
  if (!rows.length) throw new Error('未在文件中找到任何 sessions 条目')

  const keyOf = (proto: string, host: string, port: number, user: string) =>
    `${proto.toLowerCase()}|${host.trim().toLowerCase()}|${port}|${user.trim()}`

  const existingByKey = new Map(
    existingProfiles.map(p => [keyOf(p.protocol, p.host, p.port, p.username), p]),
  )

  return rows.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const protoRaw = String(obj.protocol || 'ssh').toLowerCase()
    const protocol: 'ssh' | 'telnet' | 'rdp' = protoRaw === 'telnet' ? 'telnet' : protoRaw === 'rdp' ? 'rdp' : 'ssh'
    const host = String(obj.host || '').trim()
    const port = Number(obj.port ?? (protocol === 'telnet' ? 23 : protocol === 'rdp' ? 3389 : 22))
    const username = protocol === 'telnet' ? '' : String(obj.username || obj.user || (protocol === 'rdp' ? 'Administrator' : '')).trim()
    const name = String(obj.name || host || `导入主机-${idx + 1}`).trim()
    const auth: 'password' | 'key' = String(obj.auth || '').toLowerCase() === 'key' ? 'key' : 'password'
    const groupName = String(obj.group || '').trim()
    const tags = Array.isArray(obj.tags) ? obj.tags.map(String).filter(Boolean) : []
    const jump = String(obj.jump || '').trim()

    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      return {
        index: idx, name, protocol, host, port: Number.isFinite(port) ? port : 22, username, auth, groupName, tags, jump,
        status: 'invalid', reason: '缺少有效主机地址或端口', action: 'skip',
      }
    }
    if (protocol === 'ssh' && !username) {
      return {
        index: idx, name, protocol, host, port, username, auth, groupName, tags, jump,
        status: 'invalid', reason: 'SSH 会话缺少用户名', action: 'skip',
      }
    }

    const dup = existingByKey.get(keyOf(protocol, host, port, username))
    if (dup) {
      const sameTags = [...dup.tags].sort().join(',') === [...tags].sort().join(',')
      if (!sameTags && tags.length > 0) {
        return {
          index: idx, name, protocol, host, port, username, auth, groupName, tags, jump,
          status: 'tag_conflict', reason: `已存在相同连接（${dup.name}），标签不同`, action: 'merge_tags', existingId: dup.id,
        }
      }
      return {
        index: idx, name, protocol, host, port, username, auth, groupName, tags, jump,
        status: 'duplicate', reason: `与已有连接 ${dup.name} 重复`, action: 'skip', existingId: dup.id,
      }
    }

    return {
      index: idx, name, protocol, host, port, username, auth, groupName, tags, jump,
      status: 'valid', reason: '可新增导入', action: 'add',
    }
  })
}

export interface XTerminalParseResult {
  items: Array<{
    name: string
    host: string
    port: number
    username: string
    protocol: 'ssh' | 'telnet' | 'rdp'
    tags: string[]
  }>
  unrecognizedFields: string[]
}

export function parseXTerminalClipboard(rawText: string): XTerminalParseResult {
  const text = rawText.trim()
  if (!text) return { items: [], unrecognizedFields: [] }
  const unrecognized = new Set<string>()
  const known = new Set(['name', 'title', 'host', 'hostname', 'ip', 'address', 'port', 'user', 'username', 'protocol', 'type', 'tags', 'tag'])
  const secretKeys = new Set(['password', 'passwd', 'passphrase', 'privatekey', 'key', 'secret'])

  // Support JSON or multi-block key=value / key   value text
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text)
      const arr = Array.isArray(parsed) ? parsed : [parsed]
      const items = arr.map((o: Record<string, unknown>) => {
        for (const k of Object.keys(o || {})) {
          const lk = k.toLowerCase()
          if (!known.has(lk) && !secretKeys.has(lk)) unrecognized.add(k)
        }
        const protoRaw = String(o.protocol || o.type || 'ssh').toLowerCase()
        const proto: 'ssh' | 'telnet' | 'rdp' = protoRaw === 'telnet' ? 'telnet' : protoRaw === 'rdp' ? 'rdp' : 'ssh'
        const host = String(o.host || o.hostname || o.ip || o.address || '').trim()
        return {
          name: String(o.name || o.title || host || 'XTerminal 导入').trim(),
          host,
          port: Number(o.port ?? (proto === 'telnet' ? 23 : proto === 'rdp' ? 3389 : 22)) || (proto === 'rdp' ? 3389 : 22),
          username: String(o.user || o.username || '').trim(),
          protocol: proto,
          tags: Array.isArray(o.tags) ? o.tags.map(String) : o.tag ? [String(o.tag)] : [],
        }
      }).filter(x => !!x.host)
      return { items, unrecognizedFields: [...unrecognized] }
    } catch {
      // fall through to line parser
    }
  }

  const blocks = text.split(/\n\s*\n+/)
  const items: XTerminalParseResult['items'] = []
  for (const block of blocks) {
    const map: Record<string, string> = {}
    for (const line of block.split('\n')) {
      const m = line.trim().match(/^([A-Za-z0-9_-]+)\s*(?:[:=]\s*|\s{2,}|\t+)(.+)$/)
      if (!m) continue
      const rawKey = m[1]
      const lk = rawKey.toLowerCase()
      if (secretKeys.has(lk)) continue // strictly ignore clipboard secrets
      if (!known.has(lk)) unrecognized.add(rawKey)
      else map[lk] = m[2].trim()
    }
    const host = map.host || map.hostname || map.ip || map.address || ''
    if (!host) continue
    const protoRaw = (map.protocol || map.type || 'ssh').toLowerCase()
    const protocol: 'ssh' | 'telnet' | 'rdp' = protoRaw === 'telnet' ? 'telnet' : protoRaw === 'rdp' ? 'rdp' : 'ssh'
    const port = Number(map.port || (protocol === 'telnet' ? 23 : protocol === 'rdp' ? 3389 : 22))
    items.push({
      name: map.name || map.title || host,
      host,
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : (protocol === 'rdp' ? 3389 : 22),
      username: map.user || map.username || '',
      protocol,
      tags: (map.tags || map.tag || '').split(/[,，\s]+/).filter(Boolean),
    })
  }
  return { items, unrecognizedFields: [...unrecognized] }
}

// ============================================================================
// R19: Custom Threshold Alert Rule Evaluator (continuous duration + dedup + recovery)
// ============================================================================

export interface AlertTracker {
  exceededSinceMs: number | null
  firing: boolean
}

export function evaluateAlertRules(
  rules: AlertRule[],
  hostId: string,
  hostName: string,
  values: { cpu: number | null; memPct: number | null; diskPct: number | null; rxMbps: number | null },
  trackers: Map<string, AlertTracker>,
  nowMs = Date.now(),
): AlertEvent[] {
  const events: AlertEvent[] = []
  for (const rule of rules) {
    if (!rule.enabled || (rule.hostId && rule.hostId !== hostId)) continue
    const val = values[rule.metric]
    if (val === null || !Number.isFinite(val)) continue
    const key = `${rule.id}:${hostId}`
    const tracker = trackers.get(key) || { exceededSinceMs: null, firing: false }

    if (val >= rule.threshold) {
      if (tracker.exceededSinceMs === null) tracker.exceededSinceMs = nowMs
      const elapsedSec = (nowMs - tracker.exceededSinceMs) / 1000
      if (!tracker.firing && elapsedSec >= rule.durationSec) {
        tracker.firing = true
        if (!rule.silenced) {
          events.push({
            id: uid('alrt'),
            ruleId: rule.id,
            hostName,
            metric: rule.metric,
            state: 'firing',
            value: Math.round(val * 10) / 10,
            threshold: rule.threshold,
            time: formatTimestamp(new Date(nowMs)),
          })
        }
      }
    } else {
      tracker.exceededSinceMs = null
      if (tracker.firing && val <= rule.recoveryThreshold) {
        tracker.firing = false
        if (!rule.silenced) {
          events.push({
            id: uid('alrt'),
            ruleId: rule.id,
            hostName,
            metric: rule.metric,
            state: 'recovered',
            value: Math.round(val * 10) / 10,
            threshold: rule.threshold,
            time: formatTimestamp(new Date(nowMs)),
          })
        }
      }
    }
    trackers.set(key, tracker)
  }
  return events
}

// ============================================================================
// Section 3.5: Remote Traceroute, MTR, HTTP/HTTPS, TLS, Interfaces/Routes/Sockets
// ============================================================================

export function buildRemoteTracerouteCommand(host: string, maxHops = 16, probes = 3): string {
  const target = validateHostToken(host)
  const mh = Math.max(1, Math.min(30, Math.floor(maxHops)))
  const pq = Math.max(1, Math.min(3, Math.floor(probes)))
  const script = `
export LC_ALL=C
if command -v traceroute >/dev/null 2>&1; then
  traceroute -n -m ${mh} -q ${pq} -w 2 -- ${shQuote(target)} 2>&1 || true
elif command -v tracepath >/dev/null 2>&1; then
  tracepath -n -m ${mh} ${shQuote(target)} 2>&1 || true
else
  echo 'WYL_NO_TRACEROUTE'
fi
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteTraceroute(stdout: string, target: string, source: string): DiagTracerouteResult {
  const text = stdout.replaceAll('\r', '').trim()
  if (text.includes('WYL_NO_TRACEROUTE')) {
    return { source, target, protocol: 'Traceroute', hops: [], rawOutput: '远端服务器未安装 traceroute 或 tracepath', timestamp: new Date().toISOString() }
  }
  const hops: DiagTracerouteResult['hops'] = []
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(\d{1,2}):?\s+(.+)$/)
    if (!m) continue
    const hop = Number(m[1])
    const rest = m[2].trim()
    const rtts = [...rest.matchAll(/([\d.]+)\s*ms/gi)].map(x => Number(x[1]))
    const ipMatch = rest.match(/(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,}:[0-9a-f:]+)/i)
    const noReply = /^(\*\s*)+$|no reply/i.test(rest)
    hops.push({
      hop,
      address: noReply ? '无回应' : (ipMatch?.[1] || rest.split(/\s+/)[0] || '—'),
      rtts,
      status: noReply || rtts.length === 0 ? 'timeout' : 'ok',
      raw: rest,
    })
  }
  return { source, target, protocol: 'Traceroute', hops, rawOutput: text, timestamp: new Date().toISOString() }
}

export function buildRemoteMtrCommand(host: string, cycles = 5): string {
  const target = validateHostToken(host)
  const c = Math.max(2, Math.min(20, Math.floor(cycles)))
  const script = `
export LC_ALL=C
if command -v mtr >/dev/null 2>&1; then
  mtr -r -n -c ${c} -- ${shQuote(target)} 2>&1 || true
else
  echo 'WYL_NO_MTR'
fi
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteMtr(stdout: string, target: string, source: string): DiagMtrResult {
  const text = stdout.replaceAll('\r', '').trim()
  if (text.includes('WYL_NO_MTR')) {
    return { source, target, protocol: 'MTR', hops: [], rawOutput: '远端服务器未安装 mtr，请使用 Ping 或 Traceroute', timestamp: new Date().toISOString() }
  }
  const hops: DiagMtrResult['hops'] = []
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\.\|--\s+(\S+)\s+([\d.]+)%\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
    if (m) {
      hops.push({
        hop: Number(m[1]),
        host: m[2],
        lossPct: Number(m[3]),
        sent: Number(m[4]),
        lastMs: Number(m[5]),
        avgMs: Number(m[6]),
        bestMs: Number(m[7]),
        worstMs: Number(m[8]),
      })
    }
  }
  return { source, target, protocol: 'MTR', hops, rawOutput: text, timestamp: new Date().toISOString() }
}

export function buildRemoteHttpCommand(url: string, method: 'GET' | 'HEAD' = 'GET', timeoutSec = 8): string {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    throw new Error('请输入有效的 HTTP / HTTPS URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('仅支持 http:// 或 https://')
  const to = Math.max(2, Math.min(30, Math.floor(timeoutSec)))
  const mFlag = method === 'HEAD' ? '-I' : ''
  const script = `
export LC_ALL=C
if ! command -v curl >/dev/null 2>&1; then echo 'WYL_NO_CURL'; exit 0; fi
curl -sS -L --max-redirs 5 -m ${to} ${mFlag} -w '\\nWYL_HTTP_META=%{http_code}|%{num_redirects}|%{http_version}|%{time_namelookup}|%{time_connect}|%{time_appconnect}|%{time_starttransfer}|%{time_total}' -- ${shQuote(parsed.toString())} 2>&1 || true
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteHttp(stdout: string, url: string, source: string): DiagHttpResult {
  const clean = stdout.replaceAll('\r', '').trim()
  const proto: 'HTTP' | 'HTTPS' = url.startsWith('https:') ? 'HTTPS' : 'HTTP'
  if (clean.includes('WYL_NO_CURL')) {
    return {
      source, url, protocol: proto, statusCode: 0, statusMessage: '缺少 curl', redirects: 0, httpVersion: '',
      timings: { dnsMs: 0, tcpMs: 0, tlsMs: 0, ttfbMs: 0, totalMs: 0 }, bodySnippet: '', error: '远端缺少 curl 工具', timestamp: new Date().toISOString(),
    }
  }
  const m = clean.match(/WYL_HTTP_META=([^\n]+)$/)
  if (!m) {
    return {
      source, url, protocol: proto, statusCode: 0, statusMessage: '请求失败', redirects: 0, httpVersion: '',
      timings: { dnsMs: 0, tcpMs: 0, tlsMs: 0, ttfbMs: 0, totalMs: 0 }, bodySnippet: '', error: clean.slice(0, 400), timestamp: new Date().toISOString(),
    }
  }
  const [codeStr, redirStr, ver, tDns, tConn, tApp, tStart, tTot] = m[1].split('|')
  const dns = Number(tDns) * 1000
  const conn = Number(tConn) * 1000
  const app = Number(tApp) * 1000
  const start = Number(tStart) * 1000
  const total = Number(tTot) * 1000
  const body = clean.replace(/\n?WYL_HTTP_META=[^\n]+$/, '').trim().slice(0, 1024)
  const code = Number(codeStr) || 0
  return {
    source,
    url,
    protocol: proto,
    statusCode: code,
    statusMessage: code >= 200 && code < 400 ? 'OK' : code === 0 ? '连接失败' : `HTTP ${code}`,
    redirects: Number(redirStr) || 0,
    httpVersion: ver ? `HTTP/${ver}` : '',
    timings: {
      dnsMs: Math.max(0, Math.round(dns)),
      tcpMs: Math.max(0, Math.round(conn - dns)),
      tlsMs: app > conn ? Math.round(app - conn) : 0,
      ttfbMs: Math.max(0, Math.round(start - (app > 0 ? app : conn))),
      totalMs: Math.max(1, Math.round(total)),
    },
    bodySnippet: body,
    error: code === 0 ? body : '',
    timestamp: new Date().toISOString(),
  }
}

export function buildRemoteTlsCommand(host: string, port = 443): string {
  const h = validateHostToken(host)
  const p = Math.max(1, Math.min(65535, Math.floor(port)))
  const script = `
export LC_ALL=C
if ! command -v openssl >/dev/null 2>&1; then echo 'WYL_NO_OPENSSL'; exit 0; fi
OUT=$(echo | timeout 8 openssl s_client -servername ${shQuote(h)} -connect ${shQuote(`${h}:${p}`)} 2>&1)
printf '%s\\n' '---SCLIENT---'
printf '%s\\n' "$OUT" | grep -E 'Protocol|Cipher|Verify return code' | head -n 6
printf '%s\\n' '---CERT---'
printf '%s\\n' "$OUT" | openssl x509 -noout -subject -issuer -dates -fingerprint -sha256 2>&1 || true
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteTls(stdout: string, host: string, port: number, source: string): DiagTlsResult {
  const text = stdout.replaceAll('\r', '')
  if (text.includes('WYL_NO_OPENSSL')) {
    return {
      source, host, port, ok: false, authorized: false, authError: '远端缺少 openssl 工具',
      subject: '', issuer: '', san: '', validFrom: '', validTo: '', daysRemaining: null,
      protocol: '', cipher: '', fingerprint256: '', latencyMs: 0, timestamp: new Date().toISOString(),
    }
  }
  const subject = text.match(/subject=(.+)/)?.[1]?.trim() || ''
  const issuer = text.match(/issuer=(.+)/)?.[1]?.trim() || ''
  const validFrom = text.match(/notBefore=(.+)/)?.[1]?.trim() || ''
  const validTo = text.match(/notAfter=(.+)/)?.[1]?.trim() || ''
  const fp = text.match(/SHA256 Fingerprint=(.+)/i)?.[1]?.trim() || ''
  const proto = text.match(/Protocol\s*:\s*(\S+)/)?.[1] || ''
  const cipher = text.match(/Cipher\s*:\s*(\S+)/)?.[1] || ''
  const verify = text.match(/Verify return code:\s*(\d+)\s*\(([^)]+)\)/)
  const authorized = verify ? verify[1] === '0' : false
  const toDate = validTo ? new Date(validTo) : null
  const daysRemaining = toDate && !Number.isNaN(toDate.getTime())
    ? Math.floor((toDate.getTime() - Date.now()) / 86_400_000)
    : null
  return {
    source,
    host,
    port,
    ok: !!subject,
    authorized,
    authError: verify && verify[1] !== '0' ? verify[2] : !subject ? '未能读取对端 TLS 证书' : '',
    subject,
    issuer,
    san: '',
    validFrom,
    validTo,
    daysRemaining,
    protocol: proto,
    cipher,
    fingerprint256: fp,
    latencyMs: 0,
    timestamp: new Date().toISOString(),
  }
}

export function buildRemoteNetworkDetailCommand(): string {
  const script = `
export LC_ALL=C
printf 'WYL_NETDET_BEGIN\\n'
printf '%s\\n' '---ADDR---'
ip -br address 2>/dev/null || true
printf '%s\\n' '---ROUTE---'
ip -4 route show 2>/dev/null || true
printf '%s\\n' '---SOCK---'
ss -lntupH 2>/dev/null || ss -lntuH 2>/dev/null || true
printf 'WYL_NETDET_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteNetworkDetail(stdout: string): RemoteNetDetails {
  const body = stdout.replaceAll('\r', '').match(/WYL_NETDET_BEGIN\n([\s\S]*?)\nWYL_NETDET_END/)?.[1] ?? ''
  const grab = (name: string) => {
    const lines = body.split('\n')
    const idx = lines.findIndex(l => l.trim() === `---${name}---`)
    if (idx < 0) return []
    const out: string[] = []
    for (let i = idx + 1; i < lines.length; i++) {
      if (/^---[A-Z]+---$/.test(lines[i].trim())) break
      if (lines[i].trim()) out.push(lines[i].trim())
    }
    return out
  }

  const interfaces = grab('ADDR').map(line => {
    const parts = line.split(/\s+/)
    const name = parts[0] || ''
    const state = parts[1] || 'UNKNOWN'
    const addresses = parts.slice(2).join(' ')
    const isVirtual = /^(lo|docker|veth|br-|virbr|cni|flannel|cali|tun|tap)/i.test(name)
    return { name, state, addresses, isVirtual, rxBps: null, txBps: null }
  })

  const routes = grab('ROUTE').map(line => {
    const dest = line.split(/\s+/)[0] || ''
    const via = line.match(/\bvia\s+(\S+)/)?.[1] || '直连'
    const dev = line.match(/\bdev\s+(\S+)/)?.[1] || '—'
    return { dest, via, dev, raw: line }
  })

  const sockets = grab('SOCK').map(line => {
    const cols = line.split(/\s+/)
    return {
      proto: (cols[0] || '').toUpperCase(),
      state: cols[1] || '',
      local: cols[4] || '',
      peer: cols[5] || '',
      process: cols.slice(6).join(' ') || '权限受限/未知',
    }
  })

  return { interfaces, routes, sockets, capturedAt: formatTimestamp() }
}

// ============================================================================
// R18 / R20: Detailed Per-Mountpoint Disk, Block Device I/O & Per-NIC Probe
// ============================================================================

export function buildDetailedMonitorCommand(): string {
  const script = `
export LC_ALL=C
printf 'WYL_DETMON_BEGIN\\n'
printf '%s\\n' '---MOUNTS---'
df -PTk 2>/dev/null | awk 'NR>1 && $2 !~ /^(tmpfs|devtmpfs|squashfs|proc|sysfs|cgroup|overlay2-none)$/'
printf '%s\\n' '---DISK0---'
awk '$3 !~ /^loop|^ram|^sr/ && ($4 > 0 || $8 > 0) {print $3, $6, $10}' /proc/diskstats 2>/dev/null || true
printf '%s\\n' '---NIC0---'
awk 'sub(/:/, " ") {print $1, $2, $10}' /proc/net/dev 2>/dev/null || true
sleep 1
printf '%s\\n' '---DISK1---'
awk '$3 !~ /^loop|^ram|^sr/ && ($4 > 0 || $8 > 0) {print $3, $6, $10}' /proc/diskstats 2>/dev/null || true
printf '%s\\n' '---NIC1---'
awk 'sub(/:/, " ") {print $1, $2, $10}' /proc/net/dev 2>/dev/null || true
printf '%s\\n' '---ADDR---'
ip -br address 2>/dev/null || true
printf 'WYL_DETMON_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseDetailedMonitor(stdout: string): DetailedMonitorSnapshot {
  const body = stdout.replaceAll('\r', '').match(/WYL_DETMON_BEGIN\n([\s\S]*?)\nWYL_DETMON_END/)?.[1] ?? ''
  const grab = (name: string) => {
    const lines = body.split('\n')
    const idx = lines.findIndex(l => l.trim() === `---${name}---`)
    if (idx < 0) return []
    const out: string[] = []
    for (let i = idx + 1; i < lines.length; i++) {
      if (/^---[A-Z0-9]+---$/.test(lines[i].trim())) break
      if (lines[i].trim()) out.push(lines[i].trim())
    }
    return out
  }

  const mounts: DetailedMonitorSnapshot['mounts'] = []
  for (const line of grab('MOUNTS')) {
    const cols = line.split(/\s+/)
    if (cols.length < 7) continue
    const totalKb = Number(cols[2])
    const usedKb = Number(cols[3])
    const availKb = Number(cols[4])
    const pct = Number(cols[5].replace('%', ''))
    if (!Number.isFinite(totalKb) || totalKb <= 0) continue
    mounts.push({
      fs: cols[0],
      type: cols[1],
      mount: cols.slice(6).join(' '),
      totalBytes: totalKb * 1024,
      usedBytes: usedKb * 1024,
      availBytes: availKb * 1024,
      usePct: Number.isFinite(pct) ? pct : Math.round((usedKb / totalKb) * 100),
    })
  }

  const toPairMap = (rows: string[]) => {
    const m = new Map<string, [number, number]>()
    for (const r of rows) {
      const [k, a, b] = r.split(/\s+/)
      if (k && Number.isFinite(Number(a)) && Number.isFinite(Number(b))) m.set(k, [Number(a), Number(b)])
    }
    return m
  }

  const d0 = toPairMap(grab('DISK0'))
  const d1 = toPairMap(grab('DISK1'))
  const blockIo: DetailedMonitorSnapshot['blockIo'] = []
  for (const [dev, [r0, w0]] of d0) {
    const cur = d1.get(dev)
    if (!cur || cur[0] < r0 || cur[1] < w0) continue
    // Linux /proc/diskstats sectors are 512 bytes each
    blockIo.push({ device: dev, readBps: (cur[0] - r0) * 512, writeBps: (cur[1] - w0) * 512 })
  }

  const addrMap = new Map<string, { state: string; ip: string }>()
  for (const line of grab('ADDR')) {
    const parts = line.split(/\s+/)
    if (parts[0]) addrMap.set(parts[0].replace(/@.*/, ''), { state: parts[1] || 'UNKNOWN', ip: parts.slice(2).join(' ') })
  }

  const n0 = toPairMap(grab('NIC0'))
  const n1 = toPairMap(grab('NIC1'))
  const nics: DetailedMonitorSnapshot['nics'] = []
  for (const [name, [rx0, tx0]] of n0) {
    const cur = n1.get(name)
    if (!cur || cur[0] < rx0 || cur[1] < tx0) continue
    const meta = addrMap.get(name)
    nics.push({
      name,
      ip: meta?.ip || '—',
      state: meta?.state || 'UNKNOWN',
      isVirtual: /^(lo|docker|veth|br-|virbr|cni|flannel|cali|tun|tap)/i.test(name),
      rxBps: cur[0] - rx0,
      txBps: cur[1] - tx0,
    })
  }

  return { mounts, blockIo, nics, capturedAt: formatTimestamp() }
}
