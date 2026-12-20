import React, { useState } from 'react'
import {
  Cable,
  ExternalLink,
  GitBranch,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
  TriangleAlert,
  Waypoints,
} from 'lucide-react'
import { uid } from '../core/store.ts'
import type { HostProfile, SessionTab, TunnelRule, TunnelRuntime } from '../core/types.ts'
import { CopyButton, Modal, Notice, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface Props {
  tunnels: TunnelRule[]
  runtimes: Record<string, TunnelRuntime>
  profiles: HostProfile[]
  sessionTabs: SessionTab[]
  isMobile: boolean
  demoMode: boolean
  onSaveTunnel: (rule: TunnelRule) => void
  onDeleteTunnel: (id: string) => void
  onStartTunnel: (rule: TunnelRule, sessionTab: SessionTab) => Promise<void>
  onStopTunnel: (ruleId: string) => Promise<void>
  onJumpToSession: (tabId: string) => void
  onEditHostProfile?: (profile: HostProfile) => void
  onAddNotification?: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function TunnelsView({
  tunnels,
  runtimes,
  profiles,
  sessionTabs,
  isMobile,
  demoMode,
  onSaveTunnel,
  onDeleteTunnel,
  onStartTunnel,
  onStopTunnel,
  onJumpToSession,
  onEditHostProfile,
  onAddNotification,
}: Props) {
  const sshProfiles = profiles.filter(p => p.protocol === 'ssh')
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')

  const [createModal, setCreateModal] = useState<{
    kind: 'local' | 'remote' | 'dynamic'
    name: string
    profileId: string
    listenPort: string
    targetHost: string
    targetPort: string
  } | null>(null)
  const [stopConfirmId, setStopConfirmId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState('')

  const runningCount = tunnels.filter(t => runtimes[t.id]?.status === 'running').length
  const conflictCount = tunnels.filter(t => ['port_conflict', 'policy_conflict', 'error'].includes(runtimes[t.id]?.status || '')).length

  function sessionForRule(rule: TunnelRule): SessionTab | undefined {
    return sshSessions.find(s => s.profileId === rule.profileId)
  }

  async function handleStart(rule: TunnelRule) {
    const sess = sessionForRule(rule)
    if (!sess) return
    setBusyId(rule.id)
    try {
      await onStartTunnel(rule, sess)
    } finally {
      setBusyId('')
    }
  }

  async function handleConfirmStop() {
    if (!stopConfirmId) return
    setBusyId(stopConfirmId)
    try {
      await onStopTunnel(stopConfirmId)
    } finally {
      setBusyId('')
      setStopConfirmId(null)
    }
  }

  function submitCreate(autoStart: boolean) {
    if (!createModal) return
    const listen = Number(createModal.listenPort)
    const targetPort = createModal.kind === 'dynamic' ? 0 : Number(createModal.targetPort)
    if (!createModal.name.trim() || !createModal.profileId) return
    if (!Number.isInteger(listen) || listen < 1 || listen > 65535) return
    if (createModal.kind !== 'dynamic' && (!createModal.targetHost.trim() || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535)) return

    const rule: TunnelRule = {
      id: uid('tun'),
      name: createModal.name.trim(),
      kind: createModal.kind,
      profileId: createModal.profileId,
      bindHost: '127.0.0.1',
      listenPort: listen,
      targetHost: createModal.kind === 'dynamic' ? '' : createModal.targetHost.trim(),
      targetPort,
    }
    onSaveTunnel(rule)
    setCreateModal(null)
    if (autoStart) {
      const sess = sshSessions.find(s => s.profileId === rule.profileId)
      if (sess) void handleStart(rule)
    }
  }

  function kindLabel(k: TunnelRule['kind']) {
    return k === 'local' ? '本地转发 (-L)' : k === 'remote' ? '远端转发 (-R)' : '动态 SOCKS5 (-D)'
  }

  function endpointFor(rule: TunnelRule) {
    const rt = runtimes[rule.id]
    return rt?.actualBind || `127.0.0.1:${rule.listenPort}`
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">SSH 隧道管理</h1>
          <div className="page-hint">
            F09 / R15 / R28 / R29 · 支持本地、远端、动态 SOCKS5 转发，默认仅申请回环监听（127.0.0.1），启动前校验端口占用与远端绑定策略
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={sshProfiles.length === 0}
          onClick={() =>
            setCreateModal({
              kind: 'local',
              name: '',
              profileId: sshSessions[0]?.profileId || sshProfiles[0]?.id || '',
              listenPort: '18080',
              targetHost: '127.0.0.1',
              targetPort: '8080',
            })
          }
        >
          <Plus size={14} /> 新建隧道
        </button>
      </div>

      <div className="grid-3">
        <div className="stat-card"><div className="stat-icon green"><Waypoints size={19} /></div><div><div className="stat-label">运行中</div><div className="stat-val">{runningCount}</div></div></div>
        <div className="stat-card"><div className="stat-icon gray"><Cable size={19} /></div><div><div className="stat-label">已配置总数</div><div className="stat-val">{tunnels.length}</div></div></div>
        <div className="stat-card"><div className="stat-icon amber"><TriangleAlert size={19} /></div><div><div className="stat-label">冲突 / 需处理</div><div className="stat-val">{conflictCount}</div></div></div>
      </div>

      {isMobile && (
        <Notice tone="amber">Android 首版在前台运行 SSH 隧道；应用退至后台时系统可能暂停连接，返回前台请重新核对状态。</Notice>
      )}

      {tunnels.length === 0 ? (
        <Notice tone="blue">尚未创建任何 SSH 隧道。请先保存至少一台 SSH 主机，再点击右上角「新建隧道」。</Notice>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>转发方向</th>
                <th>监听端点</th>
                <th>目标端点</th>
                <th>来源 SSH 会话</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {tunnels.map(rule => {
                const rt = runtimes[rule.id]
                const prof = profiles.find(p => p.id === rule.profileId)
                const sess = sessionForRule(rule)
                const running = rt?.status === 'running'
                const ep = endpointFor(rule)
                return (
                  <tr key={rule.id}>
                    <td><b>{rule.name}</b></td>
                    <td>{kindLabel(rule.kind)}</td>
                    <td className="mono">{ep}</td>
                    <td className="mono">{rule.kind === 'dynamic' ? 'SOCKS5 动态目标' : `${rule.targetHost}:${rule.targetPort}`}</td>
                    <td>
                      {sess ? (
                        <button type="button" className="btn btn-sm" onClick={() => onJumpToSession(sess.tabId)}>
                          {sess.title}
                        </button>
                      ) : (
                        <span className="dim">{prof?.name || '已删除主机'}（未连接）</span>
                      )}
                    </td>
                    <td>
                      {running && <Tag tone="green">运行中</Tag>}
                      {(!rt || rt.status === 'stopped') && <Tag tone="gray">已停止</Tag>}
                      {rt?.status === 'starting' && <Tag tone="blue">启动中</Tag>}
                      {rt?.status === 'port_conflict' && <Tag tone="red">端口占用</Tag>}
                      {rt?.status === 'policy_conflict' && <Tag tone="red">远端策略冲突</Tag>}
                      {rt?.status === 'error' && <Tag tone="red">启动失败</Tag>}
                      {rt?.error && <div className="red" style={{ fontSize: 11.5, marginTop: 3, maxWidth: 260 }}>{rt.error}</div>}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <CopyButton text={rule.kind === 'dynamic' ? `socks5://${ep}` : ep} label="端点" />
                        {running && rule.kind === 'local' && bridge.isDesktop && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="在隔离沙箱浏览窗口中打开本地隧道 Web 管理页 (R16)"
                            onClick={async () => {
                              try {
                                await bridge.openIsolatedBrowser(`http://127.0.0.1:${rule.listenPort}/`, `${rule.name} · 隔离浏览`)
                              } catch (err) {
                                onAddNotification?.('red', '无法打开隔离浏览器', err instanceof Error ? err.message : String(err))
                              }
                            }}
                          >
                            <ExternalLink size={12} /> 隔离浏览器
                          </button>
                        )}
                        {running ? (
                          <button type="button" className="btn btn-sm btn-danger" disabled={busyId === rule.id} onClick={() => setStopConfirmId(rule.id)}>
                            <Square size={12} /> 停止
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={!sess || busyId === rule.id || demoMode}
                            onClick={() => handleStart(rule)}
                          >
                            <Play size={12} /> 启动
                          </button>
                        )}
                        {!running && (
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteTunnel(rule.id)}>
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="dim" style={{ fontSize: 12.5 }}>
        应用退出或来源 SSH 会话断开时，客户端会自动清理并释放其创建的全部转发监听端口。运行中的本地转发 (-L) 支持点击「隔离浏览器」(R16) 在独立临时会话窗口访问内网 Web 管理页，关闭窗口自动清除 Cookie/缓存。
      </div>

      {/* R17 ProxyJump Chain Overview (UI-K10 / K11) */}
      <div className="card stack-sm">
        <div className="between">
          <div className="row" style={{ gap: 8 }}>
            <GitBranch size={15} className="blue" />
            <b>跳板机链配置概览（ProxyJump / R17）</b>
          </div>
          <span className="dim" style={{ fontSize: 12 }}>可在主机编辑弹窗中维护多跳跳板链，每跳均严格校验证书/主机指纹</span>
        </div>
        {sshProfiles.filter(p => p.jump?.trim()).length === 0 ? (
          <div className="dim" style={{ fontSize: 12.5 }}>当前未配置使用跳板机的 SSH 主机。可在「会话列表 → 编辑主机 → 跳板机链」中按序添加。</div>
        ) : (
          sshProfiles.filter(p => p.jump?.trim()).map(p => (
            <div key={p.id} className="list-row">
              <div style={{ flex: 1 }}>
                <b>{p.name}</b>
                <div className="mono dim" style={{ fontSize: 12 }}>
                  本机 → {p.jump!.split(',').map(s => s.trim()).filter(Boolean).join(' → ')} → {p.username}@{p.host}:{p.port}
                </div>
              </div>
              {onEditHostProfile && (
                <button type="button" className="btn btn-sm" onClick={() => onEditHostProfile(p)}>编辑跳板链</button>
              )}
            </div>
          ))
        )}
      </div>

      {/* Create Tunnel Modal (UI-K02 / K03 / K04) */}
      {createModal && (
        <Modal
          title="新建 SSH 隧道"
          subtitle="监听地址固定绑定回环 127.0.0.1，避免意外暴露到局域网"
          onClose={() => setCreateModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreateModal(null)}>取消</button>
              <button type="button" className="btn" onClick={() => submitCreate(false)}><Save size={14} /> 仅保存</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={demoMode || !sshSessions.some(s => s.profileId === createModal.profileId)}
                onClick={() => submitCreate(true)}
              >
                <Play size={14} /> 保存并启动
              </button>
            </>
          }
        >
          <div className="subtabs">
            <button type="button" className={`subtab-btn ${createModal.kind === 'local' ? 'active' : ''}`} onClick={() => setCreateModal({ ...createModal, kind: 'local' })}>本地转发 (-L)</button>
            <button type="button" className={`subtab-btn ${createModal.kind === 'remote' ? 'active' : ''}`} onClick={() => setCreateModal({ ...createModal, kind: 'remote' })}>远端转发 (-R)</button>
            <button type="button" className={`subtab-btn ${createModal.kind === 'dynamic' ? 'active' : ''}`} onClick={() => setCreateModal({ ...createModal, kind: 'dynamic', listenPort: '1080' })}>动态 SOCKS5 (-D)</button>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">隧道名称</label>
              <input className="input-control" value={createModal.name} onChange={e => setCreateModal({ ...createModal, name: e.target.value })} placeholder="例如 业务看板转发" />
            </div>
            <div className="field">
              <label className="field-label">关联 SSH 主机</label>
              <select className="select-control" value={createModal.profileId} onChange={e => setCreateModal({ ...createModal, profileId: e.target.value })}>
                {sshProfiles.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.host}){sshSessions.some(s => s.profileId === p.id) ? ' · 已连接' : ' · 未连接'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">{createModal.kind === 'remote' ? '远端监听地址（固定回环）' : '本机监听地址（固定回环）'}</label>
              <input className="input-control mono" readOnly value="127.0.0.1" />
            </div>
            <div className="field">
              <label className="field-label">监听端口 (1–65535)</label>
              <input className="input-control mono" type="number" value={createModal.listenPort} onChange={e => setCreateModal({ ...createModal, listenPort: e.target.value })} />
            </div>
          </div>

          {createModal.kind !== 'dynamic' && (
            <div className="grid-2">
              <div className="field">
                <label className="field-label">{createModal.kind === 'local' ? '远端目标主机' : '本机目标主机'}</label>
                <input className="input-control mono" value={createModal.targetHost} onChange={e => setCreateModal({ ...createModal, targetHost: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label">目标端口</label>
                <input className="input-control mono" type="number" value={createModal.targetPort} onChange={e => setCreateModal({ ...createModal, targetPort: e.target.value })} />
              </div>
            </div>
          )}

          {createModal.kind === 'remote' && (
            <Notice tone="amber">
              远端转发受目标服务器 sshd_config 中 GatewayPorts 策略控制。若启动后检测到服务器实际绑定到 0.0.0.0 / * 等非回环范围，客户端将自动撤销并报告策略冲突。
            </Notice>
          )}
        </Modal>
      )}

      {/* Stop Confirm Modal (UI-K08) */}
      {stopConfirmId && (
        <Modal
          title="确认停止 SSH 隧道"
          subtitle="停止隧道不会关闭来源 SSH 终端会话"
          onClose={() => setStopConfirmId(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setStopConfirmId(null)}>保持运行</button>
              <button type="button" className="btn btn-danger" onClick={handleConfirmStop}>
                <Square size={14} /> 确认停止并释放端口
              </button>
            </>
          }
        >
          <Notice tone="amber">停止后，正在通过该隧道传输的连接会立即中断，并释放绑定的监听端口。隧道配置会继续保留。</Notice>
        </Modal>
      )}
    </div>
  )
}
