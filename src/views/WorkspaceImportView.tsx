import React, { useState } from 'react'
import {
  CheckCircle2,
  ClipboardPaste,
  Download,
  FolderKanban,
  FolderOpen,
  Layers,
  LayoutGrid,
  Plug,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  exportSessionsSanitizedJson,
  parseXTerminalClipboard,
  previewBatchSessionImport,
  type ImportPreviewItem,
} from '../core/advancedOps.ts'
import { formatTimestamp, uid } from '../core/store.ts'
import type { HostGroup, HostProfile, SessionTab, WorkspacePreset } from '../core/types.ts'
import { EmptyState, Modal, Notice, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

// ============================================================================
// R40 & R30: Batch Import/Export & XTerminal Clipboard Import (UI-A17/A18/A19)
// ============================================================================

export function BatchImportExportView({
  profiles,
  groups,
  onApplyBatchImport,
  onAddNotification,
}: {
  profiles: HostProfile[]
  groups: HostGroup[]
  onApplyBatchImport: (items: ImportPreviewItem[]) => { added: number; merged: number; skipped: number }
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const [subTab, setSubTab] = useState<'import' | 'xterminal' | 'export'>('import')

  // R40 JSON 3-step import
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [rawJson, setRawJson] = useState('')
  const [previewRows, setPreviewRows] = useState<ImportPreviewItem[]>([])
  const [importError, setImportError] = useState('')
  const [importSummary, setImportSummary] = useState<{ added: number; merged: number; skipped: number } | null>(null)

  // R30 XTerminal clipboard import
  const [clipText, setClipText] = useState('')
  const [clipResult, setClipResult] = useState<ReturnType<typeof parseXTerminalClipboard> | null>(null)

  async function pickImportFile() {
    setImportError('')
    try {
      const file = await bridge.pickAndReadTextFile('选择导出的会话 JSON 文件', [
        { name: 'JSON 会话清单', extensions: ['json'] },
      ])
      if (!file) return
      setRawJson(file.content)
      const rows = previewBatchSessionImport(file.content, profiles)
      setPreviewRows(rows)
      setStep(1)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    }
  }

  function parsePastedJson() {
    setImportError('')
    try {
      const rows = previewBatchSessionImport(rawJson, profiles)
      setPreviewRows(rows)
      setStep(1)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    }
  }

  function executeImport() {
    const res = onApplyBatchImport(previewRows)
    setImportSummary(res)
    setStep(2)
    onAddNotification('green', '批量导入完成（未自动发起连接）', `新增 ${res.added} 台，合并标签 ${res.merged} 台，跳过 ${res.skipped} 台`)
  }

  async function exportAllSessions() {
    const json = exportSessionsSanitizedJson(profiles, groups)
    const saved = await bridge.saveExportText(`wyl-ops-sessions-${formatTimestamp().slice(0, 10)}.json`, json)
    if (saved) onAddNotification('green', '已导出脱敏会话清单', saved.path)
  }

  function parseXTerminal() {
    const parsed = parseXTerminalClipboard(clipText)
    setClipResult(parsed)
  }

  function importXTerminalItems() {
    if (!clipResult?.items.length) return
    const syntheticJson = JSON.stringify({ sessions: clipResult.items })
    const rows = previewBatchSessionImport(syntheticJson, profiles)
    const res = onApplyBatchImport(rows)
    onAddNotification('green', '已从剪贴板导入主机（未自动连接）', `新增 ${res.added} 台，合并 ${res.merged} 台，跳过 ${res.skipped} 台`)
    setClipText('')
    setClipResult(null)
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">会话批量导入与脱敏导出</h1>
          <div className="page-hint">R40 / R30：导入过程自动校验去重并支持单条策略覆盖，绝不自动发起网络连接，且自动剔除密码与私钥内容</div>
        </div>
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'import' ? 'active' : ''}`} onClick={() => setSubTab('import')}>批量导入 JSON (R40)</button>
        <button type="button" className={`subtab-btn ${subTab === 'xterminal' ? 'active' : ''}`} onClick={() => setSubTab('xterminal')}>XTerminal 剪贴板导入 (R30)</button>
        <button type="button" className={`subtab-btn ${subTab === 'export' ? 'active' : ''}`} onClick={() => setSubTab('export')}>脱敏导出会话 ({profiles.length})</button>
      </div>

      {subTab === 'import' && (
        <div className="stack">
          <StepBar steps={['选择文件或粘贴', '校验去重与策略确认', '完成导入']} current={step} />
          {importError && <Notice tone="red">{importError}</Notice>}

          {step === 0 && (
            <div className="card stack">
              <div className="between">
                <b>第 1 步：选择会话 JSON 文件或直接粘贴内容</b>
                <button type="button" className="btn btn-primary" onClick={pickImportFile}>
                  <Upload size={14} /> 从本机选择 JSON 文件
                </button>
              </div>
              <textarea
                className="textarea-control mono"
                rows={8}
                value={rawJson}
                onChange={e => setRawJson(e.target.value)}
                placeholder={'{\n  "sessions": [\n    { "name": "app-01", "protocol": "ssh", "host": "192.168.10.20", "port": 22, "username": "ops", "tags": ["核心"] }\n  ]\n}'}
              />
              <div className="between">
                <span className="dim" style={{ fontSize: 12.5 }}>按「协议 + 主机 + 端口 + 用户名」自动检测重复连接，所有密码字段将被忽略。</span>
                <button type="button" className="btn btn-primary" disabled={!rawJson.trim()} onClick={parsePastedJson}>
                  下一步：预览与校验
                </button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="card stack">
              <div className="between">
                <b>第 2 步：核对校验结果（共 {previewRows.length} 条）</b>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setStep(0)}>上一步</button>
                  <button type="button" className="btn btn-primary" onClick={executeImport}>
                    <CheckCircle2 size={14} /> 确认导入到本机
                  </button>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>名称</th><th>协议与地址</th><th>分组 / 标签</th><th>校验状态</th><th>执行动作</th></tr>
                  </thead>
                  <tbody>
                    {previewRows.map(row => (
                      <tr key={row.index}>
                        <td><b>{row.name}</b></td>
                        <td className="mono">{row.protocol.toUpperCase()} · {row.username ? `${row.username}@` : ''}{row.host}:{row.port}</td>
                        <td className="dim">{row.groupName || '默认分组'} · {row.tags.join(', ') || '无标签'}</td>
                        <td>
                          <Tag tone={row.status === 'valid' ? 'green' : row.status === 'tag_conflict' ? 'amber' : row.status === 'duplicate' ? 'gray' : 'red'}>
                            {row.reason}
                          </Tag>
                        </td>
                        <td>
                          {row.status === 'invalid' ? (
                            <span className="dim">跳过（无效）</span>
                          ) : (
                            <select
                              className="select-control"
                              style={{ height: 28, fontSize: 12 }}
                              value={row.action}
                              onChange={e =>
                                setPreviewRows(prev =>
                                  prev.map(x => (x.index === row.index ? { ...x, action: e.target.value as ImportPreviewItem['action'] } : x)),
                                )
                              }
                            >
                              <option value="add">新增主机</option>
                              {row.existingId && <option value="merge_tags">合并标签到已有记录</option>}
                              <option value="skip">跳过</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 2 && importSummary && (
            <div className="card stack">
              <Notice tone="green">
                批量导入已完成：新增 <b>{importSummary.added}</b> 条，合并标签 <b>{importSummary.merged}</b> 条，跳过 <b>{importSummary.skipped}</b> 条。导入的主机均保持未连接状态。
              </Notice>
              <div>
                <button type="button" className="btn" onClick={() => { setStep(0); setRawJson(''); setPreviewRows([]); setImportSummary(null) }}>
                  继续导入其他文件
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'xterminal' && (
        <div className="card stack">
          <b>从 XTerminal 文本或 JSON 剪贴板导入（R30）</b>
          <Notice tone="blue">
            支持粘贴多条主机描述（如 <code>name: web-02</code>、<code>host: 192.168.1.20</code>、<code>port: 22</code>、<code>user: ops</code>）或 JSON 数组。任何包含 <code>password</code> / <code>privateKey</code> 的字段会被自动忽略且不落盘。
          </Notice>
          <textarea
            className="textarea-control mono"
            rows={7}
            value={clipText}
            onChange={e => setClipText(e.target.value)}
            placeholder={'name: app-edge\nhost: 192.168.50.11\nport: 22\nuser: ops\ntags: 边缘, 网关'}
          />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={!clipText.trim()} onClick={parseXTerminal}>
              <ClipboardPaste size={14} /> 解析预览
            </button>
          </div>

          {clipResult && (
            <div className="stack-sm">
              {clipResult.unrecognizedFields.length > 0 && (
                <Notice tone="amber">
                  以下未识别字段已安全跳过：{clipResult.unrecognizedFields.join('、')}
                </Notice>
              )}
              {clipResult.items.length === 0 ? (
                <Notice tone="red">未能从输入文本中识别出有效的主机地址（host / ip）。</Notice>
              ) : (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>名称</th><th>协议</th><th>地址</th><th>用户名</th><th>标签</th></tr></thead>
                      <tbody>
                        {clipResult.items.map((it, i) => (
                          <tr key={i}>
                            <td><b>{it.name}</b></td>
                            <td className="mono">{it.protocol.toUpperCase()}</td>
                            <td className="mono">{it.host}:{it.port}</td>
                            <td className="mono">{it.username || '—'}</td>
                            <td>{it.tags.join(', ') || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <button type="button" className="btn btn-primary" onClick={importXTerminalItems}>
                      <Plus size={14} /> 导入 {clipResult.items.length} 条记录（不自动连接）
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'export' && (
        <div className="card stack">
          <b>脱敏导出全部会话资料（R40）</b>
          <Notice tone="green">
            导出文件仅包含主机名称、协议、地址、端口、用户名、认证方式、分组名、标签与跳板机链，<b>自动排除密码、私钥内容、私钥口令与终端命令历史</b>。
          </Notice>
          <div className="between">
            <span className="dim">当前可导出 <b>{profiles.length}</b> 台主机资料（覆盖 {groups.length} 个分组）。</span>
            <button type="button" className="btn btn-primary" disabled={profiles.length === 0} onClick={exportAllSessions}>
              <Download size={14} /> 导出脱敏 JSON
            </button>
          </div>
          {profiles.length > 0 && (
            <div className="code-box" style={{ maxHeight: 300, overflow: 'auto' }}>
              <div className="code-box-head"><span>导出内容预览</span></div>
              <pre>{exportSessionsSanitizedJson(profiles, groups)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ============================================================================
// R41: Recoverable Hybrid Workspaces View (UI-A15 / UI-A16)
// ============================================================================

export function WorkspacesView({
  workspaces,
  sessionTabs,
  profiles,
  groups,
  currentSplitMode,
  sftpDirs = {},
  onSaveWorkspace,
  onDeleteWorkspace,
  onRestoreWorkspaceLayout,
  onConnectProfile,
  onOpenSftpDir,
  onAddNotification,
}: {
  workspaces: WorkspacePreset[]
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  groups: HostGroup[]
  currentSplitMode: 'single' | 'vertical' | 'horizontal'
  sftpDirs?: Record<string, string>
  onSaveWorkspace: (ws: WorkspacePreset) => void
  onDeleteWorkspace: (id: string) => void
  onRestoreWorkspaceLayout: (ws: WorkspacePreset) => void
  onConnectProfile: (profile: HostProfile) => void
  onOpenSftpDir?: (profileId: string, remotePath: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}) {
  const openSessions = sessionTabs.filter(t => t.kind === 'session' && t.profileId)
  const [name, setName] = useState('')
  const [splitMode, setSplitMode] = useState<'single' | 'vertical' | 'horizontal'>(currentSplitMode)
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>(() =>
    openSessions.map(s => s.profileId!).filter(Boolean),
  )
  const [customSftpDirs, setCustomSftpDirs] = useState<Record<string, string>>(() => ({ ...sftpDirs }))
  const [restoreTarget, setRestoreTarget] = useState<WorkspacePreset | null>(null)

  function saveNewPreset() {
    if (!name.trim() || !selectedProfileIds.length) return
    const uniqueIds = [...new Set(selectedProfileIds)]
    const savedSftpDirs = uniqueIds
      .map(pid => ({ profileId: pid, remotePath: (customSftpDirs[pid] ?? sftpDirs[pid] ?? '').trim() }))
      .filter(x => x.remotePath.length > 0)
    const ws: WorkspacePreset = {
      id: uid('ws'),
      name: name.trim(),
      groupId: groups[0]?.id || '',
      splitMode,
      splitRatio: 50,
      sessionProfileIds: uniqueIds,
      sftpDirectories: savedSftpDirs,
      savedAt: formatTimestamp(),
    }
    onSaveWorkspace(ws)
    setName('')
    onAddNotification(
      'green',
      '工作区预设已保存',
      `${ws.name}（${ws.sessionProfileIds.length} 台主机，${savedSftpDirs.length} 个 SFTP 目录，不含密码与屏幕输出）`,
    )
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">可恢复混合工作区预设</h1>
          <div className="page-hint">R41：保存常用多主机标签与分屏布局；恢复时逐台呈现「待认证」清单，不缓存密码且不自动重放命令</div>
        </div>
      </div>

      <div className="card stack">
        <b>保存当前工作区为预设</b>
        <div className="grid-2">
          <div className="field">
            <label className="field-label">预设名称</label>
            <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 生产发布巡检工作区" />
          </div>
          <div className="field">
            <label className="field-label">恢复时的终端分屏布局</label>
            <select className="select-control" value={splitMode} onChange={e => setSplitMode(e.target.value as WorkspacePreset['splitMode'])}>
              <option value="single">单屏模式</option>
              <option value="vertical">左右分屏（双主机并排）</option>
              <option value="horizontal">上下分屏</option>
            </select>
          </div>
        </div>
        <div className="stack-sm">
          <label className="field-label">包含的主机列表（勾选 {selectedProfileIds.length} 台）</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {profiles.map(p => {
              const checked = selectedProfileIds.includes(p.id)
              return (
                <label key={p.id} className="check-chip">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedProfileIds(prev => (prev.includes(p.id) ? prev.filter(x => x !== p.id) : [...prev, p.id]))
                    }
                  />
                  <span>{p.name}</span>
                  <span className="mono dim" style={{ fontSize: 11 }}>{p.host}</span>
                </label>
              )
            })}
            {profiles.length === 0 && <span className="dim">尚未保存任何主机配置</span>}
          </div>
        </div>
        {selectedProfileIds.length > 0 && (
          <div className="stack-sm">
            <label className="field-label">关联 SFTP 工作目录（自动带入最近访问路径，也可手动指定）</label>
            <div className="grid-2">
              {selectedProfileIds.map(pid => {
                const p = profiles.find(x => x.id === pid)
                if (!p) return null
                const val = customSftpDirs[pid] ?? sftpDirs[pid] ?? ''
                return (
                  <div key={pid} className="row" style={{ gap: 8 }}>
                    <span style={{ minWidth: 96, fontSize: 12.5 }}>{p.name}</span>
                    <input
                      className="input-control mono"
                      style={{ height: 30, fontSize: 12 }}
                      value={val}
                      onChange={e => setCustomSftpDirs(prev => ({ ...prev, [pid]: e.target.value }))}
                      placeholder="例如 /opt/app（留空不保存）"
                    />
                  </div>
                )
              })}
            </div>
          </div>
        )}
        <div className="between">
          <span className="dim" style={{ fontSize: 12 }}>仅保存主机引用、布局比例与 SFTP 路径，不保存登录密码或历史输出。</span>
          <button type="button" className="btn btn-primary" disabled={!name.trim() || !selectedProfileIds.length} onClick={saveNewPreset}>
            <Save size={14} /> 保存工作区预设
          </button>
        </div>
      </div>

      <div className="card stack-sm">
        <b>已保存工作区预设（{workspaces.length}）</b>
        {workspaces.length === 0 ? (
          <EmptyState icon={<FolderKanban size={24} />} title="暂无工作区预设" description="勾选常用巡检或发布主机并保存布局，下次一键打开待认证清单。" />
        ) : (
          workspaces.map(ws => {
            const matched = ws.sessionProfileIds.map(id => profiles.find(p => p.id === id)).filter(Boolean) as HostProfile[]
            return (
              <div key={ws.id} className="list-row">
                <div className="list-icon"><LayoutGrid size={17} /></div>
                <div style={{ flex: 1 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <b>{ws.name}</b>
                    <Tag tone="blue">{ws.splitMode === 'single' ? '单屏' : ws.splitMode === 'vertical' ? '左右分屏' : '上下分屏'}</Tag>
                    <Tag tone="gray">{matched.length} 台主机</Tag>
                    {ws.sftpDirectories?.length > 0 && (
                      <Tag tone="green">{ws.sftpDirectories.length} 个 SFTP 目录</Tag>
                    )}
                  </div>
                  <div className="dim" style={{ fontSize: 12 }}>
                    {matched.map(p => p.name).join(' · ') || '关联主机已移除'}
                    {ws.sftpDirectories?.length > 0 && ` · 目录：${ws.sftpDirectories.map(d => d.remotePath).join(', ')}`}
                    {` · 保存于 ${ws.savedAt}`}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      onRestoreWorkspaceLayout(ws)
                      setRestoreTarget(ws)
                    }}
                  >
                    <Layers size={13} /> 恢复工作区
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteWorkspace(ws.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Restore Checklist Modal (UI-A16) */}
      {restoreTarget && (
        <Modal
          title={`恢复工作区 · ${restoreTarget.name}`}
          subtitle="已恢复分屏布局偏好。请按需对下列主机逐台完成身份认证，不会自动重放任何历史命令"
          onClose={() => setRestoreTarget(null)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setRestoreTarget(null)}>完成</button>}
        >
          <div className="stack-sm">
            {restoreTarget.sessionProfileIds.map(pid => {
              const p = profiles.find(x => x.id === pid)
              if (!p) return null
              const open = sessionTabs.find(t => t.kind === 'session' && t.profileId === p.id && t.status === 'connected')
              const savedDir = restoreTarget.sftpDirectories?.find(d => d.profileId === pid)
              return (
                <div key={pid} className="list-row">
                  <div style={{ flex: 1 }}>
                    <div>
                      <b>{p.name}</b> <span className="mono dim">{p.host}:{p.port}</span>
                    </div>
                    {savedDir && (
                      <div className="dim mono" style={{ fontSize: 12 }}>
                        SFTP 目录：{savedDir.remotePath}
                      </div>
                    )}
                  </div>
                  {open ? (
                    <div className="row" style={{ gap: 6 }}>
                      <Tag tone="green">已连接</Tag>
                      {savedDir && onOpenSftpDir && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setRestoreTarget(null)
                            onOpenSftpDir(pid, savedDir.remotePath)
                          }}
                        >
                          <FolderOpen size={12} /> 打开 SFTP 目录
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="row" style={{ gap: 6 }}>
                      <Tag tone="amber">待认证</Tag>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onConnectProfile(p)}
                      >
                        <Plug size={12} /> 立即认证连接
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </Modal>
      )}
    </div>
  )
}
