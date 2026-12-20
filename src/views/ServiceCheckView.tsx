import React, { useState } from 'react'
import { RefreshCw, Stethoscope } from 'lucide-react'
import { buildServiceInspectCommand, parseServiceInspect } from '../core/remoteOps.ts'
import type { HostProfile, ServiceCheckResult, SessionTab } from '../core/types.ts'
import { CopyButton, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'
import { SemanticLogPre } from './TerminalToolsView.tsx'

interface Props {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  initialHostName?: string
  initialServiceName?: string
  history: Array<{ id: string; hostName: string; serviceName: string; state: ServiceCheckResult['state']; checkedAt: string }>
  demoMode: boolean
  onRecordHistory: (item: { id: string; hostName: string; serviceName: string; state: ServiceCheckResult['state']; checkedAt: string }) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function ServiceCheckView({
  sessionTabs,
  profiles,
  initialHostName,
  initialServiceName,
  history,
  demoMode,
  onRecordHistory,
  onAddNotification,
}: Props) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [selectedTabId, setSelectedTabId] = useState(
    sshSessions.find(s => s.title === initialHostName)?.tabId || sshSessions[0]?.tabId || '',
  )
  const [serviceName, setServiceName] = useState(initialServiceName || 'demo-app')
  const [logLines, setLogLines] = useState('50')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<ServiceCheckResult | null>(null)
  const [subTab, setSubTab] = useState<'summary' | 'status' | 'logs' | 'ports' | 'disk'>('summary')
  const [semanticHighlight, setSemanticHighlight] = useState(true)
  const [error, setError] = useState('')

  const activeSession = sshSessions.find(s => s.tabId === selectedTabId) || sshSessions[0] || null
  const activeProfile = profiles.find(p => p.id === activeSession?.profileId)

  async function runCheck() {
    if (!activeSession?.runtimeId) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止执行', '请退出演示模式并连接真实 Linux 主机进行服务排查。')
      return
    }
    setError('')
    setChecking(true)
    try {
      const cmd = buildServiceInspectCommand(serviceName, Number(logLines) || 50)
      const res = await bridge.exec(activeSession.runtimeId, cmd, 30_000)
      const parsed = parseServiceInspect(res.stdout, {
        hostName: activeProfile?.name || activeSession.title,
        hostAddr: activeProfile?.host || '',
        serviceName: serviceName.trim(),
        durationMs: res.durationMs ?? 0,
      })
      setResult(parsed)
      setSubTab('summary')
      onRecordHistory({
        id: parsed.id,
        hostName: parsed.hostName,
        serviceName: parsed.serviceName,
        state: parsed.state,
        checkedAt: parsed.checkedAt,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setChecking(false)
    }
  }

  function stateBadge(state: ServiceCheckResult['state']) {
    if (state === 'running') return <Tag tone="green">运行中</Tag>
    if (state === 'stopped') return <Tag tone="amber">已停止</Tag>
    if (state === 'failed') return <Tag tone="red">启动失败</Tag>
    if (state === 'permission_denied') return <Tag tone="amber">权限不足</Tag>
    if (state === 'not_found') return <Tag tone="gray">未找到服务</Tag>
    return <Tag tone="gray">未知</Tag>
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">服务排查（只读诊断）</h1>
          <div className="page-hint">F07 首批支持 systemd：汇总状态、退出原因、近期日志、进程、监听端口与磁盘余量，绝不自动重启服务</div>
        </div>
      </div>

      <div className="card stack">
        <div className="grid-3">
          <div className="field">
            <label className="field-label">已连接的 Linux 主机</label>
            <select
              className="select-control"
              value={activeSession?.tabId || ''}
              onChange={e => setSelectedTabId(e.target.value)}
            >
              {sshSessions.length === 0 && <option value="">请先建立 SSH 连接</option>}
              {sshSessions.map(s => (
                <option key={s.tabId} value={s.tabId}>{s.title}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">systemd 服务名</label>
            <input
              className="input-control mono"
              value={serviceName}
              onChange={e => setServiceName(e.target.value)}
              placeholder="例如 demo-app、broken-app、nginx"
              onKeyDown={e => e.key === 'Enter' && runCheck()}
            />
          </div>
          <div className="field">
            <label className="field-label">日志行数</label>
            <input className="input-control mono" type="number" value={logLines} onChange={e => setLogLines(e.target.value)} />
          </div>
        </div>
        <div className="between">
          <span className="dim" style={{ fontSize: 12.5 }}>所有诊断命令均保持只读，不会修改配置或重启目标服务。</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={checking || !activeSession || !serviceName.trim()}
            onClick={runCheck}
          >
            <Stethoscope size={15} /> {checking ? '正在采集证据…' : '开始排查'}
          </button>
        </div>
      </div>

      {error && <Notice tone="red">{error}</Notice>}

      {result && (
        <div className="stack">
          <div className="between">
            <div className="row" style={{ gap: 10 }}>
              <b style={{ fontSize: 16 }}>{result.serviceName}</b>
              {stateBadge(result.state)}
              <span className="dim mono" style={{ fontSize: 12.5 }}>
                {result.hostName} ({result.hostAddr}) · 采集于 {result.checkedAt} · 耗时 {result.durationMs} ms
              </span>
            </div>
            <button type="button" className="btn btn-sm" disabled={checking} onClick={runCheck}>
              <RefreshCw size={13} /> 重新检查
            </button>
          </div>

          <div className="subtabs">
            <button type="button" className={`subtab-btn ${subTab === 'summary' ? 'active' : ''}`} onClick={() => setSubTab('summary')}>检查结果</button>
            <button type="button" className={`subtab-btn ${subTab === 'status' ? 'active' : ''}`} onClick={() => setSubTab('status')}>服务状态</button>
            <button type="button" className={`subtab-btn ${subTab === 'logs' ? 'active' : ''}`} onClick={() => setSubTab('logs')}>运行日志</button>
            <button type="button" className={`subtab-btn ${subTab === 'ports' ? 'active' : ''}`} onClick={() => setSubTab('ports')}>进程与端口</button>
            <button type="button" className={`subtab-btn ${subTab === 'disk' ? 'active' : ''}`} onClick={() => setSubTab('disk')}>资源快照</button>
          </div>

          {subTab === 'summary' && (
            <div className="stack">
              {result.clues.map((c, idx) => (
                <Notice key={idx} tone={c.level === 'ok' ? 'green' : c.level === 'error' ? 'red' : c.level === 'warn' ? 'amber' : 'blue'}>
                  <div>
                    <b>{c.title}</b> <span className="dim mono" style={{ fontSize: 11.5 }}>{c.time}</span>
                    <div>{c.detail}</div>
                  </div>
                </Notice>
              ))}
              <div className="grid-2">
                <div className="card pair-list">
                  <div className="pair-row"><span className="dim">LoadState</span><span className="mono">{result.loadState}</span></div>
                  <div className="pair-row"><span className="dim">ActiveState</span><span className="mono">{result.activeState} ({result.subState})</span></div>
                  <div className="pair-row"><span className="dim">Result</span><span className="mono">{result.result || '—'}</span></div>
                  <div className="pair-row"><span className="dim">MainPID</span><span className="mono">{result.mainPid ?? '无'}</span></div>
                </div>
                <div className="card pair-list">
                  <div className="pair-row"><span className="dim">服务内存</span><span className="mono">{result.memoryCurrent}</span></div>
                  <div className="pair-row"><span className="dim">工作目录</span><span className="mono">{result.workDir}</span></div>
                  <div className="pair-row"><span className="dim">运行用户</span><span className="mono">{result.user}</span></div>
                  <div className="pair-row"><span className="dim">启动时间</span><span className="mono">{result.since}</span></div>
                </div>
              </div>
            </div>
          )}

          {subTab === 'status' && (
            <div className="code-box">
              <div className="code-box-head"><span>systemctl status 原始证据</span><CopyButton text={result.statusRaw} /></div>
              <pre>{result.statusRaw || '无输出'}</pre>
            </div>
          )}

          {subTab === 'logs' && (
            <div className="stack">
              {result.logsPermissionDenied && (
                <Notice tone="amber">当前登录身份无权读取完整 systemd journal 日志，仅显示当前账号可见输出。</Notice>
              )}
              <div className="code-box">
                <div className="code-box-head">
                  <span>journalctl 近期日志</span>
                  <div className="row" style={{ gap: 8 }}>
                    <label className="row dim" style={{ gap: 5, fontSize: 12, cursor: 'pointer' }}>
                      <input type="checkbox" checked={semanticHighlight} onChange={e => setSemanticHighlight(e.target.checked)} />
                      语义高亮
                    </label>
                    <CopyButton text={result.logsRaw} />
                  </div>
                </div>
                <SemanticLogPre text={result.logsRaw || '暂无日志记录'} enabled={semanticHighlight} />
              </div>
            </div>
          )}

          {subTab === 'ports' && (
            <div className="stack">
              {result.processesRaw && (
                <div className="code-box">
                  <div className="code-box-head"><span>主进程信息 (ps)</span></div>
                  <pre>{result.processesRaw}</pre>
                </div>
              )}
              {result.ports.length > 0 ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>协议</th><th>状态</th><th>本地监听地址</th><th>进程线索</th></tr>
                    </thead>
                    <tbody>
                      {result.ports.map((p, idx) => (
                        <tr key={idx}>
                          <td className="mono">{p.proto}</td>
                          <td>{p.state}</td>
                          <td className="mono">{p.localAddr}</td>
                          <td className="mono dim">{p.process}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Notice tone="blue">未检测到监听端口记录或当前账号缺少 ss/netstat 权限。</Notice>
              )}
            </div>
          )}

          {subTab === 'disk' && (
            <div className="code-box">
              <div className="code-box-head"><span>根分区磁盘余量 (df -h /)</span></div>
              <pre>{result.diskSummary}</pre>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="card stack">
          <b>最近排查记录</b>
          {history.slice(0, 8).map(h => (
            <div className="list-row" key={h.id}>
              <div style={{ flex: 1 }}>
                <b className="mono">{h.serviceName}</b> <span className="dim">· {h.hostName}</span>
                <div className="dim mono" style={{ fontSize: 11.5 }}>{h.checkedAt}</div>
              </div>
              {stateBadge(h.state)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
