import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Clipboard,
  Download,
  FileUp,
  Keyboard,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  Plug,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Unplug,
  X,
} from 'lucide-react'
import {
  ClipboardData,
  DesktopSize,
  DeviceEvent,
  Extension,
  InputTransaction,
  RDP_SCANCODE_MAP,
  RotationUnit,
  type Session,
  SessionBuilder,
  clampRdpDimension,
  ensureIronRdpReady,
  formatIronRdpError,
  nextRdpRetry,
  parseResolutionPreset,
  sendRdpKeyCombo,
  sendRdpUnicodeText,
} from '../core/rdpClient.ts'
import { canUseRdpPassword, type RdpCredentials } from '../core/rdpLogin.ts'
import { envLabel, envTone, formatBytes, formatTimestamp } from '../core/store.ts'
import type { HostGroup, HostProfile, SessionTab, TunnelRule, TunnelRuntime } from '../core/types.ts'
import { CopyButton, Dot, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

type RdpCertInfo = Awaited<ReturnType<typeof bridge.rdpProbeCert>>

interface RemoteClipboardFile {
  index: number
  name: string
  fileSize: number
  clipDataId?: number
  status: 'available' | 'downloading' | 'saved' | 'error'
  progressPct: number
  error?: string
}

interface UploadedFileStatus {
  index: number
  name: string
  size: number
  status: 'ready' | 'transferring' | 'sent' | 'error'
}

interface ActiveDownloadState {
  fileIndex: number
  name: string
  clipDataId?: number
  expectedSize: number
  sizeReceived: boolean
  receivedBytes: number
  chunks: Uint8Array[]
}

const FILE_DOWNLOAD_CHUNK = 256 * 1024 // 256 KiB per CLIPRDR range request

export function RdpView({
  tab,
  visible,
  profile,
  group,
  isMobile,
  demoMode,
  allProfiles,
  connectedSshTabs,
  tunnels,
  tunnelRuntimes,
  reconnectNonce,
  autoReconnectMaxRetries,
  consumePendingSecret,
  onLoginResult,
  onUpdateTab,
  onRequestAuth,
  onConnectGatewayProfile,
  onCloseTab,
  onAddNotification,
}: {
  tab: SessionTab
  visible: boolean
  profile?: HostProfile
  group?: HostGroup
  isMobile: boolean
  demoMode: boolean
  allProfiles: HostProfile[]
  connectedSshTabs: SessionTab[]
  tunnels: TunnelRule[]
  tunnelRuntimes: Record<string, TunnelRuntime>
  reconnectNonce: number
  autoReconnectMaxRetries: number
  consumePendingSecret: (tabId: string) => RdpCredentials | null
  onLoginResult: (profile: HostProfile, accepted: boolean, passwordToSave?: string) => Promise<void>
  onUpdateTab: (tabId: string, patch: Partial<SessionTab>) => void
  onRequestAuth: (profile: HostProfile) => void
  onConnectGatewayProfile: (profileId: string) => void
  onCloseTab: (tab: SessionTab) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imeInputRef = useRef<HTMLTextAreaElement | null>(null)
  const filePickerRef = useRef<HTMLInputElement | null>(null)

  const sessionRef = useRef<Session | null>(null)
  const proxySessionIdRef = useRef<string>('')
  // Invalidate callbacks from older probes, sessions and retry timers before teardown.
  const connectionIdRef = useRef(0)
  const composingRef = useRef(false)
  const uploadedFilesRef = useRef<Map<number, File>>(new Map())
  const downloadStreamsRef = useRef<Map<number, ActiveDownloadState>>(new Map())
  const nextStreamIdRef = useRef(1)
  const transientSecretRef = useRef<RdpCredentials | null>(null)
  const resizeDebounceRef = useRef<number | null>(null)

  // Touch state for Android / touchscreens
  const touchModeRef = useRef<'trackpad' | 'direct'>('trackpad')
  const [touchMode, setTouchMode] = useState<'trackpad' | 'direct'>('trackpad')
  const touchCursorRef = useRef<{ x: number; y: number }>({ x: 320, y: 240 })
  const lastTouchRef = useRef<{ x: number; y: number; startX: number; startY: number; startAt: number; moved: boolean; fingerCount: number } | null>(null)

  const [phase, setPhase] = useState<'probing' | 'cert_confirm' | 'connecting' | 'connected' | 'disconnected' | 'error' | 'gateway_missing'>('probing')
  const [certInfo, setCertInfo] = useState<RdpCertInfo | null>(null)
  const [certAck, setCertAck] = useState(false)
  const [trustedFp, setTrustedFp] = useState<string>('')
  const [errorInfo, setErrorInfo] = useState<{ stage: string; summary: string; detail: string; advice: string } | null>(null)
  const [desktopSize, setDesktopSize] = useState<{ width: number; height: number }>({ width: 1280, height: 800 })
  const [resolutionPreset, setResolutionPreset] = useState<string>(profile?.rdpResolution || 'auto')
  const [legacyGraphicsMode, setLegacyGraphicsMode] = useState<boolean>(Boolean(profile?.rdpLegacyGraphics))
  const [fitToWindow, setFitToWindow] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showTextBar, setShowTextBar] = useState(false)
  const [directTextInput, setDirectTextInput] = useState('')
  const [showDrawer, setShowDrawer] = useState(false)
  const [remoteClipText, setRemoteClipText] = useState('')
  const [localClipDraft, setLocalClipDraft] = useState('')
  const [remoteFiles, setRemoteFiles] = useState<RemoteClipboardFile[]>([])
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileStatus[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [retry, setRetry] = useState<{ attempt: number; seconds: number; connectionId: number } | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)
  const retryLimit = Math.max(0, Math.min(5, Math.trunc(autoReconnectMaxRetries) || 0))
  const retryLimitRef = useRef(retryLimit)
  retryLimitRef.current = retryLimit

  touchModeRef.current = touchMode

  const gatewayInfo = useMemo(() => {
    if (!profile) return { mode: 'direct' as const, label: '直连', host: '', port: 3389, sshSessionId: '', missingGatewayProfileId: '' }
    const mode = profile.rdpGatewayMode || 'direct'
    if (mode === 'tunnel') {
      const rule = tunnels.find(t => t.id === profile.rdpGatewayTunnelId && t.kind === 'local')
        || tunnels.find(t => t.kind === 'local' && tunnelRuntimes[t.id]?.status === 'running')
      const running = rule && tunnelRuntimes[rule.id]?.status === 'running'
      if (rule && running) {
        return {
          mode: 'tunnel' as const,
          label: `SSH 隧道 · ${rule.name} (127.0.0.1:${rule.listenPort})`,
          host: '127.0.0.1',
          port: rule.listenPort,
          sshSessionId: '',
          missingGatewayProfileId: '',
        }
      }
      return {
        mode: 'tunnel' as const,
        label: 'SSH 隧道未启动',
        host: '',
        port: 0,
        sshSessionId: '',
        missingGatewayProfileId: '',
      }
    }
    if (mode === 'ssh' && profile.rdpGatewayProfileId) {
      const gwProf = allProfiles.find(p => p.id === profile.rdpGatewayProfileId)
      const gwTab = connectedSshTabs.find(t => t.profileId === profile.rdpGatewayProfileId && t.status === 'connected' && t.runtimeId)
      if (gwTab?.runtimeId) {
        return {
          mode: 'ssh' as const,
          label: `SSH 网关 · ${gwProf?.name || gwTab.title}`,
          host: profile.host,
          port: profile.port || 3389,
          sshSessionId: gwTab.runtimeId,
          missingGatewayProfileId: '',
        }
      }
      return {
        mode: 'ssh' as const,
        label: `待连接 SSH 网关 · ${gwProf?.name || profile.rdpGatewayProfileId}`,
        host: profile.host,
        port: profile.port || 3389,
        sshSessionId: '',
        missingGatewayProfileId: profile.rdpGatewayProfileId,
      }
    }
    return {
      mode: 'direct' as const,
      label: '直连',
      host: profile.host,
      port: profile.port || 3389,
      sshSessionId: '',
      missingGatewayProfileId: '',
    }
  }, [profile, tunnels, tunnelRuntimes, allProfiles, connectedSshTabs])

  const teardownActiveSession = useCallback(() => {
    if (resizeDebounceRef.current !== null) {
      window.clearTimeout(resizeDebounceRef.current)
      resizeDebounceRef.current = null
    }
    const sess = sessionRef.current
    sessionRef.current = null
    if (sess) {
      try { sess.releaseAllInputs() } catch { /* ignore */ }
      try { sess.shutdown() } catch { /* ignore */ }
    }
    const pid = proxySessionIdRef.current
    proxySessionIdRef.current = ''
    if (pid) void bridge.rdpCloseProxySession(pid).catch(() => {})
    uploadedFilesRef.current.clear()
    downloadStreamsRef.current.clear()
    setRemoteFiles([])
    setUploadedFiles([])
  }, [])

  const startLiveRdpConnection = useCallback(async (
    fingerprintToPin: string,
    overrideLegacyGraphics?: boolean,
    overrideResolutionPreset?: string,
    attempt = 0,
  ) => {
    const connectionId = ++connectionIdRef.current
    const isCurrent = () => connectionId === connectionIdRef.current
    setRetry(null)
    if (!profile) return
    const effectiveLegacy = overrideLegacyGraphics !== undefined ? overrideLegacyGraphics : legacyGraphicsMode
    if (overrideLegacyGraphics !== undefined) setLegacyGraphicsMode(overrideLegacyGraphics)
    const effectiveResolutionPreset = overrideResolutionPreset !== undefined ? overrideResolutionPreset : resolutionPreset
    if (demoMode) {
      setPhase('error')
      setErrorInfo({
        stage: 'connect',
        summary: '离线演示模式禁止建立真实 RDP 连接',
        detail: '请先在偏好设置中关闭演示模式。',
        advice: '退出演示模式后即可直连或经 SSH 网关连接 Windows 主机。',
      })
      return
    }
    if (!bridge.isDesktop && !bridge.isAndroid) {
      setPhase('error')
      setErrorInfo({
        stage: 'connect',
        summary: '纯浏览器预览模式无法启动本地 RDP 代理',
        detail: '请在 macOS / Windows 桌面端或 Android 客户端中使用。',
        advice: '通过 npm run desktop 或 Android APK 启动 WYL Ops 客户端。',
      })
      return
    }
    if (!gatewayInfo.host || gatewayInfo.missingGatewayProfileId) {
      setPhase('gateway_missing')
      onUpdateTab(tab.tabId, { status: 'disconnected', errorMessage: '等待 SSH 网关连接' })
      return
    }

    teardownActiveSession()

    setPhase('connecting')
    setErrorInfo(null)
    onUpdateTab(tab.tabId, {
      status: 'connecting',
      errorMessage: '',
      rdpTrustedFingerprint: fingerprintToPin,
      rdpViaGateway: gatewayInfo.label,
    })

    const credentials = transientSecretRef.current
    const saved = allProfiles.find(p => p.id === profile.id)
    if (!credentials || (!credentials.secret && !(credentials.useSavedSecret && canUseRdpPassword(saved, profile)))) {
      transientSecretRef.current = null
      setPhase('disconnected')
      onUpdateTab(tab.tabId, { status: 'auth_failed', errorStage: 'auth', errorMessage: '需要输入 Windows 登录密码' })
      onRequestAuth(profile)
      return
    }
    let connectedAt: number | null = null

    try {
      await ensureIronRdpReady()
      if (!isCurrent()) return

      const proxy = await bridge.rdpCreateProxySession({
        host: gatewayInfo.host,
        port: gatewayInfo.port,
        profileId: profile.id,
        secret: credentials.secret,
        useSavedSecret: !credentials.secret && credentials.useSavedSecret,
        trustedFingerprint: fingerprintToPin,
        allowRsaRetry: certInfo?.rsaKeyExchange === true && certInfo.fingerprint256 === fingerprintToPin,
        sshSessionId: gatewayInfo.sshSessionId || undefined,
        timeoutMs: 15_000,
      })
      if (!isCurrent()) {
        void bridge.rdpCloseProxySession(proxy.sessionId).catch(() => {})
        return
      }
      proxySessionIdRef.current = proxy.sessionId

      const finalPassword = credentials.secret || proxy.resolvedSecret
      if (!finalPassword) {
        transientSecretRef.current = null
        void onLoginResult(profile, false)
        teardownActiveSession()
        setPhase('disconnected')
        onUpdateTab(tab.tabId, { status: 'auth_failed', errorStage: 'auth', errorMessage: '需要输入 Windows 登录密码' })
        onRequestAuth(profile)
        return
      }

      const canvas = canvasRef.current
      if (!canvas) throw new Error('RDP 渲染画布尚未就绪，请重试')

      const vp = viewportRef.current
      const initSize = parseResolutionPreset(
        effectiveResolutionPreset,
        vp ? vp.clientWidth : 1280,
        vp ? vp.clientHeight : 800,
      )
      canvas.width = initSize.width
      canvas.height = initSize.height
      setDesktopSize(initSize)

      const builder = new SessionBuilder()
      builder.username(profile.username || 'Administrator')
      builder.password(finalPassword)
      if (profile.rdpDomain?.trim()) {
        builder.serverDomain(profile.rdpDomain.trim())
      }
      builder.destination(proxy.destination)
      builder.proxyAddress(proxy.proxyUrl)
      builder.authToken(proxy.authToken)
      builder.desktopSize(new DesktopSize(initSize.width, initSize.height))
      builder.renderCanvas(canvas)
      builder.extension(new Extension('enable_credssp', profile.rdpEnableCredssp !== false))
      // Win7 / Windows Server 2008 R2 require 32-bpp lossless bitmaps without enhanced codecs (IronRDP #1859)
      builder.extension(new Extension('legacy_graphics', effectiveLegacy))
      builder.extension(new Extension('display_control', !effectiveLegacy))
      builder.extension(new Extension('enable_server_pointer', true))

      builder.canvasResizedCallback((w: number, h: number) => {
        if (isCurrent() && w > 0 && h > 0) {
          setDesktopSize({ width: w, height: h })
          onUpdateTab(tab.tabId, { rdpDesktopSize: { width: w, height: h } })
        }
      })

      builder.setCursorStyleCallbackContext(canvas)
      builder.setCursorStyleCallback((kind: string, data?: string, hotspotX?: number, hotspotY?: number) => {
        if (!isCurrent()) return
        const el = canvasRef.current
        if (!el) return
        if (kind === 'hidden' || kind === 'none') {
          el.style.cursor = 'none'
        } else if (kind === 'url' && data) {
          el.style.cursor = `url("${data}") ${Math.round(hotspotX || 0)} ${Math.round(hotspotY || 0)}, auto`
        } else {
          el.style.cursor = 'default'
        }
      })

      // R24: Bidirectional Text Clipboard (CLIPRDR)
      if (profile.rdpEnableClipboard !== false) {
        builder.remoteClipboardChangedCallback((clipData: ClipboardData) => {
          if (!isCurrent()) return
          try {
            if (clipData.isEmpty()) {
              setRemoteClipText('')
              return
            }
            const items = clipData.items()
            const textItem = items.find(i => i.mimeType().startsWith('text/'))
            if (textItem) {
              const val = String(textItem.value() ?? '')
              setRemoteClipText(val)
              if (navigator.clipboard && document.hasFocus()) {
                void navigator.clipboard.writeText(val).catch(() => {})
              }
            }
          } catch {
            // ignore malformed clipboard payload
          }
        })

        builder.forceClipboardUpdateCallback(() => {
          if (!isCurrent()) return
          const sess = sessionRef.current
          if (!sess) return
          // Respond immediately without blocking on OS clipboard read prompts during Windows login/reactivation transition
          void sess.onClipboardPaste(new ClipboardData()).catch(() => {})
        })
      }

      // R24: File Copy/Paste & Drag-Drop via CLIPRDR Virtual Channel
      if (profile.rdpEnableFileTransfer !== false) {
        builder.extension(new Extension('files_available_callback', (files: Array<{ name?: string; fileSize?: number }>, clipDataId: number) => {
          if (!isCurrent()) return
          const mapped: RemoteClipboardFile[] = (files || []).map((f, idx) => ({
            index: idx,
            name: f.name || `remote-file-${idx + 1}`,
            fileSize: Number(f.fileSize) || 0,
            clipDataId,
            status: 'available',
            progressPct: 0,
          }))
          setRemoteFiles(mapped)
          if (mapped.length > 0) {
            onAddNotification('blue', `远端 Windows 复制了 ${mapped.length} 个文件`, '可在远程桌面顶栏「剪贴板与文件」中下载保存到本机。')
          }
        }))

        builder.extension(new Extension('file_contents_request_callback', async (req: { streamId: number; index: number; flags: number; position: number; size: number }) => {
          if (!isCurrent()) return
          const sess = sessionRef.current
          if (!sess) return
          const file = uploadedFilesRef.current.get(req.index)
          if (!file) {
            sess.invokeExtension(new Extension('submit_file_contents', {
              stream_id: req.streamId,
              is_error: true,
              data: new Uint8Array(0),
            }))
            return
          }
          try {
            if (req.flags & 0x00000001) {
              const sizeBytes = new Uint8Array(8)
              new DataView(sizeBytes.buffer).setBigUint64(0, BigInt(file.size), true)
              sess.invokeExtension(new Extension('submit_file_contents', {
                stream_id: req.streamId,
                is_error: false,
                data: sizeBytes,
              }))
              setUploadedFiles(prev => prev.map(u => (u.index === req.index ? { ...u, status: 'transferring' } : u)))
            } else if (req.flags & 0x00000002) {
              const start = Number(req.position) || 0
              const length = Number(req.size) || 0
              const slice = file.slice(start, start + length)
              const arr = new Uint8Array(await slice.arrayBuffer())
              if (!isCurrent()) return
              sess.invokeExtension(new Extension('submit_file_contents', {
                stream_id: req.streamId,
                is_error: false,
                data: arr,
              }))
              if (start + arr.length >= file.size) {
                setUploadedFiles(prev => prev.map(u => (u.index === req.index ? { ...u, status: 'sent' } : u)))
              }
            }
          } catch {
            try {
              sess.invokeExtension(new Extension('submit_file_contents', {
                stream_id: req.streamId,
                is_error: true,
                data: new Uint8Array(0),
              }))
            } catch { /* ignore */ }
            setUploadedFiles(prev => prev.map(u => (u.index === req.index ? { ...u, status: 'error' } : u)))
          }
        }))

        builder.extension(new Extension('file_contents_response_callback', async (resp: { streamId: number; isError: boolean; data: Uint8Array }) => {
          if (!isCurrent()) return
          const dl = downloadStreamsRef.current.get(resp.streamId)
          if (!dl) return
          downloadStreamsRef.current.delete(resp.streamId)

          if (resp.isError) {
            setRemoteFiles(prev => prev.map(f => (f.index === dl.fileIndex ? { ...f, status: 'error', error: '远端拒绝读取文件' } : f)))
            return
          }

          if (!dl.sizeReceived && resp.data.length === 8) {
            const view = new DataView(resp.data.buffer, resp.data.byteOffset, resp.data.byteLength)
            dl.expectedSize = Number(view.getBigUint64(0, true))
            dl.sizeReceived = true
            if (dl.expectedSize === 0) {
              const saved = await bridge.saveBinaryFile(dl.name, new Uint8Array(0)).catch(() => null)
              setRemoteFiles(prev => prev.map(f => (f.index === dl.fileIndex ? { ...f, status: saved ? 'saved' : 'available', progressPct: saved ? 100 : 0 } : f)))
              return
            }
            const nextId = ++nextStreamIdRef.current
            downloadStreamsRef.current.set(nextId, dl)
            sessionRef.current?.invokeExtension(new Extension('request_file_contents', {
              stream_id: nextId,
              file_index: dl.fileIndex,
              flags: 0x00000002,
              position: 0,
              size: Math.min(FILE_DOWNLOAD_CHUNK, dl.expectedSize),
              clip_data_id: dl.clipDataId,
            }))
            return
          }

          const chunkCopy = new Uint8Array(resp.data)
          dl.chunks.push(chunkCopy)
          dl.receivedBytes += chunkCopy.length
          const pct = dl.expectedSize > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.expectedSize) * 100)) : 100
          setRemoteFiles(prev => prev.map(f => (f.index === dl.fileIndex ? { ...f, status: 'downloading', progressPct: pct } : f)))

          if (dl.receivedBytes < dl.expectedSize && chunkCopy.length > 0 && sessionRef.current) {
            const nextId = ++nextStreamIdRef.current
            downloadStreamsRef.current.set(nextId, dl)
            sessionRef.current.invokeExtension(new Extension('request_file_contents', {
              stream_id: nextId,
              file_index: dl.fileIndex,
              flags: 0x00000002,
              position: dl.receivedBytes,
              size: Math.min(FILE_DOWNLOAD_CHUNK, dl.expectedSize - dl.receivedBytes),
              clip_data_id: dl.clipDataId,
            }))
            return
          }

          const merged = new Uint8Array(dl.receivedBytes)
          let offset = 0
          for (const c of dl.chunks) {
            merged.set(c, offset)
            offset += c.length
          }
          try {
            const saved = await bridge.saveBinaryFile(dl.name, merged)
            setRemoteFiles(prev => prev.map(f => (f.index === dl.fileIndex ? { ...f, status: saved ? 'saved' : 'available', progressPct: saved ? 100 : 0 } : f)))
            if (saved) {
              onAddNotification('green', `已保存远程文件 · ${dl.name}`, `${formatBytes(merged.length)} → ${saved.path}`)
            }
          } catch (err) {
            setRemoteFiles(prev => prev.map(f => (f.index === dl.fileIndex ? { ...f, status: 'error', error: err instanceof Error ? err.message : String(err) } : f)))
          }
        }))

        builder.extension(new Extension('lock_callback', () => {}))
        builder.extension(new Extension('unlock_callback', () => {}))
        builder.extension(new Extension('locks_expired_callback', () => {}))
      }

      const session = await builder.connect()
      if (!isCurrent()) {
        try { session.shutdown() } catch { /* ignore */ }
        await bridge.rdpCloseProxySession(proxy.sessionId).catch(() => {})
        return
      }

      sessionRef.current = session
      if (credentials.rememberOnSuccess) {
        credentials.rememberOnSuccess = false
        void onLoginResult(profile, true, credentials.secret)
      }
      const ds = session.desktopSize()
      const actualSize = { width: ds.width, height: ds.height }
      if (canvas.width !== actualSize.width) canvas.width = actualSize.width
      if (canvas.height !== actualSize.height) canvas.height = actualSize.height
      setDesktopSize(actualSize)
      setPhase('connected')
      connectedAt = Date.now()
      onUpdateTab(tab.tabId, {
        status: 'connected',
        connectedAt: formatTimestamp(),
        rdpDesktopSize: actualSize,
        rdpTrustedFingerprint: fingerprintToPin,
        rdpViaGateway: gatewayInfo.label,
        errorMessage: '',
      })
      onAddNotification('green', `Windows 远程桌面已连接 · ${profile.name}`, `${gatewayInfo.label} · ${actualSize.width}×${actualSize.height}`)

      // Focus IME capture element so typing works right away
      setTimeout(() => {
        if (isCurrent() && sessionRef.current === session) imeInputRef.current?.focus({ preventScroll: true })
      }, 60)

      // IronRDP resolves for a graceful disconnect (including remote logoff)
      // and rejects on a broken transport. Never sign back in after logoff.
      const info = await session.run()
      if (!isCurrent()) return
      const reason = info.reason()
      connectionIdRef.current++
      teardownActiveSession()
      setPhase('disconnected')
      onUpdateTab(tab.tabId, { status: 'disconnected', errorMessage: reason })
    } catch (err) {
      if (!isCurrent()) return
      const nextId = ++connectionIdRef.current
      teardownActiveSession()
      const diag = formatIronRdpError(err)
      const connectedMs = connectedAt === null ? null : Date.now() - connectedAt
      const next = nextRdpRetry(diag, connectedMs, attempt, retryLimitRef.current)
      if (diag.stage === 'fingerprint') setTrustedFp('')
      if (diag.stage === 'auth') {
        transientSecretRef.current = null
        void onLoginResult(profile, false)
      }
      const exhausted = !next && diag.retryable && attempt > 0
      const summary = exhausted ? `自动重连 ${attempt} 次未成功` : diag.summary
      setErrorInfo({ ...diag, summary })
      setPhase('error')
      onUpdateTab(tab.tabId, {
        status: diag.stage === 'auth' ? 'auth_failed' : connectedAt !== null || next ? 'disconnected' : 'unreachable',
        errorStage: diag.stage,
        errorMessage: summary,
        rdpTrustedFingerprint: diag.stage === 'fingerprint' ? undefined : fingerprintToPin,
      })
      if (next) {
        setRetry({ ...next, connectionId: nextId })
      } else {
        onAddNotification('red', `RDP 连接失败 · ${profile.name}`, summary)
      }
    }
  }, [
    profile,
    demoMode,
    gatewayInfo,
    certInfo,
    resolutionPreset,
    legacyGraphicsMode,
    tab.tabId,
    teardownActiveSession,
    allProfiles,
    onLoginResult,
    onUpdateTab,
    onRequestAuth,
    onAddNotification,
  ])

  // Step 1: Probe RDP server certificate (per-tab R22 verification)
  const runCertProbeAndConnect = useCallback(async (forceReprobe = false) => {
    const connectionId = ++connectionIdRef.current
    setRetry(null)
    if (!profile) return
    if (demoMode) {
      setPhase('error')
      setErrorInfo({
        stage: 'connect',
        summary: '离线演示模式禁止建立真实 RDP 连接',
        detail: '请先在偏好设置中退出演示模式。',
        advice: '退出演示模式后即可连接真实的 Windows 远程桌面主机。',
      })
      return
    }
    if (!gatewayInfo.host || gatewayInfo.missingGatewayProfileId) {
      setPhase('gateway_missing')
      onUpdateTab(tab.tabId, { status: 'disconnected', errorMessage: '等待 SSH 网关连接' })
      return
    }
    if (!forceReprobe && trustedFp) {
      await startLiveRdpConnection(trustedFp)
      return
    }

    setTrustedFp('')
    setPhase('probing')
    setErrorInfo(null)
    setCertInfo(null)
    setCertAck(false)
    onUpdateTab(tab.tabId, { status: 'connecting', errorMessage: '', rdpViaGateway: gatewayInfo.label })

    try {
      const info = await bridge.rdpProbeCert({
        host: gatewayInfo.host,
        port: gatewayInfo.port,
        sshSessionId: gatewayInfo.sshSessionId || undefined,
        timeoutMs: 12_000,
      })
      if (connectionId !== connectionIdRef.current) return
      if (!/^(?:[0-9a-f]{2}:){31}[0-9a-f]{2}$/i.test(info.fingerprint256)) {
        throw new Error('未获取有效的 RDP 服务器证书 SHA-256 指纹，已停止连接')
      }
      setCertInfo(info)
      setPhase('cert_confirm')
      onUpdateTab(tab.tabId, { status: 'connecting', errorMessage: '等待核对 RDP 证书 SHA-256 指纹' })
    } catch (err) {
      if (connectionId !== connectionIdRef.current) return
      const diag = formatIronRdpError(err)
      setErrorInfo(diag)
      setPhase('error')
      onUpdateTab(tab.tabId, { status: 'unreachable', errorStage: diag.stage, errorMessage: diag.summary })
    }
  }, [profile, demoMode, gatewayInfo, trustedFp, tab.tabId, onUpdateTab, startLiveRdpConnection])

  // Defer consuming the one-shot secret until the mount survives StrictMode cleanup.
  const beginConnection = useEffectEvent(() => {
    transientSecretRef.current = consumePendingSecret(tab.tabId)
    void runCertProbeAndConnect()
  })
  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) beginConnection() })
    return () => {
      cancelled = true
      connectionIdRef.current++
      transientSecretRef.current = null
      teardownActiveSession()
    }
  }, [tab.tabId, reconnectNonce, teardownActiveSession])

  // Connectivity hints only pause an existing countdown. Losing the hint must
  // never close a working private-network connection.
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine)
    window.addEventListener('offline', sync)
    window.addEventListener('online', sync)
    return () => {
      window.removeEventListener('offline', sync)
      window.removeEventListener('online', sync)
    }
  }, [])

  // Read the current SSH gateway, display settings and tab pin when the timer fires.
  const tickRetry = useEffectEvent(() => {
    if (!retry || retry.connectionId !== connectionIdRef.current || !navigator.onLine) return
    if (demoMode || !trustedFp || retry.attempt > retryLimit) return
    if (retry.seconds > 1) {
      setRetry({ ...retry, seconds: retry.seconds - 1 })
    } else {
      void startLiveRdpConnection(trustedFp, undefined, undefined, retry.attempt)
    }
  })
  useEffect(() => {
    if (!retry) return
    if (demoMode || !trustedFp || retry.attempt > retryLimit) {
      setRetry(null)
      return
    }
    if (!online) return
    const timer = window.setTimeout(tickRetry, 1000)
    return () => window.clearTimeout(timer)
  }, [retry, online, demoMode, trustedFp, retryLimit])

  // Release stuck modifier keys whenever user switches to another tab or loses window focus
  useEffect(() => {
    if (!visible && sessionRef.current) {
      try { sessionRef.current.releaseAllInputs() } catch { /* ignore */ }
    }
  }, [visible])

  useEffect(() => {
    const onBlur = () => {
      try { sessionRef.current?.releaseAllInputs() } catch { /* ignore */ }
    }
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('fullscreenchange', onFsChange)
    }
  }, [])

  // Dynamic DisplayControl ResizeObserver when resolutionPreset === 'auto' (modern Windows only)
  useEffect(() => {
    if (phase !== 'connected' || resolutionPreset !== 'auto' || legacyGraphicsMode || !visible) return
    const vp = viewportRef.current
    if (!vp || typeof ResizeObserver === 'undefined') return
    const scale = profile?.rdpScaleFactor || 100
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect
      if (!rect || rect.width < 320 || rect.height < 240) return
      if (resizeDebounceRef.current !== null) window.clearTimeout(resizeDebounceRef.current)
      resizeDebounceRef.current = window.setTimeout(() => {
        const sess = sessionRef.current
        if (!sess) return
        const next = clampRdpDimension(rect.width, rect.height)
        if (Math.abs(next.width - desktopSize.width) < 8 && Math.abs(next.height - desktopSize.height) < 8) return
        try {
          sess.resize(next.width, next.height, scale, next.width, next.height)
        } catch {
          // Server may not support DisplayControl DVC; ignore gracefully
        }
      }, 380)
    })
    observer.observe(vp)
    return () => {
      observer.disconnect()
      if (resizeDebounceRef.current !== null) {
        window.clearTimeout(resizeDebounceRef.current)
        resizeDebounceRef.current = null
      }
    }
  }, [phase, resolutionPreset, legacyGraphicsMode, visible, profile?.rdpScaleFactor, desktopSize.width, desktopSize.height])

  function applyResolutionChange(nextPreset: string) {
    setResolutionPreset(nextPreset)
    const sess = sessionRef.current
    if (!sess || phase !== 'connected') return
    if (legacyGraphicsMode) {
      if (trustedFp) {
        onAddNotification('blue', '兼容图形模式调整分辨率', '旧版 Windows 不支持运行中动态改分辨率，正在按新分辨率自动重连…')
        void startLiveRdpConnection(trustedFp, true, nextPreset)
      } else {
        onAddNotification('amber', '分辨率将在下次重连时生效', '旧版 Windows 兼容图形模式不支持运行中动态修改分辨率。')
      }
      return
    }
    const vp = viewportRef.current
    const target = parseResolutionPreset(nextPreset, vp ? vp.clientWidth : 1280, vp ? vp.clientHeight : 800)
    const scale = profile?.rdpScaleFactor || 100
    try {
      sess.resize(target.width, target.height, scale, target.width, target.height)
      onAddNotification('blue', '已请求调整远端分辨率', `${target.width} × ${target.height}（缩放 ${scale}%）`)
    } catch {
      onAddNotification('amber', '动态分辨率调整未生效', '目标 Windows 可能未启用 DisplayControl 通道，重新连接将按新分辨率启动。')
    }
  }

  async function toggleFullscreen() {
    const el = workspaceRef.current
    if (!el) return
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // ignore fullscreen rejection
    }
  }

  function handleManualDisconnect() {
    connectionIdRef.current++
    setRetry(null)
    setErrorInfo(null)
    teardownActiveSession()
    setPhase('disconnected')
    onUpdateTab(tab.tabId, { status: 'disconnected', errorMessage: '' })
  }

  // ============================================================================
  // Mouse, Wheel, Touch & Keyboard / Chinese IME Event Handlers
  // ============================================================================

  function mapPointerToCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / Math.max(1, rect.width)
    const scaleY = canvas.height / Math.max(1, rect.height)
    return {
      x: Math.max(0, Math.min(canvas.width - 1, Math.round((clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(canvas.height - 1, Math.round((clientY - rect.top) * scaleY))),
    }
  }

  function focusRdpInput() {
    imeInputRef.current?.focus({ preventScroll: true })
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const sess = sessionRef.current
    if (!sess) return
    const { x, y } = mapPointerToCanvas(e.clientX, e.clientY)
    touchCursorRef.current = { x, y }
    try {
      const tx = new InputTransaction()
      tx.addEvent(DeviceEvent.mouseMove(x, y))
      sess.applyInputs(tx)
    } catch { /* ignore high-frequency move errors */ }
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    e.preventDefault()
    focusRdpInput()
    const sess = sessionRef.current
    if (!sess) return
    const { x, y } = mapPointerToCanvas(e.clientX, e.clientY)
    try {
      const tx = new InputTransaction()
      tx.addEvent(DeviceEvent.mouseMove(x, y))
      tx.addEvent(DeviceEvent.mouseButtonPressed(e.button))
      sess.applyInputs(tx)
    } catch { /* ignore */ }
  }

  function handleMouseUp(e: React.MouseEvent<HTMLCanvasElement>) {
    e.preventDefault()
    const sess = sessionRef.current
    if (!sess) return
    const { x, y } = mapPointerToCanvas(e.clientX, e.clientY)
    try {
      const tx = new InputTransaction()
      tx.addEvent(DeviceEvent.mouseMove(x, y))
      tx.addEvent(DeviceEvent.mouseButtonReleased(e.button))
      sess.applyInputs(tx)
    } catch { /* ignore */ }
  }

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    e.preventDefault()
    const sess = sessionRef.current
    if (!sess) return
    try {
      const tx = new InputTransaction()
      if (e.deltaY !== 0) {
        tx.addEvent(DeviceEvent.wheelRotations(true, e.deltaY > 0 ? -1 : 1, RotationUnit.Line))
      }
      if (e.deltaX !== 0) {
        tx.addEvent(DeviceEvent.wheelRotations(false, e.deltaX > 0 ? -1 : 1, RotationUnit.Line))
      }
      sess.applyInputs(tx)
    } catch { /* ignore */ }
  }

  // Android / Touchscreen Support (Trackpad mode + Direct tap mode)
  function handleTouchStart(e: React.TouchEvent<HTMLCanvasElement>) {
    if (!sessionRef.current || e.touches.length === 0) return
    const t = e.touches[0]
    lastTouchRef.current = {
      x: t.clientX,
      y: t.clientY,
      startX: t.clientX,
      startY: t.clientY,
      startAt: Date.now(),
      moved: false,
      fingerCount: e.touches.length,
    }
    if (touchModeRef.current === 'direct' && e.touches.length === 1) {
      const pos = mapPointerToCanvas(t.clientX, t.clientY)
      touchCursorRef.current = pos
      try {
        const tx = new InputTransaction()
        tx.addEvent(DeviceEvent.mouseMove(pos.x, pos.y))
        sessionRef.current.applyInputs(tx)
      } catch { /* ignore */ }
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLCanvasElement>) {
    const sess = sessionRef.current
    const state = lastTouchRef.current
    if (!sess || !state || e.touches.length === 0) return
    e.preventDefault()
    const t = e.touches[0]
    const dx = t.clientX - state.x
    const dy = t.clientY - state.y
    if (Math.hypot(t.clientX - state.startX, t.clientY - state.startY) > 6) {
      state.moved = true
    }
    state.x = t.clientX
    state.y = t.clientY

    if (e.touches.length === 2 && Math.abs(dy) >= 4) {
      try {
        const tx = new InputTransaction()
        tx.addEvent(DeviceEvent.wheelRotations(true, dy > 0 ? 1 : -1, RotationUnit.Line))
        sess.applyInputs(tx)
      } catch { /* ignore */ }
      return
    }

    const canvas = canvasRef.current
    if (!canvas) return
    let nextPos
    if (touchModeRef.current === 'trackpad') {
      nextPos = {
        x: Math.max(0, Math.min(canvas.width - 1, Math.round(touchCursorRef.current.x + dx * 1.4))),
        y: Math.max(0, Math.min(canvas.height - 1, Math.round(touchCursorRef.current.y + dy * 1.4))),
      }
    } else {
      nextPos = mapPointerToCanvas(t.clientX, t.clientY)
    }
    touchCursorRef.current = nextPos
    try {
      const tx = new InputTransaction()
      tx.addEvent(DeviceEvent.mouseMove(nextPos.x, nextPos.y))
      sess.applyInputs(tx)
    } catch { /* ignore */ }
  }

  function handleTouchEnd(e: React.TouchEvent<HTMLCanvasElement>) {
    const sess = sessionRef.current
    const state = lastTouchRef.current
    if (!sess || !state) return
    lastTouchRef.current = null
    const duration = Date.now() - state.startAt
    if (!state.moved) {
      const button = state.fingerCount >= 2 || duration > 480 ? 2 : 0
      const pos = touchModeRef.current === 'direct'
        ? mapPointerToCanvas(state.startX, state.startY)
        : touchCursorRef.current
      touchCursorRef.current = pos
      try {
        const tx = new InputTransaction()
        tx.addEvent(DeviceEvent.mouseMove(pos.x, pos.y))
        tx.addEvent(DeviceEvent.mouseButtonPressed(button))
        tx.addEvent(DeviceEvent.mouseButtonReleased(button))
        sess.applyInputs(tx)
      } catch { /* ignore */ }
    }
  }

  async function syncLocalClipboardToRemote(customText?: string) {
    const sess = sessionRef.current
    if (!sess) return
    try {
      const text = customText !== undefined
        ? customText
        : (navigator.clipboard ? await navigator.clipboard.readText() : '')
      const data = new ClipboardData()
      if (text) data.addText('text/plain', text)
      await sess.onClipboardPaste(data)
      if (customText !== undefined) setLocalClipDraft('')
      onAddNotification('blue', '已同步剪贴板至 Windows 远端', text ? `共 ${text.length} 字符，可在 Windows 中直接按 Ctrl+V 粘贴` : '已清空远端剪贴板')
    } catch (err) {
      onAddNotification('amber', '读取本机剪贴板受限', err instanceof Error ? err.message : '请在右侧输入框手动粘贴并发送')
    }
  }

  function handleImeKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const sess = sessionRef.current
    if (!sess) return

    // Let OS Chinese/CJK IME & Android soft keyboard compose freely!
    if (composingRef.current || e.nativeEvent.isComposing || e.key === 'Process' || e.key === 'Unidentified' || e.keyCode === 229) {
      return
    }

    // Convenience on macOS: Cmd+V syncs local clipboard then sends Ctrl+V to Windows
    if (bridge.kind === 'darwin' && e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'KeyV') {
      e.preventDefault()
      void (async () => {
        if (profile?.rdpEnableClipboard !== false && navigator.clipboard) {
          try {
            const txt = await navigator.clipboard.readText()
            if (txt) {
              const cd = new ClipboardData()
              cd.addText('text/plain', txt)
              await sess.onClipboardPaste(cd)
            }
          } catch { /* ignore */ }
        }
        sendRdpKeyCombo(sess, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.KeyV])
      })()
      return
    }

    // Before Ctrl+V on any OS, proactively push local clipboard to Windows
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyV' && profile?.rdpEnableClipboard !== false) {
      if (navigator.clipboard) {
        void navigator.clipboard.readText().then(txt => {
          if (txt && sessionRef.current) {
            const cd = new ClipboardData()
            cd.addText('text/plain', txt)
            void sessionRef.current.onClipboardPaste(cd).catch(() => {})
          }
        }).catch(() => {})
      }
    }

    const scancode = RDP_SCANCODE_MAP[e.code]
    if (scancode !== undefined) {
      e.preventDefault()
      e.stopPropagation()
      try {
        const tx = new InputTransaction()
        tx.addEvent(DeviceEvent.keyPressed(scancode))
        sess.applyInputs(tx)
      } catch { /* ignore */ }
    }
  }

  function handleImeKeyUp(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const sess = sessionRef.current
    if (!sess) return
    if (composingRef.current || e.nativeEvent.isComposing || e.key === 'Process' || e.key === 'Unidentified' || e.keyCode === 229) {
      return
    }
    const scancode = RDP_SCANCODE_MAP[e.code]
    if (scancode !== undefined) {
      e.preventDefault()
      e.stopPropagation()
      try {
        const tx = new InputTransaction()
        tx.addEvent(DeviceEvent.keyReleased(scancode))
        sess.applyInputs(tx)
      } catch { /* ignore */ }
    }
  }

  function handleCompositionStart() {
    composingRef.current = true
  }

  function handleCompositionEnd(e: React.CompositionEvent<HTMLTextAreaElement>) {
    composingRef.current = false
    const text = e.data || e.currentTarget.value
    e.currentTarget.value = ''
    if (text && sessionRef.current) {
      try {
        sendRdpUnicodeText(sessionRef.current, text)
      } catch { /* ignore */ }
    }
  }

  function handleImeInput(e: React.FormEvent<HTMLTextAreaElement>) {
    if (composingRef.current) return
    const val = e.currentTarget.value
    if (!val) return
    e.currentTarget.value = ''
    if (sessionRef.current) {
      try {
        sendRdpUnicodeText(sessionRef.current, val)
      } catch { /* ignore */ }
    }
  }

  // ============================================================================
  // CLIPRDR File Transfer Handlers (Upload & Download)
  // ============================================================================

  function queueLocalFilesForWindows(files: File[], autoPaste = false) {
    const sess = sessionRef.current
    if (!sess || files.length === 0) return
    if (profile?.rdpEnableFileTransfer === false) {
      onAddNotification('amber', '文件传输未启用', '请在主机编辑页中勾选「允许文件拖拽上传与远程复制下载（CLIPRDR）」。')
      return
    }
    try {
      uploadedFilesRef.current.clear()
      const descriptors = files.map((file, index) => {
        uploadedFilesRef.current.set(index, file)
        return {
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
        }
      })
      sess.invokeExtension(new Extension('initiate_file_copy', descriptors))
      setUploadedFiles(files.map((f, idx) => ({ index: idx, name: f.name, size: f.size, status: 'ready' })))
      setShowDrawer(true)
      if (autoPaste) {
        setTimeout(() => {
          if (sessionRef.current) {
            sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.KeyV])
          }
        }, 160)
      }
      onAddNotification(
        'green',
        `已准备好 ${files.length} 个文件发送到 Windows`,
        autoPaste ? '已自动发送 Ctrl+V，请查看 Windows 资源管理器进度。' : '请在 Windows 桌面或文件夹中按 Ctrl+V 即可粘贴接收。',
      )
    } catch (err) {
      onAddNotification('red', '准备发送文件失败', err instanceof Error ? err.message : String(err))
    }
  }

  function startRemoteFileDownload(file: RemoteClipboardFile) {
    const sess = sessionRef.current
    if (!sess) return
    const sizeStreamId = ++nextStreamIdRef.current
    downloadStreamsRef.current.set(sizeStreamId, {
      fileIndex: file.index,
      name: file.name,
      clipDataId: file.clipDataId,
      expectedSize: file.fileSize,
      sizeReceived: false,
      receivedBytes: 0,
      chunks: [],
    })
    setRemoteFiles(prev => prev.map(f => (f.index === file.index ? { ...f, status: 'downloading', progressPct: 0, error: undefined } : f)))
    try {
      sess.invokeExtension(new Extension('request_file_contents', {
        stream_id: sizeStreamId,
        file_index: file.index,
        flags: 0x00000001, // FILECONTENTS_SIZE
        position: 0,
        size: 8,
        clip_data_id: file.clipDataId,
      }))
    } catch (err) {
      downloadStreamsRef.current.delete(sizeStreamId)
      setRemoteFiles(prev => prev.map(f => (f.index === file.index ? { ...f, status: 'error', error: err instanceof Error ? err.message : String(err) } : f)))
    }
  }

  return (
    <div
      ref={workspaceRef}
      className={`rdp-workspace ${isFullscreen ? 'is-fullscreen' : ''}`}
      style={{ display: visible ? 'flex' : 'none' }}
      onDragOver={e => {
        if (phase === 'connected' && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragActive(true)
        }
      }}
      onDragLeave={e => {
        if (e.currentTarget === e.target) setDragActive(false)
      }}
      onDrop={e => {
        e.preventDefault()
        setDragActive(false)
        if (phase === 'connected' && e.dataTransfer.files.length > 0) {
          queueLocalFilesForWindows(Array.from(e.dataTransfer.files), false)
        }
      }}
    >
      {/* Top Toolbar */}
      <div className="rdp-topbar">
        <div className="row" style={{ gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
          <Dot tone={phase === 'connected' ? 'green' : phase === 'connecting' || phase === 'probing' || phase === 'cert_confirm' ? 'amber' : 'red'} />
          <Monitor size={15} className="blue" />
          <b style={{ whiteSpace: 'nowrap' }}>{profile?.name || tab.title}</b>
          {group && <Tag tone={envTone(group.envKind)}>{envLabel(group.envKind)}</Tag>}
          <span className="mono dim" style={{ fontSize: 12 }}>
            {profile?.username ? `${profile.username}@` : ''}{profile?.host}:{profile?.port || 3389}
          </span>
          <Tag tone={gatewayInfo.mode === 'direct' ? 'gray' : 'purple'}>{gatewayInfo.label}</Tag>
          {phase === 'connected' && (
            <>
              <Tag tone="blue">{desktopSize.width}×{desktopSize.height}</Tag>
              {legacyGraphicsMode && <Tag tone="amber">兼容图形 (32位)</Tag>}
            </>
          )}
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {phase === 'connected' && (
            <>
              <select
                className="select-control mono"
                style={{ width: 'auto', height: 28, padding: '0 8px', fontSize: 12 }}
                aria-label="分辨率设置"
                value={resolutionPreset}
                onChange={e => applyResolutionChange(e.target.value)}
              >
                <option value="auto">自适应窗口</option>
                <option value="1280x800">1280×800</option>
                <option value="1440x900">1440×900</option>
                <option value="1920x1080">1920×1080</option>
                <option value="2560x1440">2560×1440</option>
              </select>

              <button type="button" className="btn btn-sm" onClick={() => setFitToWindow(v => !v)}>
                {fitToWindow ? '1:1 原始' : '适应缩放'}
              </button>

              <button
                type="button"
                className={`btn btn-sm ${legacyGraphicsMode ? 'btn-primary' : ''}`}
                title="切换 Win7 / Windows Server 2008 R2 兼容图形模式（32位无损位图）并重连"
                onClick={() => {
                  const next = !legacyGraphicsMode
                  setLegacyGraphicsMode(next)
                  if (trustedFp) {
                    void startLiveRdpConnection(trustedFp, next)
                  }
                }}
              >
                {legacyGraphicsMode ? '兼容图形' : '标准图形'}
              </button>

              {!isMobile && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="向 Windows 发送 Ctrl+Alt+Del"
                    onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.AltLeft, RDP_SCANCODE_MAP.Delete])}
                  >
                    Ctrl+Alt+Del
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="发送 Windows 徽标键"
                    onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.MetaLeft])}
                  >
                    Win
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="打开 Windows 任务管理器 (Ctrl+Shift+Esc)"
                    onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.ShiftLeft, RDP_SCANCODE_MAP.Escape])}
                  >
                    任务管理器
                  </button>
                </>
              )}

              <button
                type="button"
                className={`btn btn-sm ${showTextBar ? 'btn-primary' : ''}`}
                onClick={() => setShowTextBar(v => !v)}
              >
                <Keyboard size={13} /> 中文直输
              </button>

              {isMobile && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setTouchMode(m => (m === 'trackpad' ? 'direct' : 'trackpad'))}
                  >
                    {touchMode === 'trackpad' ? <MousePointer2 size={13} /> : <Smartphone size={13} />}
                    {touchMode === 'trackpad' ? '触控板' : '直点'}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={focusRdpInput}>
                    软键盘
                  </button>
                </>
              )}

              <button
                type="button"
                className={`btn btn-sm ${showDrawer || remoteFiles.length > 0 ? 'btn-primary' : ''}`}
                onClick={() => setShowDrawer(v => !v)}
              >
                <Clipboard size={13} /> 剪贴板/文件{remoteFiles.length > 0 ? ` (${remoteFiles.length})` : ''}
              </button>

              <button type="button" className="btn btn-sm" onClick={() => void toggleFullscreen()} title={isFullscreen ? '退出全屏' : '全屏显示'}>
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>

              <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleManualDisconnect()}>
                <Unplug size={13} /> 断开
              </button>
            </>
          )}

          {!retry && errorInfo?.stage !== 'auth' && phase !== 'connected' && phase !== 'connecting' && phase !== 'probing' && (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void runCertProbeAndConnect(false)}>
              <RefreshCw size={13} /> 重新连接
            </button>
          )}
        </div>
      </div>

      {/* Optional Chinese / Unicode Direct Text Input Bar + Windows Hotkeys */}
      {phase === 'connected' && showTextBar && (
        <div className="rdp-subbar">
          <div className="row" style={{ gap: 6, flex: 1 }}>
            <input
              className="input-control"
              style={{ height: 30, fontSize: 13 }}
              value={directTextInput}
              onChange={e => setDirectTextInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && directTextInput) {
                  e.preventDefault()
                  if (sessionRef.current) {
                    sendRdpUnicodeText(sessionRef.current, directTextInput)
                    setDirectTextInput('')
                    focusRdpInput()
                  }
                }
              }}
              placeholder="在此使用本机中文输入法输入文本，按回车或点发送即可直接上屏到 Windows 光标处…"
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!directTextInput}
              onClick={() => {
                if (sessionRef.current && directTextInput) {
                  sendRdpUnicodeText(sessionRef.current, directTextInput)
                  setDirectTextInput('')
                  focusRdpInput()
                }
              }}
            >
              <Send size={13} /> 发送上屏
            </button>
          </div>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.MetaLeft, RDP_SCANCODE_MAP.KeyR])}>Win+R</button>
            <button type="button" className="btn btn-sm" onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.AltLeft, RDP_SCANCODE_MAP.Tab])}>Alt+Tab</button>
            <button type="button" className="btn btn-sm" onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.AltLeft, RDP_SCANCODE_MAP.F4])}>Alt+F4</button>
            {isMobile && (
              <button type="button" className="btn btn-sm" onClick={() => sessionRef.current && sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.AltLeft, RDP_SCANCODE_MAP.Delete])}>Ctrl+Alt+Del</button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => sessionRef.current?.releaseAllInputs()}>释放卡键</button>
          </div>
        </div>
      )}

      {/* Remote File Available Banner (CLIPRDR) */}
      {phase === 'connected' && remoteFiles.length > 0 && !showDrawer && (
        <div className="rdp-subbar" style={{ background: 'rgba(56, 139, 253, 0.12)', borderColor: 'rgba(56, 139, 253, 0.3)' }}>
          <div className="row" style={{ gap: 8 }}>
            <Download size={14} className="blue" />
            <span style={{ fontSize: 12.5 }}>
              远端 Windows 剪贴板有 <b>{remoteFiles.length}</b> 个文件可供下载：{remoteFiles.map(f => f.name).slice(0, 3).join('、')}
            </span>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowDrawer(true)}>
            查看并下载
          </button>
        </div>
      )}

      {/* Main Content Area: Canvas Viewport + Optional Clipboard/File Drawer */}
      <div className="rdp-body">
        <div
          ref={viewportRef}
          className="rdp-viewport"
          onClick={() => {
            if (phase === 'connected') focusRdpInput()
          }}
        >
          {/* Hidden IME Capture Textarea for Seamless Chinese/CJK & Android Soft Keyboard Input */}
          <textarea
            ref={imeInputRef}
            className="rdp-ime-capture"
            aria-label="RDP 键盘与中文输入法输入区"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onKeyDown={handleImeKeyDown}
            onKeyUp={handleImeKeyUp}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onInput={handleImeInput}
          />

          {/* Live IronRDP Canvas (always mounted so ref is ready for builder.renderCanvas) */}
          <canvas
            ref={canvasRef}
            className={`rdp-canvas ${fitToWindow ? 'fit' : 'native'}`}
            style={{ display: phase === 'connected' || phase === 'connecting' ? 'block' : 'none' }}
            onContextMenu={e => e.preventDefault()}
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          />

          {/* Drag-and-Drop Upload Overlay */}
          {dragActive && (
            <div className="rdp-drop-overlay">
              <FileUp size={36} className="green" />
              <b>松开鼠标将文件发送到 Windows 剪贴板</b>
              <span className="dim">随后在 Windows 桌面或文件夹中按 Ctrl+V 即可粘贴保存</span>
            </div>
          )}

          {/* Phase Overlay: Probing / Connecting */}
          {(phase === 'probing' || phase === 'connecting') && (
            <div className="rdp-overlay">
              <div className="card stack" style={{ maxWidth: 460, width: '92%' }}>
                <div className="row" style={{ gap: 10 }}>
                  <RefreshCw size={18} className="blue" />
                  <b>{phase === 'probing' ? '正在探测 Windows RDP 证书与协商协议…' : '正在建立安全 RDP 会话并等待首帧画面…'}</b>
                </div>
                <div className="pair-list">
                  <div className="pair-row"><span className="dim">目标主机</span><span className="mono">{profile?.host}:{profile?.port || 3389}</span></div>
                  <div className="pair-row"><span className="dim">连接路径</span><span>{gatewayInfo.label}</span></div>
                  <div className="pair-row"><span className="dim">登录账号</span><span className="mono">{profile?.rdpDomain ? `${profile.rdpDomain}\\` : ''}{profile?.username}</span></div>
                </div>
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-sm" onClick={() => void handleManualDisconnect()}>取消连接</button>
                </div>
              </div>
            </div>
          )}

          {/* Phase Overlay: Per-Tab Certificate Fingerprint Verification (R22 / L06) */}
          {phase === 'cert_confirm' && certInfo && (
            <div className="rdp-overlay">
              <div className="card stack" style={{ maxWidth: 560, width: '94%', marginBlock: 'auto' }}>
                <div className="between">
                  <div className="row" style={{ gap: 8 }}>
                    <ShieldCheck size={18} className="amber" />
                    <b>核对 RDP 服务器 TLS 证书指纹（R22）</b>
                  </div>
                  <Tag tone="amber">仅当前标签页有效</Tag>
                </div>
                <div className="pair-list">
                  <div className="pair-row"><span className="dim">目标服务器</span><span className="mono">{certInfo.host}:{certInfo.port}{certInfo.viaSshGateway ? '（经 SSH 网关）' : ''}</span></div>
                  {certInfo.tlsProtocol && (
                    <div className="pair-row"><span className="dim">安全层协议</span><span className="mono">{certInfo.tlsProtocol}{certInfo.selectedProtocol === 2 ? ' · NLA/CredSSP' : ' · TLS'}</span></div>
                  )}
                  <div className="pair-row"><span className="dim">证书主题 (Subject)</span><span className="mono">{certInfo.subject}</span></div>
                  <div className="pair-row"><span className="dim">颁发者 (Issuer)</span><span className="mono">{certInfo.issuer}</span></div>
                  <div className="pair-row"><span className="dim">有效期</span><span className="mono">{certInfo.validFrom || '—'} → {certInfo.validTo || '—'}</span></div>
                </div>
                {certInfo.rsaKeyExchange && (
                  <Notice tone="amber">
                    此服务器使用 RSA 密钥交换。连接仍经 TLS 加密，但不具备前向保密性。请核对下方指纹后再连接。
                  </Notice>
                )}
                {certInfo.tlsProtocol && /^(TLSv1|TLSv1\.0|TLSv1\.1)$/i.test(certInfo.tlsProtocol) && (
                  <Notice tone="blue">
                    检测到旧版安全协议（{certInfo.tlsProtocol}，常见于 Windows Server 2008 R2 / Windows 7），已自动启用 32 位无损兼容图形模式。
                  </Notice>
                )}
                <div className="stack-sm">
                  <div className="between">
                    <span className="dim" style={{ fontSize: 12 }}>SHA-256 指纹（连接建立时将严格比对钉扎）</span>
                    <CopyButton text={certInfo.fingerprint256} />
                  </div>
                  <div className="mono" style={{ padding: 10, background: 'var(--input)', borderRadius: 8, wordBreak: 'break-all', fontSize: 12 }}>
                    {certInfo.fingerprint256}
                  </div>
                </div>
                <label className="checkbox-label">
                  <input type="checkbox" checked={certAck} onChange={e => setCertAck(e.target.checked)} />
                  {certInfo.rsaKeyExchange
                    ? '我已核对地址和 SHA-256 指纹，同意在当前标签页使用 RSA 密钥交换'
                    : '我已核对服务器地址与证书 SHA-256 指纹，信任并在当前标签页连接 Windows 桌面'}
                </label>
                <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" className="btn" onClick={() => onCloseTab(tab)}>取消并关闭</button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!certAck}
                    onClick={() => {
                      const autoLegacy = Boolean(
                        profile?.rdpLegacyGraphics
                        || (certInfo.tlsProtocol && /^(TLSv1|TLSv1\.0|TLSv1\.1)$/i.test(certInfo.tlsProtocol)),
                      )
                      setTrustedFp(certInfo.fingerprint256)
                      setLegacyGraphicsMode(autoLegacy)
                      void startLiveRdpConnection(certInfo.fingerprint256, autoLegacy)
                    }}
                  >
                    <Plug size={14} /> 信任并进入远程桌面
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Phase Overlay: Missing SSH Gateway / Tunnel */}
          {phase === 'gateway_missing' && (
            <div className="rdp-overlay">
              <div className="card stack" style={{ maxWidth: 500, width: '92%' }}>
                <div className="row" style={{ gap: 8 }}>
                  <AlertTriangle size={18} className="amber" />
                  <b>SSH 网关尚未就绪</b>
                </div>
                <Notice tone="amber">
                  {gatewayInfo.mode === 'ssh'
                    ? '此 Windows 主机配置为「经 SSH 跳板主机自动转发」，请先建立对应的 SSH 网关会话，连上后点击重新连接即可自动打通内网 RDP。'
                    : '此 Windows 主机配置为「复用已运行 SSH 本地隧道」，请先在「SSH 隧道」中启动对应的本地端口转发。'}
                </Notice>
                <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  {gatewayInfo.missingGatewayProfileId && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onConnectGatewayProfile(gatewayInfo.missingGatewayProfileId)}
                    >
                      <Plug size={14} /> 先连接 SSH 网关主机
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => void runCertProbeAndConnect(true)}>
                    <RefreshCw size={14} /> 重试检查
                  </button>
                </div>
              </div>
            </div>
          )}

          {retry && (
            <div className="rdp-overlay">
              <div className="card stack rdp-status-card" style={{ maxWidth: 420, width: '92%' }}>
                <div className="row" style={{ gap: 8 }}>
                  <RefreshCw size={18} className="amber" />
                  <b>{online ? '远程桌面连接中断' : '网络已离线，等待恢复'}</b>
                </div>
                <div className="dim">
                  {online ? `${retry.seconds} 秒后自动重连` : '网络恢复后继续重连'}（第 {retry.attempt}/{retryLimit} 次）
                </div>
                <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" className="btn" onClick={handleManualDisconnect}>取消自动重连</button>
                  <button type="button" className="btn btn-primary" onClick={() => void runCertProbeAndConnect()}>立即重连</button>
                </div>
              </div>
            </div>
          )}

          {/* Phase Overlay: Disconnected / Error (R26 / L10) */}
          {!retry && (phase === 'disconnected' || phase === 'error') && (
            <div className="rdp-overlay">
              <div className="card stack rdp-status-card" style={{ maxWidth: 560, width: '92%' }}>
                <div className="rdp-error-head">
                  <AlertTriangle size={20} className={phase === 'error' ? 'red' : 'amber'} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="rdp-error-title-wrap">
                    <b className="rdp-error-title">
                      {phase === 'error' ? (errorInfo?.summary || 'RDP 连接失败') : 'Windows 远程桌面已断开'}
                    </b>
                  </div>
                </div>
                {errorInfo?.advice && <Notice tone={errorInfo.stage === 'auth' ? 'amber' : 'red'}>{errorInfo.advice}</Notice>}
                {errorInfo?.detail && (
                  <div className="code-box" style={{ minWidth: 0 }}>
                    <div className="code-box-head">
                      <span>底层诊断信息</span>
                      <CopyButton text={errorInfo.detail} />
                    </div>
                    <pre className="rdp-error-pre">{errorInfo.detail}</pre>
                  </div>
                )}
                <div className="row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                  {profile && (phase === 'disconnected' || errorInfo?.stage === 'auth') && (
                    <button type="button" className={errorInfo?.stage === 'auth' ? 'btn btn-primary' : 'btn'} onClick={() => onRequestAuth(profile)}>
                      <LockKeyhole size={14} /> 重新输入登录信息
                    </button>
                  )}
                  {errorInfo?.stage !== 'auth' && (
                    <button type="button" className="btn btn-primary" onClick={() => void runCertProbeAndConnect(phase === 'error' && errorInfo?.stage === 'fingerprint')}>
                      <RefreshCw size={14} /> {errorInfo?.stage === 'fingerprint' ? '重新检查证书' : '立即重连'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Side Drawer: Bidirectional Clipboard & File Transfer (CLIPRDR) */}
        {phase === 'connected' && showDrawer && (
          <aside className="rdp-drawer">
            <div className="between">
              <b>剪贴板与文件传输</b>
              <button type="button" className="icon-btn" onClick={() => setShowDrawer(false)} aria-label="关闭抽屉">
                <X size={15} />
              </button>
            </div>

            <div className="card stack-sm">
              <div className="between">
                <span className="card-title"><Clipboard size={14} /> 双向文本剪贴板</span>
                <Tag tone={profile?.rdpEnableClipboard !== false ? 'green' : 'gray'}>
                  {profile?.rdpEnableClipboard !== false ? '已启用' : '已关闭'}
                </Tag>
              </div>
              {profile?.rdpEnableClipboard !== false && (
                <>
                  <button type="button" className="btn btn-sm" onClick={() => void syncLocalClipboardToRemote()}>
                    同步本机剪贴板 → Windows
                  </button>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="input-control"
                      style={{ height: 30, fontSize: 12 }}
                      value={localClipDraft}
                      onChange={e => setLocalClipDraft(e.target.value)}
                      placeholder="手动输入文本发送到远端剪贴板…"
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!localClipDraft}
                      onClick={() => void syncLocalClipboardToRemote(localClipDraft)}
                    >
                      发送
                    </button>
                  </div>
                  <div className="field">
                    <div className="between">
                      <label className="field-label">最近收到的 Windows 剪贴板</label>
                      {remoteClipText && <CopyButton text={remoteClipText} />}
                    </div>
                    <textarea
                      className="input-control mono"
                      readOnly
                      rows={3}
                      value={remoteClipText}
                      placeholder="在 Windows 内复制文本后会自动同步至此"
                      style={{ fontSize: 11.5 }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="card stack-sm">
              <div className="between">
                <span className="card-title"><FileUp size={14} /> 文件传输 (CLIPRDR)</span>
                <Tag tone={profile?.rdpEnableFileTransfer !== false ? 'green' : 'gray'}>
                  {profile?.rdpEnableFileTransfer !== false ? '已启用' : '已关闭'}
                </Tag>
              </div>
              {profile?.rdpEnableFileTransfer !== false && (
                <>
                  <input
                    ref={filePickerRef}
                    type="file"
                    multiple
                    style={{ display: 'none' }}
                    onChange={e => {
                      const list = e.target.files ? Array.from(e.target.files) : []
                      if (list.length > 0) queueLocalFilesForWindows(list, false)
                      e.target.value = ''
                    }}
                  />
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => filePickerRef.current?.click()}>
                      <FileUp size={13} /> 选择文件发送到 Windows
                    </button>
                  </div>
                  <div className="dim" style={{ fontSize: 11.5 }}>
                    支持直接将文件拖拽到桌面区域；准备好后在 Windows 文件夹内按 <b>Ctrl+V</b> 即可接收。
                  </div>

                  {uploadedFiles.length > 0 && (
                    <div className="stack-sm">
                      <div className="between">
                        <span className="dim" style={{ fontSize: 11.5 }}>待粘贴到 Windows（{uploadedFiles.length}）</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            if (sessionRef.current) {
                              sendRdpKeyCombo(sessionRef.current, [RDP_SCANCODE_MAP.ControlLeft, RDP_SCANCODE_MAP.KeyV])
                              focusRdpInput()
                            }
                          }}
                        >
                          在远端粘贴 (Ctrl+V)
                        </button>
                      </div>
                      {uploadedFiles.map(u => (
                        <div key={u.index} className="pair-row" style={{ fontSize: 12 }}>
                          <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 150 }} title={u.name}>{u.name}</span>
                          <Tag tone={u.status === 'sent' ? 'green' : u.status === 'error' ? 'red' : 'blue'}>
                            {u.status === 'sent' ? '已发送' : u.status === 'transferring' ? '传输中' : u.status === 'error' ? '失败' : formatBytes(u.size)}
                          </Tag>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="stack-sm" style={{ marginTop: 6 }}>
                    <span className="dim" style={{ fontSize: 11.5 }}>从 Windows 复制的文件（在远端按 Ctrl+C）</span>
                    {remoteFiles.length === 0 ? (
                      <div className="dim" style={{ fontSize: 11.5 }}>暂无远端文件。在 Windows 资源管理器选中文件并按 Ctrl+C 后会显示在此处。</div>
                    ) : (
                      remoteFiles.map(rf => (
                        <div key={`${rf.index}-${rf.name}`} className="card stack-sm" style={{ padding: 8, background: 'var(--bg-elev)' }}>
                          <div className="between" style={{ gap: 6 }}>
                            <span className="mono" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rf.name}>{rf.name}</span>
                            <span className="dim mono" style={{ fontSize: 11 }}>{formatBytes(rf.fileSize)}</span>
                          </div>
                          {rf.error && <span className="red" style={{ fontSize: 11.5 }}>{rf.error}</span>}
                          <div className="between">
                            <Tag tone={rf.status === 'saved' ? 'green' : rf.status === 'error' ? 'red' : 'blue'}>
                              {rf.status === 'saved' ? '已保存' : rf.status === 'downloading' ? `下载中 ${rf.progressPct}%` : rf.status === 'error' ? '失败' : '可下载'}
                            </Tag>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={rf.status === 'downloading'}
                              onClick={() => startRemoteFileDownload(rf)}
                            >
                              <Download size={12} /> {rf.status === 'saved' ? '重新保存' : '下载'}
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
