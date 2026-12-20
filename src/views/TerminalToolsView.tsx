import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  CircleStop,
  Download,
  FileText,
  Film,
  Gauge,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  SquareTerminal,
  Stethoscope,
  Trash2,
  Upload,
  Workflow,
  XCircle,
} from 'lucide-react'
import {
  classifyLogLine,
  exportRecordingToRtf,
  parseAsciicastV2,
  serializeAsciicastV2,
} from '../core/advancedOps.ts'
import { OutputBatcher } from '../core/batcher.ts'
import { formatBytes, formatTimestamp, uid } from '../core/store.ts'
import type {
  HostGroup,
  HostProfile,
  SessionTab,
  TerminalMacro,
  TerminalMacroStep,
  TerminalRecording,
} from '../core/types.ts'
import { CopyButton, EmptyState, Modal, Notice, ProgressBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

// ============================================================================
// R04: Semantic Log Renderer (pure visual styling; copied text stays plain)
// ============================================================================

export function SemanticLogPre({ text, enabled = true }: { text: string; enabled?: boolean }) {
  if (!text) return <pre className="mono dim">无输出</pre>
  if (!enabled) return <pre>{text}</pre>
  const lines = text.replaceAll('\r', '').split('\n')
  return (
    <pre className="semantic-log-pre">
      {lines.map((line, i) => {
        const cls = classifyLogLine(line)
        return (
          <span key={i} className={`log-line log-${cls}`}>
            {line}
            {i < lines.length - 1 ? '\n' : ''}
          </span>
        )
      })}
    </pre>
  )
}

// ============================================================================
// R03: Synchronized Multi-Host Execution Modal (UI-B04 / UI-B17)
// ============================================================================

interface SyncRunHostResult {
  tabId: string
  hostName: string
  hostAddr: string
  status: 'running' | 'ok' | 'failed'
  exitCode: number | null
  durationMs: number
  stdout: string
  stderr: string
}

export function SyncExecModal({
  sessionTabs,
  profiles,
  groups,
  demoMode,
  onClose,
  onOpenServiceCheck,
  onAddNotification,
}: {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  groups: HostGroup[]
  demoMode: boolean
  onClose: () => void
  onOpenServiceCheck: (hostName: string, serviceName: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [selectedIds, setSelectedIds] = useState<string[]>(() => sshSessions.map(s => s.tabId))
  const [command, setCommand] = useState('uptime && df -h /')
  const [confirmed, setConfirmed] = useState(false)
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<SyncRunHostResult[]>([])
  const [highlightOn, setHighlightOn] = useState(true)

  const selectedSessions = sshSessions.filter(s => selectedIds.includes(s.tabId))
  const hasProd = selectedSessions.some(s => {
    const p = profiles.find(x => x.id === s.profileId)
    const g = groups.find(x => x.id === p?.groupId)
    return g?.envKind === 'prod'
  })

  function toggleHost(tabId: string) {
    setSelectedIds(prev => (prev.includes(tabId) ? prev.filter(x => x !== tabId) : [...prev, tabId]))
  }

  async function runSync() {
    if (!selectedSessions.length || !command.trim()) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止执行', '同步执行仅支持真实已连接的 SSH 主机。')
      return
    }
    setRunning(true)
    const init: SyncRunHostResult[] = selectedSessions.map(s => {
      const p = profiles.find(x => x.id === s.profileId)
      return {
        tabId: s.tabId,
        hostName: p?.name || s.title,
        hostAddr: p?.host || '',
        status: 'running',
        exitCode: null,
        durationMs: 0,
        stdout: '',
        stderr: '',
      }
    })
    setResults(init)

    await Promise.all(
      selectedSessions.map(async sess => {
        if (!sess.runtimeId) return
        const start = Date.now()
        try {
          const res = await bridge.exec(sess.runtimeId, command.trim(), 30_000)
          const ok = res.code === 0
          setResults(prev =>
            prev.map(r =>
              r.tabId === sess.tabId
                ? {
                    ...r,
                    status: ok ? 'ok' : 'failed',
                    exitCode: res.code,
                    durationMs: res.durationMs ?? Date.now() - start,
                    stdout: res.stdout,
                    stderr: res.stderr,
                  }
                : r,
            ),
          )
        } catch (err) {
          setResults(prev =>
            prev.map(r =>
              r.tabId === sess.tabId
                ? {
                    ...r,
                    status: 'failed',
                    exitCode: -1,
                    durationMs: Date.now() - start,
                    stderr: err instanceof Error ? err.message : String(err),
                  }
                : r,
            ),
          )
        }
      }),
    )
    setRunning(false)
    onAddNotification('blue', '多机同步执行已完成', `共向 ${selectedSessions.length} 台主机下发命令。`)
  }

  return (
    <Modal
      title="多机同步执行（默认关闭，需逐次确认）"
      subtitle="R03：显式勾选已连接的 SSH 主机并并行执行只读/排查命令，单机失败不影响其他主机返回结果"
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>关闭</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={running || !selectedSessions.length || !command.trim() || !confirmed}
            onClick={runSync}
          >
            <Send size={14} /> {running ? '正在并行执行…' : `向 ${selectedSessions.length} 台主机执行`}
          </button>
        </>
      }
    >
      <div className="stack">
        {sshSessions.length === 0 ? (
          <Notice tone="amber">当前没有已连接的 SSH 会话，请先连接目标服务器。</Notice>
        ) : (
          <div className="stack-sm">
            <label className="field-label">目标主机（已勾选 {selectedSessions.length} / {sshSessions.length} 台）</label>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {sshSessions.map(s => {
                const p = profiles.find(x => x.id === s.profileId)
                const g = groups.find(x => x.id === p?.groupId)
                const checked = selectedIds.includes(s.tabId)
                return (
                  <label key={s.tabId} className="check-chip">
                    <input type="checkbox" checked={checked} onChange={() => toggleHost(s.tabId)} />
                    <span>{p?.name || s.title}</span>
                    {g?.envKind === 'prod' && <Tag tone="amber">生产</Tag>}
                  </label>
                )
              })}
            </div>
          </div>
        )}

        {hasProd && (
          <Notice tone="amber">
            <ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            目标中包含<b>生产环境主机</b>，请务必确认该命令为安全只读操作或已完成变更审批。
          </Notice>
        )}

        <div className="field">
          <label className="field-label">同步执行命令</label>
          <textarea
            className="textarea-control mono"
            rows={2}
            value={command}
            onChange={e => { setCommand(e.target.value); setConfirmed(false) }}
            placeholder="例如 systemctl is-active demo-app && df -h /"
          />
        </div>

        <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 13 }}>
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          <span>我已核对目标主机列表，确认向所选 {selectedSessions.length} 台主机执行上述命令</span>
        </label>

        {results.length > 0 && (
          <div className="stack-sm">
            <div className="between">
              <b>执行结果（{results.filter(r => r.status === 'ok').length} 成功 / {results.filter(r => r.status === 'failed').length} 失败）</b>
              <label className="row dim" style={{ gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={highlightOn} onChange={e => setHighlightOn(e.target.checked)} />
                语义高亮（R04）
              </label>
            </div>
            {results.map(r => {
              const combined = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join('\n')
              return (
                <div key={r.tabId} className="card stack-sm" style={{ padding: 12 }}>
                  <div className="between">
                    <div className="row" style={{ gap: 8 }}>
                      <b>{r.hostName}</b>
                      <span className="mono dim" style={{ fontSize: 12 }}>{r.hostAddr}</span>
                      {r.status === 'running' && <Tag tone="blue">执行中</Tag>}
                      {r.status === 'ok' && <Tag tone="green">退出码 0 · {r.durationMs} ms</Tag>}
                      {r.status === 'failed' && <Tag tone="red">退出码 {r.exitCode ?? '?'} · {r.durationMs} ms</Tag>}
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      {r.status === 'failed' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            onClose()
                            onOpenServiceCheck(r.hostName, 'demo-app')
                          }}
                        >
                          <Stethoscope size={13} /> 服务排查
                        </button>
                      )}
                      <CopyButton text={combined} />
                    </div>
                  </div>
                  <div className="code-box">
                    <SemanticLogPre text={combined || (r.status === 'running' ? '正在等待远端返回…' : '（无标准输出）')} enabled={highlightOn} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}

// ============================================================================
// R07: Terminal Macros View (UI-B07 / UI-B08)
// ============================================================================

interface MacroStepResult {
  stepId: string
  label: string
  command: string
  status: 'pending' | 'running' | 'ok' | 'failed' | 'skipped'
  exitCode: number | null
  durationMs: number
  output: string
}

export function MacrosView({
  macros,
  sessionTabs,
  profiles,
  demoMode,
  onSaveMacro,
  onDeleteMacro,
  onInsertToTerminal,
  onAddNotification,
}: {
  macros: TerminalMacro[]
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  demoMode: boolean
  onSaveMacro: (macro: TerminalMacro) => void
  onDeleteMacro: (id: string) => void
  onInsertToTerminal: (cmd: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [selectedMacroId, setSelectedMacroId] = useState(macros[0]?.id || '')
  const [selectedSessionId, setSelectedSessionId] = useState(sshSessions[0]?.tabId || '')
  const [editing, setEditing] = useState<TerminalMacro | null>(null)
  const [running, setRunning] = useState(false)
  const abortRef = useRef(false)
  const [stepResults, setStepResults] = useState<MacroStepResult[]>([])

  const activeMacro = macros.find(m => m.id === selectedMacroId) || macros[0] || null
  const activeSession = sshSessions.find(s => s.tabId === selectedSessionId) || sshSessions[0] || null

  function openNewMacro() {
    setEditing({
      id: uid('mac'),
      name: '',
      description: '',
      stopOnError: true,
      steps: [{ id: uid('st'), label: '步骤 1', command: '' }],
      createdAt: formatTimestamp(),
    })
  }

  function saveEditing() {
    if (!editing || !editing.name.trim()) return
    const validSteps = editing.steps.filter(s => s.command.trim())
    if (!validSteps.length) return
    const cleaned: TerminalMacro = { ...editing, name: editing.name.trim(), steps: validSteps }
    onSaveMacro(cleaned)
    setSelectedMacroId(cleaned.id)
    setEditing(null)
    onAddNotification('green', '终端宏已保存', cleaned.name)
  }

  async function runMacro() {
    if (!activeMacro || !activeSession?.runtimeId) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止执行', '请退出演示模式并连接真实 Linux 主机后再回放终端宏。')
      return
    }
    abortRef.current = false
    setRunning(true)
    const initial: MacroStepResult[] = activeMacro.steps.map(s => ({
      stepId: s.id,
      label: s.label,
      command: s.command,
      status: 'pending',
      exitCode: null,
      durationMs: 0,
      output: '',
    }))
    setStepResults(initial)

    let failed = false
    for (let i = 0; i < activeMacro.steps.length; i++) {
      const step = activeMacro.steps[i]
      if (abortRef.current || (failed && activeMacro.stopOnError)) {
        setStepResults(prev => prev.map((r, idx) => (idx >= i ? { ...r, status: 'skipped' } : r)))
        break
      }
      setStepResults(prev => prev.map(r => (r.stepId === step.id ? { ...r, status: 'running' } : r)))
      const t0 = Date.now()
      try {
        const res = await bridge.exec(activeSession.runtimeId, step.command, 30_000)
        const ok = res.code === 0
        if (!ok) failed = true
        const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n')
        setStepResults(prev =>
          prev.map(r =>
            r.stepId === step.id
              ? { ...r, status: ok ? 'ok' : 'failed', exitCode: res.code, durationMs: res.durationMs ?? Date.now() - t0, output: combined }
              : r,
          ),
        )
      } catch (err) {
        failed = true
        setStepResults(prev =>
          prev.map(r =>
            r.stepId === step.id
              ? { ...r, status: 'failed', exitCode: -1, durationMs: Date.now() - t0, output: err instanceof Error ? err.message : String(err) }
              : r,
          ),
        )
      }
    }
    setRunning(false)
    onAddNotification(failed ? 'amber' : 'green', `终端宏执行结束 · ${activeMacro.name}`, failed ? '部分步骤返回非 0 退出码' : '全部步骤执行成功')
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">终端宏（有序命令回放）</h1>
          <div className="page-hint">R07：将固定巡检或排查步骤保存为可审阅的有序宏，支持出错即停、随时中止与语义高亮输出</div>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNewMacro}>
          <Plus size={14} /> 新建宏
        </button>
      </div>

      <div className="split-panels">
        <div className="card stack-sm" style={{ flex: '0 0 280px' }}>
          <b>已保存宏（{macros.length}）</b>
          {macros.length === 0 ? (
            <EmptyState icon={<Workflow size={22} />} title="暂无终端宏" description="点击右上角创建常用多步巡检宏。" />
          ) : (
            macros.map(m => (
              <button
                key={m.id}
                type="button"
                className={`host-row ${activeMacro?.id === m.id ? 'selected' : ''}`}
                style={{ width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 10 }}
                onClick={() => { setSelectedMacroId(m.id); setStepResults([]) }}
              >
                <Workflow size={15} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{m.name}</div>
                  <div className="dim" style={{ fontSize: 12 }}>{m.steps.length} 步 · {m.stopOnError ? '出错即停' : '继续后续步骤'}</div>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="card stack" style={{ flex: 1 }}>
          {activeMacro ? (
            <>
              <div className="between">
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>{activeMacro.name}</h2>
                  <div className="dim" style={{ fontSize: 12.5 }}>{activeMacro.description || '按顺序逐条执行下列命令'}</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEditing(JSON.parse(JSON.stringify(activeMacro)))}>编辑</button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteMacro(activeMacro.id)}>
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>

              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <select
                  className="select-control"
                  style={{ maxWidth: 260 }}
                  value={activeSession?.tabId || ''}
                  onChange={e => setSelectedSessionId(e.target.value)}
                >
                  {sshSessions.length === 0 && <option value="">请先连接 SSH 主机</option>}
                  {sshSessions.map(s => {
                    const p = profiles.find(x => x.id === s.profileId)
                    return <option key={s.tabId} value={s.tabId}>{p?.name || s.title} ({p?.host || ''})</option>
                  })}
                </select>
                {!running ? (
                  <button type="button" className="btn btn-primary" disabled={!activeSession} onClick={runMacro}>
                    <Play size={14} /> 按序回放（{activeMacro.steps.length} 步）
                  </button>
                ) : (
                  <button type="button" className="btn btn-danger" onClick={() => { abortRef.current = true }}>
                    <CircleStop size={14} /> 中止后续步骤
                  </button>
                )}
                <Tag tone={activeMacro.stopOnError ? 'amber' : 'blue'}>
                  {activeMacro.stopOnError ? '出错后自动停止' : '单步失败仍继续'}
                </Tag>
              </div>

              <div className="stack-sm">
                {activeMacro.steps.map((step, idx) => {
                  const res = stepResults.find(r => r.stepId === step.id)
                  return (
                    <div key={step.id} className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                      <div className="between">
                        <div className="row" style={{ gap: 8 }}>
                          <span className="mono dim">#{idx + 1}</span>
                          <b>{step.label}</b>
                          {res?.status === 'running' && <Tag tone="blue">执行中</Tag>}
                          {res?.status === 'ok' && <Tag tone="green"><CheckCircle2 size={12} /> 退出码 0 · {res.durationMs} ms</Tag>}
                          {res?.status === 'failed' && <Tag tone="red"><XCircle size={12} /> 退出码 {res.exitCode} · {res.durationMs} ms</Tag>}
                          {res?.status === 'skipped' && <Tag tone="gray">已跳过</Tag>}
                        </div>
                        <button type="button" className="btn btn-sm" onClick={() => onInsertToTerminal(step.command)}>
                          <SquareTerminal size={13} /> 仅填入终端
                        </button>
                      </div>
                      <code className="mono" style={{ fontSize: 12.5, color: 'var(--blue)' }}>{step.command}</code>
                      {res?.output && (
                        <div className="code-box">
                          <div className="code-box-head"><span>步骤输出</span><CopyButton text={res.output} /></div>
                          <SemanticLogPre text={res.output} />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <EmptyState icon={<Workflow size={26} />} title="请选择或新建终端宏" description="宏可把固定排查命令组合成有序清单，并在执行前完整审阅。" />
          )}
        </div>
      </div>

      {editing && (
        <Modal
          title={macros.some(m => m.id === editing.id) ? '编辑终端宏' : '新建终端宏'}
          wide
          onClose={() => setEditing(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditing(null)}>取消</button>
              <button type="button" className="btn btn-primary" disabled={!editing.name.trim()} onClick={saveEditing}>保存宏</button>
            </>
          }
        >
          <div className="stack">
            <div className="grid-2">
              <div className="field">
                <label className="field-label">宏名称</label>
                <input className="input-control" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} placeholder="例如 发布后常规核查" />
              </div>
              <div className="field">
                <label className="field-label">说明</label>
                <input className="input-control" value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} placeholder="简述该宏的用途" />
              </div>
            </div>
            <label className="row" style={{ gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={editing.stopOnError} onChange={e => setEditing({ ...editing, stopOnError: e.target.checked })} />
              <span>任意步骤退出码非 0 时立即停止执行后续步骤（推荐）</span>
            </label>
            <div className="stack-sm">
              <div className="between">
                <label className="field-label">命令步骤</label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      steps: [...editing.steps, { id: uid('st'), label: `步骤 ${editing.steps.length + 1}`, command: '' }],
                    })
                  }
                >
                  <Plus size={13} /> 添加步骤
                </button>
              </div>
              {editing.steps.map((st: TerminalMacroStep, i: number) => (
                <div key={st.id} className="row" style={{ gap: 8 }}>
                  <input
                    className="input-control"
                    style={{ width: 140 }}
                    value={st.label}
                    onChange={e => setEditing({ ...editing, steps: editing.steps.map(x => (x.id === st.id ? { ...x, label: e.target.value } : x)) })}
                    placeholder={`步骤 ${i + 1}`}
                  />
                  <input
                    className="input-control mono"
                    style={{ flex: 1 }}
                    value={st.command}
                    onChange={e => setEditing({ ...editing, steps: editing.steps.map(x => (x.id === st.id ? { ...x, command: e.target.value } : x)) })}
                    placeholder="输入 Shell 命令"
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={editing.steps.length <= 1}
                    onClick={() => setEditing({ ...editing, steps: editing.steps.filter(x => x.id !== st.id) })}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ============================================================================
// R36: Terminal Recordings View (asciinema v2 Playback & RTF Export, UI-B09/B10)
// ============================================================================

function stripAnsiForPlainPreview(raw: string): string {
  return raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
}

export function RecordingsView({
  recordings,
  onAddRecording,
  onDeleteRecording,
  onAddNotification,
}: {
  recordings: TerminalRecording[]
  onAddRecording: (rec: TerminalRecording) => void
  onDeleteRecording: (id: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const [selectedId, setSelectedId] = useState(recordings[0]?.id || '')
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [playTime, setPlayTime] = useState(0)

  const activeRec = recordings.find(r => r.id === selectedId) || recordings[0] || null
  const maxTime = activeRec ? Math.max(activeRec.durationSec, activeRec.events[activeRec.events.length - 1]?.time || 0) : 0

  useEffect(() => {
    if (!playing || !activeRec) return
    const tickMs = 60
    const timer = setInterval(() => {
      setPlayTime(prev => {
        const next = prev + (tickMs / 1000) * speed
        if (next >= maxTime) {
          setPlaying(false)
          return maxTime
        }
        return next
      })
    }, tickMs)
    return () => clearInterval(timer)
  }, [playing, speed, maxTime, activeRec])

  const renderedOutput = useMemo(() => {
    if (!activeRec) return ''
    const chunks: string[] = []
    for (const ev of activeRec.events) {
      if (ev.time <= playTime && ev.type === 'o') chunks.push(ev.data)
    }
    return stripAnsiForPlainPreview(chunks.join(''))
  }, [activeRec, playTime])

  async function importCast() {
    try {
      const picked = await bridge.pickAndReadTextFile('导入 asciinema v2 录制文件 (.cast)', [
        { name: 'asciinema 录制', extensions: ['cast', 'json', 'txt'] },
      ])
      if (!picked) return
      const rec = parseAsciicastV2(picked.content, picked.name.replace(/\.cast$/i, ''))
      onAddRecording(rec)
      setSelectedId(rec.id)
      setPlayTime(rec.durationSec)
      setPlaying(false)
      onAddNotification('green', '已导入终端录制', `${rec.title}（${rec.events.length} 帧，${rec.durationSec}s）`)
    } catch (err) {
      onAddNotification('red', '导入录制失败', err instanceof Error ? err.message : String(err))
    }
  }

  async function exportCast() {
    if (!activeRec) return
    const text = serializeAsciicastV2(activeRec)
    const saved = await bridge.saveExportText(`${activeRec.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.cast`, text)
    if (saved) onAddNotification('green', '已导出 asciinema v2 文件', saved.path)
  }

  async function exportRtf() {
    if (!activeRec) return
    const rtf = exportRecordingToRtf(activeRec)
    const saved = await bridge.saveExportText(`${activeRec.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.rtf`, rtf)
    if (saved) onAddNotification('green', '已导出带格式 RTF 文档', saved.path)
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">终端录制与只读回放</h1>
          <div className="page-hint">R36：兼容 asciinema v2 (.cast) 格式导入/导出及带配色 RTF 文档导出；默认不自动录制，可在终端顶部手动开启</div>
        </div>
        <button type="button" className="btn btn-primary" onClick={importCast}>
          <Upload size={14} /> 导入 .cast 文件
        </button>
      </div>

      <Notice tone="blue">
        所有录制仅保存于本机并采用<b>只读回放</b>模式，绝不会向任何服务器重放命令。录制前请避免在屏幕上回显敏感凭据或 Token。
      </Notice>

      <div className="split-panels">
        <div className="card stack-sm" style={{ flex: '0 0 280px' }}>
          <b>本机录制列表（{recordings.length}）</b>
          {recordings.length === 0 ? (
            <EmptyState icon={<Film size={22} />} title="暂无录制记录" description="在已连接终端工具栏点击「录制」或导入 .cast 文件。" />
          ) : (
            recordings.map(r => (
              <button
                key={r.id}
                type="button"
                className={`host-row ${activeRec?.id === r.id ? 'selected' : ''}`}
                style={{ width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 10 }}
                onClick={() => { setSelectedId(r.id); setPlayTime(r.durationSec); setPlaying(false) }}
              >
                <Film size={15} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</div>
                  <div className="dim" style={{ fontSize: 12 }}>{r.hostName} · {r.durationSec}s · {r.events.length} 帧</div>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="card stack" style={{ flex: 1 }}>
          {activeRec ? (
            <>
              <div className="between">
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>{activeRec.title}</h2>
                  <div className="dim mono" style={{ fontSize: 12 }}>
                    {activeRec.hostName} · {activeRec.startedAt} · {activeRec.width}×{activeRec.height}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={exportCast}><Download size={13} /> 导出 .cast</button>
                  <button type="button" className="btn btn-sm" onClick={exportRtf}><FileText size={13} /> 导出 RTF</button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteRecording(activeRec.id)}>
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    if (playTime >= maxTime) setPlayTime(0)
                    setPlaying(v => !v)
                  }}
                >
                  {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? '暂停' : '播放'}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setPlayTime(0) }}>
                  <RotateCcw size={13} /> 重置
                </button>
                {[0.5, 1, 2, 4].map(sp => (
                  <button
                    key={sp}
                    type="button"
                    className={`btn btn-sm ${speed === sp ? 'btn-primary' : ''}`}
                    onClick={() => setSpeed(sp)}
                  >
                    {sp}×
                  </button>
                ))}
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, maxTime)}
                  step={0.1}
                  value={Math.min(playTime, maxTime)}
                  onChange={e => { setPlaying(false); setPlayTime(Number(e.target.value)) }}
                  style={{ flex: 1, minWidth: 160 }}
                  aria-label="回放时间轴"
                />
                <span className="mono dim" style={{ fontSize: 12 }}>
                  {playTime.toFixed(1)}s / {maxTime.toFixed(1)}s
                </span>
              </div>

              <div className="code-box" style={{ minHeight: 320, maxHeight: 460, overflow: 'auto', background: 'var(--bg-term)' }}>
                <div className="code-box-head">
                  <span>只读回放画面（不会发送命令）</span>
                  <CopyButton text={renderedOutput} />
                </div>
                <pre style={{ minHeight: 260, whiteSpace: 'pre-wrap' }}>{renderedOutput || '（拖动进度条或点击播放查看录制内容）'}</pre>
              </div>
            </>
          ) : (
            <EmptyState icon={<Film size={26} />} title="暂无选中的终端录制" description="在终端中点击「录制」按钮或导入标准 asciinema v2 (.cast) 文件。" />
          )}
        </div>
      </div>
    </div>
  )
}

// ============================================================================
// R32 / R33: Output Stability & Batching Benchmark View (UI-B12)
// ============================================================================

interface BenchResult {
  streams: number
  bytesPerStream: number
  totalSentBytes: number
  totalReceivedBytes: number
  droppedBytes: number
  elapsedMs: number
  flushBatches: number
  throughputMBs: number
  batchWindowMs: number
  passed: boolean
}

export function BenchmarkView() {
  const [streams, setStreams] = useState(3)
  const [kbPerStream, setKbPerStream] = useState(864)
  const [batchWindowMs, setBatchWindowMs] = useState(16)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<BenchResult | null>(null)

  async function runBenchmark() {
    setRunning(true)
    setResult(null)
    const line = `${'0123456789abcdef'.repeat(4)}\n` // 65 bytes
    const targetBytes = kbPerStream * 1024
    const chunkBytes = 4096
    const chunk = line.repeat(Math.ceil(chunkBytes / line.length)).slice(0, chunkBytes)

    let totalSent = 0
    let totalReceived = 0
    let flushBatches = 0
    const start = performance.now()

    await Promise.all(
      Array.from({ length: streams }, () => new Promise<void>(resolve => {
        const batcher = new OutputBatcher(out => {
          flushBatches++
          totalReceived += out.length
        }, batchWindowMs)
        let sent = 0
        function step() {
          const slice = Math.min(32768, targetBytes - sent)
          let pumped = 0
          while (pumped < slice) {
            const piece = chunk.slice(0, Math.min(chunk.length, slice - pumped))
            batcher.push(piece)
            sent += piece.length
            totalSent += piece.length
            pumped += piece.length
          }
          if (sent < targetBytes) {
            setTimeout(step, 0)
          } else {
            setTimeout(() => {
              batcher.dispose()
              resolve()
            }, Math.max(20, batchWindowMs + 10))
          }
        }
        step()
      })),
    )

    const elapsedMs = Math.max(1, Math.round(performance.now() - start))
    const droppedBytes = Math.max(0, totalSent - totalReceived)
    setResult({
      streams,
      bytesPerStream: targetBytes,
      totalSentBytes: totalSent,
      totalReceivedBytes: totalReceived,
      droppedBytes,
      elapsedMs,
      flushBatches,
      throughputMBs: Math.round((totalReceived / (1024 * 1024) / (elapsedMs / 1000)) * 10) / 10,
      batchWindowMs,
      passed: droppedBytes === 0 && totalReceived === totalSent,
    })
    setRunning(false)
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">高吞吐输出与性能自测</h1>
          <div className="page-hint">R32 / R33：在本机实时验证多会话并行高频输出下的批量合并写入、零丢字节与主线程响应性</div>
        </div>
      </div>

      <div className="card stack">
        <div className="grid-3">
          <div className="field">
            <label className="field-label">并行会话路数</label>
            <input className="input-control mono" type="number" min={1} max={8} value={streams} onChange={e => setStreams(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
          </div>
          <div className="field">
            <label className="field-label">单路输出量（KB）</label>
            <input className="input-control mono" type="number" min={64} max={4096} value={kbPerStream} onChange={e => setKbPerStream(Math.max(64, Math.min(4096, Number(e.target.value) || 864)))} />
          </div>
          <div className="field">
            <label className="field-label">批处理合并窗口（ms）</label>
            <input className="input-control mono" type="number" min={0} max={50} value={batchWindowMs} onChange={e => setBatchWindowMs(Math.max(0, Math.min(50, Number(e.target.value) || 0)))} />
          </div>
        </div>
        <div className="between">
          <span className="dim" style={{ fontSize: 12.5 }}>
            默认测试规格：3 路并发 × 864 KB（合计约 2.53 MiB），核验零字节丢失与批次合并效率。
          </span>
          <button type="button" className="btn btn-primary" disabled={running} onClick={runBenchmark}>
            <Gauge size={14} /> {running ? '正在压测…' : '运行本机输出稳定性压测'}
          </button>
        </div>
      </div>

      {result && (
        <div className="card stack">
          <div className="between">
            <div className="row" style={{ gap: 8 }}>
              <Activity size={16} className="green" />
              <b>压测结果</b>
              <Tag tone={result.passed ? 'green' : 'red'}>{result.passed ? '通过（0 字节丢失）' : '存在丢字节'}</Tag>
            </div>
            <span className="mono dim" style={{ fontSize: 12 }}>窗口 {result.batchWindowMs} ms</span>
          </div>
          <div className="grid-4">
            <div className="stat-box"><div className="dim">发送总量</div><b className="mono">{formatBytes(result.totalSentBytes)}</b></div>
            <div className="stat-box"><div className="dim">实收总量</div><b className="mono green">{formatBytes(result.totalReceivedBytes)}</b></div>
            <div className="stat-box"><div className="dim">丢失字节</div><b className={`mono ${result.droppedBytes === 0 ? 'green' : 'red'}`}>{result.droppedBytes} B</b></div>
            <div className="stat-box"><div className="dim">实测吞吐</div><b className="mono blue">{result.throughputMBs} MiB/s</b></div>
          </div>
          <div className="pair-list">
            <div className="pair-row"><span className="dim">总耗时</span><span className="mono">{result.elapsedMs} ms</span></div>
            <div className="pair-row"><span className="dim">合并写入批次数</span><span className="mono">{result.flushBatches} 次</span></div>
            <div className="pair-row"><span className="dim">完整性比例</span><span className="mono">{((result.totalReceivedBytes / Math.max(1, result.totalSentBytes)) * 100).toFixed(2)}%</span></div>
          </div>
          <ProgressBar value={100} tone={result.passed ? 'green' : 'red'} />
        </div>
      )}
    </div>
  )
}
