import type {
  CaptureFilter,
  CapturePreflight,
  DiagDnsRecord,
  DiagDnsResult,
  DiagPingResult,
  DiagTcpResult,
  EnvironmentConfig,
  OfflineHostProbe,
  OfflinePreflightResult,
  PreflightHostResult,
  ServiceCheckResult,
} from './types.ts'
import { formatTimestamp, uid } from './store.ts'

/** Safely single-quote a string for POSIX sh -c. Rejects NUL bytes. */
export function shQuote(value: string): string {
  if (value.includes('\0')) throw new Error('参数包含非法字符')
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function validateServiceName(name: string): string {
  const s = name.trim()
  if (!s || s.length > 128 || !/^[A-Za-z0-9@._:-]+$/.test(s)) {
    throw new Error('请输入有效的服务名（仅支持字母、数字、点、横线、下划线、@、冒号）')
  }
  return s
}

export function validateHostToken(target: string): string {
  const s = target.trim()
  if (!s || s.length > 253 || s.startsWith('-') || !/^[A-Za-z0-9_.:-]+$/.test(s)) {
    throw new Error('请输入有效的主机名或 IP 地址')
  }
  return s
}

export function validateRemoteDir(dir: string): string {
  const s = dir.trim()
  if (!s.startsWith('/') || s.includes('\0') || s.includes('..') || s.length > 512) {
    throw new Error('部署目录必须为不含 .. 的绝对路径')
  }
  return s.replace(/\/+$/, '') || '/'
}

// ============================================================================
// F07: Read-only systemd Service Troubleshooting
// ============================================================================

export function buildServiceInspectCommand(serviceName: string, logLines = 50): string {
  const unit = validateServiceName(serviceName)
  const n = Math.max(10, Math.min(200, Math.floor(logLines)))
  const qUnit = shQuote(unit)
  const script = `
export LC_ALL=C
UNIT=${qUnit}
printf 'WYL_SVC_BEGIN\\n'
if ! command -v systemctl >/dev/null 2>&1; then
  printf 'NO_SYSTEMCTL=1\\nWYL_SVC_END\\n'
  exit 0
fi
printf '%s\\n' '---SHOW---'
systemctl show "$UNIT" --no-pager -p Id -p LoadState -p ActiveState -p SubState -p MainPID -p Result -p MemoryCurrent -p WorkingDirectory -p User -p ActiveEnterTimestamp 2>&1 || true
printf '%s\\n' '---STATUS---'
systemctl status "$UNIT" --no-pager -l -n 15 2>&1 || true
printf '%s\\n' '---LOGS---'
if command -v journalctl >/dev/null 2>&1; then
  journalctl -u "$UNIT" -n ${n} --no-pager -o short-iso 2>&1 || true
else
  echo 'WYL_NO_JOURNALCTL'
fi
printf '%s\\n' '---PROCS---'
MPID=$(systemctl show "$UNIT" --value -p MainPID 2>/dev/null || echo 0)
if [ -n "$MPID" ] && [ "$MPID" != "0" ]; then
  ps -o pid,ppid,user,%cpu,%mem,rss,stat,comm,args -p "$MPID" --no-headers 2>&1 || true
fi
printf '%s\\n' '---PORTS---'
if command -v ss >/dev/null 2>&1; then
  ss -lntupH 2>&1 || ss -lntuH 2>&1 || true
elif command -v netstat >/dev/null 2>&1; then
  netstat -lntup 2>&1 || netstat -lntu 2>&1 || true
else
  echo 'WYL_NO_SS'
fi
printf '%s\\n' '---DISK---'
df -h / 2>&1 || true
printf 'WYL_SVC_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

function section(body: string, name: string): string {
  const marker = `---${name}---`
  const lines = body.split('\n')
  const startIdx = lines.findIndex(l => l.trim() === marker)
  if (startIdx < 0) return ''
  const out: string[] = []
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^---[A-Z]+---$/.test(lines[i].trim())) break
    out.push(lines[i])
  }
  return out.join('\n').trim()
}

export function parseServiceInspect(
  stdout: string,
  meta: { hostName: string; hostAddr: string; serviceName: string; durationMs: number },
): ServiceCheckResult {
  const checkedAt = formatTimestamp()
  const body = stdout.replaceAll('\r', '').match(/WYL_SVC_BEGIN\n([\s\S]*?)\nWYL_SVC_END/)?.[1] ?? stdout.replaceAll('\r', '')

  if (body.includes('NO_SYSTEMCTL=1')) {
    return {
      id: uid('svc'),
      hostName: meta.hostName,
      hostAddr: meta.hostAddr,
      serviceName: meta.serviceName,
      checkedAt,
      durationMs: meta.durationMs,
      state: 'unknown',
      loadState: 'unknown',
      activeState: 'unknown',
      subState: 'unknown',
      mainPid: null,
      result: '',
      memoryCurrent: '不可用',
      workDir: '未知',
      user: '未知',
      since: '未知',
      statusRaw: '当前主机未检测到 systemctl（非 systemd 环境）',
      logsRaw: '',
      logsPermissionDenied: false,
      processesRaw: '',
      ports: [],
      portsRaw: '',
      diskSummary: '未知',
      clues: [{ level: 'warn', title: '未检测到 systemd', detail: '首版服务排查面向 systemd，目标主机缺少 systemctl。', time: checkedAt }],
    }
  }

  const showRaw = section(body, 'SHOW')
  const statusRaw = section(body, 'STATUS')
  const logsRaw = section(body, 'LOGS')
  const procsRaw = section(body, 'PROCS')
  const portsRaw = section(body, 'PORTS')
  const diskRaw = section(body, 'DISK')

  const props = new Map<string, string>()
  for (const line of showRaw.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) props.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
  }

  const loadState = props.get('LoadState') || 'unknown'
  const activeState = props.get('ActiveState') || 'unknown'
  const subState = props.get('SubState') || 'unknown'
  const result = props.get('Result') || ''
  const pidNum = Number(props.get('MainPID') || '0')
  const mainPid = Number.isInteger(pidNum) && pidNum > 0 ? pidNum : null
  const memRaw = props.get('MemoryCurrent') || ''
  const memNum = /^\d+$/.test(memRaw) && memRaw !== '18446744073709551615' ? Number(memRaw) : null
  const memoryCurrent = memNum !== null ? `${(memNum / 1024 / 1024).toFixed(1)} MiB` : '不可用'
  const workDir = props.get('WorkingDirectory') || '未知'
  const user = props.get('User') || '未知'
  const since = props.get('ActiveEnterTimestamp') || '未知'

  const logsPermissionDenied = /No journal files were opened due to insufficient permissions|Permission denied|not seeing messages from other users|Insufficient permissions/i.test(logsRaw)
  const statusPermDenied = /Access denied|Permission denied|Interactive authentication required/i.test(showRaw + '\n' + statusRaw)
  const notFound = loadState === 'not-found' || /could not be found|Unit .* not found/i.test(statusRaw)

  let state: ServiceCheckResult['state'] = 'unknown'
  if (notFound) state = 'not_found'
  else if (statusPermDenied) state = 'permission_denied'
  else if (activeState === 'failed') state = 'failed'
  else if (activeState === 'inactive' || activeState === 'deactivating') state = 'stopped'
  else if (activeState === 'active') state = logsPermissionDenied ? 'permission_denied' : 'running'

  const ports: ServiceCheckResult['ports'] = []
  for (const line of portsRaw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || /^Netid|^Proto|^Active|^WYL_NO_SS/i.test(trimmed)) continue
    const cols = trimmed.split(/\s+/)
    if (cols.length >= 5) {
      const proto = cols[0].toUpperCase()
      const stateCol = cols[1]
      const localAddr = cols[4]
      const proc = cols.slice(6).join(' ') || '权限受限/未知'
      ports.push({ proto, localAddr, process: proc, state: stateCol })
    }
  }

  const diskLines = diskRaw.split('\n').filter(Boolean)
  const diskSummary = diskLines.length >= 2 ? diskLines[diskLines.length - 1] : diskRaw || '未知'

  const clues: ServiceCheckResult['clues'] = []
  if (state === 'not_found') {
    clues.push({ level: 'warn', title: '未找到服务单元', detail: `主机上未加载 ${meta.serviceName}（LoadState=${loadState}）。`, time: checkedAt })
  } else if (state === 'failed') {
    clues.push({ level: 'error', title: '服务启动失败', detail: `ActiveState=${activeState} (${subState})，Result=${result || 'exit-code'}。`, time: checkedAt })
    if (/Address already in use|EADDRINUSE/i.test(logsRaw + '\n' + statusRaw)) {
      clues.push({ level: 'error', title: '疑似端口冲突', detail: '日志包含 Address already in use，请核对下方监听端口与占用进程。', time: checkedAt })
    }
  } else if (state === 'stopped') {
    clues.push({ level: 'warn', title: '服务已停止', detail: `当前状态 ${activeState} (${subState})，无运行中的主进程。`, time: checkedAt })
  } else if (state === 'running') {
    clues.push({ level: 'ok', title: '服务运行正常', detail: `active (${subState})，MainPID=${mainPid ?? '未知'}。`, time: checkedAt })
  }

  if (logsPermissionDenied || statusPermDenied) {
    clues.push({ level: 'warn', title: '部分诊断权限不足', detail: '当前登录账号无权读取完整 journald 日志或进程信息，未取得项保留未知。', time: checkedAt })
  }

  const diskPctMatch = diskSummary.match(/(\d+)%/)
  if (diskPctMatch && Number(diskPctMatch[1]) >= 90) {
    clues.push({ level: 'error', title: '根分区空间告警', detail: `根分区占用已达 ${diskPctMatch[1]}%，可能导致日志或服务启动失败。`, time: checkedAt })
  }

  return {
    id: uid('svc'),
    hostName: meta.hostName,
    hostAddr: meta.hostAddr,
    serviceName: props.get('Id') || meta.serviceName,
    checkedAt,
    durationMs: meta.durationMs,
    state,
    loadState,
    activeState,
    subState,
    mainPid,
    result,
    memoryCurrent,
    workDir,
    user,
    since,
    statusRaw: statusRaw || showRaw,
    logsRaw: logsRaw === 'WYL_NO_JOURNALCTL' ? '目标主机未安装 journalctl' : logsRaw,
    logsPermissionDenied,
    processesRaw: procsRaw,
    ports,
    portsRaw,
    diskSummary,
    clues,
  }
}

// ============================================================================
// F11: Remote Network Diagnostics (Ping / TCP / DNS via connected Linux SSH)
// ============================================================================

export function buildRemotePingCommand(host: string, count = 4, intervalSec = 1, timeoutSec = 2): string {
  const target = validateHostToken(host)
  const c = Math.max(1, Math.min(20, Math.floor(count)))
  const iv = Math.max(0.2, Math.min(5, Number(intervalSec) || 1))
  const w = Math.max(1, Math.min(10, Math.floor(timeoutSec)))
  const script = `export LC_ALL=C; if ! command -v ping >/dev/null 2>&1; then echo 'WYL_PING_MISSING'; exit 0; fi; ping -c ${c} -i ${iv} -W ${w} -- ${shQuote(target)} 2>&1 || true`
  return `sh -c ${shQuote(script)}`
}

export function parseRemotePing(stdout: string, target: string, source: string): DiagPingResult {
  const text = stdout.replaceAll('\r', '').trim()
  if (text.includes('WYL_PING_MISSING')) {
    return {
      source,
      target,
      protocol: 'ICMP',
      status: 'icmp_unavailable',
      statusText: 'ICMP 不可用（远端缺少 ping 工具）',
      transmitted: 0,
      received: 0,
      lossPercent: null,
      minMs: null,
      avgMs: null,
      maxMs: null,
      samples: [],
      rawOutput: '远端服务器未安装 ping 命令',
      timestamp: new Date().toISOString(),
    }
  }
  const samples: DiagPingResult['samples'] = []
  for (const line of text.split('\n')) {
    const m = line.match(/from\s+([^\s:]+).*?(?:icmp_seq|seq)[=:](\d+).*?time[=<]\s*([\d.]+)\s*ms/i)
    if (m) {
      samples.push({ seq: Number(m[2]), ip: m[1].replace(/[()]/g, ''), latencyMs: Number(m[3]), ok: true })
    }
  }
  let transmitted = 0
  let received = samples.length
  let lossPercent: number | null = null
  const statMatch = text.match(/(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets\s+)?received.*?([\d.]+)%\s+packet loss/i)
  if (statMatch) {
    transmitted = Number(statMatch[1])
    received = Number(statMatch[2])
    lossPercent = Number(statMatch[3])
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
  const dnsFailed = /Name or service not known|Temporary failure in name resolution|bad address|unknown host/i.test(text)
  const noPerm = /Operation not permitted|Permission denied|Lacking privilege/i.test(text)
  let status: DiagPingResult['status'] = 'ok'
  let statusText = '可达'
  if (dnsFailed) {
    status = 'dns_failed'
    statusText = '域名解析失败'
  } else if (noPerm && received === 0) {
    status = 'icmp_unavailable'
    statusText = 'ICMP 不可用（远端权限不足）'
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
    rawOutput: text,
    timestamp: new Date().toISOString(),
  }
}

export function buildRemoteTcpCommand(host: string, port: number, timeoutSec = 3): string {
  const target = validateHostToken(host)
  const p = Math.max(1, Math.min(65535, Math.floor(port)))
  const to = Math.max(1, Math.min(30, Math.floor(timeoutSec)))
  const script = `
export LC_ALL=C
HOST=${shQuote(target)}
PORT=${p}
TO=${to}
if command -v python3 >/dev/null 2>&1; then
  python3 - "$HOST" "$PORT" "$TO" <<'PY'
import socket, sys, time
h, p, t = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])
t0 = time.monotonic()
try:
    infos = socket.getaddrinfo(h, p, type=socket.SOCK_STREAM)
    ip = infos[0][4][0]
except Exception as e:
    print(f"STATUS=dns_failed\\nIP=\\nMS={(time.monotonic()-t0)*1000:.1f}\\nERR={e}")
    sys.exit(0)
t1 = time.monotonic()
s = socket.socket(infos[0][0], socket.SOCK_STREAM)
s.settimeout(t)
try:
    s.connect((ip, p))
    print(f"STATUS=connected\\nIP={ip}\\nMS={(time.monotonic()-t1)*1000:.1f}\\nERR=")
except socket.timeout:
    print(f"STATUS=timeout\\nIP={ip}\\nMS={(time.monotonic()-t1)*1000:.1f}\\nERR=ETIMEDOUT")
except ConnectionRefusedError as e:
    print(f"STATUS=refused\\nIP={ip}\\nMS={(time.monotonic()-t1)*1000:.1f}\\nERR=ECONNREFUSED {e}")
except Exception as e:
    print(f"STATUS=error\\nIP={ip}\\nMS={(time.monotonic()-t1)*1000:.1f}\\nERR={e}")
finally:
    s.close()
PY
elif command -v nc >/dev/null 2>&1; then
  T0=$(date +%s%3N 2>/dev/null || echo 0)
  OUT=$(nc -z -v -w "$TO" "$HOST" "$PORT" 2>&1); RC=$?
  T1=$(date +%s%3N 2>/dev/null || echo 0)
  MS=$((T1 - T0))
  if [ "$RC" -eq 0 ]; then
    printf 'STATUS=connected\\nIP=%s\\nMS=%s\\nERR=\\n' "$HOST" "$MS"
  elif printf '%s' "$OUT" | grep -qi 'refused'; then
    printf 'STATUS=refused\\nIP=%s\\nMS=%s\\nERR=%s\\n' "$HOST" "$MS" "$OUT"
  elif printf '%s' "$OUT" | grep -qi 'timed out\\|timeout'; then
    printf 'STATUS=timeout\\nIP=%s\\nMS=%s\\nERR=%s\\n' "$HOST" "$MS" "$OUT"
  elif printf '%s' "$OUT" | grep -qi 'name\\|resolve\\|nodename'; then
    printf 'STATUS=dns_failed\\nIP=\\nMS=%s\\nERR=%s\\n' "$MS" "$OUT"
  else
    printf 'STATUS=error\\nIP=%s\\nMS=%s\\nERR=%s\\n' "$HOST" "$MS" "$OUT"
  fi
else
  printf 'STATUS=error\\nIP=\\nMS=0\\nERR=远端缺少 python3 与 nc 工具\\n'
fi
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteTcp(stdout: string, target: string, port: number, source: string): DiagTcpResult {
  const map = new Map<string, string>()
  for (const line of stdout.replaceAll('\r', '').split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) map.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
  }
  const st = (map.get('STATUS') || 'error') as DiagTcpResult['status']
  const ms = Number(map.get('MS') || '0')
  const labels: Record<DiagTcpResult['status'], string> = {
    connected: '连接成功',
    refused: '连接被拒绝',
    timeout: '等待超时',
    dns_failed: '域名解析失败',
    error: '连接失败',
  }
  return {
    source,
    target,
    resolvedIp: map.get('IP') || '',
    port,
    protocol: 'TCP',
    ok: st === 'connected',
    status: st,
    statusText: labels[st] || '连接失败',
    latencyMs: Number.isFinite(ms) ? Math.round(ms * 10) / 10 : 0,
    rawError: map.get('ERR') || '',
    timestamp: new Date().toISOString(),
  }
}

export function buildRemoteDnsCommand(
  domain: string,
  recordType: 'A+AAAA' | 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS' = 'A+AAAA',
  dnsServer = '',
): string {
  const host = validateHostToken(domain)
  const customSrv = dnsServer.trim() ? validateHostToken(dnsServer.trim()) : ''
  const typesToQuery = recordType === 'A+AAAA' ? ['A', 'AAAA'] : [recordType]
  const script = `
export LC_ALL=C
HOST=${shQuote(host)}
CUSTOM_SRV=${shQuote(customSrv)}
if [ -n "$CUSTOM_SRV" ]; then
  RESOLVER="$CUSTOM_SRV"
else
  RESOLVER=$(awk '/^nameserver/{print $2; exit}' /etc/resolv.conf 2>/dev/null || echo '系统默认')
fi
printf 'RESOLVER=%s\\n' "$RESOLVER"
query_one() {
  T=$1
  T0=$(date +%s%3N 2>/dev/null || echo 0)
  if command -v dig >/dev/null 2>&1; then
    if [ -n "$CUSTOM_SRV" ]; then
      FULL=$(dig "@$CUSTOM_SRV" +time=3 +tries=1 +noall +answer +comments "$HOST" "$T" 2>&1)
    else
      FULL=$(dig +time=3 +tries=1 +noall +answer +comments "$HOST" "$T" 2>&1)
    fi
    CODE=$(printf '%s\\n' "$FULL" | sed -n 's/.*status: \\([A-Z]*\\).*/\\1/p' | head -n 1)
    VALS=$(printf '%s\\n' "$FULL" | awk -v t="$T" '$4 == t {s=""; for(i=5;i<=NF;i++) s=(s?s" ":"")$i; print s}' | paste -sd ',' -)
    TTL=$(printf '%s\\n' "$FULL" | awk -v t="$T" '$4 == t {print $2; exit}')
    if printf '%s' "$FULL" | grep -qi 'timed out\\|no servers could be reached'; then CODE=ETIMEDOUT; fi
    [ -z "$CODE" ] && CODE=NOERROR
  elif command -v getent >/dev/null 2>&1 && { [ "$T" = "A" ] || [ "$T" = "AAAA" ]; } && [ -z "$CUSTOM_SRV" ]; then
    if [ "$T" = "A" ]; then
      VALS=$(getent ahostsv4 "$HOST" 2>/dev/null | awk '{print $1}' | sort -u | paste -sd ',' -)
    else
      VALS=$(getent ahostsv6 "$HOST" 2>/dev/null | awk '{print $1}' | sort -u | paste -sd ',' -)
    fi
    TTL=""
    if [ -n "$VALS" ]; then
      CODE=NOERROR
    else
      getent hosts "$HOST" >/dev/null 2>&1 && CODE=NODATA || CODE=NXDOMAIN
    fi
  else
    CODE=NO_TOOL; VALS=""; TTL=""
  fi
  T1=$(date +%s%3N 2>/dev/null || echo 0)
  MS=$((T1 - T0))
  printf 'REC=%s|%s|%s|%s|%s\\n' "$T" "$CODE" "$VALS" "$TTL" "$MS"
}
${typesToQuery.map(t => `query_one ${t}`).join('\n')}
`
  return `sh -c ${shQuote(script)}`
}

export function parseRemoteDns(stdout: string, domain: string, source: string): DiagDnsResult {
  const lines = stdout.replaceAll('\r', '').split('\n')
  let resolver = '系统默认'
  const records: DiagDnsRecord[] = []
  const validTypes = new Set<DiagDnsRecord['type']>(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'])
  for (const line of lines) {
    if (line.startsWith('RESOLVER=')) {
      resolver = line.slice(9).trim() || '系统默认'
    } else if (line.startsWith('REC=')) {
      const [typeRaw, code, valsRaw, ttlRaw, msRaw] = line.slice(4).split('|')
      const type = (validTypes.has(typeRaw as DiagDnsRecord['type']) ? typeRaw : 'A') as DiagDnsRecord['type']
      const values = valsRaw ? valsRaw.split(',').filter(Boolean) : []
      const latencyMs = Math.max(1, Number(msRaw) || 1)
      const ttl = /^\d+$/.test(ttlRaw || '') ? Number(ttlRaw) : null
      let status: DiagDnsRecord['status'] = 'nodata'
      let statusText = '无记录'
      if (values.length > 0) {
        status = 'resolved'
        statusText = '已解析'
      } else if (code === 'NXDOMAIN') {
        status = 'nxdomain'
        statusText = '域名不存在'
      } else if (code === 'ETIMEDOUT') {
        status = 'timeout'
        statusText = '查询超时'
      } else if (code === 'NO_TOOL') {
        status = 'error'
        statusText = '远端缺少 dig/getent 工具'
      }
      records.push({ type, status, statusText, values, ttl, latencyMs, code: code || 'NOERROR' })
    }
  }
  return {
    source,
    domain,
    resolver,
    protocol: 'DNS',
    records,
    timestamp: new Date().toISOString(),
  }
}

// ============================================================================
// F06: Offline DEB / RPM Installation (never guesses OS/pkg format from IP)
// ============================================================================

export function buildOfflineProbeCommand(): string {
  const script = `
export LC_ALL=C
printf 'WYL_OFFLINE_PROBE_BEGIN\\n'
OS=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
ID=$(sed -n 's/^ID=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
printf 'OS=%s\\nID=%s\\nARCH=%s\\nKERNEL=%s\\n' "\${OS:-未知}" "\${ID:-unknown}" "$(uname -m 2>/dev/null || echo 未知)" "$(uname -r 2>/dev/null || echo 未知)"
FMT=unknown; MGR=未知
if command -v dpkg >/dev/null 2>&1; then
  FMT=deb
  if command -v apt-get >/dev/null 2>&1; then MGR='apt-get · dpkg'; else MGR='dpkg'; fi
elif command -v rpm >/dev/null 2>&1; then
  FMT=rpm
  if command -v dnf >/dev/null 2>&1; then MGR='dnf · rpm'; elif command -v yum >/dev/null 2>&1; then MGR='yum · rpm'; else MGR='rpm'; fi
fi
printf 'FMT=%s\\nMGR=%s\\n' "$FMT" "$MGR"
FREE_KB=$(df -Pk /tmp 2>/dev/null | awk 'NR==2 {print $(NF-2)}')
printf 'FREE_KB=%s\\n' "\${FREE_KB:-}"
if [ "$(id -u)" -eq 0 ]; then
  printf 'PRIV=1\\nPRIV_DETAIL=root 直接执行\\n'
elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  printf 'PRIV=1\\nPRIV_DETAIL=sudo 免密授权\\n'
else
  printf 'PRIV=0\\nPRIV_DETAIL=当前用户无 root 或免密 sudo 权限\\n'
fi
printf 'WYL_OFFLINE_PROBE_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseOfflineProbe(stdout: string, hostName: string, hostAddr: string): OfflineHostProbe {
  const body = stdout.replaceAll('\r', '').match(/WYL_OFFLINE_PROBE_BEGIN\n([\s\S]*?)\nWYL_OFFLINE_PROBE_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  for (const line of body.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) map.set(line.slice(0, i), line.slice(i + 1).trim())
  }
  const freeKb = Number(map.get('FREE_KB') || '')
  const fmtRaw = map.get('FMT') || 'unknown'
  return {
    hostName,
    hostAddr,
    osName: map.get('OS') || '未知',
    distroId: map.get('ID') || 'unknown',
    arch: map.get('ARCH') || '未知',
    kernel: map.get('KERNEL') || '未知',
    pkgFormat: fmtRaw === 'deb' || fmtRaw === 'rpm' ? fmtRaw : 'unknown',
    pkgManager: map.get('MGR') || '未知',
    freeBytes: Number.isFinite(freeKb) && freeKb > 0 ? freeKb * 1024 : null,
    hasPrivilege: map.get('PRIV') === '1',
    privilegeDetail: map.get('PRIV_DETAIL') || '未知',
    probedAt: formatTimestamp(),
  }
}

export function buildOfflinePreflightCommand(
  remoteDir: string,
  fileNames: string[],
  pkgFormat: 'deb' | 'rpm',
): string {
  const qDir = shQuote(validateRemoteDir(remoteDir))
  const qFiles = fileNames.map(f => shQuote(`${validateRemoteDir(remoteDir)}/${f}`)).join(' ')
  const script = `
export LC_ALL=C
DIR=${qDir}
printf 'WYL_OFF_PRE_BEGIN\\n'
printf '%s\\n' '---SHA---'
for f in ${qFiles}; do
  sha256sum "$f" 2>&1 || true
done
printf '%s\\n' '---DRYRUN---'
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo -n"; fi
${pkgFormat === 'deb'
    ? `
if command -v apt-get >/dev/null 2>&1; then
  apt-get -s --no-download -o Dir::Etc::sourcelist=/dev/null -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 install ${qFiles} 2>&1
  RC=$?
  printf '\\nDRYRUN_RC=%s\\n' "$RC"
elif command -v dpkg >/dev/null 2>&1; then
  $SUDO dpkg --dry-run -i ${qFiles} 2>&1
  RC=$?
  printf '\\nDRYRUN_RC=%s\\n' "$RC"
else
  echo '缺少 apt-get/dpkg 工具'; printf 'DRYRUN_RC=127\\n'
fi`
    : `
if command -v rpm >/dev/null 2>&1; then
  $SUDO rpm -Uvh --test ${qFiles} 2>&1
  RC=$?
  printf '\\nDRYRUN_RC=%s\\n' "$RC"
else
  echo '缺少 rpm 工具'; printf 'DRYRUN_RC=127\\n'
fi`}
printf 'WYL_OFF_PRE_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseOfflinePreflight(
  stdout: string,
  taskId: string,
  remoteDir: string,
  localFiles: Array<{ name: string; sha256: string }>,
): OfflinePreflightResult {
  const checkedAt = formatTimestamp()
  const body = stdout.replaceAll('\r', '').match(/WYL_OFF_PRE_BEGIN\n([\s\S]*?)\nWYL_OFF_PRE_END/)?.[1] ?? stdout
  const shaPart = section(body, 'SHA')
  const dryPart = section(body, 'DRYRUN')

  const remoteHashes = new Map<string, string>()
  for (const line of shaPart.split('\n')) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+(.+)$/i)
    if (m) {
      const baseName = m[2].trim().split('/').pop() || m[2].trim()
      remoteHashes.set(baseName, m[1].toLowerCase())
    }
  }

  const checksumResults = localFiles.map(f => {
    const remoteSha256 = remoteHashes.get(f.name) || ''
    return {
      name: f.name,
      localSha256: f.sha256.toLowerCase(),
      remoteSha256,
      matched: !!remoteSha256 && remoteSha256 === f.sha256.toLowerCase(),
    }
  })

  const rcMatch = dryPart.match(/DRYRUN_RC=(\d+)/)
  const rc = rcMatch ? Number(rcMatch[1]) : 1
  const cleanDry = dryPart.replace(/\n?DRYRUN_RC=\d+\s*$/, '').trim()

  const missingDependencies: string[] = []
  for (const line of cleanDry.split('\n')) {
    if (/depends on|Depends:|is needed by|dependency problems|unmet dependencies|not installable|未满足的依赖/i.test(line)) {
      missingDependencies.push(line.trim())
    }
  }

  const plannedChanges = cleanDry
    .split('\n')
    .filter(l => /Unpacking|Preparing|Setting up|Selecting|Upgrading|Verifying|^Inst |^Conf /i.test(l.trim()))
    .map(l => l.trim())

  const allChecksumOk = checksumResults.every(c => c.matched)
  const passed = allChecksumOk && rc === 0
  let error = ''
  if (!allChecksumOk) error = '远端文件 SHA-256 校验与本机不一致，已阻止安装。'
  else if (missingDependencies.length) error = '检测到缺少离线依赖或版本冲突，禁止静默联网安装。'
  else if (rc !== 0) error = '离线预检未通过（架构不匹配、包损坏或权限不足）。'

  return {
    taskId,
    remoteDir,
    passed,
    checksumResults,
    missingDependencies,
    plannedChanges,
    rawOutput: cleanDry,
    error,
    checkedAt,
  }
}

export function buildOfflineInstallCommand(
  remoteDir: string,
  fileNames: string[],
  pkgFormat: 'deb' | 'rpm',
): string {
  const qFiles = fileNames.map(f => shQuote(`${validateRemoteDir(remoteDir)}/${f}`)).join(' ')
  const script = `
export LC_ALL=C
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo -n"; fi
${pkgFormat === 'deb'
    ? `$SUDO dpkg -i ${qFiles} 2>&1`
    : `$SUDO rpm -Uvh ${qFiles} 2>&1`}
`
  return `sh -c ${shQuote(script)}`
}

export function buildOfflineCleanupCommand(remoteDir: string): string {
  const dir = validateRemoteDir(remoteDir)
  if (!dir.startsWith('/tmp/wyl-offline-')) throw new Error('仅允许清理本任务的临时目录')
  return `rm -rf -- ${shQuote(dir)}`
}

// ============================================================================
// F08: Remote tcpdump Packet Capture with Remote-Enforced Limits
// ============================================================================

export function buildCapturePreflightCommand(): string {
  const script = `
export LC_ALL=C
printf 'WYL_CAP_PRE_BEGIN\\n'
OS=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
printf 'OS=%s\\n' "\${OS:-未知}"
if command -v tcpdump >/dev/null 2>&1; then
  VER=$(tcpdump --version 2>&1 | head -n 1)
  printf 'TCPDUMP=1\\nVER=%s\\n' "$VER"
else
  printf 'TCPDUMP=0\\nVER=\\n'
fi
command -v timeout >/dev/null 2>&1 && printf 'TIMEOUT=1\\n' || printf 'TIMEOUT=0\\n'
SUDO=""
if [ "$(id -u)" -eq 0 ]; then
  printf 'PERM=1\\nPERM_NOTE=root 直接抓包\\n'
elif command -v sudo >/dev/null 2>&1 && sudo -n tcpdump --version >/dev/null 2>&1; then
  SUDO="sudo -n"
  printf 'PERM=1\\nPERM_NOTE=sudo 免密运行 tcpdump\\n'
elif command -v getcap >/dev/null 2>&1 && getcap "$(command -v tcpdump 2>/dev/null)" 2>/dev/null | grep -q cap_net_raw; then
  printf 'PERM=1\\nPERM_NOTE=tcpdump 具备 cap_net_raw 权限\\n'
else
  printf 'PERM=0\\nPERM_NOTE=当前用户缺少抓包权限（需 root、sudo tcpdump 或 cap_net_raw）\\n'
fi
printf '%s\\n' '---IFACES---'
if command -v ip >/dev/null 2>&1; then
  ip -o link show 2>/dev/null | awk -F': ' '{print $2}' | sed 's/@.*//'
elif command -v tcpdump >/dev/null 2>&1; then
  $SUDO tcpdump -D 2>/dev/null | sed 's/^[0-9]*\\.//' | awk '{print $1}'
fi
printf 'WYL_CAP_PRE_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseCapturePreflight(stdout: string, hostName: string, hostAddr: string): CapturePreflight {
  const body = stdout.replaceAll('\r', '').match(/WYL_CAP_PRE_BEGIN\n([\s\S]*?)\nWYL_CAP_PRE_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  const ifaceLines: string[] = []
  let inIfaces = false
  for (const line of body.split('\n')) {
    if (line === '---IFACES---') {
      inIfaces = true
      continue
    }
    if (inIfaces) {
      const n = line.trim()
      if (n) ifaceLines.push(n)
    } else {
      const i = line.indexOf('=')
      if (i > 0) map.set(line.slice(0, i), line.slice(i + 1).trim())
    }
  }
  return {
    hostName,
    hostAddr,
    osName: map.get('OS') || '未知',
    tcpdumpAvailable: map.get('TCPDUMP') === '1',
    tcpdumpVersion: map.get('VER') || '',
    hasPermission: map.get('PERM') === '1',
    permissionNote: map.get('PERM_NOTE') || '未知',
    hasTimeout: map.get('TIMEOUT') === '1',
    interfaces: ifaceLines.length ? [...new Set(['any', ...ifaceLines])] : ['any'],
    checkedAt: formatTimestamp(),
  }
}

export function buildCaptureFilterExpr(filter: CaptureFilter): string {
  const parts: string[] = []
  if (filter.protocol && filter.protocol !== 'any') {
    if (!['tcp', 'udp', 'icmp'].includes(filter.protocol)) throw new Error('不支持的协议过滤')
    parts.push(filter.protocol)
  }
  if (filter.peerHost.trim()) {
    const h = validateHostToken(filter.peerHost)
    parts.push(`host ${h}`)
  }
  if (filter.port.trim()) {
    const p = Number(filter.port.trim())
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('抓包端口必须在 1–65535 之间')
    parts.push(`port ${p}`)
  }
  if (filter.excludeCurrentSsh) {
    const sp = Number.isInteger(filter.sshPort) && filter.sshPort > 0 ? filter.sshPort : 22
    parts.push(`not (tcp port ${sp})`)
  }
  return parts.join(' and ')
}

export function buildCaptureStartCommand(
  taskId: string,
  filter: CaptureFilter,
  fileName: string,
): { command: string; remoteDir: string; remoteFile: string; filterExpr: string } {
  if (!/^[A-Za-z0-9_-]{4,48}$/.test(taskId)) throw new Error('无效的抓包任务编号')
  const iface = filter.iface.trim() || 'any'
  if (!/^[A-Za-z0-9_.:-]+$/.test(iface)) throw new Error('无效的网卡名称')
  const durationSec = Math.max(5, Math.min(300, Math.floor(filter.durationSec || 30)))
  const maxSizeMiB = Math.max(1, Math.min(100, Math.floor(filter.maxSizeMiB || 20)))
  const filterExpr = buildCaptureFilterExpr(filter)
  const remoteDir = `/tmp/wyl-cap-${taskId}`
  const remoteFile = `${remoteDir}/${fileName}`
  const maxBytes = maxSizeMiB * 1024 * 1024

  // Remote-enforced dual limits (duration & file size) inside detached supervisor,
  // guaranteeing termination even if client disconnects immediately.
  const runner = `
export LC_ALL=C
umask 077
DIR=${shQuote(remoteDir)}
PCAP=${shQuote(remoteFile)}
mkdir -p "$DIR"
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n tcpdump --version >/dev/null 2>&1; then SUDO="sudo -n"; fi
echo "running" > "$DIR/state"
date +%s > "$DIR/started"
nohup sh -c '
  DIR="$1"; PCAP="$2"; IFACE="$3"; DUR="$4"; MAXB="$5"; EXPR="$6"; SUDO="$7"
  if [ -n "$EXPR" ]; then
    $SUDO tcpdump -i "$IFACE" -U -n -s 0 -w "$PCAP" $EXPR > "$DIR/tcpdump.log" 2>&1 &
  else
    $SUDO tcpdump -i "$IFACE" -U -n -s 0 -w "$PCAP" > "$DIR/tcpdump.log" 2>&1 &
  fi
  TPID=$!
  echo "$TPID" > "$DIR/pid"
  START=$(date +%s)
  REASON="completed"
  stop_cap() {
    $SUDO pkill -INT -P "$TPID" 2>/dev/null || true
    $SUDO kill -INT "$TPID" 2>/dev/null || kill -INT "$TPID" 2>/dev/null || true
  }
  while kill -0 "$TPID" 2>/dev/null; do
    NOW=$(date +%s)
    ELAPSED=$((NOW - START))
    SZ=$(wc -c < "$PCAP" 2>/dev/null || echo 0)
    if [ "$ELAPSED" -ge "$DUR" ]; then
      REASON="time_limit"
      stop_cap
      break
    fi
    if [ "$SZ" -ge "$MAXB" ]; then
      REASON="size_limit"
      stop_cap
      break
    fi
    sleep 1
  done
  wait "$TPID" 2>/dev/null || true
  if [ -f "$PCAP" ]; then
    $SUDO chmod 644 "$PCAP" 2>/dev/null || chmod 644 "$PCAP" 2>/dev/null || true
  fi
  echo "$REASON" > "$DIR/state"
  date +%s > "$DIR/finished"
' _ "$DIR" "$PCAP" ${shQuote(iface)} ${durationSec} ${maxBytes} ${shQuote(filterExpr)} "$SUDO" >/dev/null 2>&1 < /dev/null &
sleep 1
cat "$DIR/state" 2>/dev/null || echo "running"
`
  return {
    command: `sh -c ${shQuote(runner)}`,
    remoteDir,
    remoteFile,
    filterExpr,
  }
}

export function buildCaptureStatusCommand(remoteDir: string, remoteFile: string): string {
  const dir = validateRemoteDir(remoteDir)
  const file = validateRemoteDir(remoteFile)
  const script = `
export LC_ALL=C
DIR=${shQuote(dir)}; PCAP=${shQuote(file)}
STATE=$(cat "$DIR/state" 2>/dev/null || echo missing)
STARTED=$(cat "$DIR/started" 2>/dev/null || echo 0)
NOW=$(date +%s)
FINISHED=$(cat "$DIR/finished" 2>/dev/null || echo 0)
SZ=$(wc -c < "$PCAP" 2>/dev/null || echo 0)
LOG=$(tail -n 12 "$DIR/tcpdump.log" 2>/dev/null || true)
printf 'STATE=%s\\nSTARTED=%s\\nNOW=%s\\nFINISHED=%s\\nSIZE=%s\\n---LOG---\\n%s\\n' "$STATE" "$STARTED" "$NOW" "$FINISHED" "$SZ" "$LOG"
`
  return `sh -c ${shQuote(script)}`
}

export function buildCaptureStopCommand(remoteDir: string): string {
  const dir = validateRemoteDir(remoteDir)
  if (!dir.startsWith('/tmp/wyl-cap-')) throw new Error('无效的抓包任务目录')
  const script = `
DIR=${shQuote(dir)}
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo -n"; fi
PID=$(cat "$DIR/pid" 2>/dev/null || true)
if [ -n "$PID" ]; then
  $SUDO kill -INT "$PID" 2>/dev/null || kill -INT "$PID" 2>/dev/null || true
  sleep 1
  $SUDO kill -TERM "$PID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null || true
fi
echo "stopped" > "$DIR/state"
`
  return `sh -c ${shQuote(script)}`
}

export function buildCaptureCleanupCommand(remoteDir: string): string {
  const dir = validateRemoteDir(remoteDir)
  if (!dir.startsWith('/tmp/wyl-cap-')) throw new Error('仅允许清理本抓包任务的临时目录')
  const script = `
DIR=${shQuote(dir)}
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo -n"; fi
$SUDO rm -rf -- "$DIR" 2>/dev/null || rm -rf -- "$DIR"
`
  return `sh -c ${shQuote(script)}`
}

export function buildCaptureListLeftoversCommand(): string {
  const script = `
export LC_ALL=C
for d in /tmp/wyl-cap-*; do
  [ -d "$d" ] || continue
  ID=$(basename "$d" | sed 's/^wyl-cap-//')
  ST=$(cat "$d/state" 2>/dev/null || echo unknown)
  PCAP=$(ls "$d"/*.pcap 2>/dev/null | head -n 1)
  SZ=$([ -n "$PCAP" ] && wc -c < "$PCAP" 2>/dev/null || echo 0)
  printf '%s|%s|%s|%s\\n' "$ID" "$ST" "\${PCAP:-}" "$SZ"
done
`
  return `sh -c ${shQuote(script)}`
}

// ============================================================================
// F14 & F15: Application Deployment, Preflight, Rolling Upgrade & Rollback
// ============================================================================

export function buildDeployPreflightCommand(env: EnvironmentConfig): string {
  const dir = validateRemoteDir(env.deployDir)
  const svc = validateServiceName(env.serviceName)
  const targetFile = env.targetFileName.trim() || 'app.jar'
  const script = `
export LC_ALL=C
DIR=${shQuote(dir)}
SVC=${shQuote(svc)}
TARGET="$DIR/"${shQuote(targetFile)}
printf 'WYL_DEP_PRE_BEGIN\\n'
OS=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
printf 'OS=%s\\n' "\${OS:-未知}"
if [ -d "$DIR" ]; then
  printf 'DIR_EXISTS=1\\n'
  if [ -w "$DIR" ]; then printf 'WRITABLE=1\\n'; else printf 'WRITABLE=0\\n'; fi
  FREE_KB=$(df -Pk "$DIR" 2>/dev/null | awk 'NR==2 {print $(NF-2)}')
else
  printf 'DIR_EXISTS=0\\nWRITABLE=0\\n'
  FREE_KB=$(df -Pk / 2>/dev/null | awk 'NR==2 {print $(NF-2)}')
fi
printf 'FREE_KB=%s\\n' "\${FREE_KB:-}"
VER=""
if [ -f "$DIR/.wyl-current-version" ]; then
  VER=$(cat "$DIR/.wyl-current-version" 2>/dev/null | head -n 1)
elif [ -f "$TARGET" ]; then
  VER="已存在(未标记版本)"
else
  VER="未安装"
fi
printf 'CURRENT_VER=%s\\n' "$VER"
if command -v systemctl >/dev/null 2>&1; then
  ST=$(systemctl is-active "$SVC" 2>/dev/null || true)
  printf 'SVC_STATUS=%s\\n' "\${ST:-unknown}"
else
  printf 'SVC_STATUS=no-systemd\\n'
fi
printf 'WYL_DEP_PRE_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseDeployPreflight(
  stdout: string,
  meta: { hostId: string; hostName: string; hostAddr: string; sessionTabId: string; minFreeBytes?: number },
): PreflightHostResult {
  const body = stdout.replaceAll('\r', '').match(/WYL_DEP_PRE_BEGIN\n([\s\S]*?)\nWYL_DEP_PRE_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  for (const line of body.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) map.set(line.slice(0, i), line.slice(i + 1).trim())
  }
  const dirExists = map.get('DIR_EXISTS') === '1'
  const writable = map.get('WRITABLE') === '1'
  const freeKb = Number(map.get('FREE_KB') || '')
  const freeBytes = Number.isFinite(freeKb) && freeKb > 0 ? freeKb * 1024 : null
  const minBytes = meta.minFreeBytes ?? 50 * 1024 * 1024
  const spaceOk = freeBytes === null || freeBytes >= minBytes
  const error = !dirExists
    ? '部署目录不存在'
    : !writable
      ? 'EACCES · 当前登录用户对部署目录无写入权限'
      : !spaceOk
        ? '目标目录可用磁盘空间不足'
        : ''
  return {
    hostId: meta.hostId,
    hostName: meta.hostName,
    hostAddr: meta.hostAddr,
    sessionTabId: meta.sessionTabId,
    connected: true,
    dirExists,
    writable,
    freeBytes,
    currentVersion: map.get('CURRENT_VER') || '未知',
    serviceStatus: map.get('SVC_STATUS') || '未知',
    osName: map.get('OS') || '未知',
    passed: dirExists && writable && spaceOk,
    error,
    checkedAt: formatTimestamp(),
  }
}

export function buildDeployApplyCommand(params: {
  deployDir: string
  targetFileName: string
  stagingRemotePath: string
  expectedSha256: string
  newVersion: string
  backupId: string
  serviceName: string
  restartCommand: string
}): string {
  const dir = validateRemoteDir(params.deployDir)
  const svc = validateServiceName(params.serviceName)
  const target = `${dir}/${params.targetFileName.trim() || 'app.jar'}`
  const staging = validateRemoteDir(params.stagingRemotePath)
  const backupDir = `${dir}/backups`
  const backupPath = `${backupDir}/${params.backupId}.jar`
  const restartCmd = params.restartCommand.trim()
    || `if [ "$(id -u)" -eq 0 ]; then systemctl restart ${shQuote(svc)}; else sudo -n systemctl restart ${shQuote(svc)}; fi`

  const script = `
set -e
export LC_ALL=C
DIR=${shQuote(dir)}
TARGET=${shQuote(target)}
STAGING=${shQuote(staging)}
BDIR=${shQuote(backupDir)}
BPATH=${shQuote(backupPath)}
EXPECTED=${shQuote(params.expectedSha256.toLowerCase())}
ACTUAL=$(sha256sum "$STAGING" | awk '{print $1}')
if [ "$ACTUAL" != "$EXPECTED" ]; then
  rm -f "$STAGING"
  echo "WYL_SHA_MISMATCH actual=$ACTUAL" >&2
  exit 21
fi
echo "WYL_STEP=SHA_OK $ACTUAL"
mkdir -p "$BDIR"
if [ -f "$TARGET" ]; then
  cp -p "$TARGET" "$BPATH"
  BSHA=$(sha256sum "$BPATH" | awk '{print $1}')
  echo "WYL_BACKUP=$BPATH|$BSHA"
else
  echo "WYL_BACKUP=NONE|"
fi
mv -f "$STAGING" "$TARGET"
printf '%s\\n' ${shQuote(params.newVersion)} > "$DIR/.wyl-current-version"
echo "WYL_STEP=SWITCHED"
${restartCmd}
echo "WYL_STEP=RESTARTED"
`
  return `sh -c ${shQuote(script)}`
}

export function buildHealthCheckCommand(env: EnvironmentConfig): string {
  const hc = env.healthCheck
  if (hc.mode === 'command' && hc.command.trim()) {
    return hc.command.trim()
  }
  const url = hc.url.trim() || 'http://127.0.0.1:8080/health'
  const timeout = Math.max(2, Math.min(30, Math.floor(hc.timeoutSec || 10)))
  const script = `
export LC_ALL=C
URL=${shQuote(url)}
if command -v curl >/dev/null 2>&1; then
  BODY=$(curl -sS -m ${timeout} -w '\\nWYL_HTTP_CODE=%{http_code}' "$URL" 2>&1) || true
  printf '%s\\n' "$BODY"
else
  echo 'WYL_HTTP_CODE=000'
  echo '缺少 curl 工具'
fi
`
  return `sh -c ${shQuote(script)}`
}

export function parseHealthCheck(stdout: string, env: EnvironmentConfig): { ok: boolean; summary: string; body: string } {
  const clean = stdout.replaceAll('\r', '').trim()
  if (env.healthCheck.mode === 'command') {
    const contains = env.healthCheck.expectedBodyContains.trim()
    const ok = !contains || clean.includes(contains)
    return { ok, summary: ok ? '命令健康检查通过' : `输出未包含预期关键字 (${contains})`, body: clean }
  }
  const codeMatch = clean.match(/WYL_HTTP_CODE=(\d{3})/)
  const code = codeMatch ? Number(codeMatch[1]) : 0
  const body = clean.replace(/\n?WYL_HTTP_CODE=\d{3}\s*$/, '').trim()
  const expectedCode = env.healthCheck.expectedStatus || 200
  const contains = env.healthCheck.expectedBodyContains.trim()
  const codeOk = code === expectedCode
  const bodyOk = !contains || body.includes(contains)
  const ok = codeOk && bodyOk
  const summary = code === 0
    ? '健康检查连接失败（HTTP 000）'
    : ok
      ? `HTTP ${code} · 匹配预期`
      : `HTTP ${code}（预期 ${expectedCode}${contains ? ` 且包含 ${contains}` : ''}）`
  return { ok, summary, body }
}

export function buildRollbackPreflightCommand(backupPath: string, expectedSha256: string, deployDir: string): string {
  const bp = validateRemoteDir(backupPath)
  const dir = validateRemoteDir(deployDir)
  const script = `
export LC_ALL=C
BP=${shQuote(bp)}
DIR=${shQuote(dir)}
if [ ! -f "$BP" ]; then
  echo 'EXISTS=0'
  exit 0
fi
echo 'EXISTS=1'
echo "WRITABLE=$([ -w "$DIR" ] && echo 1 || echo 0)"
SHA=$(sha256sum "$BP" | awk '{print $1}')
echo "SHA=$SHA"
echo "MATCH=$([ "$SHA" = ${shQuote(expectedSha256.toLowerCase())} ] && echo 1 || echo 0)"
`
  return `sh -c ${shQuote(script)}`
}

export function buildRollbackApplyCommand(params: {
  deployDir: string
  targetFileName: string
  backupPath: string
  expectedSha256: string
  restoreVersion: string
  serviceName: string
  restartCommand: string
}): string {
  const dir = validateRemoteDir(params.deployDir)
  const target = `${dir}/${params.targetFileName.trim() || 'app.jar'}`
  const bp = validateRemoteDir(params.backupPath)
  const svc = validateServiceName(params.serviceName)
  const restartCmd = params.restartCommand.trim()
    || `if [ "$(id -u)" -eq 0 ]; then systemctl restart ${shQuote(svc)}; else sudo -n systemctl restart ${shQuote(svc)}; fi`

  const script = `
set -e
export LC_ALL=C
DIR=${shQuote(dir)}
TARGET=${shQuote(target)}
BP=${shQuote(bp)}
ACTUAL=$(sha256sum "$BP" | awk '{print $1}')
if [ "$ACTUAL" != ${shQuote(params.expectedSha256.toLowerCase())} ]; then
  echo "WYL_BACKUP_SHA_MISMATCH" >&2
  exit 22
fi
cp -p "$BP" "$TARGET.wyl-restore-tmp"
mv -f "$TARGET.wyl-restore-tmp" "$TARGET"
printf '%s\\n' ${shQuote(params.restoreVersion)} > "$DIR/.wyl-current-version"
echo "WYL_STEP=RESTORED"
${restartCmd}
echo "WYL_STEP=RESTARTED"
`
  return `sh -c ${shQuote(script)}`
}
