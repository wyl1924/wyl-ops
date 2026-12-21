import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  History,
  KeyRound,
  Layers,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Terminal,
  Trash2,
} from 'lucide-react'
import {
  buildComponentInstallScript,
  buildEnvCleanupCommand,
  buildEnvComponentVerifyCommand,
  buildEnvDeployPreflightCommand,
  buildHostEnvInventoryCommand,
  createDefaultEnvComponent,
  ENV_COMPONENT_CATALOG,
  ENV_STACK_PRESETS,
  getEnvComponentTemplate,
  parseEnvComponentVerify,
  parseEnvDeployPreflight,
  parseHostEnvInventory,
  sanitizeEnvDeployLog,
  wrapInstallScriptForExec,
  type EnvComponentTemplate,
} from '../core/envDeploy.ts'
import { envTone, formatBytes, formatTimestamp, uid } from '../core/store.ts'
import type {
  EnvComponentCategory,
  EnvComponentConfig,
  EnvComponentKind,
  EnvDeployComponentResult,
  EnvDeployHostPreflight,
  EnvDeployHostResult,
  EnvDeployRecord,
  EnvHostInventoryResult,
  EnvInstallSource,
  EnvironmentConfig,
  HostProfile,
  Project,
  SessionTab,
} from '../core/types.ts'
import { CopyButton, Modal, Notice, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

interface Props {
  project: Project
  env: EnvironmentConfig
  profiles: HostProfile[]
  sessionTabs: SessionTab[]
  records: EnvDeployRecord[]
  demoMode: boolean
  isMobile: boolean
  onSwitchEnvironment: (envId: string) => void
  onSaveEnvironmentComponents: (envId: string, components: EnvComponentConfig[]) => void
  onOpenHostLink: (envId: string) => void
  onOpenConnectForHost: (profile: HostProfile) => void
  onOpenServiceCheck: (hostName: string, serviceName: string) => void
  onCreateRecord: (rec: EnvDeployRecord) => void
  onUpdateRecord: (recId: string, updater: (prev: EnvDeployRecord) => EnvDeployRecord) => void
  nextSeq: () => number
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
}

function sourceLabel(src: EnvInstallSource): string {
  if (src === 'online_repo') return '在线仓库'
  if (src === 'remote_path') return '远端已有包'
  return '本机离线包'
}

function categoryLabel(cat: EnvComponentCategory): string {
  if (cat === 'runtime') return '运行环境'
  if (cat === 'middleware') return '中间件'
  if (cat === 'database') return '开源数据库'
  if (cat === 'xinchuang') return '国产化 / 信创'
  return '自定义'
}

export function EnvDeploySection(props: Props) {
  const {
    project,
    env,
    profiles,
    sessionTabs,
    records,
    demoMode,
    isMobile,
    onSwitchEnvironment,
    onSaveEnvironmentComponents,
    onOpenHostLink,
    onOpenConnectForHost,
    onOpenServiceCheck,
    onCreateRecord,
    onUpdateRecord,
    nextSeq,
    onAddNotification,
  } = props

  const components = useMemo(() => env.envComponents || [], [env.envComponents])
  const profileMap = useMemo(() => new Map(profiles.map(p => [p.id, p])), [profiles])
  const projectRecords = useMemo(
    () => records.filter(r => r.projectId === project.id).sort((a, b) => b.seq - a.seq),
    [records, project.id],
  )

  const [panelMode, setPanelMode] = useState<'deploy' | 'history'>('deploy')
  const [step, setStep] = useState<'config' | 'preflight' | 'confirm' | 'running' | 'result'>('config')
  const [selectedCompIds, setSelectedCompIds] = useState<string[]>([])
  const [selectedHostIds, setSelectedHostIds] = useState<string[]>([])
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'oss' | 'xinchuang' | 'custom'>('all')
  const [editModal, setEditModal] = useState<{ component?: EnvComponentConfig; templateKind?: EnvComponentKind } | null>(null)
  const [scriptPreviewComp, setScriptPreviewComp] = useState<EnvComponentConfig | null>(null)

  const [inventoryMap, setInventoryMap] = useState<Record<string, EnvHostInventoryResult>>({})
  const [probingInventory, setProbingInventory] = useState(false)

  const [preflightResults, setPreflightResults] = useState<EnvDeployHostPreflight[]>([])
  const [preflightNotice, setPreflightNotice] = useState('')
  const [isExecuting, setIsExecuting] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [showConfirmScripts, setShowConfirmScripts] = useState(false)
  const [runtimeSecrets, setRuntimeSecrets] = useState<Record<string, string>>({})
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({})
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null)
  const [detailRecordId, setDetailRecordId] = useState<string | null>(null)
  const stopAfterCurrentRef = useRef(false)
  const [stopRequested, setStopRequested] = useState(false)

  // Reset selections and preflight when project or environment changes (consistent with F12/F14 invariant)
  useEffect(() => {
    setSelectedCompIds((env.envComponents || []).map(c => c.id))
    setSelectedHostIds([])
    setPreflightResults([])
    setPreflightNotice('')
    setStep('config')
    setConfirmChecked(false)
    setRuntimeSecrets({})
  }, [project.id, env.id])

  // Keep selectedCompIds synced if components are deleted
  useEffect(() => {
    const validSet = new Set(components.map(c => c.id))
    setSelectedCompIds(prev => prev.filter(id => validSet.has(id)))
  }, [components])

  const selectedComponents = useMemo(
    () => components.filter(c => selectedCompIds.includes(c.id)),
    [components, selectedCompIds],
  )

  const preflightAllPassed = useMemo(
    () => preflightResults.length > 0 && preflightResults.every(r => r.passed),
    [preflightResults],
  )

  const activeRecord = useMemo(
    () => records.find(r => r.id === activeRecordId) || null,
    [records, activeRecordId],
  )

  const detailRecord = useMemo(
    () => records.find(r => r.id === detailRecordId) || null,
    [records, detailRecordId],
  )

  function connectedSessionForHost(hostId: string): SessionTab | undefined {
    return sessionTabs.find(t => t.kind === 'session' && t.protocol === 'ssh' && t.profileId === hostId && t.status === 'connected' && !!t.runtimeId)
  }

  function invalidateEnvPreflight(reason: string) {
    setPreflightResults([])
    setPreflightNotice(reason)
    setConfirmChecked(false)
    if (step === 'preflight' || step === 'confirm') setStep('config')
  }

  function saveComponent(comp: EnvComponentConfig) {
    const exists = components.some(c => c.id === comp.id)
    const next = exists ? components.map(c => (c.id === comp.id ? comp : c)) : [...components, comp]
    onSaveEnvironmentComponents(env.id, next)
    if (!exists) setSelectedCompIds(prev => [...prev, comp.id])
    invalidateEnvPreflight(`组件「${comp.name}」配置已更新，请重新执行预检。`)
  }

  function removeComponent(compId: string) {
    const target = components.find(c => c.id === compId)
    onSaveEnvironmentComponents(env.id, components.filter(c => c.id !== compId))
    invalidateEnvPreflight(`已移除组件「${target?.name || compId}」，请重新预检。`)
  }

  function moveComponent(idx: number, delta: -1 | 1) {
    const targetIdx = idx + delta
    if (targetIdx < 0 || targetIdx >= components.length) return
    const next = [...components]
    const [item] = next.splice(idx, 1)
    next.splice(targetIdx, 0, item)
    onSaveEnvironmentComponents(env.id, next)
    invalidateEnvPreflight('组件执行顺序已调整，请重新预检。')
  }

  function applyStackPreset(kinds: EnvComponentKind[], presetName: string) {
    const existingKinds = new Set(components.map(c => c.kind))
    const toAdd = kinds.filter(k => !existingKinds.has(k)).map(k => createDefaultEnvComponent(k))
    if (toAdd.length === 0) {
      onAddNotification('blue', '组件已存在', `当前环境已包含「${presetName}」的全部组件。`)
      return
    }
    const next = [...components, ...toAdd]
    onSaveEnvironmentComponents(env.id, next)
    setSelectedCompIds(prev => [...prev, ...toAdd.map(c => c.id)])
    invalidateEnvPreflight(`已添加「${presetName}」（新增 ${toAdd.length} 个组件），请补全离线包/参数后预检。`)
    onAddNotification('green', `已载入 ${presetName}`, `已向「${env.name}」添加 ${toAdd.map(c => c.name).join('、')}`)
  }

  // Probe connected hosts to discover real OS, arch, pkgMgr, and installed middleware/DBs
  async function probeHostsInventory() {
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式并连接真实主机后执行环境探测。')
      return
    }
    if (!env.hostIds.length) return
    setProbingInventory(true)
    try {
      const updates: Record<string, EnvHostInventoryResult> = {}
      for (const hid of env.hostIds) {
        const host = profileMap.get(hid)
        if (!host) continue
        const sess = connectedSessionForHost(hid)
        if (!sess?.runtimeId) {
          updates[hid] = {
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
            connected: false,
            osName: '未知',
            distroId: 'unknown',
            arch: '未知',
            kernel: '未知',
            pkgManager: '未知',
            hasPrivilege: false,
            privilegeDetail: '未连接 SSH',
            items: [],
            probedAt: formatTimestamp(),
            error: '主机尚未建立 SSH 连接',
          }
          continue
        }
        try {
          const res = await bridge.exec(sess.runtimeId, buildHostEnvInventoryCommand(), 20_000)
          updates[hid] = parseHostEnvInventory(res.stdout, {
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
          })
        } catch (err) {
          updates[hid] = {
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
            connected: true,
            osName: '未知',
            distroId: 'unknown',
            arch: '未知',
            kernel: '未知',
            pkgManager: '未知',
            hasPrivilege: false,
            privilegeDetail: '探测异常',
            items: [],
            probedAt: formatTimestamp(),
            error: err instanceof Error ? err.message : String(err),
          }
        }
      }
      setInventoryMap(prev => ({ ...prev, ...updates }))
      onAddNotification('blue', '主机环境探测完成', `已检测 ${Object.keys(updates).length} 台关联主机的已装环境`)
    } finally {
      setProbingInventory(false)
    }
  }

  // Step 2: Run real read-only SSH preflight on each selected host
  async function runPreflight() {
    if (!selectedComponents.length || !selectedHostIds.length) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式并连接真实测试机后执行环境预检。')
      return
    }
    setIsExecuting(true)
    const results: EnvDeployHostPreflight[] = []
    try {
      for (const hid of selectedHostIds) {
        const host = profileMap.get(hid)
        if (!host) continue
        const sess = connectedSessionForHost(hid)
        if (!sess?.runtimeId) {
          results.push({
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: null,
            connected: false,
            osName: '未知',
            arch: '未知',
            pkgManager: '未知',
            hasPrivilege: false,
            privilegeDetail: '未连接 SSH',
            tmpFreeBytes: null,
            installFreeBytes: null,
            checks: [],
            passed: false,
            error: '主机尚未建立 SSH 连接，请先登录该主机后再预检',
            checkedAt: formatTimestamp(),
          })
          continue
        }
        try {
          const cmd = buildEnvDeployPreflightCommand(selectedComponents)
          const res = await bridge.exec(sess.runtimeId, cmd, 25_000)
          results.push(parseEnvDeployPreflight(res.stdout, {
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: sess.tabId,
            components: selectedComponents,
          }))
        } catch (err) {
          results.push({
            hostId: hid,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: sess.tabId,
            connected: true,
            osName: '未知',
            arch: '未知',
            pkgManager: '未知',
            hasPrivilege: false,
            privilegeDetail: '预检失败',
            tmpFreeBytes: null,
            installFreeBytes: null,
            checks: [],
            passed: false,
            error: err instanceof Error ? err.message : String(err),
            checkedAt: formatTimestamp(),
          })
        }
      }
      setPreflightResults(results)
      const ok = results.length > 0 && results.every(r => r.passed)
      setPreflightNotice(ok ? '' : '部分目标主机预检未通过，已阻止执行部署。')
      setConfirmChecked(false)
      setStep('preflight')
    } finally {
      setIsExecuting(false)
    }
  }

  // Step 4: Execute host-by-host, component-by-component environment deployment
  async function executeEnvDeploy() {
    if (isExecuting || !preflightAllPassed || !confirmChecked || demoMode) return
    setIsExecuting(true)
    stopAfterCurrentRef.current = false
    setStopRequested(false)

    const seq = nextSeq()
    const recId = uid('envrel')
    const startedAt = formatTimestamp()
    const secretList = Object.values(runtimeSecrets).filter(Boolean)

    const initialHosts: EnvDeployHostResult[] = preflightResults.map(pf => ({
      hostId: pf.hostId,
      hostName: pf.hostName,
      hostAddr: pf.hostAddr,
      status: 'pending',
      startedAt: '',
      finishedAt: '',
      components: selectedComponents.map(c => ({
        componentId: c.id,
        componentName: c.name,
        kind: c.kind,
        version: c.version,
        status: 'pending',
        verifySummary: '等待执行',
        startedAt: '',
        finishedAt: '',
        logs: [],
      })),
    }))

    const record: EnvDeployRecord = {
      id: recId,
      seq,
      projectId: project.id,
      projectName: project.name,
      envId: env.id,
      envName: env.name,
      envKind: env.kind,
      componentNames: selectedComponents.map(c => `${c.name} ${c.version}`),
      status: 'running',
      startedAt,
      finishedAt: '',
      hosts: initialHosts,
    }
    onCreateRecord(record)
    setActiveRecordId(recId)
    setStep('running')

    const patchHost = (hostId: string, fn: (h: EnvDeployHostResult) => EnvDeployHostResult) => {
      onUpdateRecord(recId, prev => ({
        ...prev,
        hosts: prev.hosts.map(h => (h.hostId === hostId ? fn(h) : h)),
      }))
    }

    const patchComp = (hostId: string, compId: string, fn: (c: EnvDeployComponentResult) => EnvDeployComponentResult) => {
      patchHost(hostId, h => ({
        ...h,
        components: h.components.map(c => (c.componentId === compId ? fn(c) : c)),
      }))
    }

    let halted = false
    let anySuccess = false
    let anyFailed = false

    try {
      for (const pf of preflightResults) {
        if (halted || stopAfterCurrentRef.current) {
          patchHost(pf.hostId, h => ({
            ...h,
            status: 'skipped',
            components: h.components.map(c => ({
              ...c,
              status: 'skipped',
              verifySummary: '前序主机失败或已停止，未执行变更',
            })),
          }))
          continue
        }

        const sess = connectedSessionForHost(pf.hostId)
        const hostStart = formatTimestamp()
        if (!sess?.runtimeId) {
          anyFailed = true
          halted = true
          patchHost(pf.hostId, h => ({
            ...h,
            status: 'failed',
            startedAt: hostStart,
            finishedAt: formatTimestamp(),
            components: h.components.map(c => ({
              ...c,
              status: 'failed',
              verifySummary: 'SSH 会话已断开',
              logs: [`${formatTimestamp()}  SSH 连接不可用，已停止部署`],
            })),
          }))
          continue
        }

        patchHost(pf.hostId, h => ({ ...h, status: 'running', startedAt: hostStart }))

        const stagingDir = `/tmp/wyl-env-${recId.replace(/[^A-Za-z0-9_-]/g, '')}`
        let hostFailed = false
        let hostSuccessCount = 0

        try {
          await bridge.sftpMkdir(sess.runtimeId, stagingDir).catch(() => {})
          for (const comp of selectedComponents) {
            if (hostFailed) {
              patchComp(pf.hostId, comp.id, c => ({
                ...c,
                status: 'skipped',
                verifySummary: '同主机前置组件失败，已跳过',
              }))
              continue
            }

            const compStart = formatTimestamp()
            patchComp(pf.hostId, comp.id, c => ({
              ...c,
              status: 'running',
              startedAt: compStart,
              verifySummary: comp.installSource === 'offline_package' ? '正在上传离线安装包…' : '正在准备部署脚本…',
              logs: [`${compStart}  开始部署 ${comp.name} ${comp.version}（${sourceLabel(comp.installSource)}）`],
            }))

            let uploadedPkgPath = ''
            let uploadedLicPath = ''

            try {
              if (comp.installSource === 'offline_package') {
                if (!comp.localPackagePath || !comp.localPackageName) {
                  throw new Error('缺少本机离线安装包路径，请重新选择安装包')
                }
                uploadedPkgPath = `${stagingDir}/${comp.localPackageName}`
                await bridge.sftpUpload(sess.runtimeId, comp.localPackagePath, uploadedPkgPath, 'overwrite')
                patchComp(pf.hostId, comp.id, c => ({
                  ...c,
                  verifySummary: '安装包上传完成，正在校验与部署…',
                  logs: [...c.logs, `${formatTimestamp()}  SFTP 上传安装包完成：${comp.localPackageName} (${formatBytes(comp.localPackageSize)})`],
                }))
              }

              if (comp.licenseSource === 'local' && comp.localLicensePath && comp.localLicenseName) {
                uploadedLicPath = `${stagingDir}/${comp.localLicenseName}`
                await bridge.sftpUpload(sess.runtimeId, comp.localLicensePath, uploadedLicPath, 'overwrite')
                patchComp(pf.hostId, comp.id, c => ({
                  ...c,
                  logs: [...c.logs, `${formatTimestamp()}  已上传授权文件：${comp.localLicenseName}`],
                }))
              }

              const compSecret = runtimeSecrets[comp.id] || ''
              const script = buildComponentInstallScript(comp, {
                stagingDir,
                uploadedPackageRemotePath: uploadedPkgPath,
                uploadedLicenseRemotePath: uploadedLicPath,
                expectedPackageSha256: comp.localPackageSha256,
                runtimeSecret: compSecret,
              })
              const execCmd = wrapInstallScriptForExec(script, compSecret)
              patchComp(pf.hostId, comp.id, c => ({
                ...c,
                verifySummary: '正在远端执行安装与配置…',
                logs: [...c.logs, `${formatTimestamp()}  执行安装脚本（最长等待 10 分钟）…`],
              }))

              const execRes = await bridge.exec(sess.runtimeId, execCmd, 600_000)
              const combinedOut = sanitizeEnvDeployLog([execRes.stdout, execRes.stderr].filter(Boolean).join('\n'), secretList)
              const outLines = combinedOut ? combinedOut.split('\n').slice(-80) : []

              if (execRes.code !== 0) {
                throw new Error(`安装脚本返回非零退出码 (${execRes.code})${outLines.length ? `\n${outLines.slice(-8).join('\n')}` : ''}`)
              }

              patchComp(pf.hostId, comp.id, c => ({
                ...c,
                verifySummary: '安装完成，正在执行健康验证…',
                logs: [...c.logs, ...outLines, `${formatTimestamp()}  安装脚本执行成功，开始健康验证`],
              }))

              const verCmd = buildEnvComponentVerifyCommand(comp)
              const verRes = await bridge.exec(sess.runtimeId, verCmd, 20_000)
              const parsedVer = parseEnvComponentVerify(verRes.stdout, verRes.code, comp)

              if (parsedVer.ok) {
                hostSuccessCount++
                anySuccess = true
                patchComp(pf.hostId, comp.id, c => ({
                  ...c,
                  status: 'success',
                  verifySummary: parsedVer.summary,
                  finishedAt: formatTimestamp(),
                  logs: [...c.logs, `${formatTimestamp()}  验证通过：${parsedVer.summary}`],
                }))
              } else {
                hostFailed = true
                anyFailed = true
                halted = true
                patchComp(pf.hostId, comp.id, c => ({
                  ...c,
                  status: 'failed',
                  verifySummary: parsedVer.summary,
                  finishedAt: formatTimestamp(),
                  logs: [...c.logs, `${formatTimestamp()}  验证未通过：${parsedVer.summary}`],
                }))
              }
            } catch (err) {
              hostFailed = true
              anyFailed = true
              halted = true
              const msg = sanitizeEnvDeployLog(err instanceof Error ? err.message : String(err), secretList)
              patchComp(pf.hostId, comp.id, c => ({
                ...c,
                status: 'failed',
                verifySummary: msg.split('\n')[0].slice(0, 120),
                finishedAt: formatTimestamp(),
                logs: [...c.logs, `${formatTimestamp()}  部署失败：${msg}`],
              }))
            }
          }
        } finally {
          await bridge.exec(sess.runtimeId, buildEnvCleanupCommand(stagingDir), 15_000).catch(() => {})
        }

        patchHost(pf.hostId, h => ({
          ...h,
          status: hostFailed ? (hostSuccessCount > 0 ? 'partial' : 'failed') : 'success',
          finishedAt: formatTimestamp(),
        }))
      }

      const finalStatus: EnvDeployRecord['status'] = anyFailed ? (anySuccess ? 'partial' : 'failed') : 'success'
      onUpdateRecord(recId, prev => ({ ...prev, status: finalStatus, finishedAt: formatTimestamp() }))
      setPreflightResults([])
      setPreflightNotice('上次环境部署已结束，再次执行前请重新预检。')
      setRuntimeSecrets({})
      setStep('result')
      onAddNotification(
        finalStatus === 'success' ? 'green' : 'red',
        `环境部署 #${seq} ${finalStatus === 'success' ? '已完成' : '存在失败项'}`,
        `${project.name} · ${env.name} · ${selectedComponents.map(c => c.name).join('、')}`,
      )
    } finally {
      setIsExecuting(false)
    }
  }

  async function exportRecordLog(rec: EnvDeployRecord) {
    const lines = [
      `WYL Ops 环境部署记录（已脱敏） #${rec.seq}`,
      `项目: ${rec.projectName} · 环境: ${rec.envName}`,
      `组件: ${rec.componentNames.join(', ')}`,
      `状态: ${rec.status} | 开始: ${rec.startedAt} | 结束: ${rec.finishedAt}`,
      '',
      ...rec.hosts.flatMap(h => [
        `=== 主机 ${h.hostName} (${h.hostAddr}) [${h.status}] ===`,
        ...h.components.flatMap(c => [
          `--- ${c.componentName} ${c.version} [${c.status}] ${c.verifySummary} ---`,
          ...c.logs.map(l => sanitizeEnvDeployLog(l)),
          '',
        ]),
      ]),
    ]
    await bridge.saveExportText(`env-deploy-${rec.seq}-sanitized.log`, lines.join('\n'))
    onAddNotification('blue', '已导出脱敏环境部署日志', `env-deploy-${rec.seq}-sanitized.log`)
  }

  const filteredCatalog = useMemo(() => {
    if (catalogFilter === 'all') return ENV_COMPONENT_CATALOG
    if (catalogFilter === 'xinchuang') return ENV_COMPONENT_CATALOG.filter(t => t.xinchuang)
    if (catalogFilter === 'custom') return ENV_COMPONENT_CATALOG.filter(t => t.category === 'custom')
    return ENV_COMPONENT_CATALOG.filter(t => !t.xinchuang && t.category !== 'custom')
  }, [catalogFilter])

  const componentsNeedingSecret = useMemo(
    () => selectedComponents.filter(c => getEnvComponentTemplate(c.kind).needsSecret),
    [selectedComponents],
  )

  return (
    <div className="stack">
      {/* Top environment context & mode switch */}
      <div className="card between" style={{ padding: '11px 16px' }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="dim">目标环境</span>
          <select
            className="select-control"
            style={{ width: 'auto', minHeight: 32, padding: '4px 10px' }}
            aria-label="选择环境部署目标环境"
            value={env.id}
            onChange={e => onSwitchEnvironment(e.target.value)}
          >
            {project.environments.map(e => (
              <option key={e.id} value={e.id}>
                {e.name}（{(e.envComponents || []).length} 个组件 · {e.hostIds.length} 台主机）
              </option>
            ))}
          </select>
          <Tag tone={envTone(env.kind)}>{env.name}</Tag>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${panelMode === 'deploy' ? 'btn-primary' : ''}`}
            onClick={() => setPanelMode('deploy')}
          >
            <Cpu size={13} /> 环境编排与部署
          </button>
          <button
            type="button"
            className={`btn btn-sm ${panelMode === 'history' ? 'btn-primary' : ''}`}
            onClick={() => setPanelMode('history')}
          >
            <History size={13} /> 部署记录 ({projectRecords.length})
          </button>
        </div>
      </div>

      {panelMode === 'history' ? (
        <div className="stack">
          {projectRecords.length === 0 ? (
            <Notice tone="blue">该项目暂无基础环境与中间件部署记录。</Notice>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>时间</th>
                    <th>环境</th>
                    <th>部署组件</th>
                    <th>目标主机</th>
                    <th>结果</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {projectRecords.map(rec => (
                    <tr key={rec.id}>
                      <td className="mono"><b>#{rec.seq}</b></td>
                      <td className="mono dim">{rec.startedAt}</td>
                      <td><Tag tone={envTone(rec.envKind)}>{rec.envName}</Tag></td>
                      <td>{rec.componentNames.join('、')}</td>
                      <td>{rec.hosts.length} 台</td>
                      <td>
                        {rec.status === 'success' && <Tag tone="green">成功</Tag>}
                        {rec.status === 'partial' && <Tag tone="amber">部分成功</Tag>}
                        {rec.status === 'failed' && <Tag tone="red">失败</Tag>}
                        {rec.status === 'running' && <Tag tone="blue">进行中</Tag>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => setDetailRecordId(rec.id)}>查看日志</button>
                          <button type="button" className="btn btn-sm" onClick={() => void exportRecordLog(rec)}>
                            <Download size={13} /> 导出
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {detailRecord && (
            <div className="card stack">
              <div className="between">
                <b>环境部署详情 #{detailRecord.seq} · {detailRecord.envName}</b>
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => void exportRecordLog(detailRecord)}>
                    <Download size={13} /> 导出脱敏日志
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setDetailRecordId(null)}>关闭</button>
                </div>
              </div>
              <div className="code-box">
                <pre>
                  {detailRecord.hosts
                    .flatMap(h => [
                      `=== ${h.hostName} (${h.hostAddr}) [${h.status}] ===`,
                      ...h.components.flatMap(c => [
                        `--- ${c.componentName} ${c.version} [${c.status}] ${c.verifySummary} ---`,
                        ...c.logs.map(l => sanitizeEnvDeployLog(l)),
                      ]),
                    ])
                    .join('\n')}
                </pre>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="stack">
          <StepBar
            steps={['组件与主机', '逐台预检', env.kind === 'prod' ? '生产确认' : '部署确认', '执行与核对']}
            current={step === 'config' ? 0 : step === 'preflight' ? 1 : step === 'confirm' ? 2 : 3}
          />

          {preflightNotice && <Notice tone="blue">{preflightNotice}</Notice>}

          {/* STEP 1: Component Stack + Target Hosts */}
          {step === 'config' && (
            <div className="stack">
              {/* Planned Component Stack for Active Environment */}
              <div className="card stack">
                <div className="between">
                  <div>
                    <b>「{env.name}」基础环境组件栈（已规划 {components.length} 个 · 已勾选 {selectedComponents.length} 个）</b>
                    <div className="dim" style={{ fontSize: 12 }}>
                      按表格顺序在目标主机上依次安装（建议先 OpenJDK，再数据库 / 缓存 / Nginx）；商业国产化组件支持本机离线包上传或远端已有 ISO/压缩包路径。
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${catalogOpen ? '' : 'btn-primary'}`}
                      onClick={() => setCatalogOpen(v => !v)}
                    >
                      {catalogOpen ? '收起组件目录' : <><Plus size={13} /> 添加组件</>}
                    </button>
                  </div>
                </div>

                {/* One-click Preset Stacks */}
                <div className="row" style={{ gap: 8 }}>
                  <span className="dim" style={{ fontSize: 12 }}>快捷套组：</span>
                  {ENV_STACK_PRESETS.map(preset => (
                    <button
                      key={preset.id}
                      type="button"
                      className="btn btn-sm"
                      title={preset.description}
                      onClick={() => applyStackPreset(preset.kinds, preset.name)}
                    >
                      <Sparkles size={12} className={preset.xinchuang ? 'amber' : 'green'} />
                      {preset.name}
                    </button>
                  ))}
                </div>

                {/* Built-in Component Catalog (immediately visible when toggled or when stack is empty) */}
                {(catalogOpen || components.length === 0) && (
                  <div className="stack" style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--thin)' }}>
                    <div className="between">
                      <b>组件模板目录（点击添加到「{env.name}」）</b>
                      <div className="row" style={{ gap: 6 }}>
                        {([
                          ['all', '全部 (11)'],
                          ['oss', '通用开源'],
                          ['xinchuang', '国产化 / 信创'],
                          ['custom', '自定义'],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            className={`btn btn-sm ${catalogFilter === key ? 'btn-primary' : ''}`}
                            onClick={() => setCatalogFilter(key)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="env-catalog-grid">
                      {filteredCatalog.map(tpl => {
                        const alreadyAdded = components.some(c => c.kind === tpl.kind)
                        return (
                          <button
                            key={tpl.kind}
                            type="button"
                            className="env-catalog-card"
                            onClick={() => setEditModal({ templateKind: tpl.kind })}
                          >
                            <div className="between" style={{ width: '100%' }}>
                              <div className="row" style={{ gap: 6 }}>
                                {tpl.category === 'database' || tpl.kind === 'dameng' || tpl.kind === 'kingbase' || tpl.kind === 'xugu'
                                  ? <Database size={15} className={tpl.xinchuang ? 'amber' : 'blue'} />
                                  : tpl.kind === 'openjdk'
                                    ? <Terminal size={15} className="green" />
                                    : <Layers size={15} className={tpl.xinchuang ? 'amber' : 'purple'} />}
                                <b>{tpl.name}</b>
                              </div>
                              <Tag tone={tpl.xinchuang ? 'amber' : tpl.category === 'custom' ? 'purple' : 'blue'}>
                                {tpl.xinchuang ? '国产化' : categoryLabel(tpl.category)}
                              </Tag>
                            </div>
                            <div className="dim" style={{ fontSize: 12, textAlign: 'left', lineHeight: 1.45 }}>
                              {tpl.description}
                            </div>
                            <div className="between" style={{ width: '100%', marginTop: 'auto', fontSize: 11.5 }}>
                              <span className="mono dim">
                                {tpl.defaultPort > 0 ? `默认 :${tpl.defaultPort}` : '运行环境'} · {tpl.supportedSources.includes('online_repo') ? '在线/离线' : '离线/远端包'}
                              </span>
                              <span className={alreadyAdded ? 'green' : 'blue'}>
                                {alreadyAdded ? '可再添加' : '+ 配置添加'}
                              </span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {components.length === 0 ? (
                  <Notice tone="blue">
                    当前环境尚未规划运行环境或中间件组件。可点击上方「快捷套组」一键导入，或从组件目录按需添加 OpenJDK、Nginx、Redis、MySQL、东方通 TongRDS、人大金仓、达梦 DM8、虚谷数据库等。
                  </Notice>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>选择</th>
                          <th>顺序</th>
                          <th>组件</th>
                          <th>安装来源与授权</th>
                          <th>端口 / 目录 / 服务</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {components.map((comp, idx) => {
                          const tpl = getEnvComponentTemplate(comp.kind)
                          const checked = selectedCompIds.includes(comp.id)
                          const sourceReady =
                            comp.installSource === 'online_repo'
                            || (comp.installSource === 'offline_package' && !!comp.localPackagePath)
                            || (comp.installSource === 'remote_path' && !!comp.remotePackagePath.trim())
                          return (
                            <tr key={comp.id}>
                              <td>
                                <label className="checkbox-label">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      setSelectedCompIds(prev =>
                                        checked ? prev.filter(x => x !== comp.id) : [...prev, comp.id],
                                      )
                                      invalidateEnvPreflight('已调整待部署组件，请重新预检。')
                                    }}
                                  />
                                </label>
                              </td>
                              <td className="mono dim">#{idx + 1}</td>
                              <td>
                                <div className="row" style={{ gap: 6 }}>
                                  <b>{comp.name}</b>
                                  <span className="mono dim">{comp.version}</span>
                                  {tpl.xinchuang && <Tag tone="amber">国产化</Tag>}
                                  {comp.customInstallScript.trim() && <Tag tone="purple">自定义脚本</Tag>}
                                </div>
                                {comp.notes && <div className="dim" style={{ fontSize: 11.5 }}>{comp.notes}</div>}
                              </td>
                              <td>
                                <div className="row" style={{ gap: 6 }}>
                                  <Tag tone={sourceReady ? (comp.installSource === 'online_repo' ? 'green' : 'blue') : 'red'}>
                                    {sourceLabel(comp.installSource)}
                                  </Tag>
                                  {comp.licenseSource !== 'none' && <Tag tone="purple">含授权</Tag>}
                                </div>
                                <div className="mono dim" style={{ fontSize: 11.5, marginTop: 2 }}>
                                  {comp.installSource === 'offline_package'
                                    ? (comp.localPackageName ? `${comp.localPackageName}${comp.localPackageSize > 0 ? ` (${formatBytes(comp.localPackageSize)})` : ''}` : '待选择本机离线包')
                                    : comp.installSource === 'remote_path'
                                      ? (comp.remotePackagePath || '待填写远端包路径')
                                      : '自动匹配目标机 apt / dnf / yum'}
                                </div>
                              </td>
                              <td className="mono" style={{ fontSize: 12 }}>
                                <div>{comp.port > 0 ? `:${comp.port}` : '无端口'} · {comp.installDir}</div>
                                <div className="dim">{comp.serviceName ? `systemd: ${comp.serviceName}` : '环境变量配置'}</div>
                              </td>
                              <td>
                                <div className="row-nowrap" style={{ gap: 4 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ padding: '0 7px' }}
                                    title="上移顺序"
                                    disabled={idx === 0}
                                    onClick={() => moveComponent(idx, -1)}
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ padding: '0 7px' }}
                                    title="下移顺序"
                                    disabled={idx === components.length - 1}
                                    onClick={() => moveComponent(idx, 1)}
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    title="预览安装脚本"
                                    onClick={() => setScriptPreviewComp(comp)}
                                  >
                                    <Code2 size={12} /> 脚本
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => setEditModal({ component: comp })}
                                  >
                                    <Pencil size={12} /> 配置
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-danger"
                                    style={{ padding: '0 7px' }}
                                    title="移除组件"
                                    onClick={() => removeComponent(comp.id)}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Target Hosts & Real Environment Inventory */}
              <div className="card stack">
                <div className="between">
                  <b>选择目标主机（当前环境「{env.name}」关联主机）</b>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={probingInventory || env.hostIds.length === 0}
                      onClick={probeHostsInventory}
                    >
                      <RefreshCw size={13} /> {probingInventory ? '探测中…' : '探测主机已装环境'}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => onOpenHostLink(env.id)}>
                      <Link2 size={13} /> 调整关联主机
                    </button>
                  </div>
                </div>

                {env.hostIds.length === 0 ? (
                  <Notice tone="amber">当前环境尚未关联任何主机，请先点击「调整关联主机」绑定已有 SSH 会话。</Notice>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>选择</th>
                          <th>主机名称</th>
                          <th>地址</th>
                          <th>SSH 状态</th>
                          <th>系统 / 架构 / 已装环境探测</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {env.hostIds.map(hid => {
                          const h = profileMap.get(hid)
                          if (!h) return null
                          const checked = selectedHostIds.includes(hid)
                          const conn = connectedSessionForHost(hid)
                          const inv = inventoryMap[hid]
                          const installedItems = inv?.items.filter(it => it.installed) || []
                          return (
                            <tr key={hid}>
                              <td>
                                <label className="checkbox-label">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      setSelectedHostIds(prev =>
                                        checked ? prev.filter(x => x !== hid) : [...prev, hid],
                                      )
                                      invalidateEnvPreflight('目标主机已调整，请重新预检。')
                                    }}
                                  />
                                  {checked ? '已选' : '选择'}
                                </label>
                              </td>
                              <td><b>{h.name}</b></td>
                              <td className="mono">{h.username}@{h.host}:{h.port}</td>
                              <td>{conn ? <Tag tone="green">已连接</Tag> : <Tag tone="gray">未连接</Tag>}</td>
                              <td>
                                {!inv ? (
                                  <span className="dim" style={{ fontSize: 12 }}>点击右上角「探测主机已装环境」获取实测结果</span>
                                ) : inv.error ? (
                                  <Tag tone="red">{inv.error}</Tag>
                                ) : (
                                  <div className="stack" style={{ gap: 4 }}>
                                    <div className="mono" style={{ fontSize: 11.5 }}>
                                      {inv.osName} · {inv.arch} · {inv.pkgManager}
                                    </div>
                                    <div className="row" style={{ gap: 4 }}>
                                      {installedItems.length === 0 ? (
                                        <span className="dim" style={{ fontSize: 11.5 }}>未检测到已装常见中间件</span>
                                      ) : (
                                        installedItems.map(it => {
                                          const tpl = getEnvComponentTemplate(it.kind)
                                          const active = it.serviceStatus === 'active' || it.serviceStatus.startsWith('running')
                                          return (
                                            <Tag
                                              key={it.kind}
                                              tone={it.kind === 'openjdk' || active ? 'green' : 'gray'}
                                            >
                                              {tpl.shortName}{it.serviceStatus && it.serviceStatus !== 'n/a' ? ` · ${it.serviceStatus}` : ''}
                                            </Tag>
                                          )
                                        })
                                      )}
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td>
                                {!conn && (
                                  <button type="button" className="btn btn-sm" onClick={() => onOpenConnectForHost(h)}>去登录</button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Bottom action footer */}
              <div className="card between">
                <div className="row">
                  <span className="dim">待部署组件</span>
                  <b>{selectedComponents.length} 个</b>
                  <span className="dim">目标主机</span>
                  <b>{selectedHostIds.length} 台</b>
                  {selectedComponents.length > 0 && (
                    <span className="dim mono" style={{ fontSize: 12 }}>
                      ({selectedComponents.map(c => c.name).join(' → ')})
                    </span>
                  )}
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isExecuting || selectedComponents.length === 0 || selectedHostIds.length === 0}
                    onClick={runPreflight}
                  >
                    <ShieldCheck size={15} /> {isExecuting ? '正在预检…' : '开始逐台预检'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Preflight Results */}
          {step === 'preflight' && (
            <div className="stack">
              {preflightAllPassed ? (
                <Notice tone="green">
                  全部 {preflightResults.length} 台目标主机环境预检通过（权限、空间、安装包路径均已核验）。如存在端口/目录占用警告，请核对后继续。
                </Notice>
              ) : (
                <Notice tone="red">
                  部分主机预检未通过，已阻止部署。目标主机未发生任何修改，请修复阻断项后重新预检。
                </Notice>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>目标主机</th>
                      <th>系统 / 架构 / 包管理</th>
                      <th>安装权限</th>
                      <th>可用空间 (/tmp · /opt)</th>
                      <th>组件核查明细</th>
                      <th>结论</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preflightResults.map(r => (
                      <tr key={r.hostId}>
                        <td><b>{r.hostName}</b> <div className="mono dim">{r.hostAddr}</div></td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          <div>{r.osName}</div>
                          <div className="dim">{r.arch} · {r.pkgManager}</div>
                        </td>
                        <td>
                          <Tag tone={r.hasPrivilege ? 'green' : 'red'}>{r.hasPrivilege ? '通过' : '不足'}</Tag>
                          <div className="dim" style={{ fontSize: 11.5 }}>{r.privilegeDetail}</div>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          <div>/tmp: {formatBytes(r.tmpFreeBytes)}</div>
                          <div className="dim">/opt: {formatBytes(r.installFreeBytes)}</div>
                        </td>
                        <td>
                          {r.checks.length === 0 ? (
                            <span className="dim">—</span>
                          ) : (
                            <div className="stack" style={{ gap: 4 }}>
                              {r.checks.map(chk => (
                                <div key={chk.componentId} style={{ fontSize: 12 }}>
                                  <b>{chk.componentName}</b>{' '}
                                  {chk.blockingError ? (
                                    <Tag tone="red">{chk.blockingError}</Tag>
                                  ) : chk.warning ? (
                                    <Tag tone="amber">{chk.warning}</Tag>
                                  ) : (
                                    <Tag tone="green">就绪</Tag>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td>{r.passed ? <Tag tone="green">通过</Tag> : <Tag tone="red">{r.error || '失败'}</Tag>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="between">
                <button type="button" className="btn" onClick={() => setStep('config')}>
                  <ArrowLeft size={14} /> 修改组件与主机
                </button>
                <div className="row">
                  <button type="button" className="btn" disabled={isExecuting} onClick={runPreflight}>
                    <RefreshCw size={14} /> 重新预检
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!preflightAllPassed}
                    onClick={() => {
                      setConfirmChecked(false)
                      setStep('confirm')
                    }}
                  >
                    核对部署清单 <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Deployment Confirmation & Ephemeral Secrets */}
          {step === 'confirm' && (
            <div className="stack">
              <Notice tone={env.kind === 'prod' ? 'amber' : 'blue'}>
                <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                {env.kind === 'prod'
                  ? `即将向「生产环境」${preflightResults.length} 台主机部署基础运行环境 / 中间件。环境部署会修改系统目录、配置文件与 systemd 服务，不承诺系统级自动回滚，请仔细核对。`
                  : `即将向「${env.name}」${preflightResults.length} 台主机按顺序逐台安装所选组件，单机失败即停止后续主机。`}
              </Notice>

              {/* Ephemeral Credentials Section (NEVER saved to disk/store) */}
              {componentsNeedingSecret.length > 0 && (
                <div className="card stack">
                  <div className="between">
                    <div className="row" style={{ gap: 6 }}>
                      <KeyRound size={15} className="amber" />
                      <b>运行时敏感凭据注入（可选 · 仅本次执行内存生效，绝不保存）</b>
                    </div>
                    <Tag tone="green">不落盘 · 日志自动脱敏</Tag>
                  </div>
                  <div className="grid-2">
                    {componentsNeedingSecret.map(comp => {
                      const tpl = getEnvComponentTemplate(comp.kind)
                      const revealed = !!revealedSecrets[comp.id]
                      return (
                        <div className="field" key={comp.id}>
                          <label className="field-label">{comp.name} · {tpl.secretLabel}</label>
                          <div className="row-nowrap" style={{ gap: 6 }}>
                            <input
                              className="input-control mono"
                              type={revealed ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={runtimeSecrets[comp.id] || ''}
                              onChange={e => setRuntimeSecrets(prev => ({ ...prev, [comp.id]: e.target.value }))}
                              placeholder={tpl.secretPlaceholder}
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={revealed ? '隐藏密码' : '显示密码'}
                              onClick={() => setRevealedSecrets(prev => ({ ...prev, [comp.id]: !prev[comp.id] }))}
                            >
                              {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Execution Plan Checklist */}
              <div className="card stack" style={{ maxHeight: isMobile ? 340 : undefined, overflowY: 'auto' }}>
                <div className="between">
                  <b>执行清单（{preflightResults.length} 台主机 × {selectedComponents.length} 个组件）</b>
                  <button type="button" className="btn btn-sm" onClick={() => setShowConfirmScripts(v => !v)}>
                    <FileCode2 size={13} /> {showConfirmScripts ? '收起脚本审查' : '展开最终执行脚本'}
                  </button>
                </div>

                <div className="grid-2">
                  <div className="stack" style={{ gap: 6 }}>
                    <span className="dim" style={{ fontSize: 12 }}>目标主机（逐台顺序执行）</span>
                    {preflightResults.map((pf, idx) => (
                      <div className="list-row" key={pf.hostId}>
                        <Tag tone="gray">第 {idx + 1} 台</Tag>
                        <div style={{ flex: 1 }}>
                          <b>{pf.hostName}</b> <span className="mono dim">{pf.hostAddr}</span>
                          <div className="dim mono" style={{ fontSize: 11.5 }}>{pf.osName} · {pf.arch}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="stack" style={{ gap: 6 }}>
                    <span className="dim" style={{ fontSize: 12 }}>待部署组件（单机内按序执行）</span>
                    {selectedComponents.map((comp, idx) => (
                      <div className="list-row" key={comp.id}>
                        <Tag tone="blue">#{idx + 1}</Tag>
                        <div style={{ flex: 1 }}>
                          <b>{comp.name}</b> <span className="mono dim">{comp.version}</span>
                          <div className="dim mono" style={{ fontSize: 11.5 }}>
                            {sourceLabel(comp.installSource)} · {comp.installDir}{comp.port > 0 ? ` · :${comp.port}` : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {showConfirmScripts && (
                  <div className="stack" style={{ paddingTop: 8, borderTop: '1px solid var(--thin)' }}>
                    {selectedComponents.map(comp => {
                      const preview = buildComponentInstallScript(comp, {
                        stagingDir: '/tmp/wyl-env-<taskId>',
                        uploadedPackageRemotePath: comp.localPackageName ? `/tmp/wyl-env-<taskId>/${comp.localPackageName}` : '',
                        uploadedLicenseRemotePath: comp.localLicenseName ? `/tmp/wyl-env-<taskId>/${comp.localLicenseName}` : '',
                        expectedPackageSha256: comp.localPackageSha256,
                        previewOnly: true,
                      })
                      return (
                        <div className="code-box" key={comp.id}>
                          <div className="code-box-head">
                            <span>{comp.name} {comp.version} 安装脚本（密码变量以 $WYL_SECRET 运行时注入）</span>
                            <CopyButton text={preview} label="复制脚本" />
                          </div>
                          <pre>{preview}</pre>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={e => setConfirmChecked(e.target.checked)}
                />
                我已核对「{project.name} / {env.name}」全部 {preflightResults.length} 台主机与 {selectedComponents.length} 个组件参数及脚本，确认开始环境部署。
              </label>

              <div className="between">
                <button type="button" className="btn" onClick={() => setStep('preflight')}>
                  <ArrowLeft size={14} /> 返回预检结果
                </button>
                <button
                  type="button"
                  className={`btn ${env.kind === 'prod' ? 'btn-danger' : 'btn-primary'}`}
                  disabled={isExecuting || !confirmChecked}
                  onClick={executeEnvDeploy}
                >
                  <Rocket size={15} />
                  {env.kind === 'prod' ? '确认在生产环境执行部署' : '开始逐台环境部署'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: Running & Result */}
          {(step === 'running' || step === 'result') && activeRecord && (
            <div className="stack">
              {activeRecord.status === 'running' && (
                <div className="between">
                  <div className="row">
                    <Tag tone="blue">环境部署进行中</Tag>
                    <b>任务 #{activeRecord.seq}</b>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={stopRequested}
                    onClick={() => {
                      stopAfterCurrentRef.current = true
                      setStopRequested(true)
                    }}
                  >
                    {stopRequested ? '将在当前主机结束后停止' : '停止后续主机'}
                  </button>
                </div>
              )}

              {activeRecord.status === 'success' && (
                <Notice tone="green">
                  <CheckCircle2 size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  环境部署 #{activeRecord.seq} 已全部完成并通过健康验证，临时安装目录已自动清理。
                </Notice>
              )}
              {(activeRecord.status === 'failed' || activeRecord.status === 'partial') && (
                <Notice tone="red">
                  环境部署 #{activeRecord.seq} 检测到失败项，已自动停止后续组件与主机执行，请查看下方脱敏日志或使用「服务排查」定位原因。
                </Notice>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>目标主机</th>
                      <th>组件</th>
                      <th>版本</th>
                      <th>状态</th>
                      <th>健康验证 / 详情</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRecord.hosts.flatMap(h =>
                      h.components.map((c, idx) => {
                        const compSpec = components.find(item => item.id === c.componentId)
                        return (
                          <tr key={`${h.hostId}-${c.componentId}`}>
                            <td>{idx === 0 ? <><b>{h.hostName}</b> <span className="mono dim">{h.hostAddr}</span></> : <span className="dim">↳</span>}</td>
                            <td><b>{c.componentName}</b></td>
                            <td className="mono">{c.version}</td>
                            <td>
                              {c.status === 'success' && <Tag tone="green">已完成</Tag>}
                              {c.status === 'running' && <Tag tone="blue">执行中</Tag>}
                              {c.status === 'pending' && <Tag tone="gray">等待</Tag>}
                              {c.status === 'skipped' && <Tag tone="gray">已跳过</Tag>}
                              {c.status === 'failed' && <Tag tone="red">失败</Tag>}
                            </td>
                            <td>{c.verifySummary}</td>
                            <td>
                              {c.status === 'failed' && compSpec?.serviceName && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onOpenServiceCheck(h.hostName, compSpec.serviceName)}
                                >
                                  <Stethoscope size={12} /> 服务排查
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      }),
                    )}
                  </tbody>
                </table>
              </div>

              <div className="code-box">
                <div className="code-box-head">
                  <span>实时部署日志（已脱敏）</span>
                  <button type="button" className="btn btn-sm" onClick={() => void exportRecordLog(activeRecord)}>
                    <Download size={13} /> 导出脱敏日志
                  </button>
                </div>
                <pre>
                  {activeRecord.hosts
                    .flatMap(h => [
                      `=== ${h.hostName} (${h.hostAddr}) ===`,
                      ...h.components.flatMap(c => [
                        `[${c.componentName} ${c.version}]`,
                        ...c.logs.map(l => sanitizeEnvDeployLog(l)),
                      ]),
                    ])
                    .join('\n') || '等待输出…'}
                </pre>
              </div>

              {activeRecord.status !== 'running' && (
                <div className="between">
                  <button type="button" className="btn" onClick={() => setPanelMode('history')}>
                    <History size={14} /> 查看部署记录
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => setStep('config')}>
                    返回环境编排
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Component Add / Edit Modal */}
      {editModal && (
        <EnvComponentEditModal
          initial={editModal.component || createDefaultEnvComponent(editModal.templateKind || 'openjdk')}
          isNew={!editModal.component}
          onClose={() => setEditModal(null)}
          onSave={comp => {
            saveComponent(comp)
            setEditModal(null)
          }}
        />
      )}

      {/* Read-only Script Preview Modal */}
      {scriptPreviewComp && (
        <Modal
          wide
          title={`部署脚本预览 · ${scriptPreviewComp.name} ${scriptPreviewComp.version}`}
          subtitle="展示将下发至目标 Linux / 信创主机的完整部署脚本；密码类敏感项仅通过环境变量 $WYL_SECRET 在执行时注入"
          onClose={() => setScriptPreviewComp(null)}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const target = scriptPreviewComp
                  setScriptPreviewComp(null)
                  setEditModal({ component: target })
                }}
              >
                <Pencil size={13} /> 编辑参数或自定义脚本
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setScriptPreviewComp(null)}>关闭</button>
            </>
          }
        >
          {(() => {
            const preview = buildComponentInstallScript(scriptPreviewComp, {
              stagingDir: '/tmp/wyl-env-<taskId>',
              uploadedPackageRemotePath: scriptPreviewComp.localPackageName ? `/tmp/wyl-env-<taskId>/${scriptPreviewComp.localPackageName}` : '',
              uploadedLicenseRemotePath: scriptPreviewComp.localLicenseName ? `/tmp/wyl-env-<taskId>/${scriptPreviewComp.localLicenseName}` : '',
              expectedPackageSha256: scriptPreviewComp.localPackageSha256,
              previewOnly: true,
            })
            return (
              <div className="code-box">
                <div className="code-box-head">
                  <span>{scriptPreviewComp.customInstallScript.trim() ? '自定义覆盖脚本' : '标准生成脚本'}</span>
                  <CopyButton text={preview} label="复制脚本" />
                </div>
                <pre>{preview}</pre>
              </div>
            )
          })()}
        </Modal>
      )}
    </div>
  )
}

function EnvComponentEditModal({
  initial,
  isNew,
  onClose,
  onSave,
}: {
  initial: EnvComponentConfig
  isNew: boolean
  onClose: () => void
  onSave: (comp: EnvComponentConfig) => void
}) {
  const tpl: EnvComponentTemplate = getEnvComponentTemplate(initial.kind)
  const [name, setName] = useState(initial.name)
  const [version, setVersion] = useState(initial.version)
  const [installSource, setInstallSource] = useState<EnvInstallSource>(initial.installSource)
  const [localPackagePath, setLocalPackagePath] = useState(initial.localPackagePath)
  const [localPackageName, setLocalPackageName] = useState(initial.localPackageName)
  const [localPackageSize, setLocalPackageSize] = useState(initial.localPackageSize)
  const [localPackageSha256, setLocalPackageSha256] = useState(initial.localPackageSha256)
  const [remotePackagePath, setRemotePackagePath] = useState(initial.remotePackagePath)

  const [licenseSource, setLicenseSource] = useState<EnvComponentConfig['licenseSource']>(initial.licenseSource)
  const [localLicensePath, setLocalLicensePath] = useState(initial.localLicensePath)
  const [localLicenseName, setLocalLicenseName] = useState(initial.localLicenseName)
  const [localLicenseSha256, setLocalLicenseSha256] = useState(initial.localLicenseSha256)
  const [remoteLicensePath, setRemoteLicensePath] = useState(initial.remoteLicensePath)

  const [installDir, setInstallDir] = useState(initial.installDir)
  const [dataDir, setDataDir] = useState(initial.dataDir)
  const [port, setPort] = useState(String(initial.port))
  const [serviceName, setServiceName] = useState(initial.serviceName)
  const [runUser, setRunUser] = useState(initial.runUser)
  const [extraOptions, setExtraOptions] = useState<Record<string, string>>({ ...initial.extraOptions })
  const [customInstallScript, setCustomInstallScript] = useState(initial.customInstallScript)
  const [verifyCommand, setVerifyCommand] = useState(initial.verifyCommand)
  const [notes, setNotes] = useState(initial.notes)
  const [showAdvanced, setShowAdvanced] = useState(Boolean(initial.customInstallScript.trim() || initial.verifyCommand.trim()))
  const [error, setError] = useState('')

  async function pickLocalPackage() {
    setError('')
    try {
      const picked = await bridge.pickFile({
        title: `选择 ${name} 离线安装包（${tpl.packageHint}）`,
        inspect: true,
      })
      if (picked && 'sha256' in picked) {
        setLocalPackagePath(picked.path)
        setLocalPackageName(picked.name)
        setLocalPackageSize(picked.size)
        setLocalPackageSha256(picked.sha256)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function pickLocalLicense() {
    setError('')
    try {
      const picked = await bridge.pickFile({
        title: `选择授权文件（${tpl.licenseHint || 'license.dat / dm.key'}）`,
        inspect: true,
      })
      if (picked && 'sha256' in picked) {
        setLocalLicensePath(picked.path)
        setLocalLicenseName(picked.name)
        setLocalLicenseSha256(picked.sha256)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function buildDraft(): EnvComponentConfig {
    return {
      ...initial,
      name: name.trim() || tpl.name,
      version: version.trim() || tpl.defaultVersion,
      installSource,
      localPackagePath,
      localPackageName,
      localPackageSize,
      localPackageSha256,
      remotePackagePath: remotePackagePath.trim(),
      licenseSource,
      localLicensePath,
      localLicenseName,
      localLicenseSha256,
      remoteLicensePath: remoteLicensePath.trim(),
      installDir: installDir.trim() || tpl.defaultInstallDir,
      dataDir: dataDir.trim(),
      port: Math.max(0, Math.min(65535, Math.floor(Number(port) || 0))),
      serviceName: serviceName.trim(),
      runUser: runUser.trim() || 'root',
      extraOptions,
      customInstallScript,
      verifyCommand: verifyCommand.trim(),
      notes: notes.trim(),
    }
  }

  function submit() {
    setError('')
    const draft = buildDraft()
    if (!draft.installDir.startsWith('/')) {
      setError('安装目录必须为以 / 开头的绝对路径')
      return
    }
    if (draft.dataDir && !draft.dataDir.startsWith('/')) {
      setError('数据目录必须为以 / 开头的绝对路径')
      return
    }
    if (draft.installSource === 'remote_path' && draft.remotePackagePath && !draft.remotePackagePath.startsWith('/')) {
      setError('远端安装包路径必须为绝对路径')
      return
    }
    try {
      // Dry-validate script parameters before saving
      buildComponentInstallScript(draft, {
        stagingDir: '/tmp/wyl-env-preview',
        uploadedPackageRemotePath: draft.localPackageName ? `/tmp/wyl-env-preview/${draft.localPackageName}` : '',
        uploadedLicenseRemotePath: draft.localLicenseName ? `/tmp/wyl-env-preview/${draft.localLicenseName}` : '',
        expectedPackageSha256: draft.localPackageSha256,
        previewOnly: true,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return
    }
    onSave(draft)
  }

  return (
    <Modal
      wide
      title={`${isNew ? '添加环境组件' : '编辑环境组件'} · ${tpl.name}`}
      subtitle={`${tpl.description}（敏感密码不在此处保存，部署确认前临时注入）`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" onClick={submit}>
            <Save size={14} /> 保存组件配置
          </button>
        </>
      }
    >
      {error && <Notice tone="red">{error}</Notice>}

      <div className="grid-3">
        <div className="field">
          <label className="field-label">组件名称</label>
          <input className="input-control" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">目标版本</label>
          <input className="input-control mono" value={version} onChange={e => setVersion(e.target.value)} list={`ver-list-${tpl.kind}`} />
          <datalist id={`ver-list-${tpl.kind}`}>
            {tpl.versionOptions.map(v => <option key={v} value={v} />)}
          </datalist>
        </div>
        <div className="field">
          <label className="field-label">安装来源</label>
          <select
            className="select-control"
            value={installSource}
            onChange={e => setInstallSource(e.target.value as EnvInstallSource)}
          >
            {tpl.supportedSources.includes('online_repo') && <option value="online_repo">在线仓库（apt / dnf / yum）</option>}
            {tpl.supportedSources.includes('offline_package') && <option value="offline_package">本机离线包上传（SFTP）</option>}
            {tpl.supportedSources.includes('remote_path') && <option value="remote_path">远端主机已有安装包</option>}
          </select>
        </div>
      </div>

      {/* Package Source Details */}
      {installSource === 'offline_package' && (
        <div className="card stack">
          <div className="between">
            <div>
              <b>本机离线安装包</b>
              <div className="dim" style={{ fontSize: 12 }}>支持格式：{tpl.packageHint}</div>
            </div>
            <button type="button" className="btn btn-sm" onClick={pickLocalPackage}>
              <FolderOpen size={13} /> 选择本机安装包
            </button>
          </div>
          {localPackageName ? (
            <div className="mono" style={{ fontSize: 12 }}>
              <div>{localPackageName} ({formatBytes(localPackageSize)})</div>
              <div className="dim">SHA-256: {localPackageSha256}</div>
            </div>
          ) : (
            <div className="dim" style={{ fontSize: 12 }}>可先保存规划，待正式部署前再选择本机安装包文件。</div>
          )}
        </div>
      )}

      {installSource === 'remote_path' && (
        <div className="field">
          <label className="field-label">远端主机安装包绝对路径（适合大型 ISO / 预置离线包，支持：{tpl.packageHint}）</label>
          <input
            className="input-control mono"
            value={remotePackagePath}
            onChange={e => setRemotePackagePath(e.target.value)}
            placeholder={tpl.kind === 'dameng' ? '/opt/soft/dm8_setup.iso' : tpl.kind === 'kingbase' ? '/opt/soft/KingbaseES_V8R6.iso' : '/opt/soft/package.tar.gz'}
          />
        </div>
      )}

      {/* License File (Xinchuang / Commercial components) */}
      {tpl.supportsLicense && (
        <div className="card stack">
          <div className="grid-2">
            <div className="field">
              <label className="field-label">授权文件来源（{tpl.licenseHint}）</label>
              <select
                className="select-control"
                value={licenseSource}
                onChange={e => setLicenseSource(e.target.value as EnvComponentConfig['licenseSource'])}
              >
                <option value="none">不配置授权文件（试用 / 已有授权）</option>
                <option value="local">从本机上传授权文件</option>
                <option value="remote">使用远端主机已有授权文件路径</option>
              </select>
            </div>
            {licenseSource === 'local' && (
              <div className="field">
                <label className="field-label">本机授权文件</label>
                <div className="row-nowrap">
                  <input className="input-control mono" readOnly value={localLicenseName || '未选择'} />
                  <button type="button" className="btn btn-sm" onClick={pickLocalLicense}>选择</button>
                </div>
              </div>
            )}
            {licenseSource === 'remote' && (
              <div className="field">
                <label className="field-label">远端授权文件绝对路径</label>
                <input
                  className="input-control mono"
                  value={remoteLicensePath}
                  onChange={e => setRemoteLicensePath(e.target.value)}
                  placeholder={tpl.kind === 'dameng' ? '/opt/soft/dm.key' : '/opt/soft/license.dat'}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Core Paths & Service Params */}
      <div className="grid-3">
        <div className="field">
          <label className="field-label">安装目录（绝对路径）</label>
          <input className="input-control mono" value={installDir} onChange={e => setInstallDir(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">数据 / 日志目录（可选）</label>
          <input className="input-control mono" value={dataDir} onChange={e => setDataDir(e.target.value)} placeholder="留空表示不单独创建" />
        </div>
        <div className="field">
          <label className="field-label">服务监听端口（0 表示无端口）</label>
          <input className="input-control mono" type="number" min={0} max={65535} value={port} onChange={e => setPort(e.target.value)} />
        </div>
      </div>

      <div className="grid-2">
        <div className="field">
          <label className="field-label">systemd 服务名（如 nginx / redis / DmServiceDMSERVER）</label>
          <input className="input-control mono" value={serviceName} onChange={e => setServiceName(e.target.value)} placeholder="无常驻服务可留空" />
        </div>
        <div className="field">
          <label className="field-label">系统运行用户（不存在时自动创建）</label>
          <input className="input-control mono" value={runUser} onChange={e => setRunUser(e.target.value)} />
        </div>
      </div>

      {/* Component-Specific Extra Fields */}
      {tpl.extraFields.length > 0 && (
        <div className="card stack">
          <b>{tpl.name} 专属配置参数</b>
          <div className="grid-2">
            {tpl.extraFields.map(f => (
              <div className="field" key={f.key}>
                <label className="field-label">{f.label}</label>
                {f.type === 'select' && f.options ? (
                  <select
                    className="select-control"
                    value={extraOptions[f.key] ?? f.defaultValue}
                    onChange={e => setExtraOptions(prev => ({ ...prev, [f.key]: e.target.value }))}
                  >
                    {f.options.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                ) : (
                  <input
                    className="input-control mono"
                    value={extraOptions[f.key] ?? f.defaultValue}
                    onChange={e => setExtraOptions(prev => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="field">
        <label className="field-label">备注说明（可选）</label>
        <input className="input-control" value={notes} onChange={e => setNotes(e.target.value)} placeholder="如：信创主库、兼容 MySQL 语法、双机主备等" />
      </div>

      {/* Advanced: Custom Script Override & Verify Command */}
      <div className="card stack">
        <div className="between">
          <b>高级选项：自定义部署脚本与健康验证</b>
          <button type="button" className="btn btn-sm" onClick={() => setShowAdvanced(v => !v)}>
            <Code2 size={13} /> {showAdvanced ? '收起' : '展开自定义脚本'}
          </button>
        </div>
        {showAdvanced && (
          <div className="stack">
            <div className="between">
              <span className="dim" style={{ fontSize: 12 }}>
                留空则自动使用内置标准模板。自定义脚本中可直接使用变量 <span className="mono">$INSTALL_DIR $DATA_DIR $PORT $SERVICE_NAME $RUN_USER $PKG_FILE $LICENSE_FILE $WYL_SECRET $SUDO</span>。
              </span>
              {customInstallScript.trim() && (
                <button type="button" className="btn btn-sm" onClick={() => setCustomInstallScript('')}>恢复默认模板</button>
              )}
            </div>
            <textarea
              className="textarea-control"
              style={{ minHeight: 130 }}
              value={customInstallScript}
              onChange={e => setCustomInstallScript(e.target.value)}
              placeholder="# 留空则按标准模板自动部署；如需定制步骤，在此填写 bash 脚本正文（无需写密码明文，请用 $WYL_SECRET）"
            />
            <div className="field">
              <label className="field-label">自定义健康验证命令（留空则自动检查服务状态与监听端口）</label>
              <input
                className="input-control mono"
                value={verifyCommand}
                onChange={e => setVerifyCommand(e.target.value)}
                placeholder="例如：/opt/dmdbms/bin/disql -h 或 redis-cli ping"
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
