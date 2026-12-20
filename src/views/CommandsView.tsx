import React, { useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  CodeXml,
  CornerDownLeft,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Square,
  Star,
  Trash2,
} from 'lucide-react'
import { notes, type Note } from '../core/notes.ts'
import {
  expandCommandTemplate,
  extractTemplateParams,
  formatTimestamp,
  redactLogText,
  uid,
} from '../core/store.ts'
import type { CommandRunResult, CustomCommand, HostProfile, SessionTab } from '../core/types.ts'
import { CopyButton, Modal, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

const NOTE_CATEGORIES = ['全部', '系统', '进程', '存储', '网络', '日志', '容器']

interface Props {
  initialMode?: 'notes' | 'custom'
  favoriteNoteIds: string[]
  customCommands: CustomCommand[]
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  activeSessionTabId: string | null
  demoMode: boolean
  onToggleFavoriteNote: (id: string) => void
  onSaveCustomCommand: (cmd: CustomCommand) => void
  onDeleteCustomCommand: (id: string) => void
  onInsertToTerminal: (commandText: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function CommandsView({
  initialMode = 'notes',
  favoriteNoteIds,
  customCommands,
  sessionTabs,
  profiles,
  activeSessionTabId,
  demoMode,
  onToggleFavoriteNote,
  onSaveCustomCommand,
  onDeleteCustomCommand,
  onInsertToTerminal,
  onAddNotification,
}: Props) {
  const [mode, setMode] = useState<'notes' | 'custom'>(initialMode)
  const [noteCat, setNoteCat] = useState('全部')
  const [onlyFav, setOnlyFav] = useState(false)
  const [noteQuery, setNoteQuery] = useState('')
  const [selectedNote, setSelectedNote] = useState<Note | null>(null)

  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [targetTabId, setTargetTabId] = useState<string>(
    sshSessions.find(s => s.tabId === activeSessionTabId)?.tabId || sshSessions[0]?.tabId || '',
  )
  const targetSession = sshSessions.find(s => s.tabId === targetTabId) || sshSessions[0] || null
  const targetProfile = profiles.find(p => p.id === targetSession?.profileId)

  const [editCmd, setEditCmd] = useState<CustomCommand | null>(null)
  const [runModal, setRunModal] = useState<{
    cmd: CustomCommand
    paramValues: Record<string, string>
    confirmHostInput: string
    confirmChecked: boolean
  } | null>(null)
  const [runResult, setRunResult] = useState<CommandRunResult | null>(null)
  const stopWaitRef = useRef<(() => void) | null>(null)

  const favSet = useMemo(() => new Set(favoriteNoteIds), [favoriteNoteIds])

  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase()
    return notes.filter(n => {
      if (onlyFav && !favSet.has(n.id)) return false
      if (noteCat !== '全部' && n.category !== noteCat) return false
      if (!q) return true
      return (
        n.title.toLowerCase().includes(q)
        || n.description.toLowerCase().includes(q)
        || n.command.toLowerCase().includes(q)
        || n.category.toLowerCase().includes(q)
      )
    })
  }, [noteCat, onlyFav, noteQuery, favSet])

  function openRunModal(cmd: CustomCommand) {
    const values: Record<string, string> = {}
    for (const p of cmd.params) values[p.name] = p.defaultValue
    setRunModal({ cmd, paramValues: values, confirmHostInput: '', confirmChecked: false })
  }

  async function executeCustomCommand() {
    if (!runModal || !targetSession?.runtimeId) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止执行', '请退出演示模式并连接真实服务器执行指令。')
      return
    }
    const { cmd, paramValues } = runModal
    const expanded = expandCommandTemplate(cmd.template, paramValues).trim()
    if (!expanded) return
    if (cmd.highRisk) {
      const expectedName = targetProfile?.name || targetSession.title
      if (runModal.confirmHostInput.trim() !== expectedName || !runModal.confirmChecked) return
    }

    setRunModal(null)
    const runId = uid('run')
    const startedAt = formatTimestamp()
    const hostName = targetProfile?.name || targetSession.title
    const hostAddr = targetProfile?.host || ''

    setRunResult({
      id: runId,
      commandName: cmd.name,
      expandedCommand: expanded,
      hostName,
      hostAddr,
      startedAt,
      durationMs: null,
      exitCode: null,
      status: 'running',
      stdout: '',
      stderr: '',
      note: `正在向 ${hostName} 执行（超时 ${cmd.timeoutSec} 秒）…`,
    })

    let stoppedWaiting = false
    const waitStopPromise = new Promise<'stopped'>(resolve => {
      stopWaitRef.current = () => {
        stoppedWaiting = true
        resolve('stopped')
      }
    })

    try {
      const outcome = await Promise.race([
        bridge.exec(targetSession.runtimeId, expanded, Math.max(2, cmd.timeoutSec) * 1000).then(r => ({ kind: 'done' as const, r })),
        waitStopPromise.then(() => ({ kind: 'stopped' as const })),
      ])
      stopWaitRef.current = null

      if (outcome.kind === 'stopped' || stoppedWaiting) {
        setRunResult(prev =>
          prev && prev.id === runId
            ? {
                ...prev,
                status: 'unknown',
                note: '已手动停止等待。远端命令可能仍在运行，请前往终端核实实际状态。',
              }
            : prev,
        )
        return
      }

      const res = outcome.r
      setRunResult({
        id: runId,
        commandName: cmd.name,
        expandedCommand: expanded,
        hostName,
        hostAddr,
        startedAt,
        durationMs: res.durationMs ?? null,
        exitCode: res.code,
        status: res.code === 0 ? 'success' : 'failed',
        stdout: redactLogText(res.stdout),
        stderr: redactLogText(res.stderr),
        note: res.code === 0 ? '执行完成' : `命令返回非零退出码 ${res.code}`,
      })
    } catch (err) {
      stopWaitRef.current = null
      if (stoppedWaiting) return
      const msg = err instanceof Error ? err.message : String(err)
      const isTimeout = /超时|timeout/i.test(msg)
      setRunResult({
        id: runId,
        commandName: cmd.name,
        expandedCommand: expanded,
        hostName,
        hostAddr,
        startedAt,
        durationMs: null,
        exitCode: null,
        status: isTimeout ? 'timeout' : 'failed',
        stdout: '',
        stderr: redactLogText(msg),
        note: isTimeout ? '等待超时，远端任务可能仍在运行，退出码未知。' : msg,
      })
    }
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">{mode === 'notes' ? '命令笔记' : '自定义指令'}</h1>
          <div className="page-hint">
            {mode === 'notes'
              ? `${notes.length} 条离线内置运维命令 · 点选「填入终端」仅填充输入区，由用户确认后按回车发送`
              : `已保存 ${customCommands.length} 条私有指令 · 执行前展示实际主机与展开后的完整命令`}
          </div>
        </div>
        <div className="row">
          <button type="button" className={`btn ${mode === 'notes' ? 'btn-primary' : ''}`} onClick={() => setMode('notes')}>
            <BookOpen size={14} /> 命令笔记 ({notes.length})
          </button>
          <button type="button" className={`btn ${mode === 'custom' ? 'btn-primary' : ''}`} onClick={() => setMode('custom')}>
            <CodeXml size={14} /> 自定义指令 ({customCommands.length})
          </button>
          {mode === 'custom' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                setEditCmd({
                  id: uid('cmd'),
                  name: '',
                  category: '系统管理',
                  description: '',
                  template: '',
                  params: [],
                  timeoutSec: 30,
                  highRisk: false,
                  confirmBeforeRun: true,
                  favorite: false,
                })
              }
            >
              <Plus size={14} /> 新建指令
            </button>
          )}
        </div>
      </div>

      {/* F03: Command Notes */}
      {mode === 'notes' && (
        <div className="stack">
          <div className="subtabs">
            {NOTE_CATEGORIES.map(cat => (
              <button
                key={cat}
                type="button"
                className={`subtab-btn ${noteCat === cat ? 'active' : ''}`}
                onClick={() => setNoteCat(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="between">
            <div className="search-box" style={{ flex: 1, maxWidth: 420 }}>
              <Search size={15} />
              <input value={noteQuery} onChange={e => setNoteQuery(e.target.value)} placeholder="离线搜索用途、指令或参数（如 ss、journalctl、inode）" />
            </div>
            <button type="button" className={`btn btn-sm ${onlyFav ? 'btn-primary' : ''}`} onClick={() => setOnlyFav(v => !v)}>
              <Star size={14} /> 仅看收藏 ({favoriteNoteIds.length})
            </button>
          </div>

          {filteredNotes.length === 0 ? (
            <Notice tone="blue">未找到匹配的命令笔记，请调整关键词或取消收藏筛选。</Notice>
          ) : (
            <div className="grid-2">
              {filteredNotes.map(n => {
                const isFav = favSet.has(n.id)
                return (
                  <div className="card stack" key={n.id} style={{ gap: 10 }}>
                    <div className="between">
                      <button
                        type="button"
                        style={{ fontWeight: 600, fontSize: 14.5, textAlign: 'left' }}
                        onClick={() => setSelectedNote(n)}
                      >
                        {n.title}
                      </button>
                      <button
                        type="button"
                        aria-label={isFav ? '取消收藏' : '收藏笔记'}
                        onClick={() => onToggleFavoriteNote(n.id)}
                      >
                        <Star size={16} className={isFav ? 'amber' : 'gray'} fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                    <div className="dim" style={{ fontSize: 12.5 }}>{n.description}</div>
                    <div className="code-box">
                      <pre style={{ padding: '9px 12px' }}>{n.command}</pre>
                    </div>
                    <div className="between">
                      <Tag tone="blue">{n.category}</Tag>
                      <div className="row" style={{ gap: 6 }}>
                        <CopyButton text={n.command} />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onInsertToTerminal(n.command)}
                        >
                          <CornerDownLeft size={13} /> 填入终端
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* F04: Custom Commands */}
      {mode === 'custom' && (
        <div className="stack">
          <div className="card between">
            <div className="row">
              <b>执行目标主机</b>
              {targetSession ? (
                <Tag tone="green">{targetSession.title} ({targetProfile?.username}@{targetProfile?.host})</Tag>
              ) : (
                <Tag tone="gray">未连接 SSH 会话</Tag>
              )}
            </div>
            {sshSessions.length > 0 && (
              <select
                className="select-control"
                style={{ width: 'auto', minHeight: 32 }}
                value={targetSession?.tabId || ''}
                onChange={e => setTargetTabId(e.target.value)}
              >
                {sshSessions.map(s => (
                  <option key={s.tabId} value={s.tabId}>{s.title}</option>
                ))}
              </select>
            )}
          </div>

          <div className="card stack">
            <b>已保存指令（{customCommands.length}）</b>
            {customCommands.map(cmd => (
              <div className="list-row" key={cmd.id}>
                <div className="list-icon"><CodeXml size={17} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <b>{cmd.name}</b>
                    <Tag tone="gray">{cmd.category}</Tag>
                    {cmd.highRisk && <Tag tone="amber">高风险 · 需二次确认</Tag>}
                    {cmd.params.length > 0 && <Tag tone="blue">{cmd.params.length} 个参数</Tag>}
                  </div>
                  <div className="mono dim" style={{ fontSize: 12, marginTop: 2 }}>{cmd.template}</div>
                  {cmd.description && <div className="dim" style={{ fontSize: 12 }}>{cmd.description}</div>}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onInsertToTerminal(expandCommandTemplate(cmd.template, Object.fromEntries(cmd.params.map(p => [p.name, p.defaultValue]))))}
                  >
                    <CornerDownLeft size={13} /> 填入
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setEditCmd(cmd)}>
                    <Pencil size={13} /> 编辑
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${cmd.highRisk ? 'btn-danger' : 'btn-primary'}`}
                    disabled={!targetSession}
                    onClick={() => openRunModal(cmd)}
                  >
                    <Play size={13} /> {cmd.highRisk ? '核对执行' : '执行'}
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteCustomCommand(cmd.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Live / Latest Execution Result (UI-E07, E09, E11, E12) */}
          {runResult && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <b>执行结果 · {runResult.commandName}</b>
                  {runResult.status === 'running' && <Tag tone="blue">执行中</Tag>}
                  {runResult.status === 'success' && <Tag tone="green">成功 · Exit 0</Tag>}
                  {runResult.status === 'failed' && <Tag tone="red">失败 · Exit {runResult.exitCode ?? '—'}</Tag>}
                  {runResult.status === 'timeout' && <Tag tone="amber">等待超时 · 结果未知</Tag>}
                  {runResult.status === 'unknown' && <Tag tone="amber">已停止等待 · 结果未知</Tag>}
                </div>
                <div className="row" style={{ gap: 8 }}>
                  {runResult.status === 'running' && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => stopWaitRef.current?.()}>
                      <Square size={13} /> 停止等待
                    </button>
                  )}
                  <CopyButton text={runResult.stdout || runResult.stderr || runResult.expandedCommand} label="复制输出" />
                </div>
              </div>
              <div className="row dim" style={{ fontSize: 12.5 }}>
                <span>目标主机：{runResult.hostName} ({runResult.hostAddr})</span>
                <span>发起时间：{runResult.startedAt}</span>
                <span>耗时：{runResult.durationMs !== null ? `${runResult.durationMs} ms` : '—'}</span>
              </div>
              {(runResult.status === 'timeout' || runResult.status === 'unknown') && (
                <Notice tone="amber">{runResult.note}</Notice>
              )}
              <div className="code-box">
                <div className="code-box-head"><span>实际执行命令</span></div>
                <pre>{runResult.expandedCommand}</pre>
              </div>
              {runResult.stdout && (
                <div className="code-box">
                  <div className="code-box-head"><span>标准输出 (stdout)</span></div>
                  <pre>{runResult.stdout}</pre>
                </div>
              )}
              {runResult.stderr && (
                <div className="code-box">
                  <div className="code-box-head"><span className="red">标准错误 (stderr)</span></div>
                  <pre>{runResult.stderr}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Note Detail Modal (UI-E02) */}
      {selectedNote && (
        <Modal
          title={selectedNote.title}
          subtitle={`命令笔记 / ${selectedNote.category}`}
          onClose={() => setSelectedNote(null)}
          footer={
            <>
              <CopyButton text={selectedNote.command} />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onInsertToTerminal(selectedNote.command)
                  setSelectedNote(null)
                }}
              >
                <CornerDownLeft size={14} /> 填入当前终端
              </button>
            </>
          }
        >
          <div>{selectedNote.description}</div>
          <div className="code-box"><pre>{selectedNote.command}</pre></div>
          <Notice tone="blue">点击「填入当前终端」仅把文本填入终端输入行，不会自动发送回车执行。</Notice>
        </Modal>
      )}

      {/* Create / Edit Custom Command Modal (UI-E05, E10) */}
      {editCmd && (
        <CustomCommandEditModal
          cmd={editCmd}
          onClose={() => setEditCmd(null)}
          onSave={saved => {
            onSaveCustomCommand(saved)
            setEditCmd(null)
          }}
        />
      )}

      {/* Run / High-Risk Confirm Modal (UI-E06, E08) */}
      {runModal && targetSession && (
        <Modal
          title={runModal.cmd.highRisk ? `确认高风险操作 · ${runModal.cmd.name}` : `执行指令 · ${runModal.cmd.name}`}
          subtitle={`目标主机：${targetProfile?.name || targetSession.title} (${targetProfile?.username}@${targetProfile?.host})`}
          onClose={() => setRunModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRunModal(null)}>取消</button>
              <button
                type="button"
                className={`btn ${runModal.cmd.highRisk ? 'btn-danger' : 'btn-primary'}`}
                disabled={
                  runModal.cmd.highRisk
                  && (runModal.confirmHostInput.trim() !== (targetProfile?.name || targetSession.title) || !runModal.confirmChecked)
                }
                onClick={executeCustomCommand}
              >
                <Play size={14} /> {runModal.cmd.highRisk ? '确认执行高风险指令' : '立即执行'}
              </button>
            </>
          }
        >
          {runModal.cmd.highRisk && (
            <Notice tone="red">
              <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              此指令已标记为高风险操作，可能造成业务中断。请核对目标主机和展开后的完整命令。
            </Notice>
          )}
          {runModal.cmd.params.length > 0 && (
            <div className="grid-2">
              {runModal.cmd.params.map(p => (
                <div className="field" key={p.name}>
                  <label className="field-label">{p.name}{p.description ? `（${p.description}）` : ''}</label>
                  <input
                    className="input-control mono"
                    value={runModal.paramValues[p.name] ?? ''}
                    onChange={e =>
                      setRunModal(prev =>
                        prev ? { ...prev, paramValues: { ...prev.paramValues, [p.name]: e.target.value } } : null,
                      )
                    }
                  />
                </div>
              ))}
            </div>
          )}
          <div className="code-box">
            <div className="code-box-head"><span>即将发送的实际命令（超时 {runModal.cmd.timeoutSec} 秒）</span></div>
            <pre>{expandCommandTemplate(runModal.cmd.template, runModal.paramValues)}</pre>
          </div>
          {runModal.cmd.highRisk && (
            <div className="stack">
              <div className="field">
                <label className="field-label">
                  请输入目标主机名 <b className="mono">{targetProfile?.name || targetSession.title}</b> 以确认
                </label>
                <input
                  className="input-control mono"
                  value={runModal.confirmHostInput}
                  onChange={e => setRunModal(prev => (prev ? { ...prev, confirmHostInput: e.target.value } : null))}
                  placeholder={targetProfile?.name || targetSession.title}
                />
              </div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={runModal.confirmChecked}
                  onChange={e => setRunModal(prev => (prev ? { ...prev, confirmChecked: e.target.checked } : null))}
                />
                我已核对目标主机与命令影响范围，确认执行。
              </label>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

function CustomCommandEditModal({
  cmd,
  onClose,
  onSave,
}: {
  cmd: CustomCommand
  onClose: () => void
  onSave: (c: CustomCommand) => void
}) {
  const [name, setName] = useState(cmd.name)
  const [category, setCategory] = useState(cmd.category)
  const [description, setDescription] = useState(cmd.description)
  const [template, setTemplate] = useState(cmd.template)
  const [timeoutSec, setTimeoutSec] = useState(String(cmd.timeoutSec))
  const [highRisk, setHighRisk] = useState(cmd.highRisk)
  const [defaults, setDefaults] = useState<Record<string, string>>(
    Object.fromEntries(cmd.params.map(p => [p.name, p.defaultValue])),
  )

  const paramNames = useMemo(() => extractTemplateParams(template), [template])

  function submit() {
    if (!name.trim() || !template.trim()) return
    onSave({
      ...cmd,
      name: name.trim(),
      category: category.trim() || '自定义',
      description: description.trim(),
      template: template.trim(),
      timeoutSec: Math.max(2, Math.min(300, Number(timeoutSec) || 30)),
      highRisk,
      confirmBeforeRun: highRisk || cmd.confirmBeforeRun,
      params: paramNames.map(p => ({
        name: p,
        defaultValue: defaults[p] ?? '',
        description: '',
      })),
    })
  }

  return (
    <Modal
      title={cmd.name ? `编辑指令 · ${cmd.name}` : '新建自定义指令'}
      subtitle="使用 {{参数名}} 声明运行时参数占位符"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" disabled={!name.trim() || !template.trim()} onClick={submit}>
            <Save size={14} /> 保存指令
          </button>
        </>
      }
    >
      <div className="grid-2">
        <div className="field">
          <label className="field-label">指令名称</label>
          <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 查看服务日志" />
        </div>
        <div className="field">
          <label className="field-label">分类</label>
          <input className="input-control" value={category} onChange={e => setCategory(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label className="field-label">说明</label>
        <input className="input-control" value={description} onChange={e => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label className="field-label">Shell 命令模板（如 journalctl -u {'{{服务}}'} -n {'{{行数}}'} --no-pager）</label>
        <textarea className="textarea-control" value={template} onChange={e => setTemplate(e.target.value)} />
      </div>
      {paramNames.length > 0 && (
        <div className="card stack">
          <b>检测到的参数默认值</b>
          <div className="grid-2">
            {paramNames.map(p => (
              <div className="field" key={p}>
                <label className="field-label">{p}</label>
                <input
                  className="input-control mono"
                  value={defaults[p] ?? ''}
                  onChange={e => setDefaults(prev => ({ ...prev, [p]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="grid-2">
        <div className="field">
          <label className="field-label">默认超时（秒）</label>
          <input className="input-control mono" type="number" value={timeoutSec} onChange={e => setTimeoutSec(e.target.value)} />
        </div>
        <div className="field" style={{ justifyContent: 'flex-end' }}>
          <label className="checkbox-label">
            <input type="checkbox" checked={highRisk} onChange={e => setHighRisk(e.target.checked)} />
            标记为高风险操作（执行前须输入主机名二次确认）
          </label>
        </div>
      </div>
    </Modal>
  )
}
