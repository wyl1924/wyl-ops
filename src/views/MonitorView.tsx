import React, { useState } from 'react'
import {
  Activity,
  ArrowDown,
  Bell,
  BellOff,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { buildDetailedMonitorCommand, parseDetailedMonitor } from '../core/advancedOps.ts'
import { envLabel, envTone, formatBytes, formatRate, formatUptime, uid } from '../core/store.ts'
import type {
  AlertEvent,
  AlertMetricKey,
  AlertRule,
  DetailedMonitorSnapshot,
  HostGroup,
  HostProfile,
  SessionTab,
} from '../core/types.ts'
import { Dot, Notice, ProgressBar, SparkChart, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface Props {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  groups: HostGroup[]
  alertRules: AlertRule[]
  alertEvents: AlertEvent[]
  initialSessionTabId?: string
  demoMode: boolean
  onRefresh: (tabId: string) => void
  onTogglePause: (tabId: string) => void
  onSaveAlertRule: (rule: AlertRule) => void
  onDeleteAlertRule: (id: string) => void
  onClearAlertEvents: () => void
}

const METRIC_LABELS: Record<AlertMetricKey, { name: string; unit: string }> = {
  cpu: { name: 'CPU 使用率', unit: '%' },
  memPct: { name: '内存使用率', unit: '%' },
  diskPct: { name: '根分区占用', unit: '%' },
  rxMbps: { name: '网卡入站流量', unit: 'MB/s' },
}

export function MonitorView({
  sessionTabs,
  profiles,
  groups,
  alertRules,
  alertEvents,
  initialSessionTabId,
  demoMode,
  onRefresh,
  onTogglePause,
  onSaveAlertRule,
  onDeleteAlertRule,
  onClearAlertEvents,
}: Props) {
  const sshTabs = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh')
  const [selectedTabId, setSelectedTabId] = useState(initialSessionTabId || sshTabs[0]?.tabId || '')
  const [subTab, setSubTab] = useState<'overview' | 'sysinfo' | 'cpu' | 'mem' | 'disk' | 'net' | 'alerts'>('overview')
  const [detailSnap, setDetailSnap] = useState<DetailedMonitorSnapshot | null>(null)
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailErr, setDetailErr] = useState('')
  const [hideVirtualNics, setHideVirtualNics] = useState(true)

  const [newRuleMetric, setNewRuleMetric] = useState<AlertMetricKey>('cpu')
  const [newRuleThreshold, setNewRuleThreshold] = useState('85')
  const [newRuleRecovery, setNewRuleRecovery] = useState('75')
  const [newRuleDuration, setNewRuleDuration] = useState('30')
  const [newRuleScopeAll, setNewRuleScopeAll] = useState(true)

  const tab = sshTabs.find(t => t.tabId === selectedTabId) || sshTabs[0] || null
  const profile = profiles.find(p => p.id === tab?.profileId)
  const group = groups.find(g => g.id === profile?.groupId)

  async function probeDetailedMetrics() {
    if (!tab) return
    if (demoMode) {
      setDetailSnap({
        mounts: [
          { fs: '/dev/vda1', type: 'ext4', mount: '/', totalBytes: 200 * 1024 ** 3, usedBytes: 72 * 1024 ** 3, availBytes: 128 * 1024 ** 3, usePct: 36 },
          { fs: '/dev/vdb1', type: 'xfs', mount: '/srv/data', totalBytes: 500 * 1024 ** 3, usedBytes: 185 * 1024 ** 3, availBytes: 315 * 1024 ** 3, usePct: 37 },
        ],
        blockIo: [
          { device: 'vda', readBps: 420 * 1024, writeBps: 1.8 * 1024 ** 2 },
          { device: 'vdb', readBps: 2.6 * 1024 ** 2, writeBps: 940 * 1024 },
        ],
        nics: [
          { name: 'eth0', ip: '192.0.2.76/24', state: 'UP', isVirtual: false, rxBps: 3.2 * 1024 ** 2, txBps: 1.1 * 1024 ** 2 },
          { name: 'lo', ip: '127.0.0.1/8', state: 'UNKNOWN', isVirtual: true, rxBps: 12 * 1024, txBps: 12 * 1024 },
          { name: 'docker0', ip: '172.17.0.1/16', state: 'DOWN', isVirtual: true, rxBps: 0, txBps: 0 },
        ],
        capturedAt: '演示静态快照',
      })
      return
    }
    if (!tab.runtimeId) return
    setDetailErr('')
    setDetailBusy(true)
    try {
      const res = await bridge.exec(tab.runtimeId, buildDetailedMonitorCommand(), 15_000)
      setDetailSnap(parseDetailedMonitor(res.stdout))
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : String(err))
    } finally {
      setDetailBusy(false)
    }
  }

  function createAlertRule() {
    const th = Number(newRuleThreshold)
    const rec = Number(newRuleRecovery)
    const dur = Math.max(0, Number(newRuleDuration) || 0)
    if (!Number.isFinite(th) || th <= 0) return
    onSaveAlertRule({
      id: uid('rule'),
      hostId: newRuleScopeAll ? '' : (profile?.id || ''),
      metric: newRuleMetric,
      threshold: th,
      recoveryThreshold: Number.isFinite(rec) && rec < th ? rec : Math.max(0, th - 5),
      durationSec: dur,
      enabled: true,
      silenced: false,
    })
  }

  if (!tab) {
    return (
      <div className="work-scroll">
        <div className="page-head">
          <div>
            <h1 className="page-title">设备监控 · 实时看板</h1>
            <div className="page-hint">基于当前 SSH 会话按需读取 Linux /proc，无需远端常驻代理</div>
          </div>
        </div>
        <Notice tone="blue">当前无打开的 SSH 会话。连接 Linux 服务器后即可在此查看实时 CPU、内存、根分区与网络速率趋势。</Notice>
      </div>
    )
  }

  const m = tab.metrics
  const history = tab.metricsHistory || []
  const memPct = m?.memoryTotal && m.memoryUsed !== null ? Math.round((m.memoryUsed / m.memoryTotal) * 100) : null
  const diskPct = m?.diskTotal && m.diskUsed !== null ? Math.round((m.diskUsed / m.diskTotal) * 100) : null
  const diskAvail = m?.diskTotal && m.diskUsed !== null ? Math.max(0, m.diskTotal - m.diskUsed) : null
  const osDisplay = m?.os || (demoMode ? profile?.demoOs : '') || '未知'

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h1 className="page-title">实时看板</h1>
            {group && <Tag tone={envTone(group.envKind)}>{envLabel(group.envKind)}</Tag>}
            <Tag tone={tab.status === 'connected' ? 'green' : 'amber'}>
              {tab.status === 'connected' ? (tab.monitorPaused ? '已暂停' : '采集中') : '会话已断开'}
            </Tag>
          </div>
          <div className="page-hint">
            {profile?.name || tab.title} · <span className="mono">{profile?.host}</span> · 系统：{osDisplay} · 最后采样：{tab.lastSampleAt || '尚未采集'}
          </div>
        </div>
        <div className="row">
          <select
            className="select-control"
            style={{ width: 'auto', minHeight: 34 }}
            value={tab.tabId}
            onChange={e => setSelectedTabId(e.target.value)}
          >
            {sshTabs.map(s => (
              <option key={s.tabId} value={s.tabId}>{s.title}（{s.status === 'connected' ? '已连接' : '已断开'}）</option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => onTogglePause(tab.tabId)}>
            {tab.monitorPaused ? <Play size={14} /> : <Pause size={14} />}
            {tab.monitorPaused ? '继续采集' : '暂停'}
          </button>
          <button type="button" className="btn btn-primary" disabled={tab.status !== 'connected'} onClick={() => onRefresh(tab.tabId)}>
            <RefreshCw size={14} /> 手动刷新
          </button>
        </div>
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'overview' ? 'active' : ''}`} onClick={() => setSubTab('overview')}>实时概览</button>
        <button type="button" className={`subtab-btn ${subTab === 'sysinfo' ? 'active' : ''}`} onClick={() => setSubTab('sysinfo')}>系统信息</button>
        <button type="button" className={`subtab-btn ${subTab === 'cpu' ? 'active' : ''}`} onClick={() => setSubTab('cpu')}>CPU 与负载</button>
        <button type="button" className={`subtab-btn ${subTab === 'mem' ? 'active' : ''}`} onClick={() => setSubTab('mem')}>内存分析</button>
        <button type="button" className={`subtab-btn ${subTab === 'disk' ? 'active' : ''}`} onClick={() => { setSubTab('disk'); if (!detailSnap) void probeDetailedMetrics() }}>磁盘与 I/O</button>
        <button type="button" className={`subtab-btn ${subTab === 'net' ? 'active' : ''}`} onClick={() => { setSubTab('net'); if (!detailSnap) void probeDetailedMetrics() }}>网卡细分</button>
        <button type="button" className={`subtab-btn ${subTab === 'alerts' ? 'active' : ''}`} onClick={() => setSubTab('alerts')}>自定义告警 ({alertRules.length})</button>
      </div>

      {tab.status !== 'connected' && (
        <Notice tone="amber">
          SSH 会话已断开，已自动停止指标刷新。下方仅保留最后一次有效采样（{tab.lastSampleAt || '无'}），缺失值不绘制为零。
        </Notice>
      )}
      {tab.monitorError && (
        <Notice tone="amber">采集提示：{tab.monitorError}（保留上次有效时间：{tab.lastSampleAt || '无'}）</Notice>
      )}

      {subTab === 'overview' && (
        <div className="stack">
          <div className="grid-2">
            <div className="card stack">
              <div className="between">
                <span className="card-title"><Cpu size={16} className="green" /> CPU</span>
                <Tag tone="green">{tab.status === 'connected' && !tab.monitorPaused ? '实时' : '历史'}</Tag>
              </div>
              <div className="between">
                <span className="metric-num green">{m?.cpu !== null && m?.cpu !== undefined ? `${m.cpu.toFixed(1)}%` : '不可用'}</span>
                <span className="dim">平均负载：{m?.load?.length ? m.load.map(v => v.toFixed(2)).join(' / ') : '不可用'}</span>
              </div>
              <SparkChart values={history.map(p => p.cpu)} tone="green" height={96} maxHint={100} />
            </div>

            <div className="card stack">
              <div className="between">
                <span className="card-title"><MemoryStick size={16} className="blue" /> 内存</span>
                <Tag tone="blue">{memPct !== null ? `${memPct}%` : '不可用'}</Tag>
              </div>
              <div className="between">
                <span className="metric-num blue">{memPct !== null ? `${memPct}%` : '不可用'}</span>
                <span className="dim">
                  {m?.memoryUsed !== null && m?.memoryTotal ? `${formatBytes(m.memoryUsed)} / ${formatBytes(m.memoryTotal)}` : '不可用'}
                </span>
              </div>
              <SparkChart values={history.map(p => p.memPct)} tone="blue" height={96} maxHint={100} />
            </div>

            <div className="card stack">
              <div className="between">
                <span className="card-title"><ArrowDown size={16} className="purple" /> 网络收发速率</span>
                <Tag tone="purple">非回环合计</Tag>
              </div>
              <div className="between">
                <span className="metric-num purple">↓ {formatRate(m?.rx)}</span>
                <span className="blue">↑ {formatRate(m?.tx)}</span>
              </div>
              <SparkChart values={history.map(p => p.rx)} tone="purple" height={96} />
            </div>

            <div className="card stack">
              <div className="between">
                <span className="card-title"><HardDrive size={16} className="amber" /> 根分区</span>
                <Tag tone="amber">挂载点 /</Tag>
              </div>
              <div className="between">
                <span className="metric-num amber">{diskPct !== null ? `${diskPct}%` : '不可用'}</span>
                <span className="dim">
                  {m?.diskUsed !== null && m?.diskTotal ? `${formatBytes(m.diskUsed)} / ${formatBytes(m.diskTotal)}` : '不可用'}
                </span>
              </div>
              <ProgressBar value={diskPct} tone="amber" />
              <div className="pair-list">
                <div className="pair-row"><span className="dim">可用空间</span><span className="mono">{formatBytes(diskAvail)}</span></div>
                <div className="pair-row"><span className="dim">逻辑核数</span><span className="mono">{m?.cores ?? '不可用'}</span></div>
              </div>
            </div>
          </div>

          <div className="between dim" style={{ fontSize: 12.5 }}>
            <span>按当前会话独立管理采样数据，切换主机不会混用指标。</span>
            <span className="row" style={{ gap: 6 }}>
              <Dot tone={tab.status === 'connected' && !tab.monitorPaused ? 'green' : 'gray'} />
              最后采样 {tab.lastSampleAt || '尚未完成'}
            </span>
          </div>
        </div>
      )}

      {subTab === 'sysinfo' && (
        <div className="stack">
          <div className="grid-3">
            <div className="stat-card">
              <div className="stat-icon green"><Monitor size={19} /></div>
              <div><div className="stat-label">操作系统</div><div className="stat-val" style={{ fontSize: 16 }}>{osDisplay}</div></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon blue"><Activity size={19} /></div>
              <div><div className="stat-label">运行时长</div><div className="stat-val" style={{ fontSize: 16 }}>{formatUptime(m?.uptime)}</div></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon purple"><Cpu size={19} /></div>
              <div><div className="stat-label">逻辑核数</div><div className="stat-val" style={{ fontSize: 16 }}>{m?.cores ?? '未知'}</div></div>
            </div>
          </div>
          <div className="grid-2">
            <div className="card stack">
              <b>系统探测信息</b>
              <div className="pair-list">
                <div className="pair-row"><span className="dim">主机名</span><span className="mono">{m?.hostname || '未知'}</span></div>
                <div className="pair-row"><span className="dim">发行版</span><span>{osDisplay}</span></div>
                <div className="pair-row"><span className="dim">内核版本</span><span className="mono">{m?.kernel || '未知'}</span></div>
                <div className="pair-row"><span className="dim">CPU 架构</span><span className="mono">{m?.arch || '未知'}</span></div>
                <div className="pair-row"><span className="dim">逻辑核数</span><span className="mono">{m?.cores ?? '未知'}</span></div>
              </div>
            </div>
            <div className="card stack">
              <b>连接信息</b>
              <div className="pair-list">
                <div className="pair-row"><span className="dim">会话名称</span><span>{profile?.name || tab.title}</span></div>
                <div className="pair-row"><span className="dim">地址</span><span className="mono">{profile?.host}:{profile?.port}</span></div>
                <div className="pair-row"><span className="dim">登录用户</span><span className="mono">{profile?.username}</span></div>
                <div className="pair-row"><span className="dim">连接延迟</span><span className="mono">{tab.latencyMs ? `${tab.latencyMs} ms` : '未知'}</span></div>
              </div>
            </div>
          </div>
          <Notice tone="blue">所有系统字段均以 SSH 实际探测结果为准，未取得字段统一显示「未知」，绝不按 IP 硬编码。</Notice>
        </div>
      )}

      {subTab === 'cpu' && (
        <div className="stack">
          <div className="grid-4">
            <div className="stat-card"><div className="stat-icon green"><Cpu size={18} /></div><div><div className="stat-label">当前 CPU</div><div className="stat-val">{m?.cpu !== null && m?.cpu !== undefined ? `${m.cpu.toFixed(1)}%` : '不可用'}</div></div></div>
            <div className="stat-card"><div className="stat-icon blue"><Activity size={18} /></div><div><div className="stat-label">1 分钟负载</div><div className="stat-val">{m?.load?.[0]?.toFixed(2) ?? '不可用'}</div></div></div>
            <div className="stat-card"><div className="stat-icon purple"><Activity size={18} /></div><div><div className="stat-label">5 分钟负载</div><div className="stat-val">{m?.load?.[1]?.toFixed(2) ?? '不可用'}</div></div></div>
            <div className="stat-card"><div className="stat-icon amber"><Activity size={18} /></div><div><div className="stat-label">15 分钟负载</div><div className="stat-val">{m?.load?.[2]?.toFixed(2) ?? '不可用'}</div></div></div>
          </div>
          <div className="card stack">
            <b>CPU 使用率趋势（采样间隔内非空闲占比）</b>
            <SparkChart values={history.map(p => p.cpu)} tone="green" height={150} maxHint={100} />
          </div>
        </div>
      )}

      {subTab === 'mem' && (
        <div className="stack">
          <div className="grid-3">
            <div className="stat-card"><div className="stat-icon blue"><MemoryStick size={18} /></div><div><div className="stat-label">总物理内存</div><div className="stat-val">{formatBytes(m?.memoryTotal)}</div></div></div>
            <div className="stat-card"><div className="stat-icon amber"><MemoryStick size={18} /></div><div><div className="stat-label">已使用</div><div className="stat-val">{formatBytes(m?.memoryUsed)}</div></div></div>
            <div className="stat-card"><div className="stat-icon green"><MemoryStick size={18} /></div><div><div className="stat-label">可用估算</div><div className="stat-val">{m?.memoryTotal && m.memoryUsed !== null ? formatBytes(m.memoryTotal - m.memoryUsed) : '不可用'}</div></div></div>
          </div>
          <div className="card stack">
            <b>内存占用率趋势</b>
            <SparkChart values={history.map(p => p.memPct)} tone="blue" height={150} maxHint={100} />
          </div>
        </div>
      )}

      {/* R18: Per-Mountpoint Disk & Block Device I/O (UI-F05) */}
      {subTab === 'disk' && (
        <div className="stack">
          <div className="card between">
            <div>
              <b>挂载点容量与块设备实时 I/O（R18）</b>
              <div className="dim" style={{ fontSize: 12.5 }}>按需读取 <code>df -PTk</code> 与 <code>/proc/diskstats</code> 间隔 1 秒差值，不在远端常驻代理</div>
            </div>
            <button type="button" className="btn btn-primary" disabled={detailBusy || (tab.status !== 'connected' && !demoMode)} onClick={probeDetailedMetrics}>
              <HardDrive size={14} /> {detailBusy ? '采集中 (1s)…' : '采集磁盘与 I/O'}
            </button>
          </div>
          {detailErr && <Notice tone="red">{detailErr}</Notice>}
          {detailSnap && (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>挂载点</th><th>设备 / 文件系统</th><th>类型</th><th>已用 / 总容量</th><th>使用率</th></tr></thead>
                  <tbody>
                    {detailSnap.mounts.map(mt => (
                      <tr key={mt.mount}>
                        <td className="mono"><b>{mt.mount}</b></td>
                        <td className="mono dim">{mt.fs}</td>
                        <td className="mono">{mt.type}</td>
                        <td className="mono">{formatBytes(mt.usedBytes)} / {formatBytes(mt.totalBytes)}</td>
                        <td style={{ minWidth: 140 }}>
                          <div className="row" style={{ gap: 8 }}>
                            <div style={{ flex: 1 }}><ProgressBar value={mt.usePct} tone={mt.usePct >= 85 ? 'red' : mt.usePct >= 70 ? 'amber' : 'green'} /></div>
                            <span className="mono">{mt.usePct}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card stack-sm">
                <b>块设备读写速率（/proc/diskstats · {detailSnap.capturedAt}）</b>
                {detailSnap.blockIo.length === 0 ? (
                  <div className="dim" style={{ fontSize: 12.5 }}>容器或当前内核未暴露块设备计数，或 1 秒窗口内无块设备统计项。</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>块设备</th><th>读速率</th><th>写速率</th></tr></thead>
                      <tbody>
                        {detailSnap.blockIo.map(b => (
                          <tr key={b.device}>
                            <td className="mono"><b>{b.device}</b></td>
                            <td className="mono green">{formatRate(b.readBps)}</td>
                            <td className="mono blue">{formatRate(b.writeBps)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* R20: Per-NIC Breakdown & Hide Virtual Interfaces (UI-F06) */}
      {subTab === 'net' && (
        <div className="stack">
          <div className="card between">
            <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
              <b>按单张网卡收发速率（R20）</b>
              <label className="row dim" style={{ gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={hideVirtualNics} onChange={e => setHideVirtualNics(e.target.checked)} />
                隐藏虚拟网卡（lo / docker / veth / br-*）
              </label>
            </div>
            <button type="button" className="btn btn-primary" disabled={detailBusy || (tab.status !== 'connected' && !demoMode)} onClick={probeDetailedMetrics}>
              <Network size={14} /> {detailBusy ? '采集中 (1s)…' : '刷新网卡流量'}
            </button>
          </div>
          {detailErr && <Notice tone="red">{detailErr}</Notice>}
          {detailSnap && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>网卡</th><th>状态</th><th>分类</th><th>IP 地址</th><th>接收 (Rx)</th><th>发送 (Tx)</th></tr></thead>
                <tbody>
                  {detailSnap.nics.filter(n => !hideVirtualNics || !n.isVirtual).map(n => (
                    <tr key={n.name}>
                      <td className="mono"><b>{n.name}</b></td>
                      <td><Tag tone={n.state === 'UP' ? 'green' : 'gray'}>{n.state}</Tag></td>
                      <td>{n.isVirtual ? <Tag tone="gray">虚拟</Tag> : <Tag tone="blue">主网卡</Tag>}</td>
                      <td className="mono">{n.ip}</td>
                      <td className="mono purple">↓ {formatRate(n.rxBps)}</td>
                      <td className="mono blue">↑ {formatRate(n.txBps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* R19: Custom Alert Rules & Events (UI-F07 / F08 / F09) */}
      {subTab === 'alerts' && (
        <div className="stack">
          <div className="card stack">
            <b>新增告警阈值规则（R19：持续超限触发 + 去重 + 恢复通知）</b>
            <div className="grid-4">
              <div className="field">
                <label className="field-label">监控指标</label>
                <select className="select-control" value={newRuleMetric} onChange={e => setNewRuleMetric(e.target.value as AlertMetricKey)}>
                  {Object.entries(METRIC_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v.name} ({v.unit})</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">告警阈值 ({METRIC_LABELS[newRuleMetric].unit})</label>
                <input className="input-control mono" type="number" value={newRuleThreshold} onChange={e => setNewRuleThreshold(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">恢复阈值 ({METRIC_LABELS[newRuleMetric].unit})</label>
                <input className="input-control mono" type="number" value={newRuleRecovery} onChange={e => setNewRuleRecovery(e.target.value)} />
              </div>
              <div className="field">
                <label className="field-label">持续时长 (秒)</label>
                <input className="input-control mono" type="number" value={newRuleDuration} onChange={e => setNewRuleDuration(e.target.value)} />
              </div>
            </div>
            <div className="between">
              <label className="row" style={{ gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={newRuleScopeAll} onChange={e => setNewRuleScopeAll(e.target.checked)} />
                <span>应用于全部已连接主机（取消勾选则仅针对当前主机 {profile?.name || tab.title}）</span>
              </label>
              <button type="button" className="btn btn-primary" onClick={createAlertRule}>
                <Plus size={14} /> 添加告警规则
              </button>
            </div>
          </div>

          <div className="card stack-sm">
            <b>已配置规则（{alertRules.length}）</b>
            {alertRules.length === 0 ? (
              <div className="dim" style={{ fontSize: 12.5 }}>尚未配置自定义告警规则。</div>
            ) : (
              alertRules.map(r => {
                const meta = METRIC_LABELS[r.metric]
                const scopeName = r.hostId ? (profiles.find(p => p.id === r.hostId)?.name || '指定主机') : '全部主机'
                return (
                  <div key={r.id} className="list-row">
                    <div style={{ flex: 1 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <b>{meta.name} ≥ {r.threshold}{meta.unit}</b>
                        <Tag tone={r.enabled ? (r.silenced ? 'amber' : 'green') : 'gray'}>
                          {!r.enabled ? '已停用' : r.silenced ? '静默中' : '生效中'}
                        </Tag>
                        <Tag tone="blue">{scopeName}</Tag>
                      </div>
                      <div className="dim" style={{ fontSize: 12 }}>
                        连续超过 {r.durationSec} 秒触发 · 降至 ≤ {r.recoveryThreshold}{meta.unit} 自动恢复
                      </div>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => onSaveAlertRule({ ...r, silenced: !r.silenced })}>
                        {r.silenced ? <Bell size={13} /> : <BellOff size={13} />} {r.silenced ? '取消静默' : '静默'}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => onSaveAlertRule({ ...r, enabled: !r.enabled })}>
                        {r.enabled ? '停用' : '启用'}
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteAlertRule(r.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          <div className="card stack-sm">
            <div className="between">
              <b>告警触发与恢复记录（{alertEvents.length}）</b>
              {alertEvents.length > 0 && (
                <button type="button" className="btn btn-sm" onClick={onClearAlertEvents}>清空记录</button>
              )}
            </div>
            {alertEvents.length === 0 ? (
              <div className="dim" style={{ fontSize: 12.5 }}>暂无告警触发记录。</div>
            ) : (
              alertEvents.slice(0, 30).map(ev => (
                <div key={ev.id} className="list-row">
                  <Tag tone={ev.state === 'firing' ? 'red' : 'green'}>{ev.state === 'firing' ? '触发告警' : '已恢复'}</Tag>
                  <div style={{ flex: 1 }}>
                    <b>{ev.hostName}</b> · {METRIC_LABELS[ev.metric].name} 当前 <b>{ev.value}{METRIC_LABELS[ev.metric].unit}</b>（阈值 {ev.threshold}{METRIC_LABELS[ev.metric].unit}）
                  </div>
                  <span className="mono dim" style={{ fontSize: 12 }}>{ev.time}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
