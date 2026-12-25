import React, { useEffect, useState } from 'react'
import {
  EyeOff,
  Fingerprint,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react'
import {
  DEFAULT_PREFERENCES,
  DEFAULT_SHORTCUTS,
  detectShortcutConflicts,
  normalizeShortcutString,
} from '../core/store.ts'
import { TERMINAL_COLOR_SCHEMES } from '../core/termHighlight.ts'
import type { AppPreferences, KnownHostEntry, ShortcutActionId } from '../core/types.ts'
import { CopyButton, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge, type AppInfo } from '../platform/bridge.ts'

interface Props {
  preferences: AppPreferences
  appInfo: AppInfo | null
  onChangePreferences: (patch: Partial<AppPreferences>) => void
  onResetPreferences: () => void
  onClearLocalData: (opts: { diagHistory: boolean; recentUsage: boolean; serviceHistory: boolean; commandHistory?: boolean; recordings?: boolean }) => void
  onClearSavedSecrets?: () => Promise<void>
  onToggleDemoMode: () => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function SettingsView({
  preferences,
  appInfo,
  onChangePreferences,
  onResetPreferences,
  onClearLocalData,
  onClearSavedSecrets,
  onToggleDemoMode,
  onAddNotification,
}: Props) {
  const [subTab, setSubTab] = useState<'appearance' | 'terminal' | 'shortcuts' | 'connection' | 'history' | 'security' | 'known_hosts' | 'monitor' | 'privacy'>('appearance')
  const [capturingShortcut, setCapturingShortcut] = useState<ShortcutActionId | null>(null)
  const [shortcutDraft, setShortcutDraft] = useState<Record<ShortcutActionId, string>>(() => ({
    ...DEFAULT_SHORTCUTS,
    ...(preferences.shortcuts || {}),
  }))
  const [knownHosts, setKnownHosts] = useState<KnownHostEntry[]>([])
  const [khFilter, setKhFilter] = useState('')
  const [khLoading, setKhLoading] = useState(false)
  const [vaultInfo, setVaultInfo] = useState<{ backend: string; count: number } | null>(null)
  const [clearDiag, setClearDiag] = useState(true)
  const [clearRecent, setClearRecent] = useState(false)
  const [clearService, setClearService] = useState(true)
  const [clearCmdHist, setClearCmdHist] = useState(false)
  const [clearRecs, setClearRecs] = useState(false)

  async function refreshKnownHosts() {
    setKhLoading(true)
    try {
      const list = await bridge.knownHostsList()
      setKnownHosts(list)
    } catch {
      setKnownHosts([])
    } finally {
      setKhLoading(false)
    }
  }

  useEffect(() => {
    if (subTab === 'known_hosts') void refreshKnownHosts()
    if (subTab === 'security') void bridge.secretStatus().then(s => setVaultInfo({ backend: s.backend, count: s.count })).catch(() => {})
  }, [subTab])

  async function removeHost(id: string) {
    try {
      const next = await bridge.knownHostsRemove(id)
      setKnownHosts(next)
      onAddNotification('blue', '已移除主机信任记录', '下次连接该主机时将重新要求核对 SHA-256 指纹。')
    } catch (err) {
      onAddNotification('red', '移除失败', err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    setShortcutDraft({ ...DEFAULT_SHORTCUTS, ...(preferences.shortcuts || {}) })
  }, [preferences.shortcuts])

  const shortcutConflicts = detectShortcutConflicts(shortcutDraft)

  function formatShortcutDisplay(sc: string): string {
    const isMacPlat = appInfo?.platform === 'darwin'
    return sc.replace(/^Mod\+/i, isMacPlat ? '⌘+' : 'Ctrl+')
  }

  function handleShortcutKeyCapture(actionId: ShortcutActionId, e: React.KeyboardEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      setCapturingShortcut(null)
      return
    }
    if (['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) return
    const parts: string[] = []
    if (e.metaKey) parts.push('Mod')
    else if (e.ctrlKey) parts.push(appInfo?.platform === 'darwin' ? 'Ctrl' : 'Mod')
    if (e.shiftKey) parts.push('Shift')
    if (e.altKey) parts.push('Alt')
    const keyLabel = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
    parts.push(keyLabel)
    const nextCombo = normalizeShortcutString(parts.join('+'))
    const nextMap = { ...shortcutDraft, [actionId]: nextCombo }
    setShortcutDraft(nextMap)
    setCapturingShortcut(null)
    const nextConflicts = detectShortcutConflicts(nextMap)
    if (nextConflicts.length === 0) {
      onChangePreferences({ shortcuts: nextMap })
      onAddNotification('green', '快捷键已更新', `已保存：${formatShortcutDisplay(nextCombo)}`)
    }
  }

  const visibleKnownHosts = knownHosts.filter(k =>
    !khFilter.trim() || k.host.toLowerCase().includes(khFilter.trim().toLowerCase()) || k.fingerprint.toLowerCase().includes(khFilter.trim().toLowerCase()),
  )

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">偏好设置</h1>
          <div className="page-hint">
            WYL Ops {appInfo?.version || '1.0.1'} · {appInfo?.osName || '桌面端'} · 所有配置仅保存在本机，无云端同步
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={onToggleDemoMode}>
            {preferences.demoMode ? '退出离线演示模式' : '切换至离线演示模式'}
          </button>
          <button type="button" className="btn" onClick={onResetPreferences}>
            <RotateCcw size={14} /> 恢复默认
          </button>
        </div>
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'appearance' ? 'active' : ''}`} onClick={() => setSubTab('appearance')}>外观与主题</button>
        <button type="button" className={`subtab-btn ${subTab === 'terminal' ? 'active' : ''}`} onClick={() => setSubTab('terminal')}>终端偏好</button>
        <button type="button" className={`subtab-btn ${subTab === 'shortcuts' ? 'active' : ''}`} onClick={() => setSubTab('shortcuts')}>快捷键</button>
        <button type="button" className={`subtab-btn ${subTab === 'connection' ? 'active' : ''}`} onClick={() => setSubTab('connection')}>连接与心跳</button>
        <button type="button" className={`subtab-btn ${subTab === 'history' ? 'active' : ''}`} onClick={() => setSubTab('history')}>历史与录制</button>
        <button type="button" className={`subtab-btn ${subTab === 'security' ? 'active' : ''}`} onClick={() => setSubTab('security')}>安全与凭据</button>
        <button type="button" className={`subtab-btn ${subTab === 'known_hosts' ? 'active' : ''}`} onClick={() => setSubTab('known_hosts')}>已知主机</button>
        <button type="button" className={`subtab-btn ${subTab === 'monitor' ? 'active' : ''}`} onClick={() => setSubTab('monitor')}>监测与传输</button>
        <button type="button" className={`subtab-btn ${subTab === 'privacy' ? 'active' : ''}`} onClick={() => setSubTab('privacy')}>隐私与数据</button>
      </div>

      {subTab === 'appearance' && (
        <div className="stack">
          <div className="grid-3">
            {([
              ['dark', '深色主题', '#0e131b', '#1a2431', '石墨灰 + 薄荷绿高亮（默认）'],
              ['light', '浅色主题', '#f5f7fa', '#dfe6ed', '高对比度浅底，适配明亮办公环境'],
              ['system', '跟随系统', '#151d28', '#e7edf4', '自动随操作系统外观切换'],
            ] as const).map(([key, label, c1, c2, desc]) => (
              <button
                key={key}
                type="button"
                className="card stack"
                style={{
                  textAlign: 'left',
                  borderColor: preferences.theme === key ? 'var(--green)' : undefined,
                }}
                onClick={() => onChangePreferences({ theme: key })}
              >
                <div className="between">
                  <b>{label}</b>
                  {preferences.theme === key ? <Tag tone="green">已选</Tag> : key === 'dark' ? <Moon size={15} className="dim" /> : <Sun size={15} className="dim" />}
                </div>
                <div style={{ height: 52, borderRadius: 7, overflow: 'hidden', border: '1px solid var(--line)', display: 'grid', gridTemplateColumns: '28% 1fr' }}>
                  <div style={{ background: c2 }} />
                  <div style={{ background: c1, padding: 10 }}>
                    <div style={{ width: '60%', height: 6, borderRadius: 3, background: '#59dfb8' }} />
                  </div>
                </div>
                <span className="dim" style={{ fontSize: 12 }}>{desc}</span>
              </button>
            ))}
          </div>

          <div className="card stack">
            <b>可读性与对比度（R35）</b>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.highContrast}
                onChange={e => onChangePreferences({ highContrast: e.target.checked })}
              />
              增强低亮度次要文字与背景对比度（避免深浅主题下低亮度文字不可辨认）
            </label>
            <div className="code-box">
              <div className="code-box-head"><span>终端 ANSI 颜色与选区预览</span></div>
              <pre>
                <span className="green">ops@host</span>:<span className="blue">~</span>$ systemctl is-active demo-app{'\n'}
                <span className="green">active (running)</span>  ·  <span className="amber">WARN 生产提示</span>  ·  <span className="red">ERR 错误提示</span>  ·  <span className="dim">次要说明文字</span>
              </pre>
            </div>
          </div>
        </div>
      )}

      {subTab === 'terminal' && (
        <div className="card stack">
          <div className="grid-3">
            <div className="field">
              <label className="field-label">终端字号 (px)</label>
              <input
                className="input-control mono"
                type="number"
                min={11}
                max={22}
                value={preferences.terminalFontSize}
                onChange={e => onChangePreferences({ terminalFontSize: Math.max(11, Math.min(22, Number(e.target.value) || 14)) })}
              />
            </div>
            <div className="field">
              <label className="field-label">光标形状</label>
              <select
                className="select-control"
                value={preferences.terminalCursorStyle}
                onChange={e => onChangePreferences({ terminalCursorStyle: e.target.value as AppPreferences['terminalCursorStyle'] })}
              >
                <option value="block">实心方块</option>
                <option value="bar">竖线</option>
                <option value="underline">下划线</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">滚动缓冲区（行数）</label>
              <input
                className="input-control mono"
                type="number"
                min={1000}
                max={50000}
                value={preferences.terminalScrollback}
                onChange={e => onChangePreferences({ terminalScrollback: Math.max(1000, Number(e.target.value) || 5000) })}
              />
            </div>
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.terminalSemanticHighlight !== false}
                onChange={e => onChangePreferences({ terminalSemanticHighlight: e.target.checked })}
              />
              启用终端内容语义着色（按日志级别、时间戳、线程/PID、SQL、IP 与类名自动区分颜色，进入 vim/top 自动暂停）
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.terminalCompactDocker}
                onChange={e => onChangePreferences({ terminalCompactDocker: e.target.checked })}
              />
              紧凑显示超宽的 docker ps 表格，端口按容器分行（关闭后新输出保留原排版）
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.batchFlushEnabled}
                onChange={e => onChangePreferences({ batchFlushEnabled: e.target.checked })}
              />
              启用终端输出按批刷新（R32，减少高输出下重绘阻塞）
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={preferences.terminalCursorBlink}
                onChange={e => onChangePreferences({ terminalCursorBlink: e.target.checked })}
              />
              光标闪烁
            </label>
          </div>
          <div className="stack-sm">
            <b>终端字体与语义配色方案</b>
            <div className="grid-3">
              {TERMINAL_COLOR_SCHEMES.map(scheme => {
                const active = (preferences.terminalColorScheme || 'default') === scheme.id
                const pal = scheme.dark
                return (
                  <button
                    key={scheme.id}
                    type="button"
                    className="card stack-sm"
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderColor: active ? 'var(--green)' : undefined,
                    }}
                    onClick={() => onChangePreferences({ terminalColorScheme: scheme.id })}
                  >
                    <div className="between">
                      <b style={{ fontSize: 13.5 }}>{scheme.name}</b>
                      {active && <Tag tone="green">当前</Tag>}
                    </div>
                    <div
                      style={{
                        background: pal.background,
                        color: pal.foreground,
                        padding: '8px 10px',
                        borderRadius: 6,
                        fontFamily: 'monospace',
                        fontSize: 11.5,
                        border: '1px solid var(--line)',
                      }}
                    >
                      <span style={{ color: pal.brightBlack }}>10:20:00</span>{' '}
                      <span style={{ color: pal.magenta }}>[Worker-5]</span>{' '}
                      <span style={{ color: pal.cyan }}>DEBUG</span>{' '}
                      <span style={{ color: pal.blue }}>SELECT</span>{' '}
                      <span style={{ color: pal.green }}>OK</span>{' '}
                      <span style={{ color: pal.red }}>ERR</span>
                    </div>
                    <span className="dim" style={{ fontSize: 11.5 }}>{scheme.description}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="dim" style={{ fontSize: 12.5 }}>
            快捷键：全局搜索 <kbd className="mono">{formatShortcutDisplay(shortcutDraft.globalSearch)}</kbd> · 新建连接 <kbd className="mono">{formatShortcutDisplay(shortcutDraft.newConnection)}</kbd> · 终端内保留 <kbd className="mono">Ctrl+C</kbd> 中断前台命令（可在「快捷键」页签自定义）。
          </div>
        </div>
      )}

      {/* M05 / M06: Keyboard Shortcuts & Conflict Detection */}
      {subTab === 'shortcuts' && (
        <div className="card stack">
          <div className="between">
            <div>
              <b>键盘快捷键与冲突检查（M05 / M06）</b>
              <div className="dim" style={{ fontSize: 12.5, marginTop: 2 }}>
                点击任一项后的「录制快捷键」并按下新的组合键；系统会自动检测重复绑定以及与终端控制键（Ctrl+C/D/Z/L/R）的冲突并阻止冲突保存。
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setShortcutDraft({ ...DEFAULT_SHORTCUTS })
                onChangePreferences({ shortcuts: { ...DEFAULT_SHORTCUTS } })
                onAddNotification('blue', '快捷键已恢复默认', '所有全局快捷键已重置为出厂方案。')
              }}
            >
              <RotateCcw size={13} /> 恢复默认快捷键
            </button>
          </div>

          {shortcutConflicts.length > 0 && (
            <Notice tone="red">
              <div>
                <b>检测到 {shortcutConflicts.length} 项快捷键冲突（未保存冲突更改）</b>
                {shortcutConflicts.map((c, idx) => (
                  <div key={`${c.actionId}-${idx}`} style={{ marginTop: 4, fontSize: 12.5 }}>
                    · {c.detail}
                  </div>
                ))}
              </div>
            </Notice>
          )}

          <div className="stack-sm">
            {([
              ['globalSearch', '全局搜索主机与工具', '随时唤起全局搜索弹窗'],
              ['newConnection', '新建连接', '打开 SSH / Telnet / 串口 / 蓝牙新建连接弹窗'],
              ['focusMode', '专注终端模式', '一键收起/恢复侧边栏与右侧看板'],
              ['toggleSidebar', '展开/收起左侧主机树', '快速腾出终端横向空间'],
              ['toggleInspector', '展开/收起右侧设备看板', '实时查看或隐藏当前会话监控面板'],
              ['splitScreen', '切换终端分屏布局', '单屏 / 左右分屏 / 上下分屏循环切换'],
            ] as Array<[ShortcutActionId, string, string]>).map(([id, label, desc]) => {
              const itemConflicts = shortcutConflicts.filter(c => c.actionId === id)
              const isRecordingKey = capturingShortcut === id
              return (
                <div key={id} className="list-row">
                  <div style={{ flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <b>{label}</b>
                      {itemConflicts.length > 0 && <Tag tone="red">冲突</Tag>}
                    </div>
                    <div className="dim" style={{ fontSize: 12 }}>{desc}</div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <kbd className="mono" style={{ padding: '4px 10px', borderRadius: 6, border: `1px solid ${itemConflicts.length ? 'var(--red)' : 'var(--line)'}`, background: 'var(--input)' }}>
                      {isRecordingKey ? '请按下组合键（Esc 取消）…' : formatShortcutDisplay(shortcutDraft[id])}
                    </kbd>
                    <button
                      type="button"
                      className={`btn btn-sm ${isRecordingKey ? 'btn-primary' : ''}`}
                      onClick={() => setCapturingShortcut(isRecordingKey ? null : id)}
                      onKeyDown={e => { if (isRecordingKey) handleShortcutKeyCapture(id, e) }}
                    >
                      {isRecordingKey ? '等待按键…' : '修改'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* M13: Connection & Keepalive Heartbeat */}
      {subTab === 'connection' && (
        <div className="card stack">
          <b>连接超时与 SSH 心跳保活（M13）</b>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">建连超时（秒）</label>
              <input
                className="input-control mono"
                type="number"
                min={5}
                max={120}
                value={preferences.connectTimeoutSec}
                onChange={e => onChangePreferences({ connectTimeoutSec: Math.max(5, Math.min(120, Number(e.target.value) || 15)) })}
              />
            </div>
            <div className="field">
              <label className="field-label">SSH 心跳保活间隔（秒）</label>
              <input
                className="input-control mono"
                type="number"
                min={10}
                max={300}
                value={preferences.heartbeatIntervalSec}
                onChange={e => onChangePreferences({ heartbeatIntervalSec: Math.max(10, Math.min(300, Number(e.target.value) || 30)) })}
              />
            </div>
            <div className="field">
              <label className="field-label">连续心跳丢失判定断线次数</label>
              <input
                className="input-control mono"
                type="number"
                min={1}
                max={10}
                value={preferences.heartbeatMaxMisses}
                onChange={e => onChangePreferences({ heartbeatMaxMisses: Math.max(1, Math.min(10, Number(e.target.value) || 3)) })}
              />
            </div>
            <div className="field">
              <label className="field-label">断线自动重连次数上限（含 RDP，0 表示仅手动重连）</label>
              <input
                className="input-control mono"
                type="number"
                min={0}
                max={5}
                value={preferences.autoReconnectMaxRetries}
                onChange={e => onChangePreferences({ autoReconnectMaxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })}
              />
            </div>
          </div>
          <Notice tone="blue">重连不会重放命令或键鼠操作。RDP 仅在已连接的桌面意外断网时自动重试，证书指纹变化或认证失败时停止。</Notice>
        </div>
      )}

      {/* M15: Command History & Terminal Recording */}
      {subTab === 'history' && (
        <div className="card stack">
          <b>命令历史与终端录制策略（M15 / R05 / R06 / R36）</b>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={preferences.saveSessionHistory}
              onChange={e => onChangePreferences({ saveSessionHistory: e.target.checked })}
            />
            允许本机记录终端按回车提交的常规命令历史（自动忽略包含 password / secret / token 的行）
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={preferences.enableHistoryCompletion}
              onChange={e => onChangePreferences({ enableHistoryCompletion: e.target.checked })}
            />
            在命令补全候选栏中包含本机已保存的命令历史（仅用户主动确认时填入，不自动执行）
          </label>
          <Notice tone="amber">
            终端录制默认关闭，仅在用户于会话工具栏手动点击「录制」时采集输出帧，且仅支持本机只读回放与 asciinema v2 / RTF 导出。
          </Notice>
        </div>
      )}

      {subTab === 'security' && (
        <div className="stack">
          <div className="card pair-list">
            <div className="pair-row">
              <span>底层 SSH 传输引擎</span>
              <span className="mono">
                {appInfo?.openssh.available ? appInfo.openssh.version || appInfo.openssh.path : appInfo?.openssh.error || '未检测'}
              </span>
            </div>
            <div className="pair-row">
              <span>已记住凭据加密存储</span>
              <div className="row" style={{ gap: 8 }}>
                <Tag tone="green">{vaultInfo ? `${vaultInfo.backend}（已存 ${vaultInfo.count} 条）` : 'AES-256-GCM / 系统安全存储'}</Tag>
                {onClearSavedSecrets && (vaultInfo?.count ?? 0) > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      await onClearSavedSecrets()
                      const next = await bridge.secretStatus().catch(() => ({ backend: vaultInfo?.backend || '', count: 0 }))
                      setVaultInfo({ backend: next.backend, count: next.count })
                    }}
                  >
                    <Trash2 size={12} /> 清空全部已保存密码
                  </button>
                )}
              </div>
            </div>
            <div className="pair-row">
              <span>首次连接指纹核验</span>
              <Tag tone="green">强制核对 SHA-256</Tag>
            </div>
            <div className="pair-row">
              <span>主机指纹变更保护</span>
              <Tag tone="green">立即阻断认证并提示复核</Tag>
            </div>
          </div>
          <div className="card stack">
            <b>安全确认开关</b>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.confirmProdDeploy} onChange={e => onChangePreferences({ confirmProdDeploy: e.target.checked })} />
              生产环境部署与回滚前强制二次确认
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.confirmTelnetPlaintext} onChange={e => onChangePreferences({ confirmTelnetPlaintext: e.target.checked })} />
              连接 Telnet 前展示明文传输警示
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.confirmRemoteDelete} onChange={e => onChangePreferences({ confirmRemoteDelete: e.target.checked })} />
              删除远端 SFTP 文件前展示完整路径确认
            </label>
          </div>
          <Notice tone="blue">
            <ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            导出的发布日志、诊断记录与配置文件均自动排除密码、私钥与口令字段。
          </Notice>
        </div>
      )}

      {subTab === 'known_hosts' && (
        <div className="stack">
          <div className="between">
            <input
              className="input-control"
              style={{ maxWidth: 360 }}
              value={khFilter}
              onChange={e => setKhFilter(e.target.value)}
              placeholder="按主机地址或指纹搜索已知主机"
            />
            <button type="button" className="btn btn-sm" onClick={refreshKnownHosts}>刷新列表</button>
          </div>
          {khLoading ? (
            <div className="dim">正在读取本机信任记录…</div>
          ) : visibleKnownHosts.length === 0 ? (
            <Notice tone="blue">本机尚无已信任的 SSH 主机指纹记录。</Notice>
          ) : (
            <div className="stack">
              {visibleKnownHosts.map(item => (
                <div className="card stack" key={item.id}>
                  <div className="between">
                    <div className="row">
                      <Fingerprint size={16} className="green" />
                      <b className="mono">{item.host}</b>
                      <Tag tone="blue">{item.keyType}</Tag>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <CopyButton text={item.fingerprint} />
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => removeHost(item.id)}>
                        <Trash2 size={13} /> 移除信任
                      </button>
                    </div>
                  </div>
                  <div className="mono dim" style={{ fontSize: 12, wordBreak: 'break-all' }}>{item.fingerprint}</div>
                </div>
              ))}
            </div>
          )}
          <Notice tone="amber">移除信任记录不会删除已保存的主机连接资料；下次连接该主机时需重新核对 SHA-256 指纹。</Notice>
        </div>
      )}

      {subTab === 'monitor' && (
        <div className="card stack">
          <div className="grid-2">
            <div className="field">
              <label className="field-label">活跃会话监测采样间隔（秒）</label>
              <select
                className="select-control"
                value={preferences.monitorIntervalSec}
                onChange={e => onChangePreferences({ monitorIntervalSec: Number(e.target.value) || 5 })}
              >
                <option value={3}>3 秒</option>
                <option value={5}>5 秒（推荐）</option>
                <option value={10}>10 秒</option>
                <option value={30}>30 秒</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">SFTP 同名文件冲突策略</label>
              <select
                className="select-control"
                value={preferences.transferConflictPolicy}
                onChange={e => onChangePreferences({ transferConflictPolicy: e.target.value as AppPreferences['transferConflictPolicy'] })}
              >
                <option value="ask">每次询问（推荐，阻止静默覆盖）</option>
                <option value="rename">自动保留两者（另存为）</option>
              </select>
            </div>
          </div>
          <label className="checkbox-label">
            <input type="checkbox" checked={preferences.showInspectorByDefault} onChange={e => onChangePreferences({ showInspectorByDefault: e.target.checked })} />
            常规宽屏桌面窗口默认展开右侧精简设备看板
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={preferences.stopMonitorOnDisconnect} onChange={e => onChangePreferences({ stopMonitorOnDisconnect: e.target.checked })} />
            会话断开后自动停止采样并保留最后有效采样时间
          </label>
        </div>
      )}

      {subTab === 'privacy' && (
        <div className="stack">
          <div className="card stack">
            <b><EyeOff size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />隐私与脱敏</b>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.sanitizeExports} onChange={e => onChangePreferences({ sanitizeExports: e.target.checked })} />
              导出发布日志与诊断记录时自动脱敏敏感凭据字段
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.maskNotificationDetails} onChange={e => onChangePreferences({ maskNotificationDetails: e.target.checked })} />
              通知摘要隐藏主机敏感路径
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={preferences.recordRecentUsage} onChange={e => onChangePreferences({ recordRecentUsage: e.target.checked })} />
              记录最近使用的主机列表
            </label>
          </div>
          <div className="card stack">
            <b>清理本机历史记录（不影响项目、主机配置、软件包、信任记录与发布记录）</b>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <label className="checkbox-label"><input type="checkbox" checked={clearDiag} onChange={e => setClearDiag(e.target.checked)} /> 网络诊断历史</label>
              <label className="checkbox-label"><input type="checkbox" checked={clearService} onChange={e => setClearService(e.target.checked)} /> 服务排查历史</label>
              <label className="checkbox-label"><input type="checkbox" checked={clearRecent} onChange={e => setClearRecent(e.target.checked)} /> 最近使用时间</label>
              <label className="checkbox-label"><input type="checkbox" checked={clearCmdHist} onChange={e => setClearCmdHist(e.target.checked)} /> 终端命令历史</label>
              <label className="checkbox-label"><input type="checkbox" checked={clearRecs} onChange={e => setClearRecs(e.target.checked)} /> 本机终端录制</label>
            </div>
            <div>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onClearLocalData({ diagHistory: clearDiag, recentUsage: clearRecent, serviceHistory: clearService, commandHistory: clearCmdHist, recordings: clearRecs })
                  onAddNotification('blue', '已清理所选本地记录', '项目、主机与发布日志已完整保留。')
                }}
              >
                <Trash2 size={14} /> 清理所选记录
              </button>
            </div>
          </div>
          <div className="dim" style={{ fontSize: 12 }}>本地数据存储路径：<span className="mono">{appInfo?.dataDir || DEFAULT_PREFERENCES.theme}</span></div>
        </div>
      )}
    </div>
  )
}
