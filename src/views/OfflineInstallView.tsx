import React, { useState } from 'react'
import { Download, FolderOpen, Package, RefreshCw, ShieldCheck, Trash2, Upload } from 'lucide-react'
import {
  buildOfflineCleanupCommand,
  buildOfflineInstallCommand,
  buildOfflinePreflightCommand,
  buildOfflineProbeCommand,
  parseOfflinePreflight,
  parseOfflineProbe,
} from '../core/remoteOps.ts'
import { formatBytes, formatTimestamp, redactLogText, uid } from '../core/store.ts'
import type {
  HostProfile,
  OfflineHostProbe,
  OfflineInstallRecord,
  OfflineLocalFile,
  OfflinePreflightResult,
  SessionTab,
} from '../core/types.ts'
import { Notice, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface Props {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  history: OfflineInstallRecord[]
  demoMode: boolean
  onRecordInstall: (rec: OfflineInstallRecord) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

export function OfflineInstallView({
  sessionTabs,
  profiles,
  history,
  demoMode,
  onRecordInstall,
  onAddNotification,
}: Props) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [selectedTabId, setSelectedTabId] = useState(sshSessions[0]?.tabId || '')
  const activeSession = sshSessions.find(s => s.tabId === selectedTabId) || sshSessions[0] || null
  const activeProfile = profiles.find(p => p.id === activeSession?.profileId)

  const [step, setStep] = useState<'probe' | 'files' | 'preflight' | 'confirm' | 'done'>('probe')
  const [probe, setProbe] = useState<OfflineHostProbe | null>(null)
  const [files, setFiles] = useState<OfflineLocalFile[]>([])
  const [preflight, setPreflight] = useState<OfflinePreflightResult | null>(null)
  const [installResult, setInstallResult] = useState<OfflineInstallRecord | null>(null)
  const [confirmAck, setConfirmAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function probeHost() {
    if (!activeSession?.runtimeId || demoMode) return
    setError('')
    setBusy(true)
    try {
      const res = await bridge.exec(activeSession.runtimeId, buildOfflineProbeCommand(), 15_000)
      const parsed = parseOfflineProbe(res.stdout, activeProfile?.name || activeSession.title, activeProfile?.host || '')
      setProbe(parsed)
      setPreflight(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function addLocalPackages() {
    setError('')
    try {
      const picked = await bridge.pickFiles({
        title: '选择断网安装离线包及依赖（.deb / .rpm）',
        inspect: true,
      })
      if (!picked.length) return
      const mapped: OfflineLocalFile[] = picked.map(f => ({
        id: uid('offpkg'),
        name: f.name,
        localPath: f.path,
        size: f.size,
        sha256: f.sha256,
        expectedSha256: '',
        digestVerified: false,
      }))
      setFiles(prev => [...prev, ...mapped])
      setPreflight(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function uploadAndPreflight() {
    if (!activeSession?.runtimeId || !probe || probe.pkgFormat === 'unknown' || !files.length || demoMode) return
    setError('')
    setBusy(true)
    const taskId = `off_${Date.now().toString(36)}`
    const remoteDir = `/tmp/wyl-offline-${taskId}`
    try {
      await bridge.sftpMkdir(activeSession.runtimeId, remoteDir)
      for (const f of files) {
        await bridge.sftpUpload(activeSession.runtimeId, f.localPath, `${remoteDir}/${f.name}`, 'overwrite')
      }
      const cmd = buildOfflinePreflightCommand(remoteDir, files.map(f => f.name), probe.pkgFormat)
      const res = await bridge.exec(activeSession.runtimeId, cmd, 60_000)
      const parsed = parseOfflinePreflight(res.stdout, taskId, remoteDir, files)
      setPreflight(parsed)
      setStep('preflight')
      setConfirmAck(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function executeInstall() {
    if (!activeSession?.runtimeId || !probe || probe.pkgFormat === 'unknown' || !preflight?.passed || !confirmAck) return
    setError('')
    setBusy(true)
    const startedAt = formatTimestamp()
    try {
      const cmd = buildOfflineInstallCommand(preflight.remoteDir, files.map(f => f.name), probe.pkgFormat)
      const res = await bridge.exec(activeSession.runtimeId, cmd, 120_000)
      let cleaned = false
      try {
        await bridge.exec(activeSession.runtimeId, buildOfflineCleanupCommand(preflight.remoteDir), 10_000)
        cleaned = true
      } catch {
        // leave cleaned=false
      }
      const ok = res.code === 0
      const rec: OfflineInstallRecord = {
        id: preflight.taskId,
        hostName: probe.hostName,
        hostAddr: probe.hostAddr,
        pkgFormat: probe.pkgFormat.toUpperCase(),
        files: files.map(f => f.name),
        status: ok ? 'success' : 'failed',
        startedAt,
        finishedAt: formatTimestamp(),
        cleaned,
        logs: redactLogText([res.stdout, res.stderr].filter(Boolean).join('\n')),
        recoveryAdvice: ok
          ? []
          : [
              '系统软件包安装未自动回滚，请根据上方包管理器日志核对已解包/已变更项。',
              probe.pkgFormat === 'deb'
                ? '可先在隔离终端执行 dpkg --audit 检查半配置状态，必要时准备旧版本 .deb 恢复。'
                : '可先执行 rpm -qa 核对已变更版本，准备对应旧版本 .rpm 恢复。',
            ],
      }
      setInstallResult(rec)
      onRecordInstall(rec)
      setStep('done')
      onAddNotification(ok ? 'green' : 'red', ok ? '离线软件安装完成' : '离线软件安装未完成', `${probe.hostName} · ${files.length} 个包`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">离线安装（系统软件包）</h1>
          <div className="page-hint">F06 面向断网 Linux 服务器安装 DEB / RPM 系统软件包 · 业务应用请前往「项目部署」</div>
        </div>
      </div>

      <StepBar
        steps={['目标主机检测', '选择离线包', '上传与离线预检', '确认变更', '安装与清理']}
        current={step === 'probe' ? 0 : step === 'files' ? 1 : step === 'preflight' ? 2 : step === 'confirm' ? 3 : 4}
      />

      {error && <Notice tone="red">{error}</Notice>}

      {!activeSession ? (
        <Notice tone="amber">当前没有已连接的 SSH 会话。请先连接到断网目标 Linux 服务器，再执行真实环境探测。</Notice>
      ) : (
        <div className="stack">
          {/* Step 0: Probe */}
          <div className="card stack">
            <div className="between">
              <div className="row">
                <b>目标服务器</b>
                <select
                  className="select-control"
                  style={{ width: 'auto', minHeight: 32 }}
                  value={activeSession.tabId}
                  onChange={e => {
                    setSelectedTabId(e.target.value)
                    setProbe(null)
                    setPreflight(null)
                    setStep('probe')
                  }}
                >
                  {sshSessions.map(s => <option key={s.tabId} value={s.tabId}>{s.title}</option>)}
                </select>
              </div>
              <button type="button" className="btn btn-primary" disabled={busy || demoMode} onClick={probeHost}>
                <RefreshCw size={14} /> {busy ? '探测中…' : '探测系统与包管理器'}
              </button>
            </div>
            <div className="dim" style={{ fontSize: 12.5 }}>
              严格依据远端实测结果识别发行版、架构、包格式与权限，绝不按主机名或 IP 推断。切换主机后须重新检测。
            </div>
          </div>

          {probe && (
            <div className="grid-2">
              <div className="card pair-list">
                <div className="pair-row"><span className="dim">操作系统</span><span>{probe.osName}</span></div>
                <div className="pair-row"><span className="dim">CPU 架构</span><span className="mono">{probe.arch}</span></div>
                <div className="pair-row"><span className="dim">内核版本</span><span className="mono">{probe.kernel}</span></div>
                <div className="pair-row"><span className="dim">/tmp 可用空间</span><span className="mono">{formatBytes(probe.freeBytes)}</span></div>
              </div>
              <div className="card pair-list">
                <div className="pair-row"><span className="dim">识别包格式</span><Tag tone={probe.pkgFormat === 'unknown' ? 'red' : 'green'}>{probe.pkgFormat.toUpperCase()}</Tag></div>
                <div className="pair-row"><span className="dim">本地包管理器</span><span className="mono">{probe.pkgManager}</span></div>
                <div className="pair-row"><span className="dim">安装权限</span><Tag tone={probe.hasPrivilege ? 'green' : 'red'}>{probe.hasPrivilege ? '已具备' : '权限不足'}</Tag></div>
                <div className="pair-row"><span className="dim">权限说明</span><span className="dim">{probe.privilegeDetail}</span></div>
              </div>
            </div>
          )}

          {probe && step === 'probe' && (
            <div className="between">
              <span className="dim">在线仓库保持禁用，仅使用本机选择的离线包与依赖。</span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={probe.pkgFormat === 'unknown' || !probe.hasPrivilege}
                onClick={() => setStep('files')}
              >
                <FolderOpen size={14} /> 下一步：选择 {probe.pkgFormat.toUpperCase()} 离线包
              </button>
            </div>
          )}

          {/* Step 1: Select files */}
          {probe && step === 'files' && (
            <div className="card stack">
              <div className="between">
                <b>已选本机离线包（{files.length} 个 · {probe.pkgFormat.toUpperCase()}）</b>
                <button type="button" className="btn" onClick={addLocalPackages}><FolderOpen size={14} /> 添加本地包</button>
              </div>
              {files.length === 0 ? (
                <Notice tone="blue">请选择本机准备好的 .{probe.pkgFormat} 安装包及其离线依赖文件，系统将自动计算本地 SHA-256。</Notice>
              ) : (
                files.map(f => (
                  <div className="list-row" key={f.id}>
                    <div className="list-icon"><Package size={16} /></div>
                    <div style={{ flex: 1 }}>
                      <b className="mono">{f.name}</b> <span className="dim">({formatBytes(f.size)})</span>
                      <div className="mono dim" style={{ fontSize: 11.5 }}>SHA-256: {f.sha256}</div>
                    </div>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => setFiles(prev => prev.filter(x => x.id !== f.id))}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
              <div className="between">
                <button type="button" className="btn" onClick={() => setStep('probe')}>上一步</button>
                <button type="button" className="btn btn-primary" disabled={!files.length || busy} onClick={uploadAndPreflight}>
                  <Upload size={14} /> {busy ? '上传并离线预检中…' : '上传到临时目录并离线预检'}
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Preflight */}
          {preflight && (step === 'preflight' || step === 'confirm') && (
            <div className="stack">
              {preflight.passed ? (
                <Notice tone="green">所有离线包 SHA-256 校验一致，禁用在线仓库预检通过，无缺失依赖。</Notice>
              ) : (
                <Notice tone="red">{preflight.error}</Notice>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>文件名</th><th>本机 SHA-256</th><th>远端 SHA-256</th><th>校验结果</th></tr>
                  </thead>
                  <tbody>
                    {preflight.checksumResults.map(c => (
                      <tr key={c.name}>
                        <td className="mono"><b>{c.name}</b></td>
                        <td className="mono dim">{c.localSha256.slice(0, 14)}…</td>
                        <td className="mono dim">{c.remoteSha256 ? `${c.remoteSha256.slice(0, 14)}…` : '未取得'}</td>
                        <td>{c.matched ? <Tag tone="green">一致</Tag> : <Tag tone="red">不一致</Tag>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {preflight.missingDependencies.length > 0 && (
                <div className="card stack">
                  <b className="red">缺失依赖清单（已禁止静默联网与强装）</b>
                  <div className="code-box"><pre>{preflight.missingDependencies.join('\n')}</pre></div>
                </div>
              )}

              <div className="code-box">
                <div className="code-box-head"><span>离线预检完整输出（--dry-run / --test）</span></div>
                <pre>{preflight.rawOutput || '无输出'}</pre>
              </div>

              {step === 'preflight' && (
                <div className="between">
                  <button type="button" className="btn" onClick={() => setStep('files')}>返回补充或更换包</button>
                  <button type="button" className="btn btn-primary" disabled={!preflight.passed} onClick={() => setStep('confirm')}>
                    <ShieldCheck size={14} /> 下一步：确认安装变更
                  </button>
                </div>
              )}

              {step === 'confirm' && (
                <div className="card stack">
                  <Notice tone="amber">系统软件包安装可能影响关联服务，首版不承诺系统级一键回滚。请确认已核对变更清单并准备恢复方案。</Notice>
                  <label className="checkbox-label">
                    <input type="checkbox" checked={confirmAck} onChange={e => setConfirmAck(e.target.checked)} />
                    我已确认在 <b>{probe?.hostName}</b> 上离线安装这 {files.length} 个 {probe?.pkgFormat.toUpperCase()} 包。
                  </label>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => setStep('preflight')}>返回</button>
                    <button type="button" className="btn btn-danger" disabled={!confirmAck || busy} onClick={executeInstall}>
                      <Package size={14} /> {busy ? '正在离线安装…' : `确认安装 ${files.length} 个包`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 4: Done */}
          {step === 'done' && installResult && (
            <div className="stack">
              <Notice tone={installResult.status === 'success' ? 'green' : 'red'}>
                {installResult.status === 'success'
                  ? `离线安装成功（${installResult.files.length} 个包），临时目录${installResult.cleaned ? '已自动清理' : '需手工检查'}。`
                  : '离线安装未全部完成，请查看日志与恢复建议。'}
              </Notice>
              <div className="code-box">
                <div className="code-box-head">
                  <span>脱敏安装日志</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => bridge.saveExportText(`offline-install-${installResult.id}.log`, installResult.logs)}
                  >
                    <Download size={13} /> 导出日志
                  </button>
                </div>
                <pre>{installResult.logs}</pre>
              </div>
              {installResult.recoveryAdvice.length > 0 && (
                <div className="card stack">
                  <b>恢复建议</b>
                  {installResult.recoveryAdvice.map((a, i) => <div key={i} className="dim">• {a}</div>)}
                </div>
              )}
              <div>
                <button type="button" className="btn btn-primary" onClick={() => { setFiles([]); setPreflight(null); setInstallResult(null); setStep('probe') }}>
                  完成并返回
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="card stack">
          <b>离线安装历史（{history.length}）</b>
          {history.slice(0, 6).map(r => (
            <div className="list-row" key={r.id}>
              <div style={{ flex: 1 }}>
                <b>{r.hostName}</b> <span className="mono dim">· {r.pkgFormat} · {r.files.join(', ')}</span>
                <div className="dim mono" style={{ fontSize: 11.5 }}>{r.startedAt}</div>
              </div>
              <Tag tone={r.status === 'success' ? 'green' : 'red'}>{r.status === 'success' ? '成功' : '失败'}</Tag>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
