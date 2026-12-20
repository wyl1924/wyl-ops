import React, { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Cable,
  Download,
  Globe,
  Lock,
  Network,
  Radio,
  RefreshCw,
  Route,
  ScanLine,
  Square,
  Stethoscope,
  Trash2,
} from 'lucide-react'
import {
  buildRemoteHttpCommand,
  buildRemoteMtrCommand,
  buildRemoteNetworkDetailCommand,
  buildRemoteTlsCommand,
  buildRemoteTracerouteCommand,
  parseRemoteHttp,
  parseRemoteMtr,
  parseRemoteNetworkDetail,
  parseRemoteTls,
  parseRemoteTraceroute,
} from '../core/advancedOps.ts'
import {
  buildCaptureCleanupCommand,
  buildCaptureFilterExpr,
  buildCaptureListLeftoversCommand,
  buildCapturePreflightCommand,
  buildCaptureStartCommand,
  buildCaptureStatusCommand,
  buildCaptureStopCommand,
  buildRemoteDnsCommand,
  buildRemotePingCommand,
  buildRemoteTcpCommand,
  parseCapturePreflight,
  parseRemoteDns,
  parseRemotePing,
  parseRemoteTcp,
} from '../core/remoteOps.ts'
import { formatBytes, formatTimestamp, uid } from '../core/store.ts'
import type {
  CaptureFilter,
  CapturePreflight,
  CaptureTask,
  DiagDnsResult,
  DiagHistoryEntry,
  DiagHttpResult,
  DiagMtrResult,
  DiagPingResult,
  DiagTcpResult,
  DiagTlsResult,
  DiagTracerouteResult,
  HostProfile,
  RemoteNetDetails,
  SessionTab,
} from '../core/types.ts'
import { CopyButton, Notice, ProgressBar, SparkChart, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface Props {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  initialSourceTabId?: string
  initialSubTab?: 'ping' | 'tcp' | 'dns' | 'traceroute' | 'mtr' | 'http' | 'tls' | 'netdet' | 'capture' | 'history'
  history: DiagHistoryEntry[]
  demoMode: boolean
  onRecordHistory: (entry: DiagHistoryEntry) => void
  onOpenServiceCheck?: (hostName: string, serviceName: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function NetworkDiagView({
  sessionTabs,
  profiles,
  initialSourceTabId,
  initialSubTab = 'ping',
  history,
  demoMode,
  onRecordHistory,
  onOpenServiceCheck,
  onAddNotification,
}: Props) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [subTab, setSubTab] = useState<'ping' | 'tcp' | 'dns' | 'traceroute' | 'mtr' | 'http' | 'tls' | 'netdet' | 'capture' | 'history'>(initialSubTab)
  const [sourceId, setSourceId] = useState<string>(initialSourceTabId && sshSessions.some(s => s.tabId === initialSourceTabId) ? initialSourceTabId : 'local')

  // F11 Ping / TCP / DNS state
  const [pingHost, setPingHost] = useState('127.0.0.1')
  const [pingCount, setPingCount] = useState('4')
  const [pingInterval, setPingInterval] = useState('1')
  const [pingTimeout, setPingTimeout] = useState('2')
  const [pingRunning, setPingRunning] = useState(false)
  const [pingOpId, setPingOpId] = useState('')
  const [pingResult, setPingResult] = useState<DiagPingResult | null>(null)

  const [tcpHost, setTcpHost] = useState('127.0.0.1')
  const [tcpPort, setTcpPort] = useState('22')
  const [tcpTimeout, setTcpTimeout] = useState('3')
  const [tcpRunning, setTcpRunning] = useState(false)
  const [tcpResult, setTcpResult] = useState<DiagTcpResult | null>(null)

  const [dnsDomain, setDnsDomain] = useState('localhost')
  const [dnsType, setDnsType] = useState<'A+AAAA' | 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS'>('A+AAAA')
  const [dnsServer, setDnsServer] = useState('')
  const [dnsRunning, setDnsRunning] = useState(false)
  const [dnsResult, setDnsResult] = useState<DiagDnsResult | null>(null)

  // Section 3.5 Advanced Diagnostics state
  const [traceHost, setTraceHost] = useState('127.0.0.1')
  const [traceMaxHops, setTraceMaxHops] = useState('15')
  const [traceOpId, setTraceOpId] = useState('')
  const [traceRunning, setTraceRunning] = useState(false)
  const [traceResult, setTraceResult] = useState<DiagTracerouteResult | null>(null)

  const [mtrHost, setMtrHost] = useState('127.0.0.1')
  const [mtrCycles, setMtrCycles] = useState('5')
  const [mtrRunning, setMtrRunning] = useState(false)
  const [mtrResult, setMtrResult] = useState<DiagMtrResult | null>(null)

  const [httpUrl, setHttpUrl] = useState('http://127.0.0.1:8080/health')
  const [httpMethod, setHttpMethod] = useState<'GET' | 'HEAD'>('GET')
  const [httpRunning, setHttpRunning] = useState(false)
  const [httpResult, setHttpResult] = useState<DiagHttpResult | null>(null)

  const [tlsHost, setTlsHost] = useState('example.com')
  const [tlsPort, setTlsPort] = useState('443')
  const [tlsRunning, setTlsRunning] = useState(false)
  const [tlsResult, setTlsResult] = useState<DiagTlsResult | null>(null)

  const [netDetRunning, setNetDetRunning] = useState(false)
  const [netDetResult, setNetDetResult] = useState<RemoteNetDetails | null>(null)
  const [netDetHideVirtual, setNetDetHideVirtual] = useState(false)
  const [netDetFilter, setNetDetFilter] = useState('')

  const [diagError, setDiagError] = useState('')

  // F08 Remote Capture state
  const [capSessionId, setCapSessionId] = useState(initialSourceTabId || sshSessions[0]?.tabId || '')
  const capSession = sshSessions.find(s => s.tabId === capSessionId) || sshSessions[0] || null
  const capProfile = profiles.find(p => p.id === capSession?.profileId)
  const [capPreflight, setCapPreflight] = useState<CapturePreflight | null>(null)
  const [capFilter, setCapFilter] = useState<CaptureFilter>({
    iface: 'any',
    protocol: 'any',
    peerHost: '',
    port: '',
    excludeCurrentSsh: true,
    sshPort: capProfile?.port || 22,
    durationSec: 30,
    maxSizeMiB: 20,
  })
  const [capStep, setCapStep] = useState<'setup' | 'confirm' | 'running' | 'done'>('setup')
  const [capAck, setCapAck] = useState(false)
  const [capTask, setCapTask] = useState<CaptureTask | null>(null)
  const [capLeftovers, setCapLeftovers] = useState<Array<{ id: string; state: string; file: string; size: number }>>([])
  const [capError, setCapError] = useState('')
  const [capBusy, setCapBusy] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [])

  const selectedRemote = sourceId === 'local' ? null : sshSessions.find(s => s.tabId === sourceId) || null
  const sourceLabel = selectedRemote ? selectedRemote.title : '本机'

  async function runPing() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 Ping 测试。')
      return
    }
    setDiagError('')
    setPingRunning(true)
    const opId = uid('ping')
    setPingOpId(opId)
    try {
      let res: DiagPingResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemotePingCommand(pingHost, Number(pingCount) || 4, Number(pingInterval) || 1, Number(pingTimeout) || 2)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 45_000)
        res = parseRemotePing(execRes.stdout, pingHost.trim(), selectedRemote.title)
      } else {
        res = await bridge.diagPing({
          opId,
          host: pingHost.trim(),
          count: Number(pingCount) || 4,
          intervalSec: Number(pingInterval) || 1,
          timeoutSec: Number(pingTimeout) || 2,
        })
      }
      setPingResult(res)
      onRecordHistory({
        id: uid('dh'),
        tool: 'ping',
        source: res.source,
        target: res.target,
        statusText: res.statusText,
        tone: res.status === 'ok' ? 'green' : res.status === 'dns_failed' ? 'red' : 'amber',
        detail: res.avgMs !== null ? `平均 ${res.avgMs} ms · 丢包 ${res.lossPercent ?? 0}%` : res.statusText,
        timestamp: formatTimestamp(res.timestamp),
      })
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setPingRunning(false)
      setPingOpId('')
    }
  }

  async function abortPing() {
    if (pingOpId && !selectedRemote) {
      await bridge.diagAbort(pingOpId).catch(() => {})
    }
  }

  async function runTcp() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 TCP 测试。')
      return
    }
    setDiagError('')
    setTcpRunning(true)
    try {
      const p = Number(tcpPort)
      let res: DiagTcpResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemoteTcpCommand(tcpHost, p, Number(tcpTimeout) || 3)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 30_000)
        res = parseRemoteTcp(execRes.stdout, tcpHost.trim(), p, selectedRemote.title)
      } else {
        res = await bridge.diagTcp({
          host: tcpHost.trim(),
          port: p,
          timeoutMs: (Number(tcpTimeout) || 3) * 1000,
        })
      }
      setTcpResult(res)
      onRecordHistory({
        id: uid('dh'),
        tool: 'tcp',
        source: res.source,
        target: `${res.target}:${res.port}`,
        statusText: res.statusText,
        tone: res.ok ? 'green' : res.status === 'timeout' ? 'amber' : 'red',
        detail: res.ok ? `${res.latencyMs} ms` : res.rawError || res.statusText,
        timestamp: formatTimestamp(res.timestamp),
      })
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setTcpRunning(false)
    }
  }

  async function runDns() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 DNS 查询。')
      return
    }
    setDiagError('')
    setDnsRunning(true)
    try {
      let res: DiagDnsResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemoteDnsCommand(dnsDomain, dnsType, dnsServer)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 20_000)
        res = parseRemoteDns(execRes.stdout, dnsDomain.trim(), selectedRemote.title)
      } else {
        res = await bridge.diagDns({ domain: dnsDomain.trim(), recordType: dnsType, dnsServer: dnsServer.trim() || undefined })
      }
      setDnsResult(res)
      const anyResolved = res.records.some(r => r.status === 'resolved')
      const anyNx = res.records.some(r => r.status === 'nxdomain')
      onRecordHistory({
        id: uid('dh'),
        tool: 'dns',
        source: res.source,
        target: res.domain,
        statusText: anyResolved ? '已解析' : anyNx ? '域名不存在' : '无记录/异常',
        tone: anyResolved ? 'green' : anyNx ? 'red' : 'amber',
        detail: res.records.flatMap(r => r.values).join(', ') || res.records.map(r => `${r.type}:${r.statusText}`).join(' · '),
        timestamp: formatTimestamp(res.timestamp),
      })
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setDnsRunning(false)
    }
  }

  // Section 3.5 Advanced Diagnostic runners
  async function runTraceroute() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行路由跟踪。')
      return
    }
    setDiagError('')
    setTraceRunning(true)
    const opId = uid('trc')
    setTraceOpId(opId)
    try {
      let res: DiagTracerouteResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemoteTracerouteCommand(traceHost, Number(traceMaxHops) || 15, 2)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 60_000)
        res = parseRemoteTraceroute(execRes.stdout, traceHost.trim(), selectedRemote.title)
      } else {
        res = await bridge.diagTraceroute({ opId, host: traceHost.trim(), maxHops: Number(traceMaxHops) || 15, probes: 2 })
      }
      setTraceResult(res)
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setTraceRunning(false)
      setTraceOpId('')
    }
  }

  async function runMtr() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 MTR 诊断。')
      return
    }
    const targetSess = selectedRemote || sshSessions[0]
    if (!targetSess?.runtimeId) {
      setDiagError('MTR 诊断需要在已连接的 Linux 服务器上执行，请先选择或连接一台 SSH 主机。')
      return
    }
    setDiagError('')
    setMtrRunning(true)
    try {
      const cmd = buildRemoteMtrCommand(mtrHost, Number(mtrCycles) || 5)
      const execRes = await bridge.exec(targetSess.runtimeId, cmd, 60_000)
      setMtrResult(parseRemoteMtr(execRes.stdout, mtrHost.trim(), targetSess.title))
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setMtrRunning(false)
    }
  }

  async function runHttpCheck() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 HTTP/HTTPS 检测。')
      return
    }
    setDiagError('')
    setHttpRunning(true)
    try {
      let res: DiagHttpResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemoteHttpCommand(httpUrl, httpMethod, 8)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 25_000)
        res = parseRemoteHttp(execRes.stdout, httpUrl.trim(), selectedRemote.title)
      } else {
        res = await bridge.diagHttp({ url: httpUrl.trim(), method: httpMethod, timeoutMs: 8000 })
      }
      setHttpResult(res)
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setHttpRunning(false)
    }
  }

  async function runTlsCheck() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式后执行 TLS 证书检查。')
      return
    }
    setDiagError('')
    setTlsRunning(true)
    try {
      const port = Number(tlsPort) || 443
      let res: DiagTlsResult
      if (selectedRemote?.runtimeId) {
        const cmd = buildRemoteTlsCommand(tlsHost, port)
        const execRes = await bridge.exec(selectedRemote.runtimeId, cmd, 25_000)
        res = parseRemoteTls(execRes.stdout, tlsHost.trim(), port, selectedRemote.title)
      } else {
        res = await bridge.diagTls({ host: tlsHost.trim(), port, timeoutMs: 8000 })
      }
      setTlsResult(res)
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setTlsRunning(false)
    }
  }

  async function runRemoteNetDetails() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式并连接真实 Linux 主机查询网卡与路由。')
      return
    }
    const targetSess = selectedRemote || sshSessions[0]
    if (!targetSess?.runtimeId) {
      setDiagError('请先连接一台 Linux SSH 主机以查询其网卡、路由表与监听端口。')
      return
    }
    setDiagError('')
    setNetDetRunning(true)
    try {
      const execRes = await bridge.exec(targetSess.runtimeId, buildRemoteNetworkDetailCommand(), 20_000)
      setNetDetResult(parseRemoteNetworkDetail(execRes.stdout))
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err))
    } finally {
      setNetDetRunning(false)
    }
  }

  // F08 Capture functions
  async function runCapturePreflight() {
    if (!capSession?.runtimeId || demoMode) return
    setCapError('')
    setCapBusy(true)
    try {
      const res = await bridge.exec(capSession.runtimeId, buildCapturePreflightCommand(), 15_000)
      const pf = parseCapturePreflight(res.stdout, capProfile?.name || capSession.title, capProfile?.host || '')
      setCapPreflight(pf)
      setCapFilter(prev => ({ ...prev, sshPort: capProfile?.port || 22, iface: pf.interfaces[0] || 'any' }))

      // Also scan for leftover capture tasks after previous disconnects (UI-J20)
      const leftRes = await bridge.exec(capSession.runtimeId, buildCaptureListLeftoversCommand(), 10_000)
      const rows = leftRes.stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => {
          const [id, state, file, sz] = line.split('|')
          return { id, state, file, size: Number(sz) || 0 }
        })
      setCapLeftovers(rows)
    } catch (err) {
      setCapError(err instanceof Error ? err.message : String(err))
    } finally {
      setCapBusy(false)
    }
  }

  async function startRemoteCapture() {
    if (!capSession?.runtimeId || !capPreflight?.tcpdumpAvailable || !capPreflight.hasPermission || !capAck) return
    setCapError('')
    setCapBusy(true)
    try {
      const taskId = `PC_${Date.now().toString(36)}`
      const fileName = `${(capProfile?.name || capSession.title).replace(/[^A-Za-z0-9._-]/g, '_')}_${taskId}.pcap`
      const { command, remoteDir, remoteFile, filterExpr } = buildCaptureStartCommand(taskId, capFilter, fileName)
      await bridge.exec(capSession.runtimeId, command, 20_000)

      const task: CaptureTask = {
        id: taskId,
        sessionTabId: capSession.tabId,
        hostName: capProfile?.name || capSession.title,
        hostAddr: capProfile?.host || '',
        remoteDir,
        remoteFile,
        fileName,
        filterExpr,
        iface: capFilter.iface,
        durationSec: capFilter.durationSec,
        maxSizeMiB: capFilter.maxSizeMiB,
        status: 'running',
        startedAt: formatTimestamp(),
        finishedAt: '',
        elapsedSec: 0,
        sizeBytes: 0,
        packetsCaptured: null,
        localSavedPath: '',
        cleaned: false,
        logs: [`${formatTimestamp()}  已启动远端受限抓包（最长 ${capFilter.durationSec}s，最大 ${capFilter.maxSizeMiB} MiB）`],
      }
      setCapTask(task)
      setCapStep('running')

      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = setInterval(async () => {
        try {
          const stRes = await bridge.exec(capSession.runtimeId!, buildCaptureStatusCommand(remoteDir, remoteFile), 10_000)
          const map = new Map<string, string>()
          const [headPart, logPart] = stRes.stdout.split('---LOG---')
          for (const line of headPart.split('\n')) {
            const i = line.indexOf('=')
            if (i > 0) map.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
          }
          const state = map.get('STATE') || 'unknown'
          const started = Number(map.get('STARTED') || '0')
          const now = Number(map.get('NOW') || '0')
          const finished = Number(map.get('FINISHED') || '0')
          const sizeBytes = Number(map.get('SIZE') || '0')
          const elapsedSec = started > 0 ? Math.max(0, (finished > 0 ? finished : now) - started) : 0
          const pktMatch = (logPart || '').match(/(\d+)\s+packets captured/i)
          const packetsCaptured = pktMatch ? Number(pktMatch[1]) : null

          if (state !== 'running') {
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setCapTask(prev =>
              prev
                ? {
                    ...prev,
                    status: state === 'stopped' ? 'stopped' : 'completed',
                    finishedAt: formatTimestamp(),
                    elapsedSec,
                    sizeBytes,
                    packetsCaptured,
                    logs: [
                      ...prev.logs,
                      `${formatTimestamp()}  抓包结束（原因：${state === 'time_limit' ? '达到时长上限' : state === 'size_limit' ? '达到容量上限' : state === 'stopped' ? '手动停止' : state}，文件 ${formatBytes(sizeBytes)}）`,
                    ],
                  }
                : null,
            )
            setCapStep('done')
            onRecordHistory({
              id: uid('dh'),
              tool: 'capture',
              source: task.hostName,
              target: `${task.iface} (${task.filterExpr || '无额外过滤'})`,
              statusText: '抓包完成',
              tone: 'green',
              detail: formatBytes(sizeBytes),
              timestamp: formatTimestamp(),
            })
          } else {
            setCapTask(prev => (prev ? { ...prev, elapsedSec, sizeBytes, packetsCaptured } : null))
          }
        } catch {
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setCapTask(prev => (prev ? { ...prev, status: 'disconnected_unknown' } : null))
        }
      }, 2000)
    } catch (err) {
      setCapError(err instanceof Error ? err.message : String(err))
    } finally {
      setCapBusy(false)
    }
  }

  async function stopRemoteCapture() {
    if (!capSession?.runtimeId || !capTask) return
    try {
      await bridge.exec(capSession.runtimeId, buildCaptureStopCommand(capTask.remoteDir), 10_000)
    } catch (err) {
      setCapError(err instanceof Error ? err.message : String(err))
    }
  }

  async function downloadPcap(remoteFile: string, fileName: string) {
    if (!capSession?.runtimeId) return
    setCapError('')
    try {
      let localPath = ''
      if (!bridge.isMobileNative) {
        const picked = await bridge.pickSavePath(fileName)
        if (!picked?.path) return
        localPath = picked.path
      }
      await bridge.sftpDownload(capSession.runtimeId, remoteFile, localPath, 'overwrite')
      setCapTask(prev => (prev ? { ...prev, localSavedPath: localPath || fileName } : null))
      onAddNotification('green', 'PCAP 下载完成', `${fileName} 已保存并校验`)
    } catch (err) {
      setCapError(err instanceof Error ? err.message : String(err))
    }
  }

  async function cleanupCaptureDir(remoteDir: string) {
    if (!capSession?.runtimeId) return
    setCapError('')
    try {
      await bridge.exec(capSession.runtimeId, buildCaptureCleanupCommand(remoteDir), 10_000)
      if (capTask?.remoteDir === remoteDir) setCapTask(prev => (prev ? { ...prev, cleaned: true } : null))
      setCapLeftovers(prev => prev.filter(x => `/tmp/wyl-cap-${x.id}` !== remoteDir))
      onAddNotification('blue', '已清理远端抓包文件', remoteDir)
    } catch (err) {
      setCapError(err instanceof Error ? err.message : String(err))
    }
  }

  let filterPreview = ''
  try {
    filterPreview = buildCaptureFilterExpr(capFilter) || '全部流量（未限制）'
  } catch (e) {
    filterPreview = e instanceof Error ? e.message : '过滤表达式无效'
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">网络诊断与远端抓包</h1>
          <div className="page-hint">
            F11 支持从本机或已连接的 Linux 服务器对比测试 Ping / TCP / DNS；F08 仅在已授权的 SSH 会话开放远端受限抓包
          </div>
        </div>
        {subTab !== 'capture' && subTab !== 'history' && (
          <div className="row">
            <span className="dim" style={{ fontSize: 13 }}>测试发起设备：</span>
            <select
              className="select-control"
              style={{ width: 'auto', minHeight: 34 }}
              value={sourceId}
              onChange={e => setSourceId(e.target.value)}
            >
              <option value="local">本机（客户端直发）</option>
              {sshSessions.map(s => (
                <option key={s.tabId} value={s.tabId}>远端服务器 · {s.title}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'ping' ? 'active' : ''}`} onClick={() => setSubTab('ping')}>Ping</button>
        <button type="button" className={`subtab-btn ${subTab === 'tcp' ? 'active' : ''}`} onClick={() => setSubTab('tcp')}>TCP 端口</button>
        <button type="button" className={`subtab-btn ${subTab === 'dns' ? 'active' : ''}`} onClick={() => setSubTab('dns')}>DNS</button>
        <button type="button" className={`subtab-btn ${subTab === 'traceroute' ? 'active' : ''}`} onClick={() => setSubTab('traceroute')}>路由跟踪</button>
        <button type="button" className={`subtab-btn ${subTab === 'mtr' ? 'active' : ''}`} onClick={() => setSubTab('mtr')}>MTR 链路</button>
        <button type="button" className={`subtab-btn ${subTab === 'http' ? 'active' : ''}`} onClick={() => setSubTab('http')}>HTTP/HTTPS</button>
        <button type="button" className={`subtab-btn ${subTab === 'tls' ? 'active' : ''}`} onClick={() => setSubTab('tls')}>TLS 证书</button>
        <button type="button" className={`subtab-btn ${subTab === 'netdet' ? 'active' : ''}`} onClick={() => setSubTab('netdet')}>网卡与路由</button>
        <button type="button" className={`subtab-btn ${subTab === 'capture' ? 'active' : ''}`} onClick={() => setSubTab('capture')}>远端抓包</button>
        <button type="button" className={`subtab-btn ${subTab === 'history' ? 'active' : ''}`} onClick={() => setSubTab('history')}>记录 ({history.length})</button>
      </div>

      {diagError && <Notice tone="red">{diagError}</Notice>}

      {/* PING (F11) */}
      {subTab === 'ping' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-4">
              <div className="field">
                <label className="field-label">目标 IP 或域名</label>
                <input className="input-control mono" value={pingHost} onChange={e => setPingHost(e.target.value)} onKeyDown={e => e.key === 'Enter' && runPing()} />
              </div>
              <div className="field">
                <label className="field-label">发包次数 (1–20)</label>
                <input className="input-control mono" type="number" value={pingCount} onChange={e => setPingCount(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">间隔 (秒)</label>
                <input className="input-control mono" type="number" step="0.5" value={pingInterval} onChange={e => setPingInterval(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">单包超时 (秒)</label>
                <input className="input-control mono" type="number" value={pingTimeout} onChange={e => setPingTimeout(e.target.value)} />
              </div>
            </div>
            <div className="between">
              <span className="dim">当前发起设备：<b>{sourceLabel}</b> · 协议：ICMP</span>
              <div className="row">
                {pingRunning && !selectedRemote && (
                  <button type="button" className="btn btn-danger" onClick={abortPing}><Square size={14} /> 停止</button>
                )}
                <button type="button" className="btn btn-primary" disabled={pingRunning || !pingHost.trim()} onClick={runPing}>
                  <Activity size={14} /> {pingRunning ? '测试中…' : '开始 Ping'}
                </button>
              </div>
            </div>
          </div>

          {pingResult && (
            <div className="stack">
              {(pingResult.status === 'no_reply' || pingResult.status === 'icmp_unavailable') && (
                <Notice tone="amber">
                  <div className="between">
                    <span>
                      <b>{pingResult.statusText}</b>（发起设备：{pingResult.source}）。目标可能禁用了 ICMP 回应，<b>不能据此判定服务器宕机</b>，已有 SSH 会话保持不受影响。
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setTcpHost(pingResult.target)
                        setSubTab('tcp')
                      }}
                    >
                      <Cable size={13} /> 改测 TCP 端口
                    </button>
                  </div>
                </Notice>
              )}
              {pingResult.status === 'dns_failed' && (
                <Notice tone="red">域名解析失败（{pingResult.target}），请检查 DNS 或目标拼写。</Notice>
              )}

              <div className="grid-4">
                <div className="stat-card"><div className="stat-icon blue"><Radio size={18} /></div><div><div className="stat-label">发送 / 收到</div><div className="stat-val">{pingResult.transmitted} / {pingResult.received}</div></div></div>
                <div className="stat-card"><div className="stat-icon amber"><Activity size={18} /></div><div><div className="stat-label">丢包率</div><div className="stat-val">{pingResult.lossPercent !== null ? `${pingResult.lossPercent}%` : '—'}</div></div></div>
                <div className="stat-card"><div className="stat-icon green"><Activity size={18} /></div><div><div className="stat-label">平均时延</div><div className="stat-val">{pingResult.avgMs !== null ? `${pingResult.avgMs} ms` : '—'}</div></div></div>
                <div className="stat-card"><div className="stat-icon purple"><Activity size={18} /></div><div><div className="stat-label">最小 / 最大</div><div className="stat-val" style={{ fontSize: 16 }}>{pingResult.minMs !== null ? `${pingResult.minMs} / ${pingResult.maxMs} ms` : '—'}</div></div></div>
              </div>

              {pingResult.samples.length > 0 && (
                <div className="card stack">
                  <div className="between">
                    <b>往返时延 · 来源：{pingResult.source} → {pingResult.target}</b>
                    <CopyButton text={pingResult.rawOutput} label="复制原始输出" />
                  </div>
                  <SparkChart values={pingResult.samples.map(s => s.latencyMs)} tone="green" height={84} />
                </div>
              )}

              <div className="code-box">
                <div className="code-box-head"><span>原始输出 · {pingResult.source} · {formatTimestamp(pingResult.timestamp)}</span></div>
                <pre>{pingResult.rawOutput || '无输出'}</pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TCP PORT TEST (F11) */}
      {subTab === 'tcp' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-3">
              <div className="field">
                <label className="field-label">目标主机或 IP</label>
                <input className="input-control mono" value={tcpHost} onChange={e => setTcpHost(e.target.value)} onKeyDown={e => e.key === 'Enter' && runTcp()} />
              </div>
              <div className="field">
                <label className="field-label">单个 TCP 端口</label>
                <input className="input-control mono" type="number" value={tcpPort} onChange={e => setTcpPort(e.target.value)} onKeyDown={e => e.key === 'Enter' && runTcp()} />
              </div>
              <div className="field">
                <label className="field-label">连接超时（秒）</label>
                <input className="input-control mono" type="number" value={tcpTimeout} onChange={e => setTcpTimeout(e.target.value)} />
              </div>
            </div>
            <div className="between">
              <span className="dim">当前发起设备：<b>{sourceLabel}</b> · 仅测试单个目标端口 TCP 握手</span>
              <button type="button" className="btn btn-primary" disabled={tcpRunning || !tcpHost.trim()} onClick={runTcp}>
                <Cable size={14} /> {tcpRunning ? '测试中…' : '测试 TCP 端口'}
              </button>
            </div>
          </div>

          {tcpResult && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <b>{tcpResult.source} → {tcpResult.target}:{tcpResult.port}</b>
                  {tcpResult.resolvedIp && <span className="mono dim">({tcpResult.resolvedIp})</span>}
                </div>
                <Tag tone={tcpResult.ok ? 'green' : tcpResult.status === 'timeout' ? 'amber' : 'red'}>{tcpResult.statusText}</Tag>
              </div>
              <div className="pair-list">
                <div className="pair-row"><span className="dim">协议</span><span className="mono">TCP</span></div>
                <div className="pair-row"><span className="dim">耗时</span><span className="mono">{tcpResult.latencyMs} ms</span></div>
                <div className="pair-row"><span className="dim">测试时间</span><span className="mono">{formatTimestamp(tcpResult.timestamp)}</span></div>
                {tcpResult.rawError && <div className="pair-row"><span className="dim">原始错误</span><span className="mono red">{tcpResult.rawError}</span></div>}
              </div>
              <Notice tone={tcpResult.ok ? 'green' : 'amber'}>
                {tcpResult.ok
                  ? 'TCP 握手成功。此结果仅验证传输层端口可达，不代表应用服务或身份认证正常。'
                  : '端口未连通，已有 SSH 会话不受影响。'}
              </Notice>
            </div>
          )}
        </div>
      )}

      {/* DNS QUERY (F11) */}
      {subTab === 'dns' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-4">
              <div className="field">
                <label className="field-label">查询域名</label>
                <input className="input-control mono" value={dnsDomain} onChange={e => setDnsDomain(e.target.value)} onKeyDown={e => e.key === 'Enter' && runDns()} />
              </div>
              <div className="field">
                <label className="field-label">记录类型</label>
                <select className="select-control" value={dnsType} onChange={e => setDnsType(e.target.value as typeof dnsType)}>
                  <option value="A+AAAA">A + AAAA（IPv4 & IPv6）</option>
                  <option value="A">仅 A (IPv4)</option>
                  <option value="AAAA">仅 AAAA (IPv6)</option>
                  <option value="CNAME">CNAME（别名记录）</option>
                  <option value="MX">MX（邮件交换）</option>
                  <option value="TXT">TXT（文本 / SPF）</option>
                  <option value="NS">NS（权威域名服务器）</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">自定义 DNS 服务器（可选）</label>
                <input className="input-control mono" value={dnsServer} onChange={e => setDnsServer(e.target.value)} placeholder="留空使用系统默认，如 223.5.5.5" />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" disabled={dnsRunning || !dnsDomain.trim()} onClick={runDns}>
                  <Globe size={14} /> {dnsRunning ? '查询中…' : '执行 DNS 查询'}
                </button>
              </div>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>发起设备：<b>{sourceLabel}</b> · 区分「无记录 (NODATA)」「域名不存在 (NXDOMAIN)」与「查询超时」</div>
          </div>

          {dnsResult && (
            <div className="stack">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>记录类型</th><th>状态</th><th>返回地址</th><th>TTL</th><th>耗时</th><th>状态码</th></tr>
                  </thead>
                  <tbody>
                    {dnsResult.records.map(r => (
                      <tr key={r.type}>
                        <td className="mono"><b>{r.type}</b></td>
                        <td>
                          <Tag tone={r.status === 'resolved' ? 'green' : r.status === 'nodata' ? 'gray' : r.status === 'timeout' ? 'amber' : 'red'}>
                            {r.statusText}
                          </Tag>
                        </td>
                        <td className="mono">{r.values.length ? r.values.join(', ') : '—'}</td>
                        <td className="mono">{r.ttl !== null ? `${r.ttl} 秒` : '—'}</td>
                        <td className="mono">{r.latencyMs} ms</td>
                        <td className="mono dim">{r.code}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="dim" style={{ fontSize: 12.5 }}>
                解析来源：{dnsResult.source} · 解析器：{dnsResult.resolver} · 时间：{formatTimestamp(dnsResult.timestamp)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* REMOTE TCPDUMP CAPTURE (F08: UI-J13..J20) */}
      {subTab === 'capture' && (
        <div className="stack">
          {!capSession ? (
            <Notice tone="amber">远端抓包仅在已连接的 SSH 会话中开放。请先连接目标 Linux 服务器，再回到此处检查 tcpdump 与网卡权限。</Notice>
          ) : (
            <>
              <StepBar steps={['采集设置', '核对范围', '正在采集', '下载与清理']} current={capStep === 'setup' ? 0 : capStep === 'confirm' ? 1 : capStep === 'running' ? 2 : 3} />

              <div className="card between">
                <div className="row">
                  <b>采集主机</b>
                  <select className="select-control" style={{ width: 'auto', minHeight: 32 }} value={capSession.tabId} onChange={e => { setCapSessionId(e.target.value); setCapPreflight(null) }}>
                    {sshSessions.map(s => <option key={s.tabId} value={s.tabId}>{s.title}</option>)}
                  </select>
                </div>
                <button type="button" className="btn btn-primary" disabled={capBusy || demoMode} onClick={runCapturePreflight}>
                  <RefreshCw size={14} /> {capBusy ? '检测中…' : '检查 tcpdump 与权限'}
                </button>
              </div>

              {capError && <Notice tone="red">{capError}</Notice>}

              {capLeftovers.length > 0 && (
                <div className="card stack">
                  <b>发现远端遗留抓包任务（支持断线后恢复下载或清理）</b>
                  {capLeftovers.map(item => (
                    <div className="list-row" key={item.id}>
                      <div style={{ flex: 1 }}>
                        <b className="mono">{item.id}</b> <Tag tone={item.state === 'running' ? 'blue' : 'green'}>{item.state}</Tag>
                        <div className="dim mono" style={{ fontSize: 12 }}>{item.file || '无 PCAP 文件'} · {formatBytes(item.size)}</div>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        {item.file && (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => downloadPcap(item.file, item.file.split('/').pop() || `${item.id}.pcap`)}>
                            <Download size={13} /> 下载
                          </button>
                        )}
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => cleanupCaptureDir(`/tmp/wyl-cap-${item.id}`)}>
                          <Trash2 size={13} /> 清理
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {capPreflight && capStep === 'setup' && (
                <div className="stack">
                  {(!capPreflight.tcpdumpAvailable || !capPreflight.hasPermission) && (
                    <Notice tone="red">
                      {!capPreflight.tcpdumpAvailable
                        ? '远端服务器未安装 tcpdump，抓包不可用。'
                        : `远端账号缺少抓包权限（${capPreflight.permissionNote}），已阻止启动。`}
                    </Notice>
                  )}

                  <div className="cols-wide">
                    <div className="card stack">
                      <b>采集范围与过滤</b>
                      <div className="grid-2">
                        <div className="field">
                          <label className="field-label">网卡</label>
                          <select className="select-control mono" value={capFilter.iface} onChange={e => setCapFilter({ ...capFilter, iface: e.target.value })}>
                            {capPreflight.interfaces.map(i => <option key={i} value={i}>{i}</option>)}
                          </select>
                        </div>
                        <div className="field">
                          <label className="field-label">协议</label>
                          <select className="select-control" value={capFilter.protocol} onChange={e => setCapFilter({ ...capFilter, protocol: e.target.value as CaptureFilter['protocol'] })}>
                            <option value="any">全部协议</option>
                            <option value="tcp">TCP</option>
                            <option value="udp">UDP</option>
                            <option value="icmp">ICMP</option>
                          </select>
                        </div>
                      </div>
                      <div className="grid-2">
                        <div className="field">
                          <label className="field-label">对端主机 IP（可选）</label>
                          <input className="input-control mono" value={capFilter.peerHost} onChange={e => setCapFilter({ ...capFilter, peerHost: e.target.value })} placeholder="例如 127.0.0.1" />
                        </div>
                        <div className="field">
                          <label className="field-label">端口（可选）</label>
                          <input className="input-control mono" value={capFilter.port} onChange={e => setCapFilter({ ...capFilter, port: e.target.value })} placeholder="例如 8080" />
                        </div>
                      </div>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={capFilter.excludeCurrentSsh}
                          onChange={e => setCapFilter({ ...capFilter, excludeCurrentSsh: e.target.checked })}
                        />
                        默认排除当前管理 SSH 流量（port {capFilter.sshPort}）
                      </label>
                      <div className="dim mono" style={{ fontSize: 12 }}>预览过滤表达式：{filterPreview}</div>
                    </div>

                    <div className="card stack">
                      <b>远端自动停止上限（强制生效，断线自停）</b>
                      <div className="grid-2">
                        <div className="field">
                          <label className="field-label">最长时间（秒，默认 30）</label>
                          <input className="input-control mono" type="number" min={5} max={300} value={capFilter.durationSec} onChange={e => setCapFilter({ ...capFilter, durationSec: Number(e.target.value) || 30 })} />
                        </div>
                        <div className="field">
                          <label className="field-label">容量上限（MiB，默认 20）</label>
                          <input className="input-control mono" type="number" min={1} max={100} value={capFilter.maxSizeMiB} onChange={e => setCapFilter({ ...capFilter, maxSizeMiB: Number(e.target.value) || 20 })} />
                        </div>
                      </div>
                      <div className="pair-list">
                        <div className="pair-row"><span className="dim">tcpdump</span><Tag tone={capPreflight.tcpdumpAvailable ? 'green' : 'red'}>{capPreflight.tcpdumpAvailable ? '可用' : '缺失'}</Tag></div>
                        <div className="pair-row"><span className="dim">采集权限</span><Tag tone={capPreflight.hasPermission ? 'green' : 'red'}>{capPreflight.hasPermission ? '已授权' : '权限不足'}</Tag></div>
                        <div className="pair-row"><span className="dim">系统</span><span>{capPreflight.osName}</span></div>
                      </div>
                    </div>
                  </div>

                  <div className="between">
                    <span className="amber" style={{ fontSize: 12.5 }}>抓包文件可能包含敏感业务流量，仅在已获授权的服务器上采集并及时清理。</span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!capPreflight.tcpdumpAvailable || !capPreflight.hasPermission}
                      onClick={() => { setCapAck(false); setCapStep('confirm') }}
                    >
                      核对抓包范围
                    </button>
                  </div>
                </div>
              )}

              {capStep === 'confirm' && (
                <div className="card stack">
                  <b>确认远端抓包范围与自动停止保护</b>
                  <Notice tone="amber">将在 {capSession.title} 的临时目录写入 PCAP 文件，达到 {capFilter.durationSec} 秒或 {capFilter.maxSizeMiB} MiB 任一上限自动停止（即使客户端断开也会停止）。</Notice>
                  <div className="pair-list">
                    <div className="pair-row"><span className="dim">采集主机</span><span className="mono">{capSession.title} ({capProfile?.host})</span></div>
                    <div className="pair-row"><span className="dim">采集网卡</span><span className="mono">{capFilter.iface}</span></div>
                    <div className="pair-row"><span className="dim">BPF 过滤条件</span><span className="mono">{filterPreview}</span></div>
                    <div className="pair-row"><span className="dim">自动停止上限</span><span className="mono">{capFilter.durationSec} 秒 / {capFilter.maxSizeMiB} MiB</span></div>
                  </div>
                  <label className="checkbox-label">
                    <input type="checkbox" checked={capAck} onChange={e => setCapAck(e.target.checked)} />
                    我已确认拥有该服务器抓包授权，并核对网卡、过滤条件与敏感数据风险。
                  </label>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => setCapStep('setup')}>返回修改</button>
                    <button type="button" className="btn btn-primary" disabled={!capAck || capBusy} onClick={startRemoteCapture}>
                      <ScanLine size={14} /> 开始采集
                    </button>
                  </div>
                </div>
              )}

              {(capStep === 'running' || capStep === 'done') && capTask && (
                <div className="card stack">
                  <div className="between">
                    <div className="row">
                      <b>抓包任务 {capTask.id}</b>
                      <Tag tone={capTask.status === 'running' ? 'blue' : capTask.status === 'disconnected_unknown' ? 'amber' : 'green'}>
                        {capTask.status === 'running' ? '采集中' : capTask.status === 'disconnected_unknown' ? '连接断开（远端限额继续生效）' : '已结束'}
                      </Tag>
                    </div>
                    {capTask.status === 'running' && (
                      <button type="button" className="btn btn-danger btn-sm" onClick={stopRemoteCapture}><Square size={13} /> 手动停止</button>
                    )}
                  </div>
                  <div className="grid-2">
                    <div className="stack" style={{ gap: 6 }}>
                      <div className="between"><span>采集时间</span><span className="mono">{capTask.elapsedSec} / {capTask.durationSec} 秒</span></div>
                      <ProgressBar value={(capTask.elapsedSec / capTask.durationSec) * 100} tone="green" />
                    </div>
                    <div className="stack" style={{ gap: 6 }}>
                      <div className="between"><span>文件大小</span><span className="mono">{formatBytes(capTask.sizeBytes)} / {capTask.maxSizeMiB} MiB</span></div>
                      <ProgressBar value={(capTask.sizeBytes / (capTask.maxSizeMiB * 1024 * 1024)) * 100} tone="blue" />
                    </div>
                  </div>
                  <div className="code-box"><pre>{capTask.logs.join('\n')}</pre></div>
                  {capStep === 'done' && (
                    <div className="between">
                      <span className="dim">
                        {capTask.localSavedPath ? `本机已保存：${capTask.localSavedPath}` : '下载后可使用 Wireshark 等外部工具分析'}
                        {capTask.cleaned ? ' · 远端任务文件已清理' : ''}
                      </span>
                      <div className="row">
                        {!capTask.cleaned && (
                          <>
                            <button type="button" className="btn btn-primary" onClick={() => downloadPcap(capTask.remoteFile, capTask.fileName)}>
                              <Download size={14} /> 下载 PCAP
                            </button>
                            <button type="button" className="btn btn-danger" onClick={() => cleanupCaptureDir(capTask.remoteDir)}>
                              <Trash2 size={14} /> 清理远端文件
                            </button>
                          </>
                        )}
                        <button type="button" className="btn" onClick={() => { setCapTask(null); setCapStep('setup') }}>新建抓包</button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* HISTORY */}
      {subTab === 'history' && (
        <div className="stack">
          {history.length === 0 ? (
            <Notice tone="blue">暂无网络诊断记录。不同来源（本机与各远端服务器）的测试结果会分开标注保留。</Notice>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>时间</th><th>发起设备</th><th>工具</th><th>目标</th><th>结果</th><th>详情</th></tr>
                </thead>
                <tbody>
                  {history.map(item => (
                    <tr key={item.id}>
                      <td className="mono dim">{item.timestamp}</td>
                      <td><b>{item.source}</b></td>
                      <td className="mono">{item.tool.toUpperCase()}</td>
                      <td className="mono">{item.target}</td>
                      <td><Tag tone={item.tone}>{item.statusText}</Tag></td>
                      <td className="dim">{item.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TRACEROUTE (UI-J06) */}
      {subTab === 'traceroute' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-3">
              <div className="field">
                <label className="field-label">目标主机或 IP</label>
                <input className="input-control mono" value={traceHost} onChange={e => setTraceHost(e.target.value)} onKeyDown={e => e.key === 'Enter' && runTraceroute()} />
              </div>
              <div className="field">
                <label className="field-label">最大跳数 (1–30)</label>
                <input className="input-control mono" type="number" value={traceMaxHops} onChange={e => setTraceMaxHops(e.target.value)} />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <div className="row" style={{ gap: 6 }}>
                  {traceRunning && traceOpId && !selectedRemote && (
                    <button type="button" className="btn btn-danger" onClick={() => void bridge.diagAbort(traceOpId)}>
                      <Square size={14} /> 停止
                    </button>
                  )}
                  <button type="button" className="btn btn-primary" disabled={traceRunning || !traceHost.trim()} onClick={runTraceroute}>
                    <Route size={14} /> {traceRunning ? '跟踪中…' : '开始路由跟踪'}
                  </button>
                </div>
              </div>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>发起设备：<b>{sourceLabel}</b> · 逐跳探测网络路由并标注无响应跳点</div>
          </div>
          {traceResult && (
            <div className="stack">
              {traceResult.hops.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>跳数</th><th>网关地址</th><th>状态</th><th>往返时延 (ms)</th></tr></thead>
                    <tbody>
                      {traceResult.hops.map(h => (
                        <tr key={h.hop}>
                          <td className="mono">{h.hop}</td>
                          <td className="mono">{h.address}</td>
                          <td><Tag tone={h.status === 'ok' ? 'green' : 'amber'}>{h.status === 'ok' ? '已回应' : '无回应 (*)'}</Tag></td>
                          <td className="mono">{h.rtts.length ? h.rtts.map(v => `${v} ms`).join(' / ') : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="code-box">
                <div className="code-box-head"><span>原始路由输出 · {traceResult.source}</span><CopyButton text={traceResult.rawOutput} /></div>
                <pre>{traceResult.rawOutput || '无输出'}</pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MTR (UI-J07) */}
      {subTab === 'mtr' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-3">
              <div className="field">
                <label className="field-label">目标主机或 IP</label>
                <input className="input-control mono" value={mtrHost} onChange={e => setMtrHost(e.target.value)} onKeyDown={e => e.key === 'Enter' && runMtr()} />
              </div>
              <div className="field">
                <label className="field-label">采样轮次 (2–20)</label>
                <input className="input-control mono" type="number" value={mtrCycles} onChange={e => setMtrCycles(e.target.value)} />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" disabled={mtrRunning || !mtrHost.trim()} onClick={runMtr}>
                  <Activity size={14} /> {mtrRunning ? '采集中…' : '运行远端 MTR'}
                </button>
              </div>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>在已连接的 Linux 服务器运行 <code>mtr -r -n</code> 汇总逐跳丢包与时延抖动（若远端未安装 mtr 会如实提示）。</div>
          </div>
          {mtrResult && (
            <div className="stack">
              {mtrResult.hops.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>跳数</th><th>地址</th><th>丢包率</th><th>发包</th><th>最近</th><th>平均</th><th>最佳</th><th>最差</th></tr></thead>
                    <tbody>
                      {mtrResult.hops.map(h => (
                        <tr key={h.hop}>
                          <td className="mono">{h.hop}</td>
                          <td className="mono">{h.host}</td>
                          <td className={`mono ${h.lossPct > 0 ? 'amber' : 'green'}`}>{h.lossPct}%</td>
                          <td className="mono">{h.sent}</td>
                          <td className="mono">{h.lastMs} ms</td>
                          <td className="mono">{h.avgMs} ms</td>
                          <td className="mono">{h.bestMs} ms</td>
                          <td className="mono">{h.worstMs} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="code-box">
                <div className="code-box-head"><span>MTR 原始输出 · {mtrResult.source}</span><CopyButton text={mtrResult.rawOutput} /></div>
                <pre>{mtrResult.rawOutput}</pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* HTTP / HTTPS CHECK (UI-J08) */}
      {subTab === 'http' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-3">
              <div className="field" style={{ gridColumn: 'span 2' }}>
                <label className="field-label">目标 URL（http:// 或 https://）</label>
                <input className="input-control mono" value={httpUrl} onChange={e => setHttpUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && runHttpCheck()} />
              </div>
              <div className="field">
                <label className="field-label">请求方法</label>
                <div className="row" style={{ gap: 6 }}>
                  <select className="select-control" value={httpMethod} onChange={e => setHttpMethod(e.target.value as 'GET' | 'HEAD')}>
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                  </select>
                  <button type="button" className="btn btn-primary" disabled={httpRunning || !httpUrl.trim()} onClick={runHttpCheck}>
                    <Globe size={14} /> {httpRunning ? '检测中…' : '发起检测'}
                  </button>
                </div>
              </div>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>发起设备：<b>{sourceLabel}</b> · 测量状态码、重定向次数及 DNS / TCP / TLS / 首字节 (TTFB) / 总耗时</div>
          </div>

          {httpResult && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <Tag tone={httpResult.statusCode >= 200 && httpResult.statusCode < 400 ? 'green' : 'red'}>
                    {httpResult.statusCode > 0 ? `HTTP ${httpResult.statusCode}` : '连接失败'}
                  </Tag>
                  <b className="mono">{httpResult.url}</b>
                </div>
                <span className="dim mono" style={{ fontSize: 12 }}>
                  {httpResult.source} · {httpResult.httpVersion || httpResult.protocol} · 重定向 {httpResult.redirects} 次
                </span>
              </div>
              {httpResult.error && <Notice tone="red">{httpResult.error}</Notice>}
              <div className="grid-4">
                <div className="stat-box"><div className="dim">DNS</div><b className="mono">{httpResult.timings.dnsMs} ms</b></div>
                <div className="stat-box"><div className="dim">TCP 建连</div><b className="mono">{httpResult.timings.tcpMs} ms</b></div>
                <div className="stat-box"><div className="dim">TLS / TTFB</div><b className="mono blue">{httpResult.timings.tlsMs} / {httpResult.timings.ttfbMs} ms</b></div>
                <div className="stat-box"><div className="dim">总耗时</div><b className="mono green">{httpResult.timings.totalMs} ms</b></div>
              </div>
              {httpResult.bodySnippet && (
                <div className="code-box">
                  <div className="code-box-head"><span>响应正文片段（最多 1 KB）</span><CopyButton text={httpResult.bodySnippet} /></div>
                  <pre>{httpResult.bodySnippet}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TLS CERTIFICATE CHECK (UI-J09) */}
      {subTab === 'tls' && (
        <div className="stack">
          <div className="card stack">
            <div className="grid-3">
              <div className="field">
                <label className="field-label">域名 / 主机</label>
                <input className="input-control mono" value={tlsHost} onChange={e => setTlsHost(e.target.value)} onKeyDown={e => e.key === 'Enter' && runTlsCheck()} />
              </div>
              <div className="field">
                <label className="field-label">端口（默认 443）</label>
                <input className="input-control mono" type="number" value={tlsPort} onChange={e => setTlsPort(e.target.value)} />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" disabled={tlsRunning || !tlsHost.trim()} onClick={runTlsCheck}>
                  <Lock size={14} /> {tlsRunning ? '检查中…' : '检查 TLS 证书'}
                </button>
              </div>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>发起设备：<b>{sourceLabel}</b> · 核查域名匹配、颁发者、剩余有效天数与 SHA-256 指纹</div>
          </div>

          {tlsResult && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <b className="mono">{tlsResult.host}:{tlsResult.port}</b>
                  <Tag tone={tlsResult.authorized ? 'green' : tlsResult.ok ? 'amber' : 'red'}>
                    {tlsResult.authorized ? '信任链校验通过' : tlsResult.ok ? `证书未受信任 (${tlsResult.authError})` : `握手失败 (${tlsResult.authError})`}
                  </Tag>
                  {tlsResult.daysRemaining !== null && (
                    <Tag tone={tlsResult.daysRemaining <= 14 ? 'red' : tlsResult.daysRemaining <= 30 ? 'amber' : 'green'}>
                      剩余 {tlsResult.daysRemaining} 天
                    </Tag>
                  )}
                </div>
                <span className="mono dim" style={{ fontSize: 12 }}>{tlsResult.protocol} · {tlsResult.cipher}</span>
              </div>
              <div className="pair-list">
                <div className="pair-row"><span className="dim">主题 (Subject)</span><span className="mono">{tlsResult.subject || '—'}</span></div>
                <div className="pair-row"><span className="dim">颁发者 (Issuer)</span><span className="mono">{tlsResult.issuer || '—'}</span></div>
                {tlsResult.san && <div className="pair-row"><span className="dim">备用名称 (SAN)</span><span className="mono">{tlsResult.san}</span></div>}
                <div className="pair-row"><span className="dim">生效时间</span><span className="mono">{tlsResult.validFrom || '—'}</span></div>
                <div className="pair-row"><span className="dim">过期时间</span><span className="mono">{tlsResult.validTo || '—'}</span></div>
                <div className="pair-row"><span className="dim">SHA-256 指纹</span><span className="mono" style={{ wordBreak: 'break-all' }}>{tlsResult.fingerprint256 || '—'}</span></div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* REMOTE INTERFACES, ROUTES & LISTENING SOCKETS (UI-J10 / J11 / J12) */}
      {subTab === 'netdet' && (
        <div className="stack">
          <div className="card between">
            <div>
              <b>远端网卡、路由表与监听端口查询</b>
              <div className="dim" style={{ fontSize: 12.5 }}>从已连接的 Linux 服务器只读采集 <code>ip -br address</code>、<code>ip route</code> 与 <code>ss -lntup</code></div>
            </div>
            <button type="button" className="btn btn-primary" disabled={netDetRunning || sshSessions.length === 0} onClick={runRemoteNetDetails}>
              <Network size={14} /> {netDetRunning ? '采集中…' : '采集当前服务器网络信息'}
            </button>
          </div>
          {sshSessions.length === 0 && <Notice tone="amber">请先连接至少一台 Linux SSH 服务器，再点击采集。</Notice>}
          {netDetResult && (
            <div className="stack">
              <div className="card stack-sm">
                <div className="between">
                  <b>网卡与地址（采集于 {netDetResult.capturedAt}）</b>
                  <label className="row dim" style={{ gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={netDetHideVirtual} onChange={e => setNetDetHideVirtual(e.target.checked)} />
                    隐藏虚拟网卡 (lo / docker / veth)
                  </label>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>网卡名</th><th>状态</th><th>类型</th><th>IP 地址</th></tr></thead>
                    <tbody>
                      {netDetResult.interfaces.filter(i => !netDetHideVirtual || !i.isVirtual).map(i => (
                        <tr key={i.name}>
                          <td className="mono"><b>{i.name}</b></td>
                          <td><Tag tone={i.state === 'UP' ? 'green' : 'gray'}>{i.state}</Tag></td>
                          <td>{i.isVirtual ? <Tag tone="gray">虚拟</Tag> : <Tag tone="blue">物理/主网卡</Tag>}</td>
                          <td className="mono">{i.addresses || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card stack-sm">
                <b>IPv4 路由表（{netDetResult.routes.length} 条）</b>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>目标网段</th><th>下一跳网关</th><th>出口网卡</th></tr></thead>
                    <tbody>
                      {netDetResult.routes.map((r, idx) => (
                        <tr key={idx}><td className="mono">{r.dest}</td><td className="mono">{r.via}</td><td className="mono">{r.dev}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card stack-sm">
                <div className="between">
                  <b>监听端口与服务进程（{netDetResult.sockets.length}）</b>
                  <input
                    className="input-control"
                    style={{ maxWidth: 240, height: 30 }}
                    placeholder="过滤端口或进程…"
                    value={netDetFilter}
                    onChange={e => setNetDetFilter(e.target.value)}
                  />
                </div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>协议</th><th>状态</th><th>本地监听地址</th><th>进程线索</th><th>联动</th></tr></thead>
                    <tbody>
                      {netDetResult.sockets
                        .filter(s => !netDetFilter.trim() || `${s.local} ${s.process}`.toLowerCase().includes(netDetFilter.trim().toLowerCase()))
                        .map((s, idx) => (
                          <tr key={idx}>
                            <td className="mono">{s.proto}</td>
                            <td>{s.state}</td>
                            <td className="mono">{s.local}</td>
                            <td className="mono dim">{s.process}</td>
                            <td>
                              {onOpenServiceCheck && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onOpenServiceCheck((selectedRemote || sshSessions[0])?.title || '', 'demo-app')}
                                >
                                  <Stethoscope size={12} /> 服务排查
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
