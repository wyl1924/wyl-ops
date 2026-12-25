import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  Activity,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Columns2,
  FolderClosed,
  FolderOpen,
  Layers,
  ListChecks,
  Minus,
  Monitor,
  Network,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Server,
  Settings,
  Square,
  SquareTerminal,
  Stethoscope,
  Unplug,
  Waypoints,
  Wrench,
  X,
} from 'lucide-react'
import { MONITOR_COMMAND, parseMonitor, type Metrics } from './core/monitor.ts'
import { canUseRdpPassword, sameRdpLogin, type RdpCredentials } from './core/rdpLogin.ts'
import { evaluateAlertRules, type AlertTracker, type ImportPreviewItem } from './core/advancedOps.ts'
import { TERMINAL_COLOR_SCHEMES } from './core/termHighlight.ts'
import {
  createDemoStore,
  createEmptyStore,
  DEFAULT_SHORTCUTS,
  formatClock,
  formatTimestamp,
  normalizeShortcutString,
  normalizeStore,
  uid,
} from './core/store.ts'
import type {
  AlertRule,
  AppNotification,
  AppPackage,
  AppPreferences,
  AppTask,
  CustomCommand,
  DiagHistoryEntry,
  EnvDeployRecord,
  HostGroup,
  HostProfile,
  HostTrustRequest,
  NavSection,
  OfflineInstallRecord,
  PersistedStore,
  Project,
  RecordingEvent,
  ReleaseRecord,
  ServiceCheckResult,
  SessionTab,
  TerminalMacro,
  TerminalMacroStep,
  TerminalRecording,
  TunnelRule,
  TunnelRuntime,
  WorkspacePreset,
} from './core/types.ts'
import { Dot, Modal, Notice, Tag } from './components/UiPrimitives.tsx'
import { bridge, type AppInfo } from './platform/bridge.ts'
import { CommandsView } from './views/CommandsView.tsx'
import { MonitorView } from './views/MonitorView.tsx'
import { NetworkDiagView } from './views/NetworkDiagView.tsx'
import { OfflineInstallView } from './views/OfflineInstallView.tsx'
import { ProjectDeployView, type DeployWorkspaceState } from './views/ProjectDeployView.tsx'
import { RdpView } from './views/RdpView.tsx'
import { ResearchView } from './views/ResearchView.tsx'
import { ConnectionModal, HostTrustModal, SessionsView, type ConnectDialogState } from './views/SessionsView.tsx'
import { ServiceCheckView } from './views/ServiceCheckView.tsx'
import { SettingsView } from './views/SettingsView.tsx'
import { SftpView } from './views/SftpView.tsx'
import { BenchmarkView, MacrosView, RecordingsView, SyncExecModal } from './views/TerminalToolsView.tsx'
import { TerminalView } from './views/TerminalView.tsx'
import { GlobalSearchModal, ToolsHubView, type ToolNavTarget } from './views/ToolsHubView.tsx'
import { TunnelsView } from './views/TunnelsView.tsx'
import { BatchImportExportView, WorkspacesView } from './views/WorkspaceImportView.tsx'

const LOCAL_MAC_ID = 'local-mac'

function sshEndpoint({ protocol, name, host, port, username, groupId }: HostProfile): SessionTab['sshEndpoint'] {
  return protocol === 'ssh' ? { name, host, port, username, groupId } : undefined
}

function buildDemoSessionTabs(): SessionTab[] {
  const mkWave = (vals: number[], demoTemp: number | null = null) =>
    vals.map((cpu, i) => ({
      ts: Date.now() - (vals.length - i) * 5000,
      cpu,
      temperatureC: demoTemp === null ? null : demoTemp - ((vals.length - 1 - i) % 5),
      memPct: 38 + (i % 7),
      diskPct: 36,
      rx: (2.2 + (i % 5) * 0.4) * 1024 * 1024,
      tx: (0.8 + (i % 4) * 0.2) * 1024 * 1024,
      load1: 0.32,
    }))
  return [
    {
      tabId: 'demo-tab-web01',
      kind: 'session',
      title: 'web-01',
      profileId: 'demo-web-01',
      protocol: 'ssh',
      status: 'connected',
      latencyMs: 12,
      connectedAt: '2026-12-19 14:10:00',
      lastSampleAt: '14:32:06',
      monitorPaused: false,
      metrics: {
        hostname: 'web-01',
        os: '麒麟 V10',
        kernel: '',
        arch: '',
        cores: 8,
        uptime: 32 * 86400 + 3 * 3600 + 18 * 60,
        cpu: 18,
        temperatureC: 52.5,
        temperatureSource: 'CPU · 离线演示',
        memoryUsed: Math.round(6.72 * 1024 ** 3),
        memoryTotal: 16 * 1024 ** 3,
        diskUsed: 72 * 1024 ** 3,
        diskTotal: 200 * 1024 ** 3,
        load: [0.32, 0.41, 0.28],
        rx: Math.round(3.2 * 1024 * 1024),
        tx: Math.round(1.1 * 1024 * 1024),
      },
      metricsHistory: mkWave([14, 15, 13, 17, 19, 16, 22, 28, 19, 17, 15, 18, 20, 17, 24, 19, 18], 52.5),
    },
    {
      tabId: 'demo-tab-api01',
      kind: 'session',
      title: 'api-01',
      profileId: 'demo-api-01',
      protocol: 'ssh',
      status: 'connected',
      latencyMs: 15,
      connectedAt: '2026-12-19 14:18:00',
      lastSampleAt: '14:32:04',
      monitorPaused: false,
      metrics: {
        hostname: 'api-01',
        os: '',
        kernel: '',
        arch: '',
        cores: 8,
        uptime: 27 * 86400 + 2 * 3600,
        cpu: 24,
        temperatureC: null,
        temperatureSource: '',
        memoryUsed: Math.round(7.4 * 1024 ** 3),
        memoryTotal: 16 * 1024 ** 3,
        diskUsed: 64 * 1024 ** 3,
        diskTotal: 200 * 1024 ** 3,
        load: [0.44, 0.46, 0.29],
        rx: Math.round(2.1 * 1024 * 1024),
        tx: Math.round(0.9 * 1024 * 1024),
      },
      metricsHistory: mkWave([20, 22, 25, 21, 24, 27, 23, 22, 26, 24]),
    },
  ]
}

const DEMO_TERMINAL_TRANSCRIPT = [
  '\x1b[90m麒麟 V10  ·  web-01  ·  SSH（离线演示输出，禁止网络操作）\x1b[0m',
  '',
  '\x1b[32mops@web-01\x1b[0m:\x1b[34m~\x1b[0m$ uptime',
  ' 14:32:06 up 32 days,  3:18,  2 users,  load average: \x1b[33m0.32, 0.41, 0.28\x1b[0m',
  '',
  '\x1b[32mops@web-01\x1b[0m:\x1b[34m~\x1b[0m$ systemctl status platform-api',
  '\x1b[32m●\x1b[0m platform-api.service - Platform API',
  '   Loaded: loaded (platform-api.service; enabled)',
  '   Active: \x1b[32mactive (running)\x1b[0m since 09:16:32 CST',
  ' Main PID: 1284 (java)',
  '    Tasks: 32',
  '   Memory: 482.3M',
  '',
  '\x1b[32mops@web-01\x1b[0m:\x1b[34m~\x1b[0m$ df -h /',
  '\x1b[90mFilesystem      Size  Used Avail Use% Mounted on\x1b[0m',
  '/dev/vda1       200G   72G  128G  \x1b[34m36%\x1b[0m /',
  '',
  '\x1b[32mops@web-01\x1b[0m:\x1b[34m~\x1b[0m$ curl -s localhost:8080/health',
  '{"status":\x1b[32m"UP"\x1b[0m,"version":\x1b[34m"2.8.3"\x1b[0m}',
  '',
  '\x1b[32mops@web-01\x1b[0m:\x1b[34m~\x1b[0m$ ',
].join('\r\n')

export function App() {
  const [store, setStore] = useState<PersistedStore>(() => createEmptyStore())
  const [storeLoaded, setStoreLoaded] = useState(false)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [winWidth, setWinWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440))

  // Layout states
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [focusMode, setFocusMode] = useState(false)
  const [sidebarSearch, setSidebarSearch] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  // Tabs & Navigation + Phase 2 Split/Sync/Recordings/Alerts
  const [tabs, setTabs] = useState<SessionTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string>('sessions-home')
  const [activeNav, setActiveNav] = useState<NavSection>('terminal')
  const [splitMode, setSplitMode] = useState<'single' | 'vertical' | 'horizontal'>('single')
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [recordingTabIds, setRecordingTabIds] = useState<string[]>([])
  const activeRecordingsRef = useRef<Map<string, { startedAtMs: number; hostName: string; events: RecordingEvent[] }>>(new Map())
  const [macroRecordingTabIds, setMacroRecordingTabIds] = useState<string[]>([])
  const activeMacroRecordingsRef = useRef<Map<string, { hostName: string; steps: TerminalMacroStep[] }>>(new Map())
  const [sftpDirs, setSftpDirs] = useState<Record<string, string>>({})
  const rememberSftpDirectory = useCallback((session: SessionTab, path: string) => {
    const { profileId, tabId } = session
    if (profileId) setSftpDirs(prev => prev[profileId] === path ? prev : { ...prev, [profileId]: path })
    // Restore only a successfully listed directory.
    setTabs(prev => {
      const files = prev.find(t => t.kind === 'files')
      if (!files || (files.boundSessionTabId === tabId && files.initialRemotePath === path)) return prev
      return prev.map(t => t === files ? { ...t, boundSessionTabId: tabId, initialRemotePath: path } : t)
    })
  }, [])
  const manualDisconnectRef = useRef<Set<string>>(new Set())
  const reconnectTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map())
  const pendingSamples = useRef(new Set<string>())
  const inputLineBufRef = useRef<Map<string, string>>(new Map())
  const alertTrackersRef = useRef<Map<string, AlertTracker>>(new Map())
  const storeRef = useRef(store)
  storeRef.current = store

  // Independent Deploy Workspace state (F12-F15: NEVER mutated by switching SSH sessions!)
  const [deployState, setDeployState] = useState<DeployWorkspaceState>({
    projectId: '',
    envId: '',
    packageId: '',
    selectedHostIds: [],
    preflight: [],
    preflightValid: false,
    preflightNotice: '',
    activeReleaseId: null,
  })

  // Tunnels runtime state
  const [tunnelRuntimes, setTunnelRuntimes] = useState<Record<string, TunnelRuntime>>({})

  // Auxiliary initial context for workspace views
  const [diagInit, setDiagInit] = useState<{ sourceTabId?: string; subTab?: 'ping' | 'tcp' | 'dns' | 'capture' }>({})
  const [svcInit, setSvcInit] = useState<{ hostName?: string; serviceName?: string }>({})
  const [cmdInitMode, setCmdInitMode] = useState<'notes' | 'custom'>('notes')

  // Modals & Drawers
  const [connectModal, setConnectModal] = useState<ConnectDialogState | null>(null)
  const [hostTrustReq, setHostTrustReq] = useState<HostTrustRequest | null>(null)
  const [disconnectConfirmTab, setDisconnectConfirmTab] = useState<SessionTab | null>(null)
  const [searchModalOpen, setSearchModalOpen] = useState(false)
  const [tasksOpen, setTasksOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [tasks, setTasks] = useState<AppTask[]>([])
  const [notifications, setNotifications] = useState<AppNotification[]>([])

  // Terminal write/focus registries & pending output buffers (R32)
  const termApiRef = useRef<Map<string, { write: (s: string) => void; focus: () => void; getSize: () => { cols: number; rows: number } }>>(new Map())
  const pendingOutputRef = useRef<Map<string, string[]>>(new Map())
  // Ephemeral in-memory RDP secrets (consumed once on connect, never placed in React state or storage)
  const rdpPendingSecretRef = useRef<Map<string, RdpCredentials>>(new Map())
  const [rdpReconnectNonces, setRdpReconnectNonces] = useState<Record<string, number>>({})
  const tabsRef = useRef<SessionTab[]>(tabs)
  tabsRef.current = tabs
  const activeTab = tabs.find(t => t.tabId === activeTabId) || null
  const filesTab = tabs.find(tab => tab.kind === 'files')
  const canOpenLocal = storeLoaded && bridge.isDesktop && appInfo?.platform === 'darwin' && !store.preferences.demoMode
  const localTab = tabs.find(t => t.protocol === 'local')
  const localRuntimeId = localTab?.runtimeId
  const monitorTabs = tabs.filter(t => t.kind === 'session' && (t.protocol === 'ssh' || t.protocol === 'local'))
  const selectedMonitor = monitorTabs.find(t => t.tabId === activeTab?.boundSessionTabId)
    || monitorTabs.find(t => t.status === 'connected') || monitorTabs[0]

  const consumeRdpPendingSecret = useCallback((tabId: string) => {
    const val = rdpPendingSecretRef.current.get(tabId) || null
    if (val) rdpPendingSecretRef.current.delete(tabId)
    return val
  }, [])

  const updateSessionTab = useCallback((tabId: string, patch: Partial<SessionTab>) => {
    setTabs(prev => prev.map(t => (t.tabId === tabId ? { ...t, ...patch } : t)))
  }, [])

  const isMobile = bridge.isMobileNative || winWidth <= 640
  const isNarrow = !isMobile && winWidth < 1160

  // Resolve system/dark/light theme
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const resolvedTheme: 'dark' | 'light' = store.preferences.theme === 'system'
    ? (systemDark ? 'dark' : 'light')
    : store.preferences.theme

  useEffect(() => {
    document.body.classList.toggle('light', resolvedTheme === 'light')
    document.body.classList.toggle('high-contrast', store.preferences.highContrast)
  }, [resolvedTheme, store.preferences.highContrast])

  // Track window width and auto-collapse right inspector on narrow desktop windows
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth
      setWinWidth(w)
      if (w < 1160) setInspectorOpen(false)
    }
    window.addEventListener('resize', onResize)
    if (window.innerWidth < 1160) setInspectorOpen(false)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Load persisted store & platform info on startup
  useEffect(() => {
    let cancelled = false
    async function init() {
      const [info, raw] = await Promise.all([bridge.appInfo(), bridge.loadStore()])
      if (cancelled) return
      setAppInfo(info)
      const params = new URLSearchParams(window.location.search)
      const startDemo = params.get('demo') === '1'
      const initial = startDemo ? createDemoStore() : normalizeStore(raw)
      setStore(initial)
      setStoreLoaded(true)
      setInspectorOpen(initial.preferences.showInspectorByDefault && window.innerWidth >= 1160)
      if (initial.projects.length > 0) {
        const proj = initial.projects.find(p => p.id === initial.activeProjectId) || initial.projects[0]
        setDeployState(prev => ({
          ...prev,
          projectId: proj.id,
          envId: proj.environments[0]?.id || '',
          packageId: initial.packages.find(pk => pk.projectId === proj.id)?.id || '',
        }))
      }
      if (startDemo) {
        const demoTabs = buildDemoSessionTabs()
        setTabs(demoTabs)
        setActiveTabId(demoTabs[0].tabId)
        pendingOutputRef.current.set(demoTabs[0].tabId, [DEMO_TERMINAL_TRANSCRIPT])
        pendingOutputRef.current.set(demoTabs[1].tabId, [DEMO_TERMINAL_TRANSCRIPT.replaceAll('web-01', 'api-01').replace('麒麟 V10', '系统未知')])
      }
      const openTab = params.get('tab')
      const validTabs: Array<Exclude<SessionTab['kind'], 'session'>> = [
        'project', 'files', 'monitor', 'diagnostics', 'capture', 'tunnels', 'service', 'offline', 'book', 'settings', 'tools',
        'macros', 'recordings', 'import_export', 'workspaces', 'benchmark', 'research',
      ]
      if (openTab && validTabs.includes(openTab as Exclude<SessionTab['kind'], 'session'>)) {
        const kind = openTab as Exclude<SessionTab['kind'], 'session'>
        const tid = `ws-${kind}`
        setTabs(prev => [...prev, { tabId: tid, kind, title: workspaceTitle(kind) }])
        setActiveTabId(tid)
      }
      const splitParam = params.get('split')
      if (splitParam === 'vertical' || splitParam === 'horizontal') setSplitMode(splitParam)
      if (params.get('focus') === '1') setFocusMode(true)
      if (params.get('theme') === 'light') {
        setStore(prev => ({ ...prev, preferences: { ...prev.preferences, theme: 'light' } }))
      }
    }
    void init()
    return () => { cancelled = true }
  }, [])

  // Persist non-demo store on changes
  useEffect(() => {
    if (!storeLoaded || store.preferences.demoMode) return
    const timer = setTimeout(() => {
      void bridge.saveStore(store)
    }, 250)
    return () => clearTimeout(timer)
  }, [store, storeLoaded])

  // Global keyboard shortcuts (M05 / M06 customizable with terminal conflict protection)
  useEffect(() => {
    const matchesShortcut = (e: KeyboardEvent, comboRaw: string) => {
      const norm = normalizeShortcutString(comboRaw)
      if (!norm) return false
      const parts = norm.split('+')
      const key = parts[parts.length - 1]
      const wantsMod = parts.includes('Mod')
      const wantsCtrl = parts.includes('Ctrl')
      const wantsShift = parts.includes('Shift')
      const wantsAlt = parts.includes('Alt')
      const isMacPlat = appInfo?.platform === 'darwin'
      const modPressed = isMacPlat ? e.metaKey : e.ctrlKey
      if (wantsMod && !modPressed) return false
      if (!wantsMod && !wantsCtrl && (e.metaKey || e.ctrlKey)) return false
      if (wantsCtrl && !e.ctrlKey) return false
      if (wantsShift !== e.shiftKey) return false
      if (wantsAlt !== e.altKey) return false
      const pressedKey = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
      return pressedKey.toUpperCase() === key.toUpperCase()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchModalOpen(false)
        setTasksOpen(false)
        setNotifOpen(false)
        return
      }
      const sc = { ...DEFAULT_SHORTCUTS, ...(storeRef.current.preferences.shortcuts || {}) }
      if (matchesShortcut(e, sc.globalSearch)) {
        e.preventDefault()
        setSearchModalOpen(true)
      } else if (matchesShortcut(e, sc.newConnection)) {
        e.preventDefault()
        setConnectModal({ mode: 'new', initialProtocol: 'ssh' })
      } else if (matchesShortcut(e, sc.focusMode)) {
        e.preventDefault()
        setFocusMode(v => !v)
      } else if (matchesShortcut(e, sc.toggleSidebar)) {
        e.preventDefault()
        setFocusMode(false)
        setSidebarOpen(v => !v)
      } else if (matchesShortcut(e, sc.toggleInspector)) {
        e.preventDefault()
        setFocusMode(false)
        setInspectorOpen(v => !v)
      } else if (matchesShortcut(e, sc.splitScreen)) {
        e.preventDefault()
        setSplitMode(m => (m === 'single' ? 'vertical' : m === 'vertical' ? 'horizontal' : 'single'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [appInfo?.platform])

  const addNotification = useCallback((tone: AppNotification['tone'], title: string, detail: string) => {
    setNotifications(prev => [
      { id: uid('ntf'), tone, title, detail, time: formatClock(), read: false },
      ...prev.slice(0, 49),
    ])
  }, [])

  const updateTask = useCallback((id: string, patch: Omit<AppTask, 'id' | 'kind' | 'startedAt'> & { kind?: AppTask['kind'] }) => {
    setTasks(prev => {
      const exists = prev.find(t => t.id === id)
      if (exists) {
        return prev.map(t => (t.id === id ? { ...t, ...patch, finishedAt: patch.status !== 'running' ? formatClock() : undefined } : t))
      }
      return [
        { id, kind: patch.kind || 'transfer', startedAt: formatClock(), ...patch },
        ...prev.slice(0, 39),
      ]
    })
  }, [])

  const writeToTerminalTab = useCallback((tabId: string, data: string) => {
    const api = termApiRef.current.get(tabId)
    if (api) {
      api.write(data)
    } else {
      const buf = pendingOutputRef.current.get(tabId) || []
      buf.push(data)
      pendingOutputRef.current.set(tabId, buf)
    }
  }, [])

  const registerTerminal = useCallback((tabId: string, api: { write: (s: string) => void; focus: () => void; getSize: () => { cols: number; rows: number } } | null) => {
    if (api) {
      termApiRef.current.set(tabId, api)
      const queued = pendingOutputRef.current.get(tabId)
      if (queued?.length) {
        pendingOutputRef.current.delete(tabId)
        for (const chunk of queued) api.write(chunk)
      }
    } else {
      termApiRef.current.delete(tabId)
    }
  }, [])

  // Both split panes are visible. Only the selected tab owns automatic keyboard focus.
  useEffect(() => {
    if (activeTab?.status !== 'connected') return
    const focused = document.activeElement
    if (Array.from(document.querySelectorAll('[aria-modal="true"]')).some(dialog => dialog.getClientRects().length)) return
    if (focused?.matches('input, select, textarea, [contenteditable="true"]') && focused.getClientRects().length) return
    termApiRef.current.get(activeTabId)?.focus()
  }, [activeTabId, activeTab?.status, activeTab?.runtimeId, isMobile, splitMode, focusMode, inspectorOpen])

  function selectTab(tabId: string) {
    setActiveTabId(tabId)
    // Clicking an already selected tab or host moves focus to the button without changing state.
    if (activeTabId === tabId && activeTab?.status === 'connected') termApiRef.current.get(tabId)?.focus()
  }

  const openShell = useCallback(async (tabId: string, runtimeId: string, reconnectAttempt?: number) => {
    // Commit the output route and remove the connecting banner before measuring.
    // A shell can emit its first prompt before the IPC response arrives.
    flushSync(() => updateSessionTab(tabId, { runtimeId }))
    const api = termApiRef.current.get(tabId)
    if (!api) {
      await bridge.close(runtimeId).catch(() => {})
      return false
    }
    try {
      const { cols, rows } = api.getSize()
      if (reconnectAttempt) api.write('\r\n[WYL Ops] 正在重新打开终端（第 ' + reconnectAttempt + ' 次，不重放历史命令）\r\n')
      await bridge.shell(runtimeId, cols, rows)
      return true
    } catch (error) {
      updateSessionTab(tabId, { runtimeId: undefined })
      await bridge.close(runtimeId).catch(() => {})
      throw error
    }
  }, [updateSessionTab])

  function openLocalTerminal(showMonitor = false) {
    if (!canOpenLocal) return
    if (!localTab?.runtimeId) {
      const next: SessionTab = {
        tabId: LOCAL_MAC_ID, kind: 'session', protocol: 'local', title: '本机终端',
        runtimeId: `local-${crypto.randomUUID()}`, status: 'connecting',
      }
      manualDisconnectRef.current.delete(LOCAL_MAC_ID)
      setTabs(prev => prev.some(t => t.tabId === LOCAL_MAC_ID)
        ? prev.map(t => t.tabId === LOCAL_MAC_ID ? next : t)
        : [...prev, next])
    }
    if (showMonitor) {
      openWorkspaceTab('monitor', LOCAL_MAC_ID)
    } else {
      selectTab(LOCAL_MAC_ID)
      setActiveNav('terminal')
    }
  }

  // Start only after xterm and the event listener can route the first prompt.
  useEffect(() => {
    if (!localRuntimeId) return
    const size = termApiRef.current.get(LOCAL_MAC_ID)?.getSize() || { cols: 80, rows: 24 }
    const apply = (patch: Partial<SessionTab>) => setTabs(prev =>
      prev.map(t => t.runtimeId === localRuntimeId ? { ...t, ...patch } : t))
    void bridge.openLocalTerminal(localRuntimeId, size.cols, size.rows)
      .then(info => apply({ ...info, status: 'connected', connectedAt: formatTimestamp() }))
      .catch(err => apply({
        runtimeId: undefined, status: 'unreachable', errorStage: 'runtime',
        errorMessage: err instanceof Error ? err.message : String(err),
      }))
  }, [localRuntimeId])

  const clearReconnectTimer = useCallback((tabId: string) => {
    const timer = reconnectTimersRef.current.get(tabId)
    if (timer) {
      clearInterval(timer)
      reconnectTimersRef.current.delete(tabId)
    }
  }, [])

  const cancelAutoReconnect = useCallback((tabId: string) => {
    clearReconnectTimer(tabId)
    manualDisconnectRef.current.add(tabId)
    setTabs(prev =>
      prev.map(t =>
        t.tabId === tabId
          ? { ...t, reconnectAttempt: 0, reconnectCountdownSec: null }
          : t,
      ),
    )
    addNotification('blue', '已取消自动重连', '您可随时点击「手动重连」恢复该会话。')
  }, [clearReconnectTimer, addNotification])

  // Clean up all auto-reconnect timers on unmount
  useEffect(() => {
    return () => {
      for (const timer of reconnectTimersRef.current.values()) clearInterval(timer)
      reconnectTimersRef.current.clear()
    }
  }, [])

  // R34 Cancellable exponential-backoff auto-reconnect (in-place on same tab, NEVER replays commands)
  const reconnectExistingTabRef = useRef<(tabId: string, profile: HostProfile, attemptNumber: number, maxRetries: number) => Promise<void>>(async () => {})

  const scheduleAutoReconnect = useCallback((tabId: string, profile: HostProfile, nextAttempt: number, maxRetries: number) => {
    clearReconnectTimer(tabId)
    const delaySec = Math.min(30, 2 ** nextAttempt) // 2s, 4s, 8s, 16s, 30s
    let remaining = delaySec
    setTabs(prev =>
      prev.map(t =>
        t.tabId === tabId
          ? { ...t, reconnectAttempt: nextAttempt, reconnectMax: maxRetries, reconnectCountdownSec: remaining }
          : t,
      ),
    )
    const timer = setInterval(() => {
      if (manualDisconnectRef.current.has(tabId) || !tabsRef.current.some(t => t.tabId === tabId)) {
        clearReconnectTimer(tabId)
        return
      }
      remaining -= 1
      if (remaining <= 0) {
        clearReconnectTimer(tabId)
        void reconnectExistingTabRef.current(tabId, profile, nextAttempt, maxRetries)
      } else {
        setTabs(prev =>
          prev.map(t =>
            t.tabId === tabId
              ? { ...t, reconnectCountdownSec: remaining }
              : t,
          ),
        )
      }
    }, 1000)
    reconnectTimersRef.current.set(tabId, timer)
  }, [clearReconnectTimer])

  const reconnectExistingTab = useCallback(async (
    tabId: string,
    profile: HostProfile,
    attemptNumber: number,
    maxRetries: number,
  ) => {
    if (manualDisconnectRef.current.has(tabId)) return
    if (!tabsRef.current.some(t => t.tabId === tabId)) return
    const prefs = storeRef.current.preferences
    if (prefs.demoMode) return

    setTabs(prev =>
      prev.map(t =>
        t.tabId === tabId
          ? {
              ...t,
              status: 'connecting',
              reconnectAttempt: attemptNumber,
              reconnectMax: maxRetries,
              reconnectCountdownSec: null,
              errorMessage: '',
            }
          : t,
      ),
    )

    try {
      const conn = await bridge.connect({
        protocol: profile.protocol,
        profileId: profile.id,
        host: profile.host,
        port: profile.port,
        username: profile.username,
        auth: profile.auth,
        keyPath: profile.keyPath,
        jump: profile.jump || undefined,
        secret: '',
        useSavedSecret: Boolean(profile.hasSavedSecret),
        terminalType: profile.telnetTerminalType || 'xterm-256color',
        enableNaws: profile.telnetEnableNaws !== false,
        baud: profile.serialBaud || 115200,
        dataBits: profile.serialDataBits || 8,
        stopBits: profile.serialStopBits || 1,
        parity: profile.serialParity || 'none',
        connectTimeoutSec: prefs.connectTimeoutSec,
        heartbeatIntervalSec: prefs.heartbeatIntervalSec,
        heartbeatMaxMisses: prefs.heartbeatMaxMisses,
      })

      if (manualDisconnectRef.current.has(tabId) || !tabsRef.current.some(t => t.tabId === tabId)) {
        await bridge.close(conn.session).catch(() => {})
        return
      }

      const runtimeId = conn.session
      if (!await openShell(tabId, runtimeId, attemptNumber)) return

      setTabs(prev =>
        prev.map(t =>
          t.tabId === tabId && t.runtimeId === runtimeId
            ? {
                ...t,
                sshEndpoint: sshEndpoint(profile),
                status: 'connected',
                latencyMs: conn.latencyMs ?? null,
                connectedAt: formatTimestamp(),
                negotiated: (conn.negotiated as SessionTab['negotiated']) || null,
                reconnectAttempt: 0,
                reconnectCountdownSec: null,
                errorStage: undefined,
                errorMessage: '',
              }
            : t,
        ),
      )

      addNotification('green', `会话已重连 · ${profile.name}`, `第 ${attemptNumber} 次重连成功（不会重放历史命令）`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const isFingerprint = /指纹|Host key|未信任/i.test(msg)
      const isAuth = /认证失败|Permission denied|私钥|口令|密码/i.test(msg)
      if (isFingerprint || isAuth) {
        setTabs(prev =>
          prev.map(t =>
            t.tabId === tabId
              ? {
                  ...t,
                  status: isAuth ? 'auth_failed' : 'unreachable',
                  errorStage: isFingerprint ? 'fingerprint' : 'auth',
                  errorMessage: msg,
                  reconnectAttempt: 0,
                  reconnectCountdownSec: null,
                }
              : t,
          ),
        )
        addNotification('red', `自动重连已终止 · ${profile.name}`, msg)
        return
      }

      if (!manualDisconnectRef.current.has(tabId) && attemptNumber < maxRetries) {
        setTabs(prev =>
          prev.map(t =>
            t.tabId === tabId
              ? { ...t, status: 'disconnected', errorMessage: `第 ${attemptNumber} 次重连失败：${msg}` }
              : t,
          ),
        )
        scheduleAutoReconnect(tabId, profile, attemptNumber + 1, maxRetries)
      } else {
        setTabs(prev =>
          prev.map(t =>
            t.tabId === tabId
              ? {
                  ...t,
                  status: 'disconnected',
                  errorMessage: `自动重连 ${maxRetries} 次未成功：${msg}`,
                  reconnectAttempt: 0,
                  reconnectCountdownSec: null,
                }
              : t,
          ),
        )
        addNotification('red', `自动重连失败 · ${profile.name}`, msg)
      }
    }
  }, [addNotification, scheduleAutoReconnect, openShell])

  reconnectExistingTabRef.current = reconnectExistingTab

  // Subscribe to native bridge events (terminal stdout, session exit, host trust prompts, tunnel exit)
  useEffect(() => {
    return bridge.onEvent(ev => {
      if (ev.event === 'host-trust-request' && ev.requestId && ev.fingerprint) {
        setHostTrustReq({
          requestId: ev.requestId,
          host: ev.host || '',
          port: ev.port || 22,
          fingerprint: ev.fingerprint,
          keyType: ev.keyType || 'SSH',
        })
        return
      }
      if (ev.event === 'data' && ev.session && typeof ev.data === 'string') {
        const target = tabsRef.current.find(t => t.runtimeId === ev.session)
        if (target) {
          writeToTerminalTab(target.tabId, ev.data)
          const rec = activeRecordingsRef.current.get(target.tabId)
          if (rec) {
            rec.events.push({ time: Math.round(((Date.now() - rec.startedAtMs) / 1000) * 1000) / 1000, type: 'o', data: ev.data })
          }
        }
        return
      }
      if (ev.event === 'exit' && ev.session) {
        const target = tabsRef.current.find(t => t.runtimeId === ev.session)
        if (target) {
          const wasManual = manualDisconnectRef.current.has(target.tabId)
          manualDisconnectRef.current.delete(target.tabId)
          setTabs(prev =>
            prev.map(t =>
              t.tabId === target.tabId
                ? { ...t, status: 'disconnected', runtimeId: undefined, errorMessage: ev.data || '连接已关闭' }
                : t,
            ),
          )
          addNotification('amber', `会话已断开 · ${target.title}`, ev.data || '远端关闭了连接')

          // R34: Trigger cancellable exponential-backoff auto-reconnect only for unexpected drops
          const prefs = storeRef.current.preferences
          const maxRetries = Math.max(0, prefs.autoReconnectMaxRetries || 0)
          if (target.protocol !== 'local' && !wasManual && !prefs.demoMode && maxRetries > 0) {
            const prof = storeRef.current.profiles.find(p => p.id === target.profileId)
            const canAutoAuth = prof && (prof.protocol === 'telnet' || prof.hasSavedSecret || (prof.auth === 'key' && Boolean(prof.keyPath)))
            if (prof && canAutoAuth) {
              scheduleAutoReconnect(target.tabId, prof, 1, maxRetries)
            }
          }
        }
        return
      }
      if (ev.event === 'tunnel-exit' && ev.id) {
        setTunnelRuntimes(prev => {
          const cur = prev[ev.id!]
          if (!cur) return prev
          return {
            ...prev,
            [ev.id!]: { ...cur, status: ev.reason ? 'error' : 'stopped', error: ev.reason || '' },
          }
        })
      }
    })
  }, [writeToTerminalTab, addNotification, scheduleAutoReconnect])

  // Keep local sampling independent of the PTY and the SSH exec channel.
  const sampleSessionMetrics = useCallback(async (tabId: string, manual = false) => {
    const tab = tabsRef.current.find(t => t.tabId === tabId)
    if (!tab || (tab.protocol !== 'ssh' && tab.protocol !== 'local') || tab.status !== 'connected' || !tab.runtimeId) return
    const id = tab.runtimeId
    if (storeRef.current.preferences.demoMode || (tab.monitorPaused && !manual) || pendingSamples.current.has(id)) return
    const stillActive = () => tabsRef.current.some(t =>
      t.runtimeId === id && t.status === 'connected' && (manual || !t.monitorPaused))
    pendingSamples.current.add(id)
    try {
      let metrics: Metrics
      if (tab.protocol === 'local') {
        metrics = await bridge.localMetrics(id)
      } else {
        const res = await bridge.exec(id, MONITOR_COMMAND, 15_000)
        if (res.code !== 0) throw new Error(res.stderr.trim() || '采集命令返回失败')
        metrics = parseMonitor(res.stdout)
      }
      if (!stillActive()) return
      const memPct = metrics.memoryTotal && metrics.memoryUsed !== null
        ? Math.round((metrics.memoryUsed / metrics.memoryTotal) * 100)
        : null
      const diskPct = metrics.diskTotal && metrics.diskUsed !== null
        ? Math.round((metrics.diskUsed / metrics.diskTotal) * 100)
        : null
      const point = {
        ts: Date.now(),
        cpu: metrics.cpu,
        temperatureC: metrics.temperatureC,
        memPct,
        diskPct,
        rx: metrics.rx,
        tx: metrics.tx,
        load1: metrics.load[0] ?? null,
      }
      setTabs(prev =>
        prev.map(t =>
          t.runtimeId === id
            ? {
                ...t,
                metrics,
                metricsHistory: [...(t.metricsHistory || []).slice(-39), point],
                lastSampleAt: formatClock(),
                monitorError: null,
              }
            : t,
        ),
      )

      // R19: Evaluate custom alert rules against real sampled metrics
      const curStore = storeRef.current
      if (curStore.alertRules.length > 0) {
        const newEvents = evaluateAlertRules(
          curStore.alertRules,
          tab.profileId || tab.tabId,
          tab.title,
          {
            cpu: metrics.cpu,
            memPct,
            diskPct,
            rxMbps: metrics.rx !== null ? metrics.rx / (1024 * 1024) : null,
          },
          alertTrackersRef.current,
          Date.now(),
        )
        if (newEvents.length > 0) {
          setStore(prev => ({ ...prev, alertEvents: [...newEvents, ...prev.alertEvents].slice(0, 100) }))
          for (const ae of newEvents) {
            addNotification(
              ae.state === 'firing' ? 'red' : 'green',
              `${ae.state === 'firing' ? '监控告警触发' : '监控告警恢复'} · ${ae.hostName}`,
              `${ae.metric} 当前值 ${ae.value}（阈值 ${ae.threshold}）`,
            )
          }
        }
      }
    } catch (err) {
      if (!stillActive()) return
      const msg = err instanceof Error ? err.message : String(err)
      setTabs(prev =>
        prev.map(t =>
          t.runtimeId === id
            ? { ...t, monitorError: msg }
            : t,
        ),
      )
    } finally {
      pendingSamples.current.delete(id)
    }
  }, [addNotification])

  // The dashboard and its polling timer must always point at the same session.
  const monitored = activeTab?.kind === 'monitor' ? selectedMonitor : monitorTabs.find(t => t.tabId === activeTabId)
  const sampledTabId = monitored?.status === 'connected' && !monitored.monitorPaused ? monitored.tabId : undefined
  const monitorIntervalSec = Math.max(3, store.preferences.monitorIntervalSec || 5)
  useEffect(() => {
    if (!sampledTabId || store.preferences.demoMode) return
    const sample = () => void sampleSessionMetrics(sampledTabId)
    sample()
    const timer = setInterval(sample, monitorIntervalSec * 1000)
    return () => clearInterval(timer)
  }, [sampledTabId, monitored?.runtimeId, monitorIntervalSec, store.preferences.demoMode, sampleSessionMetrics])

  function workspaceTitle(kind: SessionTab['kind']): string {
    const map: Record<SessionTab['kind'], string> = {
      session: '会话',
      project: '项目部署',
      files: 'SFTP 文件',
      book: '命令库',
      monitor: '设备监控',
      tools: '更多工具',
      diagnostics: '网络诊断',
      capture: '远端抓包',
      tunnels: 'SSH 隧道',
      service: '服务排查',
      offline: '离线安装',
      settings: '偏好设置',
      macros: '终端宏',
      recordings: '终端录制',
      import_export: '批量导入导出',
      workspaces: '工作区预设',
      benchmark: '性能压测',
      research: '预研探测',
    }
    return map[kind]
  }

  function openWorkspaceTab(
    kind: Exclude<SessionTab['kind'], 'session'>,
    boundSessionTabId?: string,
    initialRemotePath?: string,
  ) {
    const id = `ws-${kind}`
    setTabs(prev => {
      const existing = prev.find(t => t.tabId === id)
      if (existing) {
        if (!boundSessionTabId && !initialRemotePath) return prev
        return prev.map(t =>
          t.tabId === id
            ? {
                ...t,
                boundSessionTabId: boundSessionTabId ?? t.boundSessionTabId,
                initialRemotePath: initialRemotePath ?? (boundSessionTabId === t.boundSessionTabId ? t.initialRemotePath : undefined),
              }
            : t,
        )
      }
      return [...prev, { tabId: id, kind, title: workspaceTitle(kind), boundSessionTabId, initialRemotePath }]
    })
    setActiveTabId(id)
    if (kind === 'project') setActiveNav('project')
    else if (kind === 'files') setActiveNav('files')
    else if (kind === 'book') setActiveNav('book')
    else if (kind === 'monitor') setActiveNav('monitor')
    else if (kind === 'settings') setActiveNav('settings')
    else setActiveNav('tools')
  }

  // Save host profile (never puts plaintext password/secret in store.json or localStorage;
  // optional saved credentials are stored separately in native encrypted vault!)
  async function saveHostProfile(
    profile: HostProfile,
    opts?: { secret?: string; rememberSecret?: boolean },
  ): Promise<HostProfile> {
    let finalHasSaved = Boolean(profile.hasSavedSecret)
    if (opts && (profile.protocol === 'ssh' || profile.protocol === 'rdp')) {
      if (opts.rememberSecret && opts.secret) {
        await bridge.secretSave(profile.id, opts.secret)
        finalHasSaved = true
      } else if (opts.rememberSecret === false) {
        await bridge.secretDelete(profile.id).catch(() => {})
        finalHasSaved = false
      }
    }
    const cleanProfile: HostProfile = { ...profile, hasSavedSecret: finalHasSaved }
    setStore(prev => {
      const exists = prev.profiles.some(p => p.id === cleanProfile.id)
      return {
        ...prev,
        profiles: exists
          ? prev.profiles.map(p => (p.id === cleanProfile.id ? cleanProfile : p))
          : [...prev.profiles, cleanProfile],
      }
    })
    return cleanProfile
  }

  async function forgetProfileSecret(profileId: string) {
    await bridge.secretDelete(profileId).catch(() => {})
    setStore(prev => ({
      ...prev,
      profiles: prev.profiles.map(p => (p.id === profileId ? { ...p, hasSavedSecret: false } : p)),
    }))
    addNotification('blue', '已清除该主机保存的密码', '下次连接时将重新提示输入凭据。')
  }

  async function recordRdpLogin(profile: HostProfile, accepted: boolean, passwordToSave?: string) {
    const matches = (p: HostProfile) => p.id === profile.id && p.protocol === 'rdp' && sameRdpLogin(p, profile)
    if (!storeRef.current.profiles.some(matches)) return
    if (accepted && passwordToSave) {
      try {
        const { saved } = await bridge.secretSave(profile.id, passwordToSave)
        if (!saved) throw new Error()
      } catch {
        addNotification('amber', '未能保存 Windows 登录密码', '当前连接不受影响，下次连接请重新输入密码。')
        return
      }
    }
    setStore(prev => ({
      ...prev,
      profiles: prev.profiles.map(p => matches(p)
        ? { ...p, hasSavedSecret: passwordToSave ? true : p.hasSavedSecret, rdpRequirePassword: !accepted || undefined }
        : p),
    }))
  }

  // Connect SSH, RDP or Telnet with optional native encrypted saved credentials.
  async function connectToProfile(
    profile: HostProfile,
    secret: string,
    shouldSave: boolean,
    rememberSecret = false,
    useSavedSecret = false,
  ) {
    const isRdp = profile.protocol === 'rdp'
    const saved = isRdp ? storeRef.current.profiles.find(p => p.id === profile.id) : undefined
    if (isRdp && !secret && !(useSavedSecret && canUseRdpPassword(saved, profile))) {
      setConnectModal({ mode: 'auth', profile, requireFreshSecret: true })
      return
    }
    const rememberOnSuccess = isRdp && rememberSecret && Boolean(secret)
    let effectiveProfile = profile
    if (rememberOnSuccess) {
      // A failed attempt must never overwrite the last saved password.
      effectiveProfile = await saveHostProfile({ ...profile, hasSavedSecret: Boolean(saved?.hasSavedSecret), rdpRequirePassword: true })
    } else if (shouldSave || rememberSecret) {
      effectiveProfile = await saveHostProfile(profile, {
        secret,
        rememberSecret: useSavedSecret ? true : rememberSecret,
      })
    } else if (!useSavedSecret && (profile.protocol === 'ssh' || profile.protocol === 'rdp') && profile.hasSavedSecret && !rememberSecret) {
      await bridge.secretDelete(profile.id).catch(() => {})
      effectiveProfile = { ...profile, hasSavedSecret: false }
      setStore(prev => ({
        ...prev,
        profiles: prev.profiles.map(p => (p.id === profile.id ? effectiveProfile : p)),
      }))
    }
    setConnectModal(null)

    if (store.preferences.demoMode) {
      addNotification('amber', '演示模式禁止建立真实连接', '演示模式仅展示离线静态示例。请先在偏好设置中退出演示模式。')
      return
    }

    // Windows RDP in-tab interactive session (IronRDP WASM + Local Authenticated RDCleanPath Proxy)
    if (effectiveProfile.protocol === 'rdp') {
      const existingTab = tabsRef.current.find(
        t => t.kind === 'session' && t.protocol === 'rdp' && t.profileId === effectiveProfile.id && t.status !== 'connected',
      )
      const rdpTabId = existingTab ? existingTab.tabId : uid('tab')
      rdpPendingSecretRef.current.set(rdpTabId, {
        secret,
        useSavedSecret: !secret && useSavedSecret,
        rememberOnSuccess,
      })
      if (existingTab) {
        setTabs(prev =>
          prev.map(t => (t.tabId === rdpTabId ? { ...t, title: effectiveProfile.name, rdpProfile: effectiveProfile, status: 'connecting', errorStage: undefined, errorMessage: '' } : t)),
        )
        setRdpReconnectNonces(prev => ({ ...prev, [rdpTabId]: (prev[rdpTabId] || 0) + 1 }))
      } else {
        const newRdpTab: SessionTab = {
          tabId: rdpTabId,
          kind: 'session',
          title: effectiveProfile.name,
          profileId: effectiveProfile.id,
          protocol: 'rdp',
          rdpProfile: effectiveProfile,
          status: 'connecting',
        }
        setTabs(prev => [...prev, newRdpTab])
        setRdpReconnectNonces(prev => ({ ...prev, [rdpTabId]: 1 }))
      }
      setActiveTabId(rdpTabId)
      setActiveNav('terminal')
      if (store.preferences.recordRecentUsage) {
        setStore(prev => ({
          ...prev,
          profiles: prev.profiles.map(p => (p.id === effectiveProfile.id ? { ...p, lastUsedAt: formatTimestamp() } : p)),
        }))
      }
      return
    }

    const tabId = uid('tab')
    const newTab: SessionTab = {
      tabId,
      kind: 'session',
      title: effectiveProfile.name,
      profileId: effectiveProfile.id,
      protocol: effectiveProfile.protocol,
      status: 'connecting',
      metrics: null,
      metricsHistory: [],
      lastSampleAt: null,
      monitorPaused: false,
    }
    setTabs(prev => [...prev, newTab])
    setActiveTabId(tabId)
    setActiveNav('terminal')

    try {
      const conn = await bridge.connect({
        protocol: effectiveProfile.protocol,
        profileId: effectiveProfile.id,
        host: effectiveProfile.host,
        port: effectiveProfile.port,
        username: effectiveProfile.username,
        auth: effectiveProfile.auth,
        keyPath: effectiveProfile.keyPath,
        jump: effectiveProfile.jump || undefined,
        secret,
        useSavedSecret: useSavedSecret || (!secret && Boolean(effectiveProfile.hasSavedSecret)),
        terminalType: effectiveProfile.telnetTerminalType || 'xterm-256color',
        enableNaws: effectiveProfile.telnetEnableNaws !== false,
        baud: effectiveProfile.serialBaud || 115200,
        dataBits: effectiveProfile.serialDataBits || 8,
        stopBits: effectiveProfile.serialStopBits || 1,
        parity: effectiveProfile.serialParity || 'none',
        connectTimeoutSec: store.preferences.connectTimeoutSec,
        heartbeatIntervalSec: store.preferences.heartbeatIntervalSec,
        heartbeatMaxMisses: store.preferences.heartbeatMaxMisses,
      })
      const runtimeId = conn.session
      if (!await openShell(tabId, runtimeId)) return

      setTabs(prev =>
        prev.map(t =>
          t.tabId === tabId && t.runtimeId === runtimeId
            ? {
                ...t,
                sshEndpoint: sshEndpoint(effectiveProfile),
                status: 'connected',
                latencyMs: conn.latencyMs ?? null,
                connectedAt: formatTimestamp(),
                negotiated: (conn.negotiated as SessionTab['negotiated']) || null,
              }
            : t,
        ),
      )

      if (store.preferences.recordRecentUsage) {
        setStore(prev => ({
          ...prev,
          profiles: prev.profiles.map(p => (p.id === effectiveProfile.id ? { ...p, lastUsedAt: formatTimestamp() } : p)),
        }))
      }

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const isFingerprint = /指纹|Host key|未信任/i.test(msg)
      const isAuth = /认证失败|Permission denied|私钥|口令|密码/i.test(msg)
      setTabs(prev =>
        prev.map(t =>
          t.tabId === tabId
            ? {
                ...t,
                status: isAuth ? 'auth_failed' : 'unreachable',
                errorStage: isFingerprint ? 'fingerprint' : isAuth ? 'auth' : 'connect',
                errorMessage: msg,
              }
            : t,
        ),
      )
      addNotification('red', `连接失败 · ${effectiveProfile.name}`, msg)
    }
  }

  function handleQuickSwitchOrConnect(profile: HostProfile) {
    const existing = tabs.find(t => t.kind === 'session' && t.profileId === profile.id && t.status === 'connected')
    if (existing) {
      selectTab(existing.tabId)
      setActiveNav('terminal')
      return
    }
    if (store.preferences.demoMode) {
      addNotification('amber', '离线演示模式', '示例主机 192.0.2.* 严禁发起真实连接。请切换演示标签或退出演示模式。')
      return
    }
    // If the user explicitly saved encrypted credentials for this SSH host, or it's a serial/bluetooth device, connect directly!
    if (profile.protocol === 'serial' || profile.protocol === 'bluetooth') {
      void connectToProfile(profile, '', false, false, false)
      return
    }
    if ((profile.protocol === 'ssh' || profile.protocol === 'rdp') && profile.hasSavedSecret && !profile.rdpRequirePassword) {
      void connectToProfile(profile, '', false, true, true)
      return
    }
    setConnectModal({ mode: 'auth', profile })
  }

  async function disconnectTab(tab: SessionTab, closeTabAfter = false) {
    clearReconnectTimer(tab.tabId)
    manualDisconnectRef.current.add(tab.tabId)
    // Stop tunnels tied to this session
    const boundTunnels = Object.values(tunnelRuntimes).filter(r => r.sessionTabId === tab.tabId && r.status === 'running')
    for (const bt of boundTunnels) {
      if (tab.runtimeId) await bridge.tunnelStop(tab.runtimeId, bt.ruleId).catch(() => {})
      setTunnelRuntimes(prev => ({ ...prev, [bt.ruleId]: { ...bt, status: 'stopped', error: '' } }))
    }
    if (tab.runtimeId) {
      await bridge.close(tab.runtimeId).catch(() => {})
    }
    if (closeTabAfter) {
      manualDisconnectRef.current.delete(tab.tabId)
      activeMacroRecordingsRef.current.delete(tab.tabId)
      setMacroRecordingTabIds(prev => prev.filter(id => id !== tab.tabId))
      setTabs(prev => prev.filter(t => t.tabId !== tab.tabId))
      if (activeTabId === tab.tabId) {
        const remaining = tabs.filter(t => t.tabId !== tab.tabId)
        setActiveTabId(remaining[remaining.length - 1]?.tabId || 'sessions-home')
      }
    } else {
      setTabs(prev =>
        prev.map(t =>
          t.tabId === tab.tabId
            ? { ...t, status: 'disconnected', runtimeId: undefined, reconnectAttempt: 0, reconnectCountdownSec: null }
            : t,
        ),
      )
    }
  }

  function requestDisconnect(tab: SessionTab) {
    const activeTunnels = Object.values(tunnelRuntimes).filter(r => r.sessionTabId === tab.tabId && r.status === 'running')
    if (activeTunnels.length > 0) {
      setDisconnectConfirmTab(tab)
    } else {
      void disconnectTab(tab, false)
    }
  }

  function closeTab(tab: SessionTab) {
    rdpPendingSecretRef.current.delete(tab.tabId)
    clearReconnectTimer(tab.tabId)
    activeMacroRecordingsRef.current.delete(tab.tabId)
    setMacroRecordingTabIds(prev => prev.filter(id => id !== tab.tabId))
    if (tab.kind === 'session' && (tab.status === 'connected' || tab.runtimeId)) {
      void disconnectTab(tab, true)
    } else {
      manualDisconnectRef.current.delete(tab.tabId)
      setTabs(prev => prev.filter(t => t.tabId !== tab.tabId))
      if (activeTabId === tab.tabId) {
        const remaining = tabs.filter(t => t.tabId !== tab.tabId)
        setActiveTabId(remaining[remaining.length - 1]?.tabId || 'sessions-home')
      }
    }
  }

  // Insert text into currently active (or first connected) terminal WITHOUT sending Enter (F03 invariant!)
  function insertToActiveTerminal(commandText: string) {
    const target = tabs.find(t => t.tabId === activeTabId && t.kind === 'session' && t.status === 'connected')
      || tabs.find(t => t.kind === 'session' && t.status === 'connected')
    if (!target) {
      addNotification('amber', '未找到已连接终端', '命令已准备好，但当前没有活跃连接会话。请先连接主机。')
      return
    }
    selectTab(target.tabId)
    setActiveNav('terminal')
    if (target.runtimeId) {
      void bridge.write(target.runtimeId, commandText)
    } else if (store.preferences.demoMode) {
      writeToTerminalTab(target.tabId, commandText)
    }
    addNotification('blue', '已填入终端输入区', '请确认命令无误后在终端按回车执行。')
  }

  // Tunnel handlers
  async function handleStartTunnel(rule: TunnelRule, sess: SessionTab) {
    if (!sess.runtimeId) return
    setTunnelRuntimes(prev => ({
      ...prev,
      [rule.id]: {
        ruleId: rule.id,
        sessionTabId: sess.tabId,
        hostName: sess.title,
        status: 'starting',
        actualBind: `127.0.0.1:${rule.listenPort}`,
        error: '',
        startedAt: null,
      },
    }))
    try {
      const res = await bridge.tunnelStart({
        session: sess.runtimeId,
        id: rule.id,
        kind: rule.kind,
        port: rule.listenPort,
        host: rule.targetHost || undefined,
        targetPort: rule.targetPort || undefined,
      })
      setTunnelRuntimes(prev => ({
        ...prev,
        [rule.id]: {
          ruleId: rule.id,
          sessionTabId: sess.tabId,
          hostName: sess.title,
          status: 'running',
          actualBind: res.actualBind || `127.0.0.1:${rule.listenPort}`,
          error: '',
          startedAt: formatTimestamp(),
        },
      }))
      addNotification('green', `隧道已启动 · ${rule.name}`, res.actualBind || `127.0.0.1:${rule.listenPort}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const isPort = /占用|EADDRINUSE/i.test(msg)
      const isPolicy = /策略冲突|GatewayPorts/i.test(msg)
      setTunnelRuntimes(prev => ({
        ...prev,
        [rule.id]: {
          ruleId: rule.id,
          sessionTabId: sess.tabId,
          hostName: sess.title,
          status: isPort ? 'port_conflict' : isPolicy ? 'policy_conflict' : 'error',
          actualBind: `127.0.0.1:${rule.listenPort}`,
          error: msg,
          startedAt: null,
        },
      }))
      addNotification('red', `隧道未能启动 · ${rule.name}`, msg)
    }
  }

  async function handleStopTunnel(ruleId: string) {
    const rt = tunnelRuntimes[ruleId]
    if (!rt) return
    const sess = tabs.find(t => t.tabId === rt.sessionTabId)
    if (sess?.runtimeId) {
      await bridge.tunnelStop(sess.runtimeId, ruleId).catch(() => {})
    }
    setTunnelRuntimes(prev => ({
      ...prev,
      [ruleId]: { ...rt, status: 'stopped', error: '' },
    }))
  }

  // R36 Manual recording toggle per session tab
  function toggleRecordingForTab(tab: SessionTab) {
    const existing = activeRecordingsRef.current.get(tab.tabId)
    if (existing) {
      activeRecordingsRef.current.delete(tab.tabId)
      setRecordingTabIds(prev => prev.filter(id => id !== tab.tabId))
      const durationSec = Math.max(0.1, Math.round(((Date.now() - existing.startedAtMs) / 1000) * 10) / 10)
      const rec: TerminalRecording = {
        id: uid('rec'),
        title: `${existing.hostName} · ${formatClock()}`,
        hostName: existing.hostName,
        width: 100,
        height: 30,
        startedAt: formatTimestamp(new Date(existing.startedAtMs)),
        durationSec,
        events: existing.events,
      }
      setStore(prev => ({ ...prev, recordings: [rec, ...prev.recordings].slice(0, 50) }))
      addNotification('green', '终端录制已保存', `${rec.title}（${durationSec}s，${rec.events.length} 帧）`)
    } else {
      activeRecordingsRef.current.set(tab.tabId, { startedAtMs: Date.now(), hostName: tab.title, events: [] })
      setRecordingTabIds(prev => [...prev, tab.tabId])
      addNotification('amber', '已开始录制当前终端', '请避免在屏幕输出密码或敏感 Token，再次点击「停止录制」保存为本机 asciinema v2 记录。')
    }
  }

  // R07 Interactive terminal macro recording toggle per session tab
  function toggleMacroRecordingForTab(tab: SessionTab) {
    const existing = activeMacroRecordingsRef.current.get(tab.tabId)
    if (existing) {
      activeMacroRecordingsRef.current.delete(tab.tabId)
      setMacroRecordingTabIds(prev => prev.filter(id => id !== tab.tabId))
      if (existing.steps.length === 0) {
        addNotification('amber', '未捕获到有效命令步骤', '录制期间没有在终端按回车执行非敏感命令，未生成空宏。')
        return
      }
      const macro: TerminalMacro = {
        id: uid('macro'),
        name: `${existing.hostName} 录制宏 · ${formatClock()}`,
        description: `交互录制的 ${existing.steps.length} 条命令步骤（已自动过滤密码与敏感词）`,
        stopOnError: true,
        steps: existing.steps,
        createdAt: formatTimestamp(),
      }
      setStore(prev => ({ ...prev, macros: [macro, ...prev.macros] }))
      addNotification('green', `终端宏已保存 · 共 ${macro.steps.length} 步`, `可在「工具 → 终端宏」中编辑或分步安全回放：${macro.name}`)
    } else {
      activeMacroRecordingsRef.current.set(tab.tabId, { hostName: tab.title, steps: [] })
      setMacroRecordingTabIds(prev => [...prev, tab.tabId])
      addNotification('amber', '已开始交互录宏', '接下来在终端按回车执行的非敏感命令会依次记录为宏步骤，再次点击「停录宏」保存。')
    }
  }

  // R06 Opt-in local command history + R07 interactive macro capture on Enter (strictly excludes password/token lines)
  function captureTerminalInput(tabId: string, data: string) {
    const target = tabsRef.current.find(x => x.tabId === tabId)
    // A PTY may be requesting a password with echo disabled. Never buffer local input.
    if (target?.protocol === 'local') {
      if (target.runtimeId && target.status === 'connected') void bridge.write(target.runtimeId, data).catch(() => {})
      return
    }
    if (target?.runtimeId) void bridge.write(target.runtimeId, data)
    const macroRec = activeMacroRecordingsRef.current.get(tabId)
    if (!target || (!storeRef.current.preferences.saveSessionHistory && !macroRec)) return
    let buf = inputLineBufRef.current.get(tabId) || ''
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const line = buf.trim()
        buf = ''
        const safeLine = line.length >= 1 && line.length <= 240 && !/password|passwd|secret|passphrase|token=|authorization:/i.test(line)
        if (safeLine) {
          if (storeRef.current.preferences.saveSessionHistory && line.length >= 2) {
            setStore(prev => ({
              ...prev,
              commandHistory: [
                { id: uid('cmdh'), profileId: target.profileId || tabId, hostName: target.title, command: line, executedAt: formatTimestamp() },
                ...prev.commandHistory.filter(x => !(x.profileId === (target.profileId || tabId) && x.command === line)),
              ].slice(0, 300),
            }))
          }
          if (macroRec) {
            macroRec.steps.push({ id: uid('st'), label: `步骤 ${macroRec.steps.length + 1}`, command: line })
          }
        }
      } else if (ch === '\x7f' || ch === '\b') {
        buf = buf.slice(0, -1)
      } else if (ch === '\x03' || ch === '\x15') {
        buf = ''
      } else if (ch >= ' ') {
        buf += ch
      }
    }
    inputLineBufRef.current.set(tabId, buf)
  }

  // R40 / R30 Apply batch import preview rows without auto-connecting
  function applyBatchImport(items: ImportPreviewItem[]): { added: number; merged: number; skipped: number } {
    let added = 0
    let merged = 0
    let skipped = 0
    setStore(prev => {
      const nextGroups = prev.groups.slice()
      let nextProfiles = prev.profiles.slice()
      for (const row of items) {
        if (row.status === 'invalid' || row.action === 'skip') {
          skipped++
          continue
        }
        if (row.action === 'merge_tags' && row.existingId) {
          nextProfiles = nextProfiles.map(p =>
            p.id === row.existingId ? { ...p, tags: [...new Set([...p.tags, ...row.tags])] } : p,
          )
          merged++
          continue
        }
        let grp = nextGroups.find(g => g.name === row.groupName)
        if (!grp && row.groupName) {
          grp = { id: uid('grp'), name: row.groupName, envKind: 'custom', description: '导入分组' }
          nextGroups.push(grp)
        }
        nextProfiles.push({
          id: uid('host'),
          name: row.name,
          host: row.host,
          port: row.port,
          protocol: row.protocol,
          username: row.username,
          auth: row.auth,
          keyPath: '',
          groupId: grp?.id || nextGroups[0]?.id || 'grp-dev',
          tags: row.tags,
          favorite: false,
          lastUsedAt: null,
          jump: row.jump || '',
        })
        added++
      }
      return { ...prev, groups: nextGroups, profiles: nextProfiles }
    })
    return { added, merged, skipped }
  }

  function handleOpenToolTarget(tool: ToolNavTarget) {
    if (tool === 'capture') {
      setDiagInit({ subTab: 'capture' })
      openWorkspaceTab('diagnostics')
    } else {
      openWorkspaceTab(tool)
    }
  }

  function toggleDemoMode() {
    if (store.preferences.demoMode) {
      void bridge.loadStore().then(raw => {
        const real = normalizeStore(raw)
        setStore(real)
        setTabs([])
        setActiveTabId('sessions-home')
        setDeployState({
          projectId: real.projects[0]?.id || '',
          envId: real.projects[0]?.environments[0]?.id || '',
          packageId: real.packages[0]?.id || '',
          selectedHostIds: [],
          preflight: [],
          preflightValid: false,
          preflightNotice: '',
          activeReleaseId: null,
        })
      })
    } else {
      if (localRuntimeId) void bridge.close(localRuntimeId).catch(() => {})
      const demo = createDemoStore()
      const demoTabs = buildDemoSessionTabs()
      setStore(demo)
      setTabs(demoTabs)
      setActiveTabId(demoTabs[0].tabId)
      pendingOutputRef.current.set(demoTabs[0].tabId, [DEMO_TERMINAL_TRANSCRIPT])
      pendingOutputRef.current.set(demoTabs[1].tabId, [DEMO_TERMINAL_TRANSCRIPT.replaceAll('web-01', 'api-01').replace('麒麟 V10', '系统未知')])
      setDeployState({
        projectId: demo.projects[0].id,
        envId: demo.projects[0].environments[0].id,
        packageId: demo.packages[0].id,
        selectedHostIds: ['demo-web-01', 'demo-api-01'],
        preflight: [],
        preflightValid: false,
        preflightNotice: '当前为离线演示模式，禁止向 192.0.2.* 发起任何网络操作。',
        activeReleaseId: null,
      })
    }
  }

  const activeProfile = activeTab?.profileId ? store.profiles.find(p => p.id === activeTab.profileId) : undefined
  const activeProject = store.projects.find(p => p.id === deployState.projectId) || store.projects[0] || null
  const unreadNotifCount = notifications.filter(n => !n.read).length
  const runningTasksCount = tasks.filter(t => t.status === 'running').length

  const filteredSidebarProfiles = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase()
    if (!q) return store.profiles
    return store.profiles.filter(p =>
      p.name.toLowerCase().includes(q) || p.host.toLowerCase().includes(q) || p.tags.some(t => t.toLowerCase().includes(q)),
    )
  }, [store.profiles, sidebarSearch])

  function profileDotTone(profileId: string): 'green' | 'amber' | 'red' | 'gray' {
    const t = tabs.find(x => x.kind === 'session' && x.profileId === profileId)
    if (!t) return 'gray'
    if (t.status === 'connected') return 'green'
    if (t.status === 'connecting') return 'amber'
    if (t.status === 'auth_failed' || t.status === 'unreachable') return 'red'
    return 'gray'
  }

  const showSidebar = !isMobile && sidebarOpen && !focusMode

  return (
    <div
      className={`app-window ${appInfo?.platform === 'darwin' ? 'is-mac' : ''} ${isMobile ? 'is-mobile' : ''} ${!showSidebar ? 'sidebar-collapsed' : ''}`}
    >
      {/* DESKTOP TOP STRIP (UI-B01) */}
      {!isMobile && (
        <header className="top-bar">
          <div className="title-brand-area">
            <div className="brand-mark">
              <div className="bear-avatar">
                <img src="./bear.png" alt="WYL Ops 墨盒熊" />
              </div>
              <span>WYL Ops</span>
              {store.preferences.demoMode && <span className="demo-pill">演示模式</span>}
            </div>
          </div>

          <div className="tab-strip" role="tablist" aria-label="打开的标签页">
            <div
              role="tab"
              tabIndex={0}
              aria-selected={activeTabId === 'sessions-home'}
              className={`tab-item ${activeTabId === 'sessions-home' ? 'active' : ''}`}
              onClick={() => { setActiveTabId('sessions-home'); setActiveNav('terminal') }}
              onKeyDown={e => e.key === 'Enter' && setActiveTabId('sessions-home')}
            >
              <Server size={15} />
              <span className="tab-item-title">会话列表</span>
            </div>

            {tabs.map(t => (
              <div
                key={t.tabId}
                role="tab"
                tabIndex={0}
                aria-selected={activeTabId === t.tabId}
                className={`tab-item ${activeTabId === t.tabId ? 'active' : ''}`}
                onClick={() => selectTab(t.tabId)}
                onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && selectTab(t.tabId)}
              >
                {t.kind === 'session' ? (
                  <Dot tone={t.status === 'connected' ? 'green' : t.status === 'connecting' ? 'amber' : t.status === 'auth_failed' || t.status === 'unreachable' ? 'red' : 'gray'} />
                ) : t.kind === 'project' ? (
                  <Layers size={14} />
                ) : t.kind === 'files' ? (
                  <FolderClosed size={14} />
                ) : t.kind === 'monitor' ? (
                  <Activity size={14} />
                ) : (
                  <Wrench size={14} />
                )}
                <span className="tab-item-title">{t.title}</span>
                <button
                  type="button"
                  className="tab-close-btn"
                  aria-label={`关闭标签 ${t.title}`}
                  onClick={e => { e.stopPropagation(); closeTab(t) }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}

            <button
              type="button"
              className="tab-add-btn"
              title="新建连接 (⌘N / Ctrl+N)"
              aria-label="新建连接"
              onClick={() => setConnectModal({ mode: 'new', initialProtocol: 'ssh' })}
            >
              <Plus size={16} />
            </button>
          </div>

          <div className="window-tools">
            <button type="button" className="icon-btn" title="全局搜索 (⌘K / Ctrl+K)" aria-label="全局搜索" onClick={() => setSearchModalOpen(true)}>
              <Search size={16} />
            </button>
            <button
              type="button"
              className={`icon-btn ${showSidebar ? 'active' : ''}`}
              title={showSidebar ? '收起主机树' : '展开主机树'}
              aria-label={showSidebar ? '收起主机树' : '展开主机树'}
              onClick={() => { setFocusMode(false); setSidebarOpen(v => !v) }}
            >
              <PanelLeft size={16} />
            </button>
            <button
              type="button"
              className={`icon-btn ${focusMode ? 'active' : ''}`}
              title={focusMode ? '退出专注终端' : '专注终端模式'}
              aria-label="切换专注模式"
              onClick={() => setFocusMode(v => !v)}
            >
              <Columns2 size={16} />
            </button>
            <button
              type="button"
              className={`icon-btn ${inspectorOpen && !focusMode ? 'active' : ''}`}
              title={inspectorOpen ? '收起右侧设备看板' : '展开右侧设备看板'}
              aria-label="切换右侧设备看板"
              onClick={() => { setFocusMode(false); setInspectorOpen(v => !v) }}
            >
              <PanelRight size={16} />
            </button>

            {appInfo?.platform === 'win32' && (
              <div className="win-controls">
                <button type="button" className="icon-btn" aria-label="最小化" onClick={() => bridge.windowAction('minimize')}><Minus size={15} /></button>
                <button type="button" className="icon-btn" aria-label="最大化" onClick={() => bridge.windowAction('maximize')}><Square size={12} /></button>
                <button type="button" className="icon-btn" aria-label="关闭窗口" onClick={() => bridge.windowAction('close')}><X size={15} /></button>
              </div>
            )}
          </div>
        </header>
      )}

      {/* MOBILE / ANDROID TOP BAR */}
      {isMobile && (
        <header className="mobile-topbar">
          <div className="brand-mark" style={{ fontSize: 15 }}>
            <div className="bear-avatar" style={{ width: 26, height: 26 }}>
              <img src="./bear.png" alt="WYL Ops" />
            </div>
            <span>{activeTab?.kind === 'session' ? activeTab.title : activeTab?.title || 'WYL Ops'}</span>
            {store.preferences.demoMode && <span className="demo-pill">演示</span>}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="icon-btn" aria-label="全局搜索" onClick={() => setSearchModalOpen(true)}><Search size={18} /></button>
            <button type="button" className="icon-btn" aria-label="新建连接" onClick={() => setConnectModal({ mode: 'new', initialProtocol: 'ssh' })}><Plus size={19} /></button>
          </div>
        </header>
      )}

      {/* MAIN WORKSPACE BODY */}
      <div className="workspace-body">
        {/* Desktop Left Activity Rail */}
        {!isMobile && (
          <nav className="activity-rail" aria-label="主功能导航">
            {([
              ['terminal', '终端', SquareTerminal, () => {
                setActiveNav('terminal')
                const firstSess = activeTab?.kind === 'monitor' ? selectedMonitor : tabs.find(t => t.kind === 'session')
                selectTab(firstSess ? firstSess.tabId : 'sessions-home')
              }],
              ['project', '项目', Layers, () => openWorkspaceTab('project')],
              ['files', '文件', FolderClosed, () => openWorkspaceTab('files', activeTab?.kind === 'session' ? activeTab.tabId : undefined)],
              ['book', '命令', BookOpen, () => { setCmdInitMode('notes'); openWorkspaceTab('book') }],
              ['monitor', '监控', Activity, () => openWorkspaceTab('monitor', activeTab?.kind === 'session' ? activeTab.tabId : undefined)],
              ['tools', '工具', Wrench, () => openWorkspaceTab('tools')],
            ] as const).map(([key, label, Icon, handler]) => (
              <button
                key={key}
                type="button"
                className={`rail-btn ${activeNav === key ? 'active' : ''}`}
                title={label}
                aria-label={label}
                onClick={handler}
              >
                <Icon size={20} />
                <span>{label}</span>
              </button>
            ))}

            <div className="rail-bottom">
              <button
                type="button"
                className={`rail-btn ${activeNav === 'settings' ? 'active' : ''}`}
                title="偏好设置"
                aria-label="偏好设置"
                onClick={() => openWorkspaceTab('settings')}
              >
                <Settings size={20} />
                <span>设置</span>
              </button>
            </div>
          </nav>
        )}

        {/* Desktop Collapsible Group / Host Tree Sidebar */}
        {showSidebar && (
          <aside className="sidebar-explorer" aria-label="项目与主机分组树">
            <div className="side-head">
              <button
                type="button"
                className="project-switcher-btn"
                title="前往项目部署"
                onClick={() => openWorkspaceTab('project')}
              >
                <span>{activeProject?.name || '我的工作区'}</span>
                <ChevronDown size={15} className="dim" />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                title="新建连接"
                aria-label="新建连接"
                onClick={() => setConnectModal({ mode: 'new', initialProtocol: 'ssh' })}
              >
                <Plus size={17} />
              </button>
            </div>

            <div className="search-box">
              <Search size={14} />
              <input
                value={sidebarSearch}
                onChange={e => setSidebarSearch(e.target.value)}
                placeholder="搜索项目与主机"
                aria-label="搜索项目与主机"
              />
            </div>

            <div className="tree-scroll">
              {canOpenLocal && (
                <button
                  type="button"
                  className={`host-row ${activeTabId === LOCAL_MAC_ID ? 'selected' : ''}`}
                  style={{ paddingLeft: 9, marginBottom: 8 }}
                  onClick={() => openLocalTerminal()}
                  title="打开这台 Mac 的终端和实时监控"
                >
                  <SquareTerminal size={17} className="green" />
                  <div className="host-meta">
                    <div className="host-name">本机终端</div>
                    <div className="host-addr">这台 Mac · 实时监控</div>
                  </div>
                  <Dot tone={localTab?.status === 'connected' ? 'green' : localTab?.status === 'connecting' ? 'amber' : 'gray'} />
                </button>
              )}
              {store.groups.map(group => {
                const hosts = filteredSidebarProfiles.filter(p => p.groupId === group.id)
                const collapsed = !!collapsedGroups[group.id]
                return (
                  <div className="tree-group" key={group.id}>
                    <button
                      type="button"
                      className="tree-header"
                      onClick={() => setCollapsedGroups(prev => ({ ...prev, [group.id]: !prev[group.id] }))}
                    >
                      {collapsed ? <ChevronRight size={14} className="dim" /> : <ChevronDown size={14} className="dim" />}
                      <FolderOpen size={15} className={group.envKind === 'prod' ? 'amber' : 'dim'} />
                      <span>{group.name}</span>
                      <span className="tree-count">{hosts.length}</span>
                    </button>
                    {!collapsed && hosts.map(h => {
                      const isSelected = activeTab?.profileId === h.id
                      return (
                        <button
                          key={h.id}
                          type="button"
                          className={`host-row ${isSelected ? 'selected' : ''}`}
                          onClick={() => handleQuickSwitchOrConnect(h)}
                        >
                          {h.protocol === 'rdp' ? <Monitor size={15} className="blue" /> : <Server size={15} />}
                          <div className="host-meta">
                            <div className="host-name">{h.name}</div>
                            {h.host && h.name !== h.host && <div className="host-addr">{h.host}</div>}
                          </div>
                          <Dot tone={profileDotTone(h.id)} />
                        </button>
                      )
                    })}
                  </div>
                )
              })}

              <div className="side-shortcuts">
                <div className="side-caption">快捷入口</div>
                <button type="button" className="shortcut-row" onClick={() => setConnectModal({ mode: 'new', initialProtocol: 'rdp' })}>
                  <Monitor size={15} className="blue" /> Windows 远程桌面
                </button>
                <button type="button" className={`shortcut-row ${activeTab?.kind === 'project' ? 'active' : ''}`} onClick={() => openWorkspaceTab('project')}>
                  <Layers size={15} /> 项目部署
                </button>
                <button type="button" className={`shortcut-row ${activeTab?.kind === 'diagnostics' ? 'active' : ''}`} onClick={() => openWorkspaceTab('diagnostics')}>
                  <Network size={15} /> 网络诊断
                </button>
                <button type="button" className={`shortcut-row ${activeTab?.kind === 'tunnels' ? 'active' : ''}`} onClick={() => openWorkspaceTab('tunnels')}>
                  <Waypoints size={15} /> SSH 隧道
                </button>
                <button type="button" className={`shortcut-row ${activeTab?.kind === 'service' ? 'active' : ''}`} onClick={() => openWorkspaceTab('service')}>
                  <Stethoscope size={15} /> 服务排查
                </button>
              </div>
            </div>

            <div className="side-bottom">
              <button type="button" className="btn btn-primary" onClick={() => setConnectModal({ mode: 'new', initialProtocol: 'ssh' })}>
                <Plus size={15} /> 新建连接
              </button>
            </div>
          </aside>
        )}

        {/* Main Content Pane */}
        <main className="main-pane">
          {/* Keep all open session terminals mounted so switching tabs NEVER loses output or cursor position.
              Supports R03 Single / Vertical Split / Horizontal Split across active session tabs! */}
          {(() => {
            const sessionTabsOnly = tabs.filter(t => t.kind === 'session')
            const activeIsSession = activeTab?.kind === 'session'
            const secondaryTab = splitMode !== 'single' && activeIsSession
              ? sessionTabsOnly.find(t => t.tabId !== activeTabId) || null
              : null
            const isSplitActive = !isMobile && !!secondaryTab
            return (
              <div
                className={isSplitActive ? `terminal-split-grid split-${splitMode}` : 'terminal-single-wrap'}
                style={{ display: activeIsSession ? 'flex' : 'none' }}
              >
                {sessionTabsOnly.map(sessTab => {
                  const prof = sessTab.rdpProfile || store.profiles.find(p => p.id === sessTab.profileId)
                  const grp = store.groups.find(g => g.id === prof?.groupId)
                  const isVisible = activeTabId === sessTab.tabId || (isSplitActive && secondaryTab?.tabId === sessTab.tabId)
                  if (sessTab.protocol === 'rdp') {
                    return (
                      <RdpView
                        key={sessTab.tabId}
                        tab={sessTab}
                        visible={isVisible}
                        profile={prof}
                        group={grp}
                        isMobile={isMobile}
                        demoMode={store.preferences.demoMode}
                        allProfiles={store.profiles}
                        connectedSshTabs={tabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')}
                        tunnels={store.tunnels}
                        tunnelRuntimes={tunnelRuntimes}
                        reconnectNonce={rdpReconnectNonces[sessTab.tabId] || 0}
                        autoReconnectMaxRetries={store.preferences.autoReconnectMaxRetries}
                        consumePendingSecret={consumeRdpPendingSecret}
                        onUpdateTab={updateSessionTab}
                        onLoginResult={recordRdpLogin}
                        onRequestAuth={p => {
                          const current = storeRef.current.profiles.find(saved => saved.id === p.id && sameRdpLogin(saved, p))
                          setConnectModal({ mode: 'auth', profile: current || p, requireFreshSecret: true })
                        }}
                        onConnectGatewayProfile={gwId => {
                          const gwProf = store.profiles.find(p => p.id === gwId)
                          if (gwProf) handleQuickSwitchOrConnect(gwProf)
                        }}
                        onCloseTab={closeTab}
                        onAddNotification={addNotification}
                      />
                    )
                  }
                  return (
                    <TerminalView
                      key={sessTab.tabId}
                      tab={sessTab}
                      visible={isVisible}
                      isSplitPane={isSplitActive}
                      splitMode={splitMode}
                      isRecording={recordingTabIds.includes(sessTab.tabId)}
                      isMacroRecording={macroRecordingTabIds.includes(sessTab.tabId)}
                      profile={prof}
                      group={grp}
                      preferences={store.preferences}
                      commandHistory={store.commandHistory}
                      customCommands={store.customCommands}
                      resolvedTheme={resolvedTheme}
                      isMobile={isMobile}
                      isNarrow={isNarrow}
                      inspectorOpen={inspectorOpen}
                      focusMode={focusMode}
                      demoMode={store.preferences.demoMode}
                      onToggleInspector={() => { setFocusMode(false); setInspectorOpen(v => !v) }}
                      onToggleFocusMode={() => setFocusMode(v => !v)}
                      onToggleSplit={() => {
                        if (sessionTabsOnly.length < 2) {
                          addNotification('blue', '需要至少 2 个会话标签', '请先打开第二台主机终端，即可开启左右或上下分屏。')
                          return
                        }
                        setSplitMode(m => (m === 'single' ? 'vertical' : m === 'vertical' ? 'horizontal' : 'single'))
                      }}
                      onOpenSyncExec={() => setSyncModalOpen(true)}
                      onToggleRecording={toggleRecordingForTab}
                      onToggleMacroRecording={toggleMacroRecordingForTab}
                      onCancelAutoReconnect={cancelAutoReconnect}
                      onToggleSemanticHighlight={() =>
                        setStore(prev => ({
                          ...prev,
                          preferences: {
                            ...prev.preferences,
                            terminalSemanticHighlight: !prev.preferences.terminalSemanticHighlight,
                          },
                        }))
                      }
                      onCycleColorScheme={() =>
                        setStore(prev => {
                          const ids = TERMINAL_COLOR_SCHEMES.map(s => s.id)
                          const idx = ids.indexOf(prev.preferences.terminalColorScheme || 'default')
                          const next = ids[(idx + 1) % ids.length]
                          return { ...prev, preferences: { ...prev.preferences, terminalColorScheme: next } }
                        })
                      }
                      onDeleteHistoryItem={id => setStore(prev => ({ ...prev, commandHistory: prev.commandHistory.filter(h => h.id !== id) }))}
                      onClearHostHistory={pid =>
                        setStore(prev => ({
                          ...prev,
                          commandHistory: pid ? prev.commandHistory.filter(h => h.profileId !== pid) : [],
                        }))
                      }
                      onSendInput={captureTerminalInput}
                      onResize={(tid, cols, rows) => {
                        const target = tabsRef.current.find(x => x.tabId === tid)
                        if (target?.runtimeId) void bridge.resize(target.runtimeId, cols, rows)
                      }}
                      onReconnect={t => {
                        if (t.protocol === 'local') return openLocalTerminal()
                        clearReconnectTimer(t.tabId)
                        manualDisconnectRef.current.delete(t.tabId)
                        const p = store.profiles.find(x => x.id === t.profileId)
                        if (!p) return
                        const canDirect = p.protocol === 'telnet' || (p.protocol === 'ssh' && (p.hasSavedSecret || (p.auth === 'key' && Boolean(p.keyPath))))
                        if (canDirect && t.status !== 'auth_failed') {
                          void reconnectExistingTab(t.tabId, p, 1, Math.max(1, store.preferences.autoReconnectMaxRetries || 1))
                        } else {
                          setConnectModal({ mode: 'auth', profile: p })
                        }
                      }}
                      onDisconnect={requestDisconnect}
                      onOpenSftp={t => openWorkspaceTab('files', t.tabId)}
                      onOpenDeploy={() => openWorkspaceTab('project')}
                      onOpenDiagnostics={(sourceId, sub) => {
                        setDiagInit({ sourceTabId: sourceId, subTab: sub || 'ping' })
                        openWorkspaceTab('diagnostics')
                      }}
                      onOpenCapture={t => {
                        setDiagInit({ sourceTabId: t.tabId, subTab: 'capture' })
                        openWorkspaceTab('diagnostics')
                      }}
                      onOpenTunnels={() => openWorkspaceTab('tunnels')}
                      onOpenMonitorFull={t => openWorkspaceTab('monitor', t.tabId)}
                      onOpenNotes={() => { setCmdInitMode('notes'); openWorkspaceTab('book') }}
                      onOpenCustomCommands={() => { setCmdInitMode('custom'); openWorkspaceTab('book') }}
                      onOpenTelnetNew={() => setConnectModal({ mode: 'new', initialProtocol: 'telnet' })}
                      onRefreshMetrics={tid => void sampleSessionMetrics(tid, true)}
                      onToggleMonitorPause={tid =>
                        setTabs(prev => prev.map(x => (x.tabId === tid ? { ...x, monitorPaused: !x.monitorPaused } : x)))
                      }
                      onRegisterTerminal={registerTerminal}
                    />
                  )
                })}
              </div>
            )
          })()}

          {/* Sessions Home View */}
          {activeTabId === 'sessions-home' && (
            <SessionsView
              onOpenLocal={canOpenLocal ? () => openLocalTerminal() : undefined}
              groups={store.groups}
              profiles={store.profiles}
              sessionTabs={tabs}
              isMobile={isMobile}
              demoMode={store.preferences.demoMode}
              onOpenConnectModal={setConnectModal}
              onQuickSwitchOrConnect={handleQuickSwitchOrConnect}
              onDeleteProfile={id => {
                void bridge.secretDelete(id).catch(() => {})
                setStore(prev => ({ ...prev, profiles: prev.profiles.filter(p => p.id !== id) }))
              }}
              onToggleFavorite={id =>
                setStore(prev => ({
                  ...prev,
                  profiles: prev.profiles.map(p => (p.id === id ? { ...p, favorite: !p.favorite } : p)),
                }))
              }
              onSaveGroup={(g: HostGroup) =>
                setStore(prev => ({
                  ...prev,
                  groups: prev.groups.some(x => x.id === g.id)
                    ? prev.groups.map(x => (x.id === g.id ? g : x))
                    : [...prev.groups, g],
                }))
              }
              onDeleteGroup={id =>
                setStore(prev => {
                  const fallback = prev.groups.find(g => g.id !== id)?.id || ''
                  return {
                    ...prev,
                    groups: prev.groups.filter(g => g.id !== id),
                    profiles: prev.profiles.map(p => (p.groupId === id ? { ...p, groupId: fallback } : p)),
                  }
                })
              }
              onOpenSftp={t => openWorkspaceTab('files', t.tabId)}
              onOpenMonitor={t => openWorkspaceTab('monitor', t.tabId)}
              onDisconnect={requestDisconnect}
              onOpenTools={() => openWorkspaceTab('tools')}
              onToggleDemoMode={toggleDemoMode}
            />
          )}

          {/* Project Deployment View (F12-F15) */}
          {activeTab?.kind === 'project' && (
            <ProjectDeployView
              projects={store.projects}
              packages={store.packages}
              releases={store.releases}
              envDeployRecords={store.envDeployRecords}
              profiles={store.profiles}
              sessionTabs={tabs}
              deployState={deployState}
              demoMode={store.preferences.demoMode}
              isMobile={isMobile}
              onUpdateDeployState={setDeployState}
              onSaveProject={(proj: Project) =>
                setStore(prev => ({
                  ...prev,
                  activeProjectId: proj.id,
                  projects: prev.projects.some(p => p.id === proj.id)
                    ? prev.projects.map(p => (p.id === proj.id ? proj : p))
                    : [...prev.projects, proj],
                }))
              }
              onDeleteProject={pid =>
                setStore(prev => ({
                  ...prev,
                  projects: prev.projects.filter(p => p.id !== pid),
                  packages: prev.packages.filter(pk => pk.projectId !== pid),
                }))
              }
              onAddPackage={(pkg: AppPackage) => setStore(prev => ({ ...prev, packages: [pkg, ...prev.packages] }))}
              onVerifyPackage={(pkgId, expectedSha) =>
                setStore(prev => ({
                  ...prev,
                  packages: prev.packages.map(pk =>
                    pk.id === pkgId ? { ...pk, expectedSha256: expectedSha, digestStatus: 'verified' } : pk,
                  ),
                }))
              }
              onCreateRelease={(rec: ReleaseRecord) => setStore(prev => ({ ...prev, releases: [rec, ...prev.releases] }))}
              onUpdateRelease={(recId, updater) =>
                setStore(prev => ({
                  ...prev,
                  releases: prev.releases.map(r => (r.id === recId ? updater(r) : r)),
                }))
              }
              onCreateEnvDeployRecord={(rec: EnvDeployRecord) =>
                setStore(prev => ({ ...prev, envDeployRecords: [rec, ...prev.envDeployRecords] }))
              }
              onUpdateEnvDeployRecord={(recId, updater) =>
                setStore(prev => ({
                  ...prev,
                  envDeployRecords: prev.envDeployRecords.map(r => (r.id === recId ? updater(r) : r)),
                }))
              }
              nextReleaseSeq={() => {
                const next = store.releaseSeq
                setStore(prev => ({ ...prev, releaseSeq: prev.releaseSeq + 1 }))
                return next
              }}
              onAddNotification={addNotification}
              onOpenConnectForHost={p => setConnectModal({ mode: 'auth', profile: p })}
              onOpenServiceCheck={(hostName, serviceName) => {
                setSvcInit({ hostName, serviceName })
                openWorkspaceTab('service')
              }}
            />
          )}

          {/* Keep the queue and its progress subscription alive across tab switches. */}
          {filesTab && (
            <SftpView
              visible={activeTab === filesTab}
              sessionTabs={tabs}
              profiles={store.profiles}
              initialSessionTabId={filesTab.boundSessionTabId}
              initialRemotePath={filesTab.initialRemotePath}
              isMobile={isMobile}
              demoMode={store.preferences.demoMode}
              onRemotePathChange={rememberSftpDirectory}
              onAddNotification={addNotification}
              onUpdateTask={(id, patch) => updateTask(id, { ...patch, kind: 'transfer' })}
            />
          )}

          {/* Full Device Monitor View (F05 + R18/R19/R20) */}
          {activeTab?.kind === 'monitor' && (
            <MonitorView
              key={selectedMonitor?.tabId}
              sessionTabs={monitorTabs}
              selectedSession={selectedMonitor}
              onSelectSession={tid => updateSessionTab(activeTab.tabId, { boundSessionTabId: tid })}
              onOpenLocalMonitor={canOpenLocal ? () => openLocalTerminal(true) : undefined}
              profiles={store.profiles}
              groups={store.groups}
              alertRules={store.alertRules}
              alertEvents={store.alertEvents}
              intervalSec={monitorIntervalSec}
              demoMode={store.preferences.demoMode}
              onRefresh={tid => void sampleSessionMetrics(tid, true)}
              onTogglePause={tid =>
                setTabs(prev => prev.map(x => (x.tabId === tid ? { ...x, monitorPaused: !x.monitorPaused } : x)))
              }
              onSaveAlertRule={(rule: AlertRule) =>
                setStore(prev => ({
                  ...prev,
                  alertRules: prev.alertRules.some(r => r.id === rule.id)
                    ? prev.alertRules.map(r => (r.id === rule.id ? rule : r))
                    : [...prev.alertRules, rule],
                }))
              }
              onDeleteAlertRule={id => setStore(prev => ({ ...prev, alertRules: prev.alertRules.filter(r => r.id !== id) }))}
              onClearAlertEvents={() => setStore(prev => ({ ...prev, alertEvents: [] }))}
            />
          )}

          {/* Commands View (F03 + F04) */}
          {activeTab?.kind === 'book' && (
            <CommandsView
              initialMode={cmdInitMode}
              favoriteNoteIds={store.favoriteNoteIds}
              customCommands={store.customCommands}
              sessionTabs={tabs}
              profiles={store.profiles}
              activeSessionTabId={tabs.find(t => t.kind === 'session' && t.status === 'connected')?.tabId || null}
              demoMode={store.preferences.demoMode}
              onToggleFavoriteNote={id =>
                setStore(prev => ({
                  ...prev,
                  favoriteNoteIds: prev.favoriteNoteIds.includes(id)
                    ? prev.favoriteNoteIds.filter(x => x !== id)
                    : [...prev.favoriteNoteIds, id],
                }))
              }
              onSaveCustomCommand={(cmd: CustomCommand) =>
                setStore(prev => ({
                  ...prev,
                  customCommands: prev.customCommands.some(c => c.id === cmd.id)
                    ? prev.customCommands.map(c => (c.id === cmd.id ? cmd : c))
                    : [...prev.customCommands, cmd],
                }))
              }
              onDeleteCustomCommand={id =>
                setStore(prev => ({ ...prev, customCommands: prev.customCommands.filter(c => c.id !== id) }))
              }
              onInsertToTerminal={insertToActiveTerminal}
              onAddNotification={addNotification}
            />
          )}

          {/* Network Diagnostics & Remote Capture (F11 + F08 + Section 3.5) */}
          {(activeTab?.kind === 'diagnostics' || activeTab?.kind === 'capture') && (
            <NetworkDiagView
              sessionTabs={tabs}
              profiles={store.profiles}
              initialSourceTabId={diagInit.sourceTabId}
              initialSubTab={activeTab.kind === 'capture' ? 'capture' : diagInit.subTab || 'ping'}
              history={store.diagHistory}
              demoMode={store.preferences.demoMode}
              onRecordHistory={(entry: DiagHistoryEntry) =>
                setStore(prev => ({ ...prev, diagHistory: [entry, ...prev.diagHistory.slice(0, 99)] }))
              }
              onOpenServiceCheck={(hostName, serviceName) => {
                setSvcInit({ hostName, serviceName })
                openWorkspaceTab('service')
              }}
              onAddNotification={addNotification}
            />
          )}

          {/* Service Troubleshooting (F07) */}
          {activeTab?.kind === 'service' && (
            <ServiceCheckView
              sessionTabs={tabs}
              profiles={store.profiles}
              initialHostName={svcInit.hostName}
              initialServiceName={svcInit.serviceName}
              history={store.serviceHistory}
              demoMode={store.preferences.demoMode}
              onRecordHistory={(item: { id: string; hostName: string; serviceName: string; state: ServiceCheckResult['state']; checkedAt: string }) =>
                setStore(prev => ({ ...prev, serviceHistory: [item, ...prev.serviceHistory.slice(0, 49)] }))
              }
              onAddNotification={addNotification}
            />
          )}

          {/* Offline System Package Install (F06) */}
          {activeTab?.kind === 'offline' && (
            <OfflineInstallView
              sessionTabs={tabs}
              profiles={store.profiles}
              history={store.offlineHistory}
              demoMode={store.preferences.demoMode}
              onRecordInstall={(rec: OfflineInstallRecord) =>
                setStore(prev => ({ ...prev, offlineHistory: [rec, ...prev.offlineHistory.slice(0, 49)] }))
              }
              onAddNotification={addNotification}
            />
          )}

          {/* SSH Tunnels (F09 + R16 + R17) */}
          {activeTab?.kind === 'tunnels' && (
            <TunnelsView
              tunnels={store.tunnels}
              runtimes={tunnelRuntimes}
              profiles={store.profiles}
              sessionTabs={tabs}
              isMobile={isMobile}
              demoMode={store.preferences.demoMode}
              onSaveTunnel={(rule: TunnelRule) => setStore(prev => ({ ...prev, tunnels: [...prev.tunnels, rule] }))}
              onDeleteTunnel={id => setStore(prev => ({ ...prev, tunnels: prev.tunnels.filter(t => t.id !== id) }))}
              onStartTunnel={handleStartTunnel}
              onStopTunnel={handleStopTunnel}
              onJumpToSession={tid => { setActiveTabId(tid); setActiveNav('terminal') }}
              onEditHostProfile={p => setConnectModal({ mode: 'edit', profile: p })}
              onAddNotification={addNotification}
            />
          )}

          {/* Phase 2 Dedicated Views */}
          {activeTab?.kind === 'macros' && (
            <MacrosView
              macros={store.macros}
              sessionTabs={tabs}
              profiles={store.profiles}
              demoMode={store.preferences.demoMode}
              onSaveMacro={(macro: TerminalMacro) =>
                setStore(prev => ({
                  ...prev,
                  macros: prev.macros.some(m => m.id === macro.id)
                    ? prev.macros.map(m => (m.id === macro.id ? macro : m))
                    : [...prev.macros, macro],
                }))
              }
              onDeleteMacro={id => setStore(prev => ({ ...prev, macros: prev.macros.filter(m => m.id !== id) }))}
              onInsertToTerminal={insertToActiveTerminal}
              onAddNotification={addNotification}
            />
          )}

          {activeTab?.kind === 'recordings' && (
            <RecordingsView
              recordings={store.recordings}
              onAddRecording={rec => setStore(prev => ({ ...prev, recordings: [rec, ...prev.recordings] }))}
              onDeleteRecording={id => setStore(prev => ({ ...prev, recordings: prev.recordings.filter(r => r.id !== id) }))}
              onAddNotification={addNotification}
            />
          )}

          {activeTab?.kind === 'import_export' && (
            <BatchImportExportView
              profiles={store.profiles}
              groups={store.groups}
              onApplyBatchImport={applyBatchImport}
              onAddNotification={addNotification}
            />
          )}

          {activeTab?.kind === 'workspaces' && (
            <WorkspacesView
              workspaces={store.workspaces}
              sessionTabs={tabs}
              profiles={store.profiles}
              groups={store.groups}
              currentSplitMode={splitMode}
              sftpDirs={sftpDirs}
              onSaveWorkspace={(ws: WorkspacePreset) => setStore(prev => ({ ...prev, workspaces: [ws, ...prev.workspaces] }))}
              onDeleteWorkspace={id => setStore(prev => ({ ...prev, workspaces: prev.workspaces.filter(w => w.id !== id) }))}
              onRestoreWorkspaceLayout={ws => setSplitMode(ws.splitMode)}
              onConnectProfile={p => setConnectModal({ mode: 'auth', profile: p })}
              onOpenSftpDir={(profileId, remotePath) => {
                const sess = tabs.find(t => t.kind === 'session' && t.profileId === profileId && t.status === 'connected')
                if (sess) {
                  openWorkspaceTab('files', sess.tabId, remotePath)
                } else {
                  addNotification('amber', '主机尚未连接', '请先点击「立即认证连接」完成身份认证，再打开对应的 SFTP 目录。')
                }
              }}
              onAddNotification={addNotification}
            />
          )}

          {activeTab?.kind === 'benchmark' && <BenchmarkView />}

          {activeTab?.kind === 'research' && (
            <ResearchView
              profiles={store.profiles}
              tunnels={store.tunnels}
              tunnelRuntimes={tunnelRuntimes}
              demoMode={store.preferences.demoMode}
              onOpenConnectProtocol={proto => setConnectModal({ mode: 'new', initialProtocol: proto })}
              onAddNotification={addNotification}
            />
          )}

          {/* Tools Hub (UI-N01 / Android UI-N08) */}
          {activeTab?.kind === 'tools' && (
            <ToolsHubView
              isMobile={isMobile}
              platform={appInfo?.platform || 'darwin'}
              activeSession={tabs.find(t => t.kind === 'session' && t.status === 'connected') || null}
              onOpenTool={handleOpenToolTarget}
              onNewTelnet={() => setConnectModal({ mode: 'new', initialProtocol: 'telnet' })}
              onNewRdp={() => setConnectModal({ mode: 'new', initialProtocol: 'rdp' })}
            />
          )}

          {/* Settings (M01-M15) */}
          {activeTab?.kind === 'settings' && (
            <SettingsView
              preferences={store.preferences}
              appInfo={appInfo}
              onChangePreferences={(patch: Partial<AppPreferences>) =>
                setStore(prev => ({ ...prev, preferences: { ...prev.preferences, ...patch } }))
              }
              onResetPreferences={() =>
                setStore(prev => ({ ...prev, preferences: { ...createEmptyStore().preferences, demoMode: prev.preferences.demoMode } }))
              }
              onClearLocalData={({ diagHistory, recentUsage, serviceHistory, commandHistory, recordings }) =>
                setStore(prev => ({
                  ...prev,
                  diagHistory: diagHistory ? [] : prev.diagHistory,
                  serviceHistory: serviceHistory ? [] : prev.serviceHistory,
                  commandHistory: commandHistory ? [] : prev.commandHistory,
                  recordings: recordings ? [] : prev.recordings,
                  profiles: recentUsage ? prev.profiles.map(p => ({ ...p, lastUsedAt: null })) : prev.profiles,
                }))
              }
              onClearSavedSecrets={async () => {
                await bridge.secretClearAll().catch(() => {})
                setStore(prev => ({
                  ...prev,
                  profiles: prev.profiles.map(p => ({ ...p, hasSavedSecret: false })),
                }))
                addNotification('blue', '已清空全部已保存密码', '本机加密凭据保险库已重置，下次连接需重新输入。')
              }}
              onToggleDemoMode={toggleDemoMode}
              onAddNotification={addNotification}
            />
          )}
        </main>
      </div>

      {/* DESKTOP SINGLE-LINE STATUS BAR */}
      {!isMobile && (
        <footer className="status-footer">
          <div className="status-footer-group">
            {activeTab?.kind === 'session' ? (
              <>
                <Dot tone={activeTab.status === 'connected' ? 'green' : activeTab.status === 'connecting' ? 'amber' : 'gray'} />
                <span>{activeTab.status === 'connected' ? '已连接' : activeTab.status === 'connecting' ? '正在连接' : '未连接'}</span>
                <span className="dim">{activeTab.protocol === 'local' ? 'macOS' : (activeTab.protocol || 'ssh').toUpperCase()}</span>
                <span className="mono dim">
                  {activeProfile ? `${activeProfile.username ? `${activeProfile.username}@` : ''}${activeProfile.host}:${activeProfile.port}` : activeTab.title}
                </span>
                {activeTab.latencyMs && <span className="dim">{activeTab.latencyMs} ms</span>}
              </>
            ) : (
              <>
                <span>{activeProject?.name || 'WYL Ops'}</span>
                <span className="dim">/</span>
                <span className="dim">{activeTab?.title || '会话列表'}</span>
              </>
            )}
          </div>
          <div className="status-footer-group">
            <button type="button" className="footer-btn" onClick={() => { setTasksOpen(v => !v); setNotifOpen(false) }}>
              <ListChecks size={14} /> 任务 {runningTasksCount > 0 ? `(${runningTasksCount})` : ''}
            </button>
            <span className="mono dim">UTF-8</span>
            <button
              type="button"
              className="footer-btn"
              aria-label="通知中心"
              onClick={() => {
                setNotifOpen(v => !v)
                setTasksOpen(false)
                setNotifications(prev => prev.map(n => ({ ...n, read: true })))
              }}
            >
              <Bell size={14} className={unreadNotifCount > 0 ? 'green' : undefined} />
              {unreadNotifCount > 0 && <span className="green">{unreadNotifCount}</span>}
            </button>
          </div>
        </footer>
      )}

      {/* ANDROID / MOBILE 5-TAB BOTTOM BAR (UI-A01 / UI-N08) */}
      {isMobile && (
        <nav className="mobile-bottom-nav" aria-label="底部导航">
          <button
            type="button"
            className={`mobile-nav-btn ${activeTabId === 'sessions-home' ? 'active' : ''}`}
            onClick={() => setActiveTabId('sessions-home')}
          >
            <Server size={19} /><span>连接</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab?.kind === 'session' ? 'active' : ''}`}
            onClick={() => {
              const s = activeTab?.kind === 'session' ? activeTab : tabs.find(t => t.kind === 'session')
              if (s) selectTab(s.tabId)
              else setConnectModal({ mode: 'new', initialProtocol: 'ssh' })
            }}
          >
            <SquareTerminal size={19} /><span>终端</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab?.kind === 'project' ? 'active' : ''}`}
            onClick={() => openWorkspaceTab('project')}
          >
            <Layers size={19} /><span>项目</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${['tools', 'files', 'monitor', 'diagnostics', 'capture', 'tunnels', 'service', 'offline', 'book'].includes(activeTab?.kind || '') ? 'active' : ''}`}
            onClick={() => openWorkspaceTab('tools')}
          >
            <Wrench size={19} /><span>工具</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab?.kind === 'settings' ? 'active' : ''}`}
            onClick={() => openWorkspaceTab('settings')}
          >
            <Settings size={19} /><span>设置</span>
          </button>
        </nav>
      )}

      {/* TASK CENTER DRAWER (UI-N03) */}
      {tasksOpen && (
        <div className="drawer-panel" role="dialog" aria-label="任务中心">
          <div className="modal-header" style={{ padding: '12px 16px' }}>
            <b>任务中心（{tasks.length}）</b>
            <button type="button" className="icon-btn" onClick={() => setTasksOpen(false)}><X size={16} /></button>
          </div>
          <div className="modal-body" style={{ padding: '12px 16px' }}>
            {tasks.length === 0 ? (
              <div className="dim">当前无后台任务。</div>
            ) : (
              tasks.map(t => (
                <div className="list-row" key={t.id}>
                  <div style={{ flex: 1 }}>
                    <div className="between">
                      <b>{t.title}</b>
                      <Tag tone={t.status === 'done' ? 'green' : t.status === 'failed' ? 'red' : 'blue'}>{t.status === 'done' ? '完成' : t.status === 'failed' ? '失败' : '进行中'}</Tag>
                    </div>
                    <div className="dim" style={{ fontSize: 12 }}>{t.hostName} · {t.detail}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* NOTIFICATION CENTER DRAWER (UI-N05) */}
      {notifOpen && (
        <div className="drawer-panel" role="dialog" aria-label="通知中心">
          <div className="modal-header" style={{ padding: '12px 16px' }}>
            <b>通知中心（{notifications.length}）</b>
            <div className="row" style={{ gap: 6 }}>
              {notifications.length > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => setNotifications([])}>清空</button>
              )}
              <button type="button" className="icon-btn" onClick={() => setNotifOpen(false)}><X size={16} /></button>
            </div>
          </div>
          <div className="modal-body" style={{ padding: '12px 16px' }}>
            {notifications.length === 0 ? (
              <div className="dim">暂无通知消息。</div>
            ) : (
              notifications.map(n => (
                <div className="list-row" key={n.id}>
                  <Dot tone={n.tone} />
                  <div style={{ flex: 1 }}>
                    <div className="between"><b>{n.title}</b><span className="mono dim" style={{ fontSize: 11.5 }}>{n.time}</span></div>
                    <div className="dim" style={{ fontSize: 12 }}>{n.detail}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* MODALS */}
      {connectModal && (
        <ConnectionModal
          state={connectModal}
          groups={store.groups}
          profiles={store.profiles}
          tunnels={store.tunnels}
          tunnelRuntimes={tunnelRuntimes}
          isMobile={isMobile}
          demoMode={store.preferences.demoMode}
          onClose={() => setConnectModal(null)}
          onSaveProfile={saveHostProfile}
          onConnect={(prof, secret, shouldSave, rememberSec, useSaved) =>
            void connectToProfile(prof, secret, shouldSave, rememberSec, useSaved)
          }
          onForgetSecret={forgetProfileSecret}
        />
      )}

      {hostTrustReq && (
        <HostTrustModal
          request={hostTrustReq}
          onDecide={approved => {
            const reqId = hostTrustReq.requestId
            setHostTrustReq(null)
            bridge.respondHostTrust(reqId, approved)
          }}
        />
      )}

      {disconnectConfirmTab && (
        <Modal
          title="断开当前会话"
          subtitle={`主机 ${disconnectConfirmTab.title} 上仍有正在运行的 SSH 隧道`}
          onClose={() => setDisconnectConfirmTab(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDisconnectConfirmTab(null)}>保持连接</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  const t = disconnectConfirmTab
                  setDisconnectConfirmTab(null)
                  void disconnectTab(t, false)
                }}
              >
                <Unplug size={14} /> 确认断开并停止关联隧道
              </button>
            </>
          }
        >
          <Notice tone="amber">断开该 SSH 会话后，依赖此会话的所有本地/远端/动态端口转发都会自动停止并释放端口，其他主机标签不受影响。</Notice>
        </Modal>
      )}

      {syncModalOpen && (
        <SyncExecModal
          sessionTabs={tabs}
          profiles={store.profiles}
          groups={store.groups}
          demoMode={store.preferences.demoMode}
          onClose={() => setSyncModalOpen(false)}
          onOpenServiceCheck={(hostName, serviceName) => {
            setSvcInit({ hostName, serviceName })
            openWorkspaceTab('service')
          }}
          onAddNotification={addNotification}
        />
      )}

      {searchModalOpen && (
        <GlobalSearchModal
          profiles={store.profiles}
          projects={store.projects}
          onClose={() => setSearchModalOpen(false)}
          onSelectProfile={handleQuickSwitchOrConnect}
          onSelectProject={pid => {
            setDeployState(prev => ({
              ...prev,
              projectId: pid,
              envId: store.projects.find(p => p.id === pid)?.environments[0]?.id || '',
              selectedHostIds: [],
              preflight: [],
              preflightValid: false,
            }))
            openWorkspaceTab('project')
          }}
          onOpenTool={handleOpenToolTarget}
          onInsertNote={insertToActiveTerminal}
        />
      )}
    </div>
  )
}
