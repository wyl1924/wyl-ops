import { useEffect, useMemo, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {
  Activity,
  ArrowRightLeft,
  BookOpen,
  Cable,
  Circle,
  CodeXml,
  Columns2,
  Cpu,
  Folder,
  Globe,
  HardDrive,
  History,
  Keyboard,
  Layers,
  LockKeyhole,
  Maximize,
  MemoryStick,
  Minimize,
  Network,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCw,
  ScanLine,
  Send,
  Server,
  ShieldAlert,
  Sparkles,
  SquareTerminal,
  Thermometer,
  Trash2,
  Unplug,
  Waypoints,
} from 'lucide-react'
import { OutputBatcher } from '../core/batcher.ts'
import { DockerTableLayout } from '../core/dockerTable.ts'
import { notes as COMMAND_NOTES } from '../core/notes.ts'
import { envLabel, envTone, formatBytes, formatRate, formatUptime } from '../core/store.ts'
import { getXtermTheme, TERMINAL_COLOR_SCHEMES, TerminalHighlighter } from '../core/termHighlight.ts'
import type { AppPreferences, CommandHistoryItem, CustomCommand, HostGroup, HostProfile, SessionTab } from '../core/types.ts'
import { CopyButton, Dot, Modal, Notice, ProgressBar, SparkChart, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { TemperaturePanel } from './MonitorView.tsx'

export interface TerminalController {
  writeToTerminal: (tabId: string, data: string) => void
  insertText: (tabId: string, text: string) => void
  focusTerminal: (tabId: string) => void
}

// A breakpoint change can leave the old sidebar mounted for one frame. Fitting
// those few pixels would shrink xterm to two columns and truncate the prompt.
function canFitTerminal(el: HTMLDivElement | null) {
  return !!el && el.clientWidth >= 120 && el.clientHeight >= 40
}

interface Props {
  tab: SessionTab
  visible: boolean
  isSplitPane?: boolean
  splitMode?: 'single' | 'vertical' | 'horizontal'
  isRecording?: boolean
  isMacroRecording?: boolean
  profile: HostProfile | undefined
  group: HostGroup | undefined
  preferences: AppPreferences
  commandHistory: CommandHistoryItem[]
  customCommands: CustomCommand[]
  resolvedTheme: 'dark' | 'light'
  isMobile: boolean
  isNarrow: boolean
  inspectorOpen: boolean
  focusMode: boolean
  demoMode: boolean
  onToggleInspector: () => void
  onToggleFocusMode: () => void
  onToggleSplit?: () => void
  onOpenSyncExec?: () => void
  onToggleRecording?: (tab: SessionTab) => void
  onToggleMacroRecording?: (tab: SessionTab) => void
  onCancelAutoReconnect?: (tabId: string) => void
  onToggleSemanticHighlight?: () => void
  onCycleColorScheme?: () => void
  onDeleteHistoryItem?: (id: string) => void
  onClearHostHistory?: (profileId: string) => void
  onSendInput: (tabId: string, data: string) => void
  onResize: (tabId: string, cols: number, rows: number) => void
  onReconnect: (tab: SessionTab) => void
  onDisconnect: (tab: SessionTab) => void
  onOpenSftp: (tab: SessionTab) => void
  onOpenDeploy: () => void
  onOpenDiagnostics: (sourceTabId?: string, subtool?: 'ping' | 'tcp' | 'dns') => void
  onOpenCapture: (tab: SessionTab) => void
  onOpenTunnels: () => void
  onOpenMonitorFull: (tab: SessionTab) => void
  onOpenNotes: () => void
  onOpenCustomCommands: () => void
  onOpenTelnetNew: () => void
  onRefreshMetrics: (tabId: string) => void
  onToggleMonitorPause: (tabId: string) => void
  onRegisterTerminal: (tabId: string, api: { write: (s: string) => void; focus: () => void; getSize: () => { cols: number; rows: number } } | null) => void
}

export function TerminalView(props: Props) {
  const {
    tab,
    visible,
    isSplitPane = false,
    splitMode = 'single',
    isRecording = false,
    isMacroRecording = false,
    profile,
    group,
    preferences,
    commandHistory,
    customCommands,
    resolvedTheme,
    isMobile,
    isNarrow,
    inspectorOpen,
    focusMode,
    demoMode,
    onToggleInspector,
    onToggleFocusMode,
    onToggleSplit,
    onOpenSyncExec,
    onToggleRecording,
    onToggleMacroRecording,
    onCancelAutoReconnect,
    onToggleSemanticHighlight,
    onCycleColorScheme,
    onDeleteHistoryItem,
    onClearHostHistory,
    onSendInput,
    onResize,
    onReconnect,
    onDisconnect,
    onOpenSftp,
    onOpenDeploy,
    onOpenDiagnostics,
    onOpenCapture,
    onOpenTunnels,
    onOpenMonitorFull,
    onOpenNotes,
    onOpenCustomCommands,
    onOpenTelnetNew,
    onRefreshMetrics,
    onToggleMonitorPause,
    onRegisterTerminal,
  } = props

  const isLocal = tab.protocol === 'local'
  const mountRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const batcherRef = useRef<OutputBatcher | null>(null)
  const highlighterRef = useRef<TerminalHighlighter | null>(null)
  const compactDocker = useRef(false)
  compactDocker.current = preferences.terminalCompactDocker && (isLocal || tab.protocol === 'ssh')
  const [ctrlMod, setCtrlMod] = useState(false)
  const [altMod, setAltMod] = useState(false)
  const [completionOpen, setCompletionOpen] = useState(false)
  const [completionQuery, setCompletionQuery] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historySearch, setHistorySearch] = useState('')
  const [historyScope, setHistoryScope] = useState<'host' | 'all'>('host')

  const sendInputRef = useRef(onSendInput)
  sendInputRef.current = onSendInput
  const resizeRef = useRef(onResize)
  resizeRef.current = onResize
  const ctrlRef = useRef(ctrlMod)
  ctrlRef.current = ctrlMod
  const altRef = useRef(altMod)
  altRef.current = altMod

  // Initialize persistent xterm instance for the lifetime of this session tab
  useEffect(() => {
    const el = mountRef.current
    if (!el) return
    const term = new Terminal({
      cursorBlink: preferences.terminalCursorBlink,
      cursorStyle: preferences.terminalCursorStyle,
      fontFamily: '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
      fontSize: isMobile ? Math.max(12, preferences.terminalFontSize - 1) : preferences.terminalFontSize,
      lineHeight: preferences.terminalLineHeight,
      scrollback: preferences.terminalScrollback,
      theme: getXtermTheme(preferences.terminalColorScheme, resolvedTheme),
      allowProposedApi: false,
      convertEol: false,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    if (canFitTerminal(el)) fit.fit()

    const highlighter = new TerminalHighlighter(preferences.terminalSemanticHighlight !== false)
    const layout = new DockerTableLayout(text => term.write(highlighter.process(text)))
    const batcher = new OutputBatcher(chunk => {
      layout.push(chunk, term.cols, compactDocker.current && term.buffer.active.type === 'normal')
    }, preferences.batchFlushEnabled ? 16 : 0)
    termRef.current = term
    fitRef.current = fit
    batcherRef.current = batcher
    highlighterRef.current = highlighter

    const dataDisposable = term.onData(raw => {
      let out = raw
      if (ctrlRef.current && raw.length === 1) {
        const code = raw.toUpperCase().charCodeAt(0)
        if (code >= 64 && code <= 95) out = String.fromCharCode(code - 64)
        setCtrlMod(false)
      } else if (altRef.current && raw.length === 1) {
        out = `\x1b${raw}`
        setAltMod(false)
      }
      sendInputRef.current(tab.tabId, out)
    })

    const ro = new ResizeObserver(() => {
      if (!canFitTerminal(el)) return
      try {
        fit.fit()
        resizeRef.current(tab.tabId, term.cols, term.rows)
      } catch {
        // ignore resize during layout transitions
      }
    })
    ro.observe(el)

    onRegisterTerminal(tab.tabId, {
      write: data => batcher.push(data),
      focus: () => term.focus(),
      getSize: () => {
        if (canFitTerminal(el)) fit.fit()
        return { cols: term.cols || 80, rows: term.rows || 24 }
      },
    })

    return () => {
      onRegisterTerminal(tab.tabId, null)
      ro.disconnect()
      dataDisposable.dispose()
      batcher.dispose()
      layout.reset()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      batcherRef.current = null
      highlighterRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.tabId])

  // Sync theme, color scheme, semantic highlight & font settings dynamically without destroying buffer
  useEffect(() => {
    highlighterRef.current?.setEnabled(preferences.terminalSemanticHighlight !== false)
  }, [preferences.terminalSemanticHighlight])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.theme = getXtermTheme(preferences.terminalColorScheme, resolvedTheme)
    term.options.fontSize = isMobile ? Math.max(12, preferences.terminalFontSize - 1) : preferences.terminalFontSize
    term.options.lineHeight = preferences.terminalLineHeight
    term.options.cursorBlink = preferences.terminalCursorBlink
    term.options.cursorStyle = preferences.terminalCursorStyle
    if (canFitTerminal(mountRef.current)) fitRef.current?.fit()
  }, [resolvedTheme, preferences.terminalColorScheme, preferences.terminalFontSize, preferences.terminalLineHeight, preferences.terminalCursorBlink, preferences.terminalCursorStyle, isMobile])

  // Refit whenever tab becomes visible, connects, or layout panels toggle
  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => {
      if (!canFitTerminal(mountRef.current)) return
      try {
        fitRef.current?.fit()
        if (termRef.current) {
          resizeRef.current(tab.tabId, termRef.current.cols, termRef.current.rows)
        }
      } catch {
        // ignore
      }
    }, 40)
    return () => clearTimeout(timer)
  }, [visible, inspectorOpen, focusMode, isNarrow, isSplitPane, tab.tabId, tab.status, tab.runtimeId])

  const isProd = group?.envKind === 'prod'
  const effectiveProto = tab.protocol || profile?.protocol || 'ssh'
  const isTelnet = effectiveProto === 'telnet'
  const isSerial = effectiveProto === 'serial'
  const isBluetooth = effectiveProto === 'bluetooth'
  const isSsh = effectiveProto === 'ssh'
  const canInspect = isSsh || isLocal
  const showInspector = !isMobile && canInspect && !isSplitPane && inspectorOpen && !focusMode
  const metrics = tab.metrics
  const history = tab.metricsHistory || []

  const hostHistory = useMemo(
    () => commandHistory.filter(h => (historyScope === 'all' ? true : h.profileId === (profile?.id || tab.profileId))),
    [commandHistory, historyScope, profile?.id, tab.profileId],
  )
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    if (!q) return hostHistory
    return hostHistory.filter(h => h.command.toLowerCase().includes(q) || h.hostName.toLowerCase().includes(q))
  }, [hostHistory, historySearch])

  const completionCandidates = useMemo(() => {
    if (isLocal) return []
    const items: Array<{ id: string; source: '历史' | '自定义' | '笔记'; label: string; cmd: string }> = []
    const seen = new Set<string>()
    if (preferences.enableHistoryCompletion) {
      for (const h of commandHistory) {
        if (!seen.has(h.command)) {
          seen.add(h.command)
          items.push({ id: `hist-${h.id}`, source: '历史', label: h.hostName, cmd: h.command })
        }
      }
    }
    for (const c of customCommands) {
      if (!seen.has(c.template)) {
        seen.add(c.template)
        items.push({ id: `cust-${c.id}`, source: '自定义', label: c.name, cmd: c.template })
      }
    }
    for (const n of COMMAND_NOTES) {
      if (!seen.has(n.command)) {
        seen.add(n.command)
        items.push({ id: `note-${n.id}`, source: '笔记', label: n.title, cmd: n.command })
      }
    }
    const q = completionQuery.trim().toLowerCase()
    if (!q) return items.slice(0, 10)
    return items.filter(x => x.cmd.toLowerCase().includes(q) || x.label.toLowerCase().includes(q)).slice(0, 12)
  }, [isLocal, commandHistory, customCommands, completionQuery, preferences.enableHistoryCompletion])

  function insertOnlyWithoutRun(cmd: string) {
    if (tab.status === 'connected' || demoMode) {
      onSendInput(tab.tabId, cmd)
      termRef.current?.focus()
    }
    setCompletionOpen(false)
    setHistoryOpen(false)
  }

  const memPct = metrics?.memoryTotal && metrics.memoryUsed !== null
    ? Math.round((metrics.memoryUsed / metrics.memoryTotal) * 100)
    : null
  const diskPct = metrics?.diskTotal && metrics.diskUsed !== null
    ? Math.round((metrics.diskUsed / metrics.diskTotal) * 100)
    : null

  const osDisplay = metrics?.os || (isLocal ? 'macOS' : demoMode ? profile?.demoOs : '') || '未知'
  const localIdentity = [tab.localUser, tab.localShell].filter(Boolean).join(' · ') || '这台 Mac'

  function sendSoftKey(key: string) {
    if (key === 'Ctrl') {
      setCtrlMod(v => !v)
      return
    }
    if (key === 'Alt') {
      setAltMod(v => !v)
      return
    }
    const map: Record<string, string> = {
      Esc: '\x1b',
      Tab: '\t',
      '/': '/',
      '↑': '\x1b[A',
      '↓': '\x1b[B',
      '←': '\x1b[D',
      '→': '\x1b[C',
      'Ctrl+C': '\x03',
    }
    if (map[key]) onSendInput(tab.tabId, map[key])
    termRef.current?.focus()
  }

  return (
    <div
      className="terminal-split"
      style={{ display: visible ? 'flex' : 'none' }}
      data-session-tab={tab.tabId}
    >
      <div className="terminal-column" style={{ backgroundColor: getXtermTheme(preferences.terminalColorScheme, resolvedTheme).background }}>
        {/* Top slim session bar */}
        <div className="term-toolbar">
          <div className="term-toolbar-group">
            {group && !isSplitPane && <Tag tone={envTone(group.envKind)}>{envLabel(group.envKind)}</Tag>}
            {isLocal ? (
              <Tag tone="blue">本机</Tag>
            ) : isTelnet ? (
              <Tag tone="amber">明文 Telnet</Tag>
            ) : isSerial ? (
              <Tag tone="blue">USB 串口 · {profile?.serialBaud || 115200}</Tag>
            ) : isBluetooth ? (
              <Tag tone="purple">蓝牙 SPP</Tag>
            ) : !isSplitPane ? (
              <LockKeyhole size={14} className="muted" style={{ flexShrink: 0 }} />
            ) : (
              <Dot tone={tab.status === 'connected' ? 'green' : tab.status === 'connecting' ? 'amber' : 'red'} />
            )}
            <span className="mono" style={{ fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isLocal ? localIdentity : isSplitPane
                ? (profile?.name || tab.title)
                : isSerial || isBluetooth
                  ? (profile?.host || tab.title)
                  : isTelnet
                    ? `${profile?.host || tab.title}:${profile?.port ?? 23}`
                    : `${profile?.username || 'user'}@${profile?.host || tab.title}${profile?.port && profile.port !== 22 ? `:${profile.port}` : ''}`}
            </span>
            {!isSplitPane && tab.status === 'connected' && <Tag tone="green">{isLocal ? '运行中' : '已连接'}</Tag>}
            {!isSplitPane && tab.status === 'connecting' && <Tag tone="amber">{isLocal ? '启动中' : '连接中'}</Tag>}
            {!isSplitPane && tab.status === 'disconnected' && <Tag tone="gray">{isLocal ? '已退出' : '已断开'}</Tag>}
            {!isSplitPane && !isLocal && tab.status === 'auth_failed' && <Tag tone="red">认证失败</Tag>}
            {!isSplitPane && tab.status === 'unreachable' && <Tag tone="red">{isLocal ? '启动失败' : '连接失败'}</Tag>}
          </div>

          <div className="term-toolbar-group term-actions">
            {isMobile && tab.status === 'connected' && (
              <button
                type="button"
                className="icon-btn"
                aria-label="打开终端键盘"
                onClick={() => {
                  // Some mobile WebViews require an explicit tap to reopen the software keyboard.
                  termRef.current?.blur()
                  termRef.current?.focus()
                }}
              >
                <Keyboard size={18} />
              </button>
            )}
            {!isMobile && isSsh && (
              <>
                <button type="button" className="term-action-link" title="SFTP" onClick={() => onOpenSftp(tab)} disabled={tab.status !== 'connected' && !demoMode}>
                  <Folder size={14} /> SFTP
                </button>
                {!isSplitPane && (
                  <>
                    <button type="button" className="term-action-link" title="部署" onClick={onOpenDeploy}>
                      <Layers size={14} /> 部署
                    </button>
                    <button type="button" className="term-action-link" title="诊断" onClick={() => onOpenDiagnostics(tab.tabId)}>
                      <Network size={14} /> 诊断
                    </button>
                  </>
                )}
                <span className="term-divider">│</span>
                {onToggleSplit && (
                  <button
                    type="button"
                    className={`term-action-link ${splitMode !== 'single' ? 'green' : ''}`}
                    title="切换单屏 / 左右分屏 / 上下分屏 (R03)"
                    onClick={onToggleSplit}
                  >
                    <Columns2 size={14} /> {isSplitPane ? '合屏' : splitMode === 'single' ? '分屏' : '分屏'}
                  </button>
                )}
                {onOpenSyncExec && (
                  <button
                    type="button"
                    className="term-action-link"
                    title="向勾选的已连接主机并行执行命令 (R03)"
                    onClick={onOpenSyncExec}
                  >
                    <Send size={14} /> 同步
                  </button>
                )}
                {onToggleRecording && (
                  <button
                    type="button"
                    className={`term-action-link ${isRecording ? 'red' : ''}`}
                    title="手动开始或停止 asciinema v2 终端录制 (R36)"
                    onClick={() => onToggleRecording(tab)}
                  >
                    <Circle size={11} fill={isRecording ? 'currentColor' : 'none'} />
                    {isRecording ? '停止' : '录制'}
                  </button>
                )}
              </>
            )}
            {(isLocal || (isMobile && isSsh)) && (
              <button type="button" className="term-action-link" aria-label={isMobile ? '查看设备看板' : undefined} onClick={() => onOpenMonitorFull(tab)}>
                {isMobile && typeof metrics?.temperatureC === 'number' && Number.isFinite(metrics.temperatureC) ? (
                  <><Thermometer size={15} className="amber" /> {metrics.temperatureC.toFixed(1)} °C</>
                ) : (
                  <><Activity size={15} /> 监控</>
                )}
              </button>
            )}
            {canInspect && !isMobile && !isSplitPane && (
              <button
                type="button"
                className="icon-btn"
                title={showInspector ? '收起设备看板' : '展开设备看板'}
                aria-label={showInspector ? '收起设备看板' : '展开设备看板'}
                onClick={onToggleInspector}
              >
                {showInspector ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
              </button>
            )}
            {tab.status === 'connected' ? (
              <button type="button" className="icon-btn" title="断开当前会话" aria-label="断开当前会话" onClick={() => onDisconnect(tab)}>
                <Unplug size={16} />
              </button>
            ) : tab.status === 'connecting' ? null : (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => onReconnect(tab)}>
                <RotateCw size={13} /> {isLocal ? '重新打开' : '重新连接'}
              </button>
            )}
          </div>
        </div>

        {/* Status overlays for connecting / fingerprint blocked / failed / disconnected */}
        {isLocal && tab.status !== 'connecting' && tab.status !== 'connected' && (
          <div style={{ padding: '12px 18px 0' }}>
            <Notice tone={tab.status === 'disconnected' ? 'amber' : 'red'}>
              {tab.errorMessage || (tab.status === 'disconnected' ? '本机终端已退出。' : '无法启动本机终端。')}
            </Notice>
          </div>
        )}
        {!isLocal && tab.status === 'connecting' && !tab.runtimeId && (
          <div style={{ padding: 20 }}>
            <StepBar steps={['解析地址', '建立连接', '核对指纹', '打开终端']} current={2} />
            <div style={{ marginTop: 14 }}>
              <Notice tone="blue">
                正在连接 <b>{profile?.name || tab.title}</b>（{profile?.host}:{profile?.port}）… 首次连接请核对主机 SHA-256 指纹。
              </Notice>
            </div>
          </div>
        )}

        {!isLocal && (tab.status === 'auth_failed' || tab.status === 'unreachable') && (
          <div style={{ padding: '16px 20px' }} className="stack">
            <Notice tone="red">
              <div>
                <b>{tab.errorStage === 'fingerprint' ? '主机密钥指纹发生变更，连接已阻断' : tab.status === 'auth_failed' ? '身份认证未通过' : '无法建立连接'}</b>
                <div style={{ marginTop: 4 }}>{tab.errorMessage || '请核对地址、端口、认证方式或系统 OpenSSH 状态。'}</div>
                {tab.errorStage === 'fingerprint' && (
                  <div style={{ marginTop: 6, color: 'var(--muted)', fontSize: 12.5 }}>
                    已中止认证且未发送密码。请通过管理员核实服务器是否重装或更换密钥后，前往「偏好设置 → 已知主机」复核并移除旧记录再重新连接。
                  </div>
                )}
              </div>
            </Notice>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => onReconnect(tab)}>
                <RotateCw size={14} /> 重新连接
              </button>
              <button type="button" className="btn" onClick={() => onOpenDiagnostics(undefined, 'tcp')}>
                <Cable size={14} /> TCP 端口测试
              </button>
            </div>
          </div>
        )}

        {!isLocal && tab.status === 'disconnected' && (
          <div style={{ padding: '12px 18px 0' }}>
            <Notice tone="amber">
              <div className="between" style={{ gap: 10 }}>
                <span>
                  {tab.reconnectCountdownSec != null && tab.reconnectCountdownSec > 0 ? (
                    <>
                      会话已断开{tab.errorMessage ? `（${tab.errorMessage}）` : ''}，将在 <b>{tab.reconnectCountdownSec}</b> 秒后自动重连（第 {tab.reconnectAttempt || 1}/{tab.reconnectMax || 3} 次，不重放历史命令）。
                    </>
                  ) : (
                    <>
                      会话已断开{tab.errorMessage ? `（${tab.errorMessage}）` : ''}。重连后不会自动重放上次命令。
                    </>
                  )}
                </span>
                <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                  {tab.reconnectCountdownSec != null && tab.reconnectCountdownSec > 0 && onCancelAutoReconnect && (
                    <button type="button" className="btn btn-sm" onClick={() => onCancelAutoReconnect(tab.tabId)}>
                      取消自动重连
                    </button>
                  )}
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => onReconnect(tab)}>
                    <RotateCw size={13} /> {tab.reconnectCountdownSec != null && tab.reconnectCountdownSec > 0 ? '立即重连' : '手动重连'}
                  </button>
                </div>
              </div>
            </Notice>
          </div>
        )}

        {/* Persistent xterm.js Canvas */}
        <div
          className="xterm-host-container"
          ref={mountRef}
          onClick={() => termRef.current?.focus()}
        />

        {/* R05 Non-intrusive Command Completion Bar */}
        {completionOpen && !isMobile && (
          <div className="completion-bar" role="region" aria-label="命令补全建议">
            <div className="between" style={{ marginBottom: 6 }}>
              <div className="row" style={{ gap: 8, flex: 1 }}>
                <Sparkles size={14} className="green" />
                <input
                  className="input-control mono"
                  style={{ height: 28, fontSize: 12.5, maxWidth: 320 }}
                  autoFocus
                  value={completionQuery}
                  onChange={e => setCompletionQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') setCompletionOpen(false)
                    if (e.key === 'Enter' && completionCandidates[0]) insertOnlyWithoutRun(completionCandidates[0].cmd)
                  }}
                  placeholder="输入关键词筛选补全候选（回车仅填入不自动执行，Esc 关闭）"
                />
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setCompletionOpen(false)}>关闭</button>
            </div>
            <div className="completion-list">
              {completionCandidates.length === 0 ? (
                <span className="dim" style={{ fontSize: 12 }}>未匹配到命令候选</span>
              ) : (
                completionCandidates.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    className="completion-item"
                    onClick={() => insertOnlyWithoutRun(c.cmd)}
                  >
                    <Tag tone={c.source === '历史' ? 'green' : c.source === '自定义' ? 'blue' : 'gray'}>{c.source}</Tag>
                    <span className="mono">{c.cmd}</span>
                    <span className="dim" style={{ fontSize: 11.5 }}>{c.label}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Bottom quick tools (Desktop) or Soft Keys bar (Mobile / Android UI-B13) */}
        {isMobile ? (
          <div className="mobile-softkeys" aria-label="终端快捷按键栏">
            {['Esc', 'Ctrl', 'Alt', 'Tab', '/', '↑', '↓', '←', '→'].map(k => (
              <button
                key={k}
                type="button"
                className={`mobile-softkey ${(k === 'Ctrl' && ctrlMod) || (k === 'Alt' && altMod) ? 'active' : ''}`}
                onClick={() => sendSoftKey(k)}
              >
                {k}
              </button>
            ))}
          </div>
        ) : (
          <div className="term-footer-tools">
            <div className="row-nowrap">
              {isLocal ? (
                <span className="row-nowrap"><SquareTerminal size={14} /> 本机终端</span>
              ) : (
                <>
                  <button type="button" className="term-action-link" onClick={onOpenNotes}>
                    <BookOpen size={14} /> 笔记
                  </button>
                  <span className="term-divider">│</span>
                  <button type="button" className="term-action-link" onClick={onOpenCustomCommands}>
                    <CodeXml size={14} /> 指令
                  </button>
                  <span className="term-divider">│</span>
                  <button type="button" className={`term-action-link ${completionOpen ? 'green' : ''}`} onClick={() => setCompletionOpen(v => !v)}>
                    <Sparkles size={14} /> 补全
                  </button>
                  <span className="term-divider">│</span>
                  <button type="button" className="term-action-link" onClick={() => setHistoryOpen(true)}>
                    <History size={14} /> 历史
                  </button>
                </>
              )}
              {onToggleMacroRecording && isSsh && (
                <>
                  <span className="term-divider">│</span>
                  <button
                    type="button"
                    className={`term-action-link ${isMacroRecording ? 'red' : ''}`}
                    title="交互录制后续在终端按回车执行的非敏感命令为终端宏 (R07)"
                    onClick={() => onToggleMacroRecording(tab)}
                  >
                    <Circle size={10} fill={isMacroRecording ? 'currentColor' : 'none'} />
                    {isMacroRecording ? '停录宏' : '录宏'}
                  </button>
                </>
              )}
              {onToggleSemanticHighlight && (
                <>
                  <span className="term-divider">│</span>
                  <button
                    type="button"
                    className={`term-action-link ${preferences.terminalSemanticHighlight ? 'green' : ''}`}
                    title="按内容自动着色日志（时间/级别/线程/SQL/IP/类名；vim/top 自动停用）"
                    onClick={onToggleSemanticHighlight}
                  >
                    <Palette size={14} /> 着色
                  </button>
                </>
              )}
              {!isSplitPane && onCycleColorScheme && (
                <button
                  type="button"
                  className="term-action-link"
                  title={`切换终端配色方案（当前：${TERMINAL_COLOR_SCHEMES.find(s => s.id === preferences.terminalColorScheme)?.name || '极简墨绿'}）`}
                  onClick={onCycleColorScheme}
                >
                  {TERMINAL_COLOR_SCHEMES.find(s => s.id === preferences.terminalColorScheme)?.name.replace(/（.*）/, '') || '极简墨绿'}
                </button>
              )}
              {!isSplitPane && isTelnet && tab.negotiated && (
                <>
                  <span className="term-divider">│</span>
                  <span className="dim" style={{ fontSize: 12 }}>
                    协商：{tab.negotiated.remoteEcho ? '对端回显' : '本地回显'} · {tab.negotiated.terminalType}
                  </span>
                </>
              )}
              {!isSplitPane && isProd && (
                <>
                  <span className="term-divider">│</span>
                  <span className="amber" style={{ fontSize: 12 }}>
                    <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                    当前位于生产会话
                  </span>
                </>
              )}
            </div>
            <button type="button" className="term-action-link" style={{ flexShrink: 0 }} onClick={onToggleFocusMode}>
              {focusMode ? <Minimize size={14} /> : <Maximize size={14} />}
              {focusMode ? '退出专注' : '专注'}
            </button>
          </div>
        )}
      </div>

      {/* Right Compact Device Monitor Inspector (UI-B01) */}
      {showInspector && (
        <aside className="compact-inspector" aria-label="右侧设备看板">
          <div className="inspector-head">
            <span className="inspector-title">{isLocal ? '本机监控' : '设备看板'}</span>
            <div className="row" style={{ gap: 6 }}>
              <Dot tone={tab.status === 'connected' && !tab.monitorPaused ? 'green' : 'amber'} />
              <span className="dim" style={{ fontSize: 12 }}>
                {tab.status !== 'connected' ? '已停止' : tab.monitorPaused ? '已暂停' : '实时'}
              </span>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                title="手动刷新指标"
                aria-label="手动刷新指标"
                disabled={isLocal && tab.status !== 'connected'}
                onClick={() => onRefreshMetrics(tab.tabId)}
              >
                <RefreshCw size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                title={tab.monitorPaused ? '继续采集' : '暂停采集'}
                aria-label={tab.monitorPaused ? '继续采集' : '暂停采集'}
                disabled={isLocal && tab.status !== 'connected'}
                onClick={() => onToggleMonitorPause(tab.tabId)}
              >
                {tab.monitorPaused ? <Play size={14} /> : <Pause size={14} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                title="收起设备看板"
                aria-label="收起设备看板"
                onClick={onToggleInspector}
              >
                <PanelRightClose size={15} />
              </button>
            </div>
          </div>

          <div className="mini-os-box">
            <div className="host-logo-box">
              {isLocal ? <SquareTerminal size={20} /> : <Server size={20} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 610, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {metrics?.hostname || profile?.name || tab.title}
              </div>
              <div className="dim" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {osDisplay}
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onOpenMonitorFull(tab)}>
              详情
            </button>
          </div>

          <div className="pair-list" style={{ marginBottom: 8 }}>
            <div className="pair-row" style={{ borderTop: 'none', padding: '4px 0' }}>
              <span className="dim">运行时间</span>
              <span>{formatUptime(metrics?.uptime)}</span>
            </div>
            <div className="pair-row" style={{ borderTop: 'none', padding: '4px 0' }}>
              <span className="dim">平均负载</span>
              <span className="mono">{metrics?.load?.length ? metrics.load.map(n => n.toFixed(2)).join('  ') : '不可用'}</span>
            </div>
            <div className="pair-row" style={{ borderTop: 'none', padding: '4px 0' }}>
              <span className="dim">最近采样</span>
              <span className="mono" style={{ fontSize: 11.5 }}>{tab.lastSampleAt || '尚未采集'}</span>
            </div>
          </div>

          {tab.monitorError && (
            <div style={{ marginBottom: 10 }}>
              <Notice tone="amber">{tab.monitorError}</Notice>
            </div>
          )}

          <div className="spark-section">
            <div className="between">
              <span className="row" style={{ gap: 6 }}><Cpu size={15} className="muted" /> CPU</span>
              <b className="green">{metrics?.cpu !== null && metrics?.cpu !== undefined ? `${Math.round(metrics.cpu)}%` : '不可用'}</b>
            </div>
            <SparkChart values={history.map(p => p.cpu)} tone="green" height={38} maxHint={100} />
          </div>

          <TemperaturePanel tab={tab} layout="compact" />

          <div className="spark-section">
            <div className="between">
              <span className="row" style={{ gap: 6 }}><MemoryStick size={15} className="muted" /> 内存</span>
              <b className="blue">{memPct !== null ? `${memPct}%` : '不可用'}</b>
            </div>
            <SparkChart values={history.map(p => p.memPct)} tone="blue" height={38} maxHint={100} />
            {isLocal && metrics?.memoryTotal && metrics.memoryUsed !== null && (
              <div className="between dim" style={{ fontSize: 12 }}>
                <span>已用 / 总量</span>
                <span className="mono">{formatBytes(metrics.memoryUsed)} / {formatBytes(metrics.memoryTotal)}</span>
              </div>
            )}
          </div>

          <div className="spark-section">
            <div className="between">
              <span className="row" style={{ gap: 6 }}><HardDrive size={15} className="muted" /> 磁盘</span>
              <b className="amber">{diskPct !== null ? `${diskPct}%` : '不可用'}</b>
            </div>
            <ProgressBar value={diskPct} tone="amber" />
            <div className="between" style={{ fontSize: 12 }}>
              <span className="dim" title={isLocal ? '按 APFS 共享空间统计' : undefined}>{isLocal ? '系统盘' : '根分区 /'}</span>
              <span className="mono dim">
                {metrics?.diskUsed !== null && metrics?.diskTotal
                  ? `${formatBytes(metrics.diskUsed)} / ${formatBytes(metrics.diskTotal)}`
                  : '不可用'}
              </span>
            </div>
          </div>

          <div className="spark-section">
            <div className="between">
              <span className="row" style={{ gap: 6 }}><ArrowRightLeft size={15} className="muted" /> 网络 I/O</span>
              <span className="dim" style={{ fontSize: 11.5 }}>非回环合计</span>
            </div>
            <SparkChart values={history.map(p => p.rx)} tone="purple" height={34} />
            <div className="between" style={{ fontSize: 12 }}>
              <span className="purple">↓ {formatRate(metrics?.rx)}</span>
              <span className="blue">↑ {formatRate(metrics?.tx)}</span>
            </div>
          </div>

          {!isLocal && <div className="spark-section" style={{ marginTop: 'auto', paddingBottom: 0 }}>
            <b style={{ fontSize: 13.5 }}>常用工具</b>
            <div className="quick-tools-grid">
              <button type="button" className="btn" onClick={() => onOpenDiagnostics(tab.tabId, 'ping')}>
                <Radio size={14} /> Ping
              </button>
              <button type="button" className="btn" onClick={onOpenTelnetNew}>
                <SquareTerminal size={14} /> Telnet
              </button>
              <button type="button" className="btn" onClick={() => onOpenDiagnostics(tab.tabId, 'dns')}>
                <Globe size={14} /> DNS
              </button>
              <button type="button" className="btn" onClick={() => onOpenDiagnostics(tab.tabId, 'tcp')}>
                <Cable size={14} /> TCP
              </button>
              <button type="button" className="btn" onClick={() => onOpenCapture(tab)}>
                <ScanLine size={14} /> 抓包
              </button>
              <button type="button" className="btn" onClick={onOpenTunnels}>
                <Waypoints size={14} /> 隧道
              </button>
            </div>
          </div>}
        </aside>
      )}

      {/* R06 Command History Inspector Modal (UI-B06) */}
      {historyOpen && (
        <Modal
          title="终端命令历史管理"
          subtitle={`R06：${preferences.saveSessionHistory ? '当前已开启命令历史记录（不记录密码提示输入）' : '当前处于关闭状态（可在「偏好设置 → 命令历史与录制」开启）'}`}
          wide
          onClose={() => setHistoryOpen(false)}
          footer={
            <>
              {onClearHostHistory && hostHistory.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => onClearHostHistory(historyScope === 'all' ? '' : (profile?.id || tab.profileId || ''))}
                >
                  <Trash2 size={14} /> {historyScope === 'all' ? '清空全部历史' : '清空当前主机历史'}
                </button>
              )}
              <button type="button" className="btn" onClick={() => setHistoryOpen(false)}>关闭</button>
            </>
          }
        >
          <div className="stack">
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input-control"
                style={{ flex: 1 }}
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                placeholder="搜索历史命令…"
              />
              <button
                type="button"
                className={`btn btn-sm ${historyScope === 'host' ? 'btn-primary' : ''}`}
                onClick={() => setHistoryScope('host')}
              >
                当前主机
              </button>
              <button
                type="button"
                className={`btn btn-sm ${historyScope === 'all' ? 'btn-primary' : ''}`}
                onClick={() => setHistoryScope('all')}
              >
                全部主机
              </button>
            </div>
            {filteredHistory.length === 0 ? (
              <Notice tone="blue">暂无匹配的命令历史记录。开启「保存命令历史」后，在终端按回车提交的常规命令会记录于本机。</Notice>
            ) : (
              <div className="stack-sm" style={{ maxHeight: 360, overflow: 'auto' }}>
                {filteredHistory.slice(0, 80).map(item => (
                  <div key={item.id} className="list-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>{item.command}</div>
                      <div className="dim" style={{ fontSize: 11.5 }}>{item.hostName} · {item.executedAt}</div>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => insertOnlyWithoutRun(item.command)}>
                        填入终端
                      </button>
                      <CopyButton text={item.command} />
                      {onDeleteHistoryItem && (
                        <button type="button" className="icon-btn" aria-label="删除历史" onClick={() => onDeleteHistoryItem(item.id)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
