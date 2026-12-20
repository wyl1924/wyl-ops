import React, { useEffect, useRef, useState } from 'react'
import {
  Bluetooth,
  CheckCircle2,
  Clipboard,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Monitor,
  Plug,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unplug,
  Usb,
} from 'lucide-react'
import type { HostProfile, TunnelRule, TunnelRuntime } from '../core/types.ts'
import { CopyButton, Modal, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface ProbeResult {
  platform: string
  serialDevices: string[]
  sshfs: { supportedPlatform: boolean; macFuseInstalled: boolean; sshfsPath: string; ready: boolean }
  remoteDesktop: { freerdpPath: string; vncPath: string; usbRedirectionCommitted: boolean }
}

interface SshfsMountRecord {
  id: string
  host: string
  port: number
  username: string
  remotePath: string
  localPath: string
  readOnly: boolean
  mountedAt: string
  status: 'mounted' | 'disconnected'
}

interface RdpCertInfo {
  host: string
  port: number
  authorized: boolean
  authError: string
  fingerprint256: string
  subject: string
  issuer: string
  validFrom: string
  validTo: string
}

const KEY_TO_X11_KEYSYM: Record<string, number> = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Escape: 0xff1b,
  Insert: 0xff63,
  Delete: 0xffff,
  Home: 0xff50,
  End: 0xff57,
  PageUp: 0xff55,
  PageDown: 0xff56,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  Shift: 0xffe1,
  Control: 0xffe3,
  Alt: 0xffe9,
  Meta: 0xffe7,
  F1: 0xffbe,
  F2: 0xffbf,
  F3: 0xffc0,
  F4: 0xffc1,
  F5: 0xffc2,
  F6: 0xffc3,
  F7: 0xffc4,
  F8: 0xffc5,
  F9: 0xffc6,
  F10: 0xffc7,
  F11: 0xffc8,
  F12: 0xffc9,
}

function keyEventToKeysym(e: React.KeyboardEvent): number | null {
  if (KEY_TO_X11_KEYSYM[e.key] !== undefined) return KEY_TO_X11_KEYSYM[e.key]
  if (e.key.length === 1) {
    const code = e.key.charCodeAt(0)
    if (code >= 0x20 && code <= 0x7e) return code
    return 0x01000000 | code
  }
  return null
}

export function ResearchView({
  profiles = [],
  tunnels = [],
  tunnelRuntimes = {},
  demoMode = false,
  onOpenConnectProtocol,
  onAddNotification,
}: {
  profiles?: HostProfile[]
  tunnels?: TunnelRule[]
  tunnelRuntimes?: Record<string, TunnelRuntime>
  demoMode?: boolean
  onOpenConnectProtocol?: (proto: 'rdp' | 'serial' | 'bluetooth') => void
  onAddNotification?: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const [subTab, setSubTab] = useState<'vnc' | 'rdp' | 'sshfs' | 'serial' | 'probe'>('vnc')
  const [probe, setProbe] = useState<ProbeResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const runningLocalTunnels = tunnels.filter(
    t => t.kind === 'local' && tunnelRuntimes[t.id]?.status === 'running',
  )

  // --- Built-in VNC (RFB 3.8) live canvas state (R21 / R25 / R26) ---
  const [vncMode, setVncMode] = useState<'direct' | 'tunnel'>('direct')
  const [vncTunnelId, setVncTunnelId] = useState('')
  const [vncHost, setVncHost] = useState('127.0.0.1')
  const [vncPort, setVncPort] = useState('5900')
  const [vncPassword, setVncPassword] = useState('')
  const [vncConnecting, setVncConnecting] = useState(false)
  const [vncError, setVncError] = useState('')
  const [vncSession, setVncSession] = useState<{ id: string; width: number; height: number; desktopName: string } | null>(null)
  const [vncFitScale, setVncFitScale] = useState(true)
  const [vncFps, setVncFps] = useState(0)
  const [vncClipInput, setVncClipInput] = useState('')
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const vncButtonsRef = useRef(0)
  const vncFrameCountRef = useRef(0)

  // --- RDP Certificate Probe & Launcher state (R21 / R22 / R23 / R24 / R26) ---
  const [rdpMode, setRdpMode] = useState<'direct' | 'tunnel'>('direct')
  const [rdpTunnelId, setRdpTunnelId] = useState('')
  const [rdpHost, setRdpHost] = useState('127.0.0.1')
  const [rdpPort, setRdpPort] = useState('3389')
  const [rdpUser, setRdpUser] = useState('Administrator')
  const [rdpResolution, setRdpResolution] = useState('1440x900')
  const [rdpEnableClipboard, setRdpEnableClipboard] = useState(false)
  const [rdpSharedFolder, setRdpSharedFolder] = useState('')
  const [rdpProbing, setRdpProbing] = useState(false)
  const [rdpCertModal, setRdpCertModal] = useState<RdpCertInfo | null>(null)
  const [rdpCertAck, setRdpCertAck] = useState(false)
  // R22: Per-tab session-only trusted certificate (cleared when tab unmounts!)
  const [rdpTabTrustedFp, setRdpTabTrustedFp] = useState<{ endpoint: string; fingerprint: string } | null>(null)
  const [rdpLaunchResult, setRdpLaunchResult] = useState<{ launched: boolean; message: string; rdpContent: string } | null>(null)
  const [rdpError, setRdpError] = useState('')

  // --- R27 macOS SSHFS Mount Manager state ---
  const sshProfiles = profiles.filter(p => p.protocol === 'ssh')
  const [sshfsProfileId, setSshfsProfileId] = useState(sshProfiles[0]?.id || '')
  const [sshfsRemotePath, setSshfsRemotePath] = useState('/opt')
  const [sshfsLocalPath, setSshfsLocalPath] = useState('')
  const [sshfsReadOnly, setSshfsReadOnly] = useState(true)
  const [sshfsValidation, setSshfsValidation] = useState<{ ok: boolean; reason?: string } | null>(null)
  const [sshfsMounts, setSshfsMounts] = useState<SshfsMountRecord[]>([])
  const [sshfsBusy, setSshfsBusy] = useState(false)
  const [sshfsError, setSshfsError] = useState('')

  async function runProbe() {
    if (!bridge.isDesktop) {
      setProbe({
        platform: bridge.kind,
        serialDevices: [],
        sshfs: { supportedPlatform: false, macFuseInstalled: false, sshfsPath: '', ready: false },
        remoteDesktop: { freerdpPath: '', vncPath: '', usbRedirectionCommitted: false },
      })
      return
    }
    setLoading(true)
    setError('')
    try {
      const [res, mounts] = await Promise.all([
        bridge.probeResearch(),
        bridge.sshfsList().catch(() => []),
      ])
      setProbe(res)
      setSshfsMounts(mounts)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void runProbe()
  }, [])

  // Subscribe to VNC frames, resize, clipboard, and close events
  useEffect(() => {
    if (!vncSession) return
    const fpsTimer = setInterval(() => {
      setVncFps(vncFrameCountRef.current)
      vncFrameCountRef.current = 0
    }, 1000)

    const unsub = bridge.onEvent(ev => {
      if (ev.id !== vncSession.id) return
      if (ev.event === 'vnc-resize' && ev.size) {
        setVncSession(prev => (prev ? { ...prev, width: ev.size!.width, height: ev.size!.height } : null))
        return
      }
      if (ev.event === 'vnc-frame' && ev.frame) {
        vncFrameCountRef.current += 1
        const canvas = canvasRef.current
        if (!canvas) return
        if (canvas.width !== ev.frame.width || canvas.height !== ev.frame.height) {
          canvas.width = ev.frame.width
          canvas.height = ev.frame.height
        }
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        for (const rect of ev.frame.rects) {
          if (rect.encoding === 'copy' && rect.srcX !== undefined && rect.srcY !== undefined) {
            ctx.drawImage(canvas, rect.srcX, rect.srcY, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h)
          } else if (rect.encoding === 'raw' && rect.data) {
            const bin = atob(rect.data)
            const arr = new Uint8ClampedArray(rect.w * rect.h * 4)
            const len = Math.min(bin.length, arr.length)
            for (let i = 0; i < len; i += 4) {
              arr[i] = bin.charCodeAt(i)
              arr[i + 1] = bin.charCodeAt(i + 1)
              arr[i + 2] = bin.charCodeAt(i + 2)
              arr[i + 3] = 255 // opaque alpha
            }
            const imgData = new ImageData(arr, rect.w, rect.h)
            ctx.putImageData(imgData, rect.x, rect.y)
          }
        }
        return
      }
      if (ev.event === 'vnc-close') {
        setVncSession(null)
        setVncFps(0)
        if (ev.reason && !ev.reason.includes('已断开')) {
          setVncError(ev.reason)
        }
      }
    })

    return () => {
      clearInterval(fpsTimer)
      unsub()
    }
  }, [vncSession?.id])

  // Ensure VNC socket closes if user closes this tab
  const vncIdRef = useRef<string | null>(null)
  vncIdRef.current = vncSession?.id || null
  useEffect(() => {
    return () => {
      if (vncIdRef.current) void bridge.vncClose(vncIdRef.current).catch(() => {})
    }
  }, [])

  function resolveVncEndpoint(): { host: string; port: number } {
    if (vncMode === 'tunnel') {
      const t = runningLocalTunnels.find(x => x.id === vncTunnelId) || runningLocalTunnels[0]
      if (t) return { host: '127.0.0.1', port: t.listenPort }
    }
    return { host: vncHost.trim(), port: Number(vncPort) || 5900 }
  }

  async function handleVncConnect() {
    if (demoMode) {
      setVncError('离线演示模式禁止建立真实网络连接。请先在偏好设置中退出演示模式。')
      return
    }
    if (!bridge.isDesktop) {
      setVncError('内置 VNC 画布仅支持桌面端（macOS / Windows / Linux）。')
      return
    }
    const ep = resolveVncEndpoint()
    if (!ep.host) {
      setVncError('请输入 VNC 服务器地址或先启动一条 SSH 本地隧道')
      return
    }
    setVncConnecting(true)
    setVncError('')
    try {
      const res = await bridge.vncConnect({ host: ep.host, port: ep.port, password: vncPassword })
      setVncSession(res)
      setVncPassword('')
      onAddNotification?.('green', `VNC 已连接 · ${res.desktopName}`, `${ep.host}:${ep.port}（${res.width}×${res.height}）`)
    } catch (err) {
      setVncError(err instanceof Error ? err.message : String(err))
    } finally {
      setVncConnecting(false)
    }
  }

  async function handleVncDisconnect() {
    if (!vncSession) return
    const id = vncSession.id
    setVncSession(null)
    setVncFps(0)
    await bridge.vncClose(id).catch(() => {})
  }

  function mapCanvasCoords(e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current
    if (!canvas || !vncSession) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const scaleX = vncSession.width / Math.max(1, rect.width)
    const scaleY = vncSession.height / Math.max(1, rect.height)
    return {
      x: Math.max(0, Math.min(vncSession.width - 1, Math.round((e.clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(vncSession.height - 1, Math.round((e.clientY - rect.top) * scaleY))),
    }
  }

  function handleCanvasMouse(e: React.MouseEvent<HTMLCanvasElement>, type: 'move' | 'down' | 'up') {
    if (!vncSession) return
    const { x, y } = mapCanvasCoords(e)
    const bit = e.button === 0 ? 1 : e.button === 1 ? 2 : e.button === 2 ? 4 : 0
    if (type === 'down') vncButtonsRef.current |= bit
    else if (type === 'up') vncButtonsRef.current &= ~bit
    void bridge.vncPointer(vncSession.id, x, y, vncButtonsRef.current)
  }

  function handleCanvasWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    if (!vncSession) return
    const { x, y } = mapCanvasCoords(e)
    const bit = e.deltaY < 0 ? 8 : 16
    void bridge.vncPointer(vncSession.id, x, y, vncButtonsRef.current | bit)
    void bridge.vncPointer(vncSession.id, x, y, vncButtonsRef.current)
  }

  function handleCanvasKey(e: React.KeyboardEvent<HTMLCanvasElement>, down: boolean) {
    if (!vncSession) return
    const sym = keyEventToKeysym(e)
    if (sym !== null) {
      e.preventDefault()
      void bridge.vncKey(vncSession.id, sym, down)
    }
  }

  function resolveRdpEndpoint(): { host: string; port: number } {
    if (rdpMode === 'tunnel') {
      const t = runningLocalTunnels.find(x => x.id === rdpTunnelId) || runningLocalTunnels[0]
      if (t) return { host: '127.0.0.1', port: t.listenPort }
    }
    return { host: rdpHost.trim(), port: Number(rdpPort) || 3389 }
  }

  async function handleRdpProbeCert() {
    if (demoMode) {
      setRdpError('演示模式禁止建立真实网络连接。')
      return
    }
    const ep = resolveRdpEndpoint()
    if (!ep.host) {
      setRdpError('请输入 RDP 主机地址或选择已运行的 SSH 本地隧道')
      return
    }
    setRdpProbing(true)
    setRdpError('')
    try {
      const cert = await bridge.rdpProbeCert({ host: ep.host, port: ep.port })
      setRdpCertAck(false)
      setRdpCertModal(cert)
    } catch (err) {
      setRdpError(err instanceof Error ? err.message : String(err))
    } finally {
      setRdpProbing(false)
    }
  }

  async function handleRdpLaunch(overrideFp?: string) {
    const ep = resolveRdpEndpoint()
    const epKey = `${ep.host}:${ep.port}`
    const fp = overrideFp || (rdpTabTrustedFp?.endpoint === epKey ? rdpTabTrustedFp.fingerprint : '')
    if (!fp) {
      await handleRdpProbeCert()
      return
    }
    setRdpError('')
    const [w, h] = rdpResolution.split('x').map(Number)
    try {
      const res = await bridge.rdpLaunch({
        host: ep.host,
        port: ep.port,
        username: rdpUser.trim(),
        trustedFingerprint: fp,
        width: w || 1440,
        height: h || 900,
        enableClipboard: rdpEnableClipboard,
        sharedFolder: rdpSharedFolder.trim(),
      })
      setRdpLaunchResult({ launched: res.launched, message: res.message, rdpContent: res.rdpContent })
      onAddNotification?.(res.launched ? 'green' : 'blue', res.launched ? 'RDP 会话已启动' : '已生成 RDP 连接配置', res.message)
    } catch (err) {
      setRdpError(err instanceof Error ? err.message : String(err))
    }
  }

  async function pickSshfsMountDir() {
    const picked = await bridge.pickDirectory('选择本机空目录作为 SSHFS 挂载点')
    if (!picked) return
    setSshfsLocalPath(picked.path)
    const v = await bridge.sshfsValidateMount(picked.path)
    setSshfsValidation(v)
  }

  async function handleSshfsMount() {
    if (demoMode) {
      setSshfsError('演示模式禁止真实挂载。')
      return
    }
    const prof = sshProfiles.find(p => p.id === sshfsProfileId)
    if (!prof) {
      setSshfsError('请先选择一台已保存的 SSH 主机')
      return
    }
    setSshfsBusy(true)
    setSshfsError('')
    try {
      const check = await bridge.sshfsValidateMount(sshfsLocalPath)
      setSshfsValidation(check)
      if (!check.ok) {
        setSshfsError(check.reason || '挂载点预检未通过')
        return
      }
      await bridge.sshfsMount({
        host: prof.host,
        port: prof.port,
        username: prof.username,
        remotePath: sshfsRemotePath.trim() || '/',
        localPath: sshfsLocalPath.trim(),
        keyPath: prof.keyPath || '',
        readOnly: sshfsReadOnly,
      })
      const list = await bridge.sshfsList()
      setSshfsMounts(list)
      onAddNotification?.('green', 'SSHFS 目录已挂载', `${prof.host}:${sshfsRemotePath} → ${sshfsLocalPath}`)
    } catch (err) {
      setSshfsError(err instanceof Error ? err.message : String(err))
    } finally {
      setSshfsBusy(false)
    }
  }

  async function handleSshfsUnmount(id: string, force = false) {
    setSshfsBusy(true)
    setSshfsError('')
    try {
      await bridge.sshfsUnmount(id, force)
      setSshfsMounts(await bridge.sshfsList())
      onAddNotification?.('blue', '已安全卸载 SSHFS 挂载点', '仅卸载本应用创建的受管挂载。')
    } catch (err) {
      setSshfsError(err instanceof Error ? err.message : String(err))
    } finally {
      setSshfsBusy(false)
    }
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">远程访问与硬件接入工作台</h1>
          <div className="page-hint">R01 / R21–R27：内置 VNC 画布、RDP 证书核验启动、macOS SSHFS 安全挂载、USB 串口 / 蓝牙与本机环境探测</div>
        </div>
        <button type="button" className="btn btn-primary" disabled={loading} onClick={runProbe}>
          <RefreshCw size={14} /> {loading ? '探测中…' : '刷新本机环境'}
        </button>
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'vnc' ? 'active' : ''}`} onClick={() => setSubTab('vnc')}>
          VNC 远程桌面 (R25)
        </button>
        <button type="button" className={`subtab-btn ${subTab === 'rdp' ? 'active' : ''}`} onClick={() => setSubTab('rdp')}>
          RDP 证书与启动 (R21–R24)
        </button>
        <button type="button" className={`subtab-btn ${subTab === 'sshfs' ? 'active' : ''}`} onClick={() => setSubTab('sshfs')}>
          SSHFS 挂载 (R27)
        </button>
        <button type="button" className={`subtab-btn ${subTab === 'serial' ? 'active' : ''}`} onClick={() => setSubTab('serial')}>
          串口与蓝牙 (R01)
        </button>
        <button type="button" className={`subtab-btn ${subTab === 'probe' ? 'active' : ''}`} onClick={() => setSubTab('probe')}>
          环境探测报告
        </button>
      </div>

      {error && <Notice tone="red">{error}</Notice>}

      {/* VNC Live RFB 3.8 Canvas (R21 / R25 / R26) */}
      {subTab === 'vnc' && (
        <div className="stack">
          {!vncSession ? (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <Monitor size={17} className="green" />
                  <b>内置 RFB 3.8 VNC 远程桌面客户端</b>
                </div>
                <Tag tone="blue">支持直连或经 SSH 网关隧道</Tag>
              </div>
              {vncError && <Notice tone="red">{vncError}</Notice>}
              <div className="row" style={{ gap: 12 }}>
                <label className="checkbox-label">
                  <input type="radio" name="vncMode" checked={vncMode === 'direct'} onChange={() => setVncMode('direct')} />
                  直接连接
                </label>
                <label className="checkbox-label">
                  <input type="radio" name="vncMode" checked={vncMode === 'tunnel'} onChange={() => setVncMode('tunnel')} />
                  经已启动的 SSH 本地隧道网关（{runningLocalTunnels.length} 条运行中）
                </label>
              </div>
              {vncMode === 'tunnel' ? (
                <div className="field">
                  <label className="field-label">选择 SSH 本地转发隧道（自动连接 127.0.0.1:本地端口）</label>
                  <select className="select-control mono" value={vncTunnelId} onChange={e => setVncTunnelId(e.target.value)}>
                    {runningLocalTunnels.length === 0 ? (
                      <option value="">当前无运行中的本地隧道，请先在「SSH 隧道」启动一条本地转发</option>
                    ) : (
                      runningLocalTunnels.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.name} · 127.0.0.1:{t.listenPort} → {t.targetHost}:{t.targetPort}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ) : (
                <div className="grid-3">
                  <div className="field">
                    <label className="field-label">VNC 主机地址</label>
                    <input className="input-control mono" value={vncHost} onChange={e => setVncHost(e.target.value)} placeholder="127.0.0.1" />
                  </div>
                  <div className="field">
                    <label className="field-label">端口（默认 5900）</label>
                    <input className="input-control mono" type="number" value={vncPort} onChange={e => setVncPort(e.target.value)} />
                  </div>
                  <div className="field">
                    <label className="field-label">VNC 认证密码（可选，仅内存使用）</label>
                    <input className="input-control" type="password" value={vncPassword} onChange={e => setVncPassword(e.target.value)} placeholder="无密码可留空" />
                  </div>
                </div>
              )}
              {vncMode === 'tunnel' && (
                <div className="field" style={{ maxWidth: 360 }}>
                  <label className="field-label">VNC 认证密码（可选，仅内存使用）</label>
                  <input className="input-control" type="password" value={vncPassword} onChange={e => setVncPassword(e.target.value)} placeholder="无密码可留空" />
                </div>
              )}
              <div className="between">
                <span className="dim" style={{ fontSize: 12 }}>
                  支持 RFB 3.8 无认证与 VNC DES 密码认证、Raw/CopyRect/DesktopSize 帧渲染与键鼠回传；按真实网络吞吐显示实测 FPS（不承诺 240 FPS）。
                </span>
                <button type="button" className="btn btn-primary" disabled={vncConnecting} onClick={handleVncConnect}>
                  <Plug size={14} /> {vncConnecting ? '连接中…' : '连接 VNC 桌面'}
                </button>
              </div>
            </div>
          ) : (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <Tag tone="green">VNC 已连接</Tag>
                  <b>{vncSession.desktopName}</b>
                  <span className="mono dim" style={{ fontSize: 12 }}>{vncSession.width}×{vncSession.height}</span>
                  <Tag tone="blue">实测 {vncFps} FPS</Tag>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setVncFitScale(v => !v)}>
                    {vncFitScale ? '1:1 原始尺寸' : '适应窗口缩放'}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => void bridge.vncRefresh(vncSession.id)}>
                    <RefreshCw size={13} /> 强制刷新帧
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void bridge.vncKey(vncSession.id, 0xffe3, true)
                      void bridge.vncKey(vncSession.id, 0xffe9, true)
                      void bridge.vncKey(vncSession.id, 0xffff, true)
                      void bridge.vncKey(vncSession.id, 0xffff, false)
                      void bridge.vncKey(vncSession.id, 0xffe9, false)
                      void bridge.vncKey(vncSession.id, 0xffe3, false)
                    }}
                  >
                    Ctrl+Alt+Del
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={handleVncDisconnect}>
                    <Unplug size={13} /> 断开
                  </button>
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input-control"
                  style={{ height: 30, fontSize: 12.5 }}
                  value={vncClipInput}
                  onChange={e => setVncClipInput(e.target.value)}
                  placeholder="发送文本到远端 VNC 剪贴板…"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!vncClipInput}
                  onClick={() => {
                    void bridge.vncClipboard(vncSession.id, vncClipInput)
                    setVncClipInput('')
                    onAddNotification?.('blue', '已发送剪贴板文本至 VNC 远端', '')
                  }}
                >
                  <Clipboard size={13} /> 发送剪贴板
                </button>
              </div>
              <div style={{ overflow: 'auto', background: '#05080d', borderRadius: 8, border: '1px solid var(--line)', textAlign: 'center', maxHeight: 540 }}>
                <canvas
                  ref={canvasRef}
                  tabIndex={0}
                  width={vncSession.width}
                  height={vncSession.height}
                  style={{
                    maxWidth: vncFitScale ? '100%' : 'none',
                    height: 'auto',
                    outline: 'none',
                    cursor: 'crosshair',
                    display: 'inline-block',
                  }}
                  onContextMenu={e => e.preventDefault()}
                  onMouseMove={e => handleCanvasMouse(e, 'move')}
                  onMouseDown={e => { e.currentTarget.focus(); handleCanvasMouse(e, 'down') }}
                  onMouseUp={e => handleCanvasMouse(e, 'up')}
                  onWheel={handleCanvasWheel}
                  onKeyDown={e => handleCanvasKey(e, true)}
                  onKeyUp={e => handleCanvasKey(e, false)}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* RDP Certificate Verification & Launcher (R21 / R22 / R23 / R24 / R26) */}
      {subTab === 'rdp' && (
        <div className="card stack">
          {onOpenConnectProtocol && (
            <div className="card between" style={{ background: 'rgba(56, 139, 253, 0.1)', borderColor: 'rgba(56, 139, 253, 0.35)' }}>
              <div>
                <b>推荐使用：WYL Ops 标签页内嵌 Windows 远程桌面（IronRDP 引擎）</b>
                <div className="dim" style={{ fontSize: 12, marginTop: 2 }}>
                  无需安装外部 FreeRDP，macOS / Windows / Android 均可在标签页内直接键鼠操作、中文输入、剪贴板与文件传输，并支持 SSH 跳板机与记住密码。
                </div>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => onOpenConnectProtocol('rdp')}>
                <Monitor size={14} /> 新建内嵌 RDP 会话
              </button>
            </div>
          )}
          <div className="between">
            <div className="row" style={{ gap: 8 }}>
              <Monitor size={17} className="purple" />
              <b>RDP 证书探测与外部 FreeRDP 启动器（备选方案）</b>
            </div>
            <Tag tone={probe?.remoteDesktop.freerdpPath ? 'green' : 'amber'}>
              {probe?.remoteDesktop.freerdpPath ? `FreeRDP 就绪` : '未检测到 xfreerdp（可导出 .rdp）'}
            </Tag>
          </div>
          {rdpError && <Notice tone="red">{rdpError}</Notice>}
          <div className="row" style={{ gap: 12 }}>
            <label className="checkbox-label">
              <input type="radio" name="rdpMode" checked={rdpMode === 'direct'} onChange={() => setRdpMode('direct')} />
              直接连接
            </label>
            <label className="checkbox-label">
              <input type="radio" name="rdpMode" checked={rdpMode === 'tunnel'} onChange={() => setRdpMode('tunnel')} />
              经 SSH 本地隧道网关（{runningLocalTunnels.length} 条运行中）
            </label>
          </div>
          <div className="grid-3">
            {rdpMode === 'tunnel' ? (
              <div className="field">
                <label className="field-label">SSH 网关隧道</label>
                <select className="select-control mono" value={rdpTunnelId} onChange={e => setRdpTunnelId(e.target.value)}>
                  {runningLocalTunnels.length === 0
                    ? <option value="">无运行中的本地隧道</option>
                    : runningLocalTunnels.map(t => (
                        <option key={t.id} value={t.id}>{t.name} (127.0.0.1:{t.listenPort})</option>
                      ))}
                </select>
              </div>
            ) : (
              <>
                <div className="field">
                  <label className="field-label">RDP 主机地址</label>
                  <input className="input-control mono" value={rdpHost} onChange={e => setRdpHost(e.target.value)} />
                </div>
                <div className="field">
                  <label className="field-label">端口（默认 3389）</label>
                  <input className="input-control mono" type="number" value={rdpPort} onChange={e => setRdpPort(e.target.value)} />
                </div>
              </>
            )}
            <div className="field">
              <label className="field-label">登录用户名</label>
              <input className="input-control mono" value={rdpUser} onChange={e => setRdpUser(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">显示分辨率 (R25)</label>
              <select className="select-control mono" value={rdpResolution} onChange={e => setRdpResolution(e.target.value)}>
                <option value="1280x800">1280 × 800</option>
                <option value="1440x900">1440 × 900</option>
                <option value="1920x1080">1920 × 1080</option>
                <option value="2560x1440">2560 × 1440 (Retina)</option>
              </select>
            </div>
          </div>

          {/* R24 separated permissions + R23 permanently disabled */}
          <div className="card stack-sm" style={{ background: 'var(--bg-elev)' }}>
            <b>会话权限控制（R24 独立授权 · R23 停用）</b>
            <label className="checkbox-label">
              <input type="checkbox" checked={rdpEnableClipboard} onChange={e => setRdpEnableClipboard(e.target.checked)} />
              允许本机与远程桌面共享剪贴板 / 文件粘贴（R24，默认关闭）
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input-control mono"
                value={rdpSharedFolder}
                onChange={e => setRdpSharedFolder(e.target.value)}
                placeholder="共享本地目录路径（留空则不映射任何本机文件夹，R24）"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const dir = await bridge.pickDirectory('选择要映射到远程 Windows 的本地目录')
                  if (dir) setRdpSharedFolder(dir.path)
                }}
              >
                <FolderOpen size={13} /> 选择目录
              </button>
              {rdpSharedFolder && (
                <button type="button" className="btn btn-sm" onClick={() => setRdpSharedFolder('')}>清除</button>
              )}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Tag tone="red">R23 USB 重定向：已强制停用（不承诺）</Tag>
              <span className="dim" style={{ fontSize: 12 }}>按开发计划第 4.5 节：USB 设备重定向不开放且永不向底层传递 USB 参数。</span>
            </div>
          </div>

          <div className="between">
            <div className="row" style={{ gap: 8 }}>
              {rdpTabTrustedFp ? (
                <Tag tone="green"><ShieldCheck size={12} style={{ marginRight: 4 }} />当前标签已信任证书：{rdpTabTrustedFp.fingerprint.slice(0, 23)}…</Tag>
              ) : (
                <span className="dim" style={{ fontSize: 12.5 }}>首次连接须先执行 TLS 握手并核对 SHA-256 指纹（仅当前标签页有效，关闭即清除，R22）。</span>
              )}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn" disabled={rdpProbing} onClick={handleRdpProbeCert}>
                <ShieldCheck size={14} /> {rdpProbing ? '探测证书中…' : '核对 RDP 证书'}
              </button>
              <button type="button" className="btn btn-primary" disabled={rdpProbing} onClick={() => void handleRdpLaunch()}>
                <Plug size={14} /> 验证并启动 RDP
              </button>
            </div>
          </div>

          {rdpLaunchResult && (
            <div className="stack-sm">
              <Notice tone={rdpLaunchResult.launched ? 'green' : 'blue'}>{rdpLaunchResult.message}</Notice>
              {!rdpLaunchResult.launched && (
                <div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void bridge.saveExportText(`${rdpHost || 'remote'}.rdp`, rdpLaunchResult.rdpContent)}
                  >
                    <Download size={13} /> 导出标准 .rdp 连接文件
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* R27 macOS SSHFS Directory Mount Manager */}
      {subTab === 'sshfs' && (
        <div className="stack">
          <div className="card stack">
            <div className="between">
              <div className="row" style={{ gap: 8 }}>
                <HardDrive size={17} className="green" />
                <b>macOS SSHFS 目录挂载（R27 · 受管挂载与安全预检）</b>
              </div>
              <Tag tone={probe?.sshfs.ready ? 'green' : 'amber'}>
                {probe?.sshfs.ready ? 'macFUSE + sshfs 就绪' : '缺少 macFUSE 或 sshfs'}
              </Tag>
            </div>
            {!probe?.sshfs.ready && (
              <Notice tone="amber">
                当前本机未检测到完整的 macFUSE（/Library/Filesystems/macfuse.fs）与 sshfs 程序。安装 `macFUSE` 与 `sshfs` 后即可挂载；挂载前强制校验空目录与当前用户属主，退出应用自动卸载所有受管挂载。
              </Notice>
            )}
            {sshfsError && <Notice tone="red">{sshfsError}</Notice>}
            <div className="grid-3">
              <div className="field">
                <label className="field-label">目标 SSH 主机（需密钥免密）</label>
                <select className="select-control" value={sshfsProfileId} onChange={e => setSshfsProfileId(e.target.value)}>
                  {sshProfiles.length === 0
                    ? <option value="">尚未保存 SSH 主机</option>
                    : sshProfiles.map(p => <option key={p.id} value={p.id}>{p.name} ({p.username}@{p.host})</option>)}
                </select>
              </div>
              <div className="field">
                <label className="field-label">远端目录路径</label>
                <input className="input-control mono" value={sshfsRemotePath} onChange={e => setSshfsRemotePath(e.target.value)} placeholder="/opt/app" />
              </div>
              <div className="field">
                <label className="field-label">本机空挂载点目录</label>
                <div className="row" style={{ gap: 6 }}>
                  <input className="input-control mono" value={sshfsLocalPath} onChange={e => setSshfsLocalPath(e.target.value)} placeholder="/Users/.../mnt" />
                  <button type="button" className="btn btn-sm" onClick={pickSshfsMountDir}>选择</button>
                </div>
              </div>
            </div>
            {sshfsValidation && (
              <Notice tone={sshfsValidation.ok ? 'green' : 'red'}>
                {sshfsValidation.ok
                  ? '挂载点安全预检通过：空目录、归属当前用户、未重复挂载。'
                  : `挂载点预检未通过（UI-L18）：${sshfsValidation.reason}`}
              </Notice>
            )}
            <div className="between">
              <label className="checkbox-label">
                <input type="checkbox" checked={sshfsReadOnly} onChange={e => setSshfsReadOnly(e.target.checked)} />
                以只读（ro）方式挂载，防止误改远端生产文件
              </label>
              <button
                type="button"
                className="btn btn-primary"
                disabled={sshfsBusy || !probe?.sshfs.ready || !sshfsLocalPath.trim()}
                onClick={handleSshfsMount}
              >
                <HardDrive size={14} /> {sshfsBusy ? '挂载中…' : '校验并挂载远端目录'}
              </button>
            </div>
          </div>

          <div className="card stack-sm">
            <b>当前应用受管 SSHFS 挂载列表（{sshfsMounts.length}）</b>
            {sshfsMounts.length === 0 ? (
              <div className="dim" style={{ fontSize: 12.5 }}>暂无运行中的受管挂载点。仅允许卸载由本应用创建的挂载点，避免误卸系统卷。</div>
            ) : (
              sshfsMounts.map(m => (
                <div key={m.id} className="list-row">
                  <div style={{ flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <b className="mono">{m.username}@{m.host}:{m.remotePath}</b>
                      <Tag tone={m.status === 'mounted' ? 'green' : 'amber'}>{m.status === 'mounted' ? '已挂载' : '断线待恢复'}</Tag>
                      {m.readOnly && <Tag tone="blue">只读</Tag>}
                    </div>
                    <div className="dim mono" style={{ fontSize: 12 }}>本地挂载点：{m.localPath}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => void bridge.openLocalPath(m.localPath)}>
                      <ExternalLink size={13} /> 访达打开
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleSshfsUnmount(m.id, m.status !== 'mounted')}>
                      {m.status === 'mounted' ? '安全卸载' : '强制卸载'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* R01 Serial & Bluetooth Console quick access */}
      {subTab === 'serial' && (
        <div className="card stack">
          <div className="between">
            <div className="row" style={{ gap: 8 }}>
              <Usb size={17} className="blue" />
              <b>USB 串口与经典蓝牙 SPP Console（R01）</b>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {onOpenConnectProtocol && (
                <>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpenConnectProtocol('serial')}>
                    <Usb size={13} /> 新建 USB 串口终端
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => onOpenConnectProtocol('bluetooth')}>
                    <Bluetooth size={13} /> 新建蓝牙 Console
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="dim" style={{ fontSize: 12.5 }}>
            macOS / Linux 通过系统 POSIX TTY（`stty` 配置波特率/数据位/校验/停止位）直连 `/dev/cu.*` 或 `/dev/ttyUSB*`；Android 通过内置 `usb-serial-for-android` 与经典蓝牙 SPP RFCOMM 直连。拔出设备会自动捕获并断开终端。
          </div>
          <div className="pair-list">
            <div className="pair-row"><span className="dim">当前平台</span><span className="mono">{probe?.platform || '—'}</span></div>
            <div className="pair-row"><span className="dim">扫描到的串口/蓝牙设备节点</span><span className="mono">{probe ? `${probe.serialDevices.length} 个` : '检测中'}</span></div>
          </div>
          {probe && probe.serialDevices.length > 0 && (
            <div className="code-box">
              <div className="code-box-head"><span>枚举到的本机串口节点</span></div>
              <pre>{probe.serialDevices.join('\n')}</pre>
            </div>
          )}
        </div>
      )}

      {/* Full Probe Report */}
      {subTab === 'probe' && (
        <div className="card stack">
          <b>本机驱动、FUSE 与远程桌面依赖探测报告</b>
          <div className="pair-list">
            <div className="pair-row"><span className="dim">操作系统平台</span><span className="mono">{probe?.platform || '—'}</span></div>
            <div className="pair-row"><span className="dim">内置 VNC 客户端 (RFB 3.8)</span><Tag tone="green"><CheckCircle2 size={12} style={{ marginRight: 4 }} />已内置就绪</Tag></div>
            <div className="pair-row"><span className="dim">本机 FreeRDP (xfreerdp)</span><span className="mono">{probe?.remoteDesktop.freerdpPath || '未安装'}</span></div>
            <div className="pair-row"><span className="dim">macFUSE 内核扩展</span><Tag tone={probe?.sshfs.macFuseInstalled ? 'green' : 'amber'}>{probe?.sshfs.macFuseInstalled ? '已安装' : '未检测到'}</Tag></div>
            <div className="pair-row"><span className="dim">sshfs 可执行程序</span><span className="mono">{probe?.sshfs.sshfsPath || '未检测到'}</span></div>
            <div className="pair-row"><span className="dim">串口设备节点数</span><span className="mono">{probe?.serialDevices.length ?? 0}</span></div>
            <div className="pair-row"><span className="dim">R23 USB 重定向与 VNC 240 FPS</span><Tag tone="red">暂不承诺（明确停用）</Tag></div>
          </div>
          <Notice tone="amber">
            <ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            依据《功能清单与开发计划》第 4 节：RDP USB 重定向 (R23) 与 VNC 240 FPS 属于高硬件/驱动复杂度项，本客户端明确停用且永不伪造成功。
          </Notice>
        </div>
      )}

      {/* R22 Per-Tab RDP Certificate Verification Modal */}
      {rdpCertModal && (
        <Modal
          title="核对 RDP 服务器 TLS 证书（仅当前标签页有效）"
          subtitle={`${rdpCertModal.host}:${rdpCertModal.port}`}
          onClose={() => setRdpCertModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRdpCertModal(null)}>拒绝并取消</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!rdpCertAck}
                onClick={() => {
                  const epKey = `${rdpCertModal.host}:${rdpCertModal.port}`
                  const fp = rdpCertModal.fingerprint256
                  setRdpTabTrustedFp({ endpoint: epKey, fingerprint: fp })
                  setRdpCertModal(null)
                  void handleRdpLaunch(fp)
                }}
              >
                <ShieldCheck size={14} /> 信任并连接（仅本标签页）
              </button>
            </>
          }
        >
          <div className="card stack">
            <div className="between">
              <b>证书 SHA-256 指纹</b>
              <CopyButton text={rdpCertModal.fingerprint256} />
            </div>
            <div className="mono" style={{ padding: 10, background: 'var(--input)', borderRadius: 8, wordBreak: 'break-all' }}>
              {rdpCertModal.fingerprint256 || '未获取到指纹'}
            </div>
            <div className="pair-list">
              <div className="pair-row"><span className="dim">主体 (CN)</span><span className="mono">{rdpCertModal.subject}</span></div>
              <div className="pair-row"><span className="dim">颁发者</span><span className="mono">{rdpCertModal.issuer}</span></div>
              <div className="pair-row"><span className="dim">有效期</span><span className="mono" style={{ fontSize: 12 }}>{rdpCertModal.validFrom} → {rdpCertModal.validTo}</span></div>
              <div className="pair-row">
                <span className="dim">系统 CA 校验</span>
                <Tag tone={rdpCertModal.authorized ? 'green' : 'amber'}>{rdpCertModal.authorized ? '通过' : `自签名或未受信任 (${rdpCertModal.authError || 'UNTRUSTED'})`}</Tag>
              </div>
            </div>
          </div>
          <Notice tone="amber">
            该信任记录仅保存在当前标签页内存中，关闭标签页后自动失效（R22）。R23 USB 重定向始终处于停用状态。
          </Notice>
          <label className="checkbox-label">
            <input type="checkbox" checked={rdpCertAck} onChange={e => setRdpCertAck(e.target.checked)} />
            我已核对 RDP 服务器证书 SHA-256 指纹一致
          </label>
        </Modal>
      )}
    </div>
  )
}
