import React, { useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Cpu,
  Download,
  History,
  Layers,
  Link2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react'
import {
  buildDeployApplyCommand,
  buildDeployPreflightCommand,
  buildHealthCheckCommand,
  buildRollbackApplyCommand,
  buildRollbackPreflightCommand,
  parseDeployPreflight,
  parseHealthCheck,
} from '../core/remoteOps.ts'
import {
  checkPackageImportConflict,
  DEFAULT_HEALTH_CHECK,
  envLabel,
  envTone,
  formatBytes,
  formatTimestamp,
  redactLogText,
  uid,
} from '../core/store.ts'
import type {
  AppPackage,
  EnvComponentConfig,
  EnvDeployRecord,
  EnvKind,
  EnvironmentConfig,
  HostProfile,
  HostReleaseResult,
  PreflightHostResult,
  Project,
  ReleaseRecord,
  SessionTab,
} from '../core/types.ts'
import { CopyButton, Modal, Notice, ProgressBar, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'
import { EnvDeploySection } from './EnvDeploySection.tsx'

export interface DeployWorkspaceState {
  projectId: string
  envId: string
  packageId: string
  selectedHostIds: string[]
  preflight: PreflightHostResult[]
  preflightValid: boolean
  preflightNotice: string
  activeReleaseId: string | null
}

interface Props {
  projects: Project[]
  packages: AppPackage[]
  releases: ReleaseRecord[]
  envDeployRecords: EnvDeployRecord[]
  profiles: HostProfile[]
  sessionTabs: SessionTab[]
  deployState: DeployWorkspaceState
  demoMode: boolean
  isMobile: boolean
  onUpdateDeployState: (updater: (prev: DeployWorkspaceState) => DeployWorkspaceState) => void
  onSaveProject: (project: Project) => void
  onDeleteProject: (projectId: string) => void
  onAddPackage: (pkg: AppPackage) => void
  onVerifyPackage: (pkgId: string, expectedSha: string) => void
  onCreateRelease: (rec: ReleaseRecord) => void
  onUpdateRelease: (recId: string, updater: (prev: ReleaseRecord) => ReleaseRecord) => void
  onCreateEnvDeployRecord: (rec: EnvDeployRecord) => void
  onUpdateEnvDeployRecord: (recId: string, updater: (prev: EnvDeployRecord) => EnvDeployRecord) => void
  nextReleaseSeq: () => number
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
  onOpenConnectForHost: (profile: HostProfile) => void
  onOpenServiceCheck: (hostName: string, serviceName: string) => void
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function ProjectDeployView(props: Props) {
  const {
    projects,
    packages,
    releases,
    envDeployRecords,
    profiles,
    sessionTabs,
    deployState,
    demoMode,
    isMobile,
    onUpdateDeployState,
    onSaveProject,
    onDeleteProject,
    onAddPackage,
    onVerifyPackage,
    onCreateRelease,
    onUpdateRelease,
    onCreateEnvDeployRecord,
    onUpdateEnvDeployRecord,
    nextReleaseSeq,
    onAddNotification,
    onOpenConnectForHost,
    onOpenServiceCheck,
  } = props

  const [subTab, setSubTab] = useState<'overview' | 'packages' | 'envs' | 'env_deploy' | 'deploy' | 'releases'>('overview')
  const [projectSearch, setProjectSearch] = useState('')
  const [projectModal, setProjectModal] = useState<{ mode: 'new' | 'edit'; project?: Project } | null>(null)
  const [envModal, setEnvModal] = useState<{ env?: EnvironmentConfig } | null>(null)
  const [hostLinkEnvId, setHostLinkEnvId] = useState<string | null>(null)
  const [pkgImportModal, setPkgImportModal] = useState(false)
  const [deployStep, setDeployStep] = useState<'config' | 'preflight' | 'confirm' | 'running' | 'result'>('config')
  const [prodConfirmChecked, setProdConfirmChecked] = useState(false)
  const [isExecuting, setIsExecuting] = useState(false)
  const [stopAfterCurrent, setStopAfterCurrent] = useState(false)
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<{
    release: ReleaseRecord
    step: 'preflight' | 'confirm' | 'done'
    checks: Array<{
      hostId: string
      hostName: string
      hostAddr: string
      currentVersion: string
      backupVersion: string
      backupPath: string
      backupSha256: string
      exists: boolean
      writable: boolean
      shaMatch: boolean
      sessionTabId: string | null
      error: string
    }>
    confirmed: boolean
    running: boolean
    resultRecordId: string | null
  } | null>(null)

  const activeProject = useMemo(
    () => projects.find(p => p.id === deployState.projectId) || projects[0] || null,
    [projects, deployState.projectId],
  )

  const activeEnv = useMemo(
    () => activeProject?.environments.find(e => e.id === deployState.envId) || activeProject?.environments[0] || null,
    [activeProject, deployState.envId],
  )

  const projectPackages = useMemo(
    () => packages.filter(p => p.projectId === activeProject?.id).sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
    [packages, activeProject],
  )

  const selectedPkg = useMemo(
    () => projectPackages.find(p => p.id === deployState.packageId) || projectPackages[0] || null,
    [projectPackages, deployState.packageId],
  )

  const projectReleases = useMemo(
    () => releases.filter(r => r.projectId === activeProject?.id).sort((a, b) => b.seq - a.seq),
    [releases, activeProject],
  )

  const profileMap = useMemo(() => new Map(profiles.map(p => [p.id, p])), [profiles])

  function connectedSessionForHost(hostId: string): SessionTab | undefined {
    return sessionTabs.find(t => t.kind === 'session' && t.protocol === 'ssh' && t.profileId === hostId && t.status === 'connected' && !!t.runtimeId)
  }

  // F12/F14 invariant: changing project clears old environment, target selection & preflight
  function switchProject(projectId: string) {
    const nextProj = projects.find(p => p.id === projectId)
    onUpdateDeployState(() => ({
      projectId,
      envId: nextProj?.environments[0]?.id || '',
      packageId: '',
      selectedHostIds: [],
      preflight: [],
      preflightValid: false,
      preflightNotice: '已切换项目，原目标主机与预检结果已清空。',
      activeReleaseId: null,
    }))
    setDeployStep('config')
    setProdConfirmChecked(false)
  }

  // F12/F14 invariant: changing environment clears target selection & preflight
  function switchEnvironment(envId: string) {
    const prevName = activeEnv?.name || ''
    const nextName = activeProject?.environments.find(e => e.id === envId)?.name || ''
    onUpdateDeployState(prev => ({
      ...prev,
      envId,
      selectedHostIds: [],
      preflight: [],
      preflightValid: false,
      preflightNotice: prevName && nextName && prevName !== nextName
        ? `已从「${prevName}」切换到「${nextName}」，原目标选择和预检结果已清空。`
        : '环境已变更，请重新选择目标主机并执行预检。',
    }))
    setDeployStep('config')
    setProdConfirmChecked(false)
  }

  function invalidatePreflight(reason: string, patch: Partial<DeployWorkspaceState> = {}) {
    onUpdateDeployState(prev => ({
      ...prev,
      ...patch,
      preflight: [],
      preflightValid: false,
      preflightNotice: reason,
    }))
    setProdConfirmChecked(false)
    if (deployStep === 'preflight' || deployStep === 'confirm') setDeployStep('config')
  }

  // Run real SSH preflight across all selected hosts
  async function runPreflight() {
    if (!activeProject || !activeEnv || !selectedPkg || deployState.selectedHostIds.length === 0) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止网络操作', '请退出演示模式并连接真实隔离测试机后执行预检。')
      return
    }
    setIsExecuting(true)
    const results: PreflightHostResult[] = []
    try {
      for (const hostId of deployState.selectedHostIds) {
        const host = profileMap.get(hostId)
        if (!host) continue
        const sess = connectedSessionForHost(hostId)
        if (!sess?.runtimeId) {
          results.push({
            hostId,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: null,
            connected: false,
            dirExists: false,
            writable: false,
            freeBytes: null,
            currentVersion: '未知',
            serviceStatus: '未连接',
            osName: '未知',
            passed: false,
            error: '主机尚未建立 SSH 连接，请先登录该主机后再预检',
            checkedAt: formatTimestamp(),
          })
          continue
        }
        try {
          const cmd = buildDeployPreflightCommand(activeEnv)
          const res = await bridge.exec(sess.runtimeId, cmd, 20_000)
          const parsed = parseDeployPreflight(res.stdout, {
            hostId,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: sess.tabId,
            minFreeBytes: Math.max(selectedPkg.size * 2, 10 * 1024 * 1024),
          })
          results.push(parsed)
        } catch (err) {
          results.push({
            hostId,
            hostName: host.name,
            hostAddr: host.host,
            sessionTabId: sess.tabId,
            connected: true,
            dirExists: false,
            writable: false,
            freeBytes: null,
            currentVersion: '未知',
            serviceStatus: '未知',
            osName: '未知',
            passed: false,
            error: err instanceof Error ? err.message : String(err),
            checkedAt: formatTimestamp(),
          })
        }
      }

      const allPassed = results.length > 0 && results.every(r => r.passed)
      onUpdateDeployState(prev => ({
        ...prev,
        preflight: results,
        preflightValid: allPassed,
        preflightNotice: allPassed ? '' : '部分目标主机预检未通过，已阻止发布。',
      }))
      setDeployStep('preflight')
      setProdConfirmChecked(false)
    } finally {
      setIsExecuting(false)
    }
  }

  // Execute real rolling deployment (1 host at a time, halt immediately on failure)
  async function executeRollingDeploy() {
    if (isExecuting) return
    if (!activeProject || !activeEnv || !selectedPkg || !deployState.preflightValid) return
    if (demoMode) return
    if (activeEnv.kind === 'prod' && !prodConfirmChecked) return

    setIsExecuting(true)
    setStopAfterCurrent(false)
    const seq = nextReleaseSeq()
    const recId = uid('rel')
    const startedAt = formatTimestamp()

    const initialHosts: HostReleaseResult[] = deployState.preflight.map(pf => ({
      hostId: pf.hostId,
      hostName: pf.hostName,
      hostAddr: pf.hostAddr,
      beforeVersion: pf.currentVersion,
      afterVersion: pf.currentVersion,
      targetVersion: selectedPkg.version,
      status: 'pending',
      backupPath: '',
      backupSha256: '',
      healthText: '等待执行',
      startedAt: '',
      finishedAt: '',
      logs: [],
    }))

    const record: ReleaseRecord = {
      id: recId,
      seq,
      type: 'deploy',
      projectId: activeProject.id,
      projectName: activeProject.name,
      envId: activeEnv.id,
      envName: activeEnv.name,
      envKind: activeEnv.kind,
      packageId: selectedPkg.id,
      packageFileName: selectedPkg.fileName,
      fromVersion: initialHosts[0]?.beforeVersion || '未知',
      toVersion: selectedPkg.version,
      status: 'running',
      startedAt,
      finishedAt: '',
      hosts: initialHosts,
    }
    onCreateRelease(record)
    onUpdateDeployState(prev => ({ ...prev, activeReleaseId: recId }))
    setDeployStep('running')

    let halted = false
    let anySuccess = false
    let anyFailed = false
    let anyUnknown = false
    let stopFlag = false

    const patchHost = (hostId: string, fn: (h: HostReleaseResult) => HostReleaseResult) => {
      onUpdateRelease(recId, prev => ({
        ...prev,
        hosts: prev.hosts.map(h => (h.hostId === hostId ? fn(h) : h)),
      }))
    }

    try {
      for (const pf of deployState.preflight) {
        if (halted || stopFlag) {
          patchHost(pf.hostId, h => ({
            ...h,
            status: 'skipped',
            healthText: '前序批次失败或已停止，未执行变更',
            logs: [...h.logs, `${formatTimestamp()}  已跳过，未传输或重启`],
          }))
          continue
        }

        const sess = connectedSessionForHost(pf.hostId)
        if (!sess?.runtimeId) {
          anyFailed = true
          halted = true
          patchHost(pf.hostId, h => ({
            ...h,
            status: 'failed',
            startedAt: formatTimestamp(),
            finishedAt: formatTimestamp(),
            healthText: 'SSH 连接已断开',
            logs: [...h.logs, `${formatTimestamp()}  SSH 会话不可用，停止发布`],
          }))
          continue
        }

        const hostStart = formatTimestamp()
        patchHost(pf.hostId, h => ({
          ...h,
          status: 'running',
          startedAt: hostStart,
          healthText: '正在传输软件包…',
          logs: [`${hostStart}  开始部署 ${selectedPkg.fileName} (v${selectedPkg.version})`],
        }))

        const stagingPath = `${activeEnv.deployDir.replace(/\/+$/, '')}/.wyl-deploy-${recId}.part`
        const backupId = `${activeEnv.serviceName}-${pf.currentVersion.replace(/[^A-Za-z0-9._-]/g, '_') || 'prev'}-${Date.now()}`

        try {
          if (!selectedPkg.localPath) {
            throw new Error('软件包缺少本机文件路径，请重新导入本地文件')
          }
          await bridge.sftpUpload(sess.runtimeId, selectedPkg.localPath, stagingPath, 'overwrite')
          patchHost(pf.hostId, h => ({
            ...h,
            healthText: '已上传，正在校验 SHA-256 与切换版本…',
            logs: [...h.logs, `${formatTimestamp()}  SFTP 上传完成 (${formatBytes(selectedPkg.size)})`],
          }))

          const applyCmd = buildDeployApplyCommand({
            deployDir: activeEnv.deployDir,
            targetFileName: activeEnv.targetFileName,
            stagingRemotePath: stagingPath,
            expectedSha256: selectedPkg.sha256,
            newVersion: selectedPkg.version,
            backupId,
            serviceName: activeEnv.serviceName,
            restartCommand: activeEnv.restartCommand,
          })
          const applyRes = await bridge.exec(sess.runtimeId, applyCmd, 60_000)
          const backupLine = applyRes.stdout.match(/^WYL_BACKUP=(.+)\|(.*)$/m)
          const backupPath = backupLine && backupLine[1] !== 'NONE' ? backupLine[1] : ''
          const backupSha256 = backupLine?.[2] || ''

          patchHost(pf.hostId, h => ({
            ...h,
            afterVersion: selectedPkg.version,
            backupPath,
            backupSha256,
            healthText: '版本已切换并重启，正在健康检查…',
            logs: [
              ...h.logs,
              `${formatTimestamp()}  SHA-256 校验一致${backupPath ? `，已备份至 ${backupPath}` : '（首次部署无旧文件）'}`,
              `${formatTimestamp()}  已切换至 v${selectedPkg.version} 并重启服务 ${activeEnv.serviceName}`,
            ],
          }))

          // Retried Health Check
          const retries = Math.max(1, activeEnv.healthCheck.retries || 3)
          const intervalMs = Math.max(500, (activeEnv.healthCheck.retryIntervalSec || 2) * 1000)
          const hcCmd = buildHealthCheckCommand(activeEnv)
          let healthy = false
          let lastHcSummary = ''

          for (let attempt = 1; attempt <= retries; attempt++) {
            await sleep(intervalMs)
            const hcRes = await bridge.exec(sess.runtimeId, hcCmd, (activeEnv.healthCheck.timeoutSec || 15) * 1000)
            const parsed = parseHealthCheck(hcRes.stdout, activeEnv)
            lastHcSummary = parsed.summary
            patchHost(pf.hostId, h => ({
              ...h,
              logs: [...h.logs, `${formatTimestamp()}  健康检查第 ${attempt}/${retries} 次：${parsed.summary} ${parsed.body ? `· ${parsed.body.slice(0, 120)}` : ''}`],
            }))
            if (parsed.ok) {
              healthy = true
              break
            }
          }

          if (healthy) {
            anySuccess = true
            patchHost(pf.hostId, h => ({
              ...h,
              status: 'success',
              healthText: lastHcSummary,
              finishedAt: formatTimestamp(),
            }))
          } else {
            anyFailed = true
            halted = true
            patchHost(pf.hostId, h => ({
              ...h,
              status: 'failed',
              healthText: `健康检查失败：${lastHcSummary}`,
              finishedAt: formatTimestamp(),
              logs: [...h.logs, `${formatTimestamp()}  健康检查未通过，已立即停止后续主机发布`],
            }))
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          const isDisconnect = /断开|关闭|timed out|超时/i.test(msg)
          if (isDisconnect) anyUnknown = true
          else anyFailed = true
          halted = true
          patchHost(pf.hostId, h => ({
            ...h,
            status: isDisconnect ? 'unknown' : 'failed',
            healthText: isDisconnect ? 'SSH 中断，结果未知，需重连核对' : msg,
            finishedAt: formatTimestamp(),
            logs: [...h.logs, `${formatTimestamp()}  异常中断：${redactLogText(msg)}`],
          }))
        }

        if (stopAfterCurrent) stopFlag = true
      }

      const finalStatus: ReleaseRecord['status'] = anyUnknown
        ? 'unknown'
        : anyFailed
          ? anySuccess ? 'partial' : 'failed'
          : 'success'

      onUpdateRelease(recId, prev => ({
        ...prev,
        status: finalStatus,
        finishedAt: formatTimestamp(),
      }))

      // Invalidate preflight after execution so user cannot accidentally re-run without fresh preflight
      onUpdateDeployState(prev => ({
        ...prev,
        preflightValid: false,
        preflightNotice: '上次发布已结束，再次发布前请重新预检。',
      }))

      setDeployStep('result')
      onAddNotification(
        finalStatus === 'success' ? 'green' : finalStatus === 'unknown' ? 'amber' : 'red',
        `发布 #${seq} ${finalStatus === 'success' ? '升级完成' : finalStatus === 'unknown' ? '连接中断待核对' : '未全部成功'}`,
        `${activeProject.name} · ${activeEnv.name} · v${selectedPkg.version}`,
      )
    } finally {
      setIsExecuting(false)
    }
  }

  // Read-only state re-verification for unknown/interrupted release host (UI-C17)
  async function reverifyUnknownRelease(rec: ReleaseRecord) {
    if (!activeProject) return
    const env = activeProject.environments.find(e => e.id === rec.envId)
    if (!env) return
    for (const h of rec.hosts) {
      if (h.status !== 'unknown') continue
      const sess = connectedSessionForHost(h.hostId)
      if (!sess?.runtimeId) {
        onAddNotification('amber', '主机未连接', `请先重新连接 ${h.hostName} 后再执行只读核对。`)
        continue
      }
      try {
        const pfRes = await bridge.exec(sess.runtimeId, buildDeployPreflightCommand(env), 15_000)
        const parsed = parseDeployPreflight(pfRes.stdout, {
          hostId: h.hostId,
          hostName: h.hostName,
          hostAddr: h.hostAddr,
          sessionTabId: sess.tabId,
        })
        const hcRes = await bridge.exec(sess.runtimeId, buildHealthCheckCommand(env), 15_000)
        const hc = parseHealthCheck(hcRes.stdout, env)
        onUpdateRelease(rec.id, prev => ({
          ...prev,
          hosts: prev.hosts.map(item =>
            item.hostId === h.hostId
              ? {
                  ...item,
                  afterVersion: parsed.currentVersion,
                  status: parsed.currentVersion === h.targetVersion && hc.ok ? 'success' : 'failed',
                  healthText: `核对完成：当前 ${parsed.currentVersion} · ${hc.summary}`,
                  logs: [...item.logs, `${formatTimestamp()}  只读核对：当前生效版本 ${parsed.currentVersion}，健康检查 ${hc.summary}`],
                }
              : item,
          ),
        }))
      } catch (err) {
        onAddNotification('red', '核对失败', err instanceof Error ? err.message : String(err))
      }
    }
  }

  // F15: Start rollback preflight from a release record (UI-C21 / UI-C22)
  async function startRollbackPreflight(rec: ReleaseRecord) {
    if (!activeProject) return
    const env = activeProject.environments.find(e => e.id === rec.envId)
    if (!env) return
    if (demoMode) {
      onAddNotification('amber', '演示模式已禁止操作', '请退出演示模式并在隔离环境执行回滚。')
      return
    }
    const candidateHosts = rec.hosts.filter(h => h.status !== 'skipped' && h.status !== 'pending')
    const checks: NonNullable<typeof rollbackTarget>['checks'] = []
    for (const h of candidateHosts) {
      const sess = connectedSessionForHost(h.hostId)
      if (!h.backupPath || !h.backupSha256) {
        checks.push({
          hostId: h.hostId,
          hostName: h.hostName,
          hostAddr: h.hostAddr,
          currentVersion: h.afterVersion,
          backupVersion: h.beforeVersion,
          backupPath: '',
          backupSha256: '',
          exists: false,
          writable: false,
          shaMatch: false,
          sessionTabId: sess?.tabId || null,
          error: '无可用备份文件，已禁用回滚',
        })
        continue
      }
      if (!sess?.runtimeId) {
        checks.push({
          hostId: h.hostId,
          hostName: h.hostName,
          hostAddr: h.hostAddr,
          currentVersion: h.afterVersion,
          backupVersion: h.beforeVersion,
          backupPath: h.backupPath,
          backupSha256: h.backupSha256,
          exists: false,
          writable: false,
          shaMatch: false,
          sessionTabId: null,
          error: '主机未建立 SSH 连接，请先登录后核对备份',
        })
        continue
      }
      try {
        const res = await bridge.exec(sess.runtimeId, buildRollbackPreflightCommand(h.backupPath, h.backupSha256, env.deployDir), 15_000)
        const map = new Map<string, string>()
        for (const line of res.stdout.split('\n')) {
          const i = line.indexOf('=')
          if (i > 0) map.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
        }
        const exists = map.get('EXISTS') === '1'
        const writable = map.get('WRITABLE') === '1'
        const shaMatch = map.get('MATCH') === '1'
        checks.push({
          hostId: h.hostId,
          hostName: h.hostName,
          hostAddr: h.hostAddr,
          currentVersion: h.afterVersion,
          backupVersion: h.beforeVersion,
          backupPath: h.backupPath,
          backupSha256: h.backupSha256,
          exists,
          writable,
          shaMatch,
          sessionTabId: sess.tabId,
          error: !exists ? '远端备份文件不存在' : !shaMatch ? '备份文件 SHA-256 校验不一致' : !writable ? '部署目录无写入权限' : '',
        })
      } catch (err) {
        checks.push({
          hostId: h.hostId,
          hostName: h.hostName,
          hostAddr: h.hostAddr,
          currentVersion: h.afterVersion,
          backupVersion: h.beforeVersion,
          backupPath: h.backupPath,
          backupSha256: h.backupSha256,
          exists: false,
          writable: false,
          shaMatch: false,
          sessionTabId: sess.tabId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
    setRollbackTarget({
      release: rec,
      step: 'preflight',
      checks,
      confirmed: false,
      running: false,
      resultRecordId: null,
    })
  }

  async function executeRollback() {
    if (!rollbackTarget || !activeProject || rollbackTarget.running) return
    const env = activeProject.environments.find(e => e.id === rollbackTarget.release.envId)
    if (!env) return
    const validTargets = rollbackTarget.checks.filter(c => c.exists && c.writable && c.shaMatch && c.sessionTabId)
    if (!validTargets.length) return

    setRollbackTarget(prev => (prev ? { ...prev, running: true } : null))
    const seq = nextReleaseSeq()
    const rbId = uid('rb')
    const startedAt = formatTimestamp()
    const hostsRes: HostReleaseResult[] = []

    for (const item of validTargets) {
      const sess = connectedSessionForHost(item.hostId)
      const hStart = formatTimestamp()
      const logs = [`${hStart}  开始回滚至 ${item.backupVersion}（备份 ${item.backupPath}）`]
      if (!sess?.runtimeId) {
        hostsRes.push({
          hostId: item.hostId,
          hostName: item.hostName,
          hostAddr: item.hostAddr,
          beforeVersion: item.currentVersion,
          afterVersion: item.currentVersion,
          targetVersion: item.backupVersion,
          status: 'failed',
          backupPath: item.backupPath,
          backupSha256: item.backupSha256,
          healthText: 'SSH 连接已断开',
          startedAt: hStart,
          finishedAt: formatTimestamp(),
          logs: [...logs, `${formatTimestamp()}  SSH 不可用，回滚未执行`],
        })
        continue
      }
      try {
        await bridge.exec(
          sess.runtimeId,
          buildRollbackApplyCommand({
            deployDir: env.deployDir,
            targetFileName: env.targetFileName,
            backupPath: item.backupPath,
            expectedSha256: item.backupSha256,
            restoreVersion: item.backupVersion,
            serviceName: env.serviceName,
            restartCommand: env.restartCommand,
          }),
          60_000,
        )
        logs.push(`${formatTimestamp()}  已校验备份摘要、恢复文件并重启服务 ${env.serviceName}`)
        const retries = Math.max(1, env.healthCheck.retries || 3)
        let ok = false
        let summary = ''
        for (let i = 1; i <= retries; i++) {
          await sleep(Math.max(500, (env.healthCheck.retryIntervalSec || 2) * 1000))
          const hcRes = await bridge.exec(sess.runtimeId, buildHealthCheckCommand(env), 15_000)
          const parsed = parseHealthCheck(hcRes.stdout, env)
          summary = parsed.summary
          logs.push(`${formatTimestamp()}  回滚后健康检查第 ${i}/${retries} 次：${summary}`)
          if (parsed.ok) {
            ok = true
            break
          }
        }
        hostsRes.push({
          hostId: item.hostId,
          hostName: item.hostName,
          hostAddr: item.hostAddr,
          beforeVersion: item.currentVersion,
          afterVersion: item.backupVersion,
          targetVersion: item.backupVersion,
          status: ok ? 'success' : 'failed',
          backupPath: item.backupPath,
          backupSha256: item.backupSha256,
          healthText: summary,
          startedAt: hStart,
          finishedAt: formatTimestamp(),
          logs,
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        hostsRes.push({
          hostId: item.hostId,
          hostName: item.hostName,
          hostAddr: item.hostAddr,
          beforeVersion: item.currentVersion,
          afterVersion: item.currentVersion,
          targetVersion: item.backupVersion,
          status: 'failed',
          backupPath: item.backupPath,
          backupSha256: item.backupSha256,
          healthText: msg,
          startedAt: hStart,
          finishedAt: formatTimestamp(),
          logs: [...logs, `${formatTimestamp()}  回滚失败：${redactLogText(msg)}`],
        })
      }
    }

    const allOk = hostsRes.every(h => h.status === 'success')
    const rbRecord: ReleaseRecord = {
      id: rbId,
      seq,
      type: 'rollback',
      projectId: activeProject.id,
      projectName: activeProject.name,
      envId: env.id,
      envName: env.name,
      envKind: env.kind,
      packageId: rollbackTarget.release.packageId,
      packageFileName: rollbackTarget.release.packageFileName,
      fromVersion: rollbackTarget.release.toVersion,
      toVersion: validTargets[0]?.backupVersion || rollbackTarget.release.fromVersion,
      sourceReleaseId: rollbackTarget.release.id,
      status: allOk ? 'success' : 'failed',
      startedAt,
      finishedAt: formatTimestamp(),
      hosts: hostsRes,
    }
    onCreateRelease(rbRecord)
    onAddNotification(
      allOk ? 'green' : 'red',
      `回滚 #${seq} ${allOk ? '恢复完成' : '存在失败项'}`,
      `${activeProject.name} · ${env.name} · 恢复至 ${rbRecord.toVersion}`,
    )
    setRollbackTarget(prev => (prev ? { ...prev, step: 'done', running: false, resultRecordId: rbId } : null))
  }

  const activeRelease = useMemo(
    () => releases.find(r => r.id === deployState.activeReleaseId) || null,
    [releases, deployState.activeReleaseId],
  )

  const detailRelease = useMemo(
    () => releases.find(r => r.id === selectedReleaseId) || null,
    [releases, selectedReleaseId],
  )

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase()
    if (!q) return projects
    return projects.filter(p => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))
  }, [projects, projectSearch])

  async function exportSanitizedRelease(rec: ReleaseRecord) {
    const lines = [
      `WYL Ops 发布记录（已脱敏） #${rec.seq}`,
      `类型: ${rec.type === 'rollback' ? '应用回滚' : '部署升级'}`,
      `项目: ${rec.projectName} · 环境: ${rec.envName}`,
      `版本变更: ${rec.fromVersion} -> ${rec.toVersion} (${rec.packageFileName})`,
      `状态: ${rec.status} | 开始: ${rec.startedAt} | 结束: ${rec.finishedAt}`,
      '',
      ...rec.hosts.flatMap(h => [
        `--- 主机 ${h.hostName} (${h.hostAddr}) [${h.status}] ${h.beforeVersion} -> ${h.afterVersion} ---`,
        ...h.logs.map(redactLogText),
        '',
      ]),
    ]
    await bridge.saveExportText(`release-${rec.seq}-sanitized.log`, lines.join('\n'))
    onAddNotification('blue', '已导出脱敏发布日志', `release-${rec.seq}-sanitized.log`)
  }

  // Empty project onboarding (UI-C02 trigger)
  if (projects.length === 0) {
    return (
      <div className="work-scroll">
        <div className="page-head">
          <div>
            <h1 className="page-title">项目部署</h1>
            <div className="page-hint">F12–F15 业务应用项目管理、软件包校验、逐台滚动发布与备份回滚</div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setProjectModal({ mode: 'new' })}>
            <Plus size={15} /> 新建项目
          </button>
        </div>
        <div className="card stack" style={{ padding: '42px 24px', textAlign: 'center', alignItems: 'center' }}>
          <Layers size={40} className="green" />
          <b style={{ fontSize: 18 }}>尚未创建项目</b>
          <div className="dim" style={{ maxWidth: 460 }}>
            新建项目后可按开发、测试、生产或自定义环境配置部署目录、服务名与健康检查，导入本机 JAR 等软件包，并按预检→确认→滚动升级流程发布。
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setProjectModal({ mode: 'new' })}>
            <Plus size={15} /> 新建第一个项目
          </button>
        </div>
        {projectModal && (
          <ProjectEditModal
            mode={projectModal.mode}
            project={projectModal.project}
            onClose={() => setProjectModal(null)}
            onSave={proj => {
              onSaveProject(proj)
              switchProject(proj.id)
              setProjectModal(null)
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="work-scroll">
      {/* Persistent Project / Environment / Target Count Header */}
      <div className="page-head">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h1 className="page-title">{activeProject?.name}</h1>
            {activeEnv && <Tag tone={envTone(activeEnv.kind)}>{activeEnv.name}</Tag>}
            <Tag tone="gray">已选 {deployState.selectedHostIds.length} 台目标</Tag>
          </div>
          <div className="page-hint">
            标识 <span className="mono">{activeProject?.code}</span> · 独立部署上下文（切换 SSH 终端标签不会改变当前发布目标）
          </div>
        </div>
        <div className="row">
          <select
            className="select-control"
            style={{ width: 'auto', minHeight: 34 }}
            aria-label="切换项目"
            value={activeProject?.id || ''}
            onChange={e => switchProject(e.target.value)}
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => setProjectModal({ mode: 'new' })}>
            <Plus size={14} /> 新建项目
          </button>
          {activeProject && (
            <button type="button" className="btn" onClick={() => setProjectModal({ mode: 'edit', project: activeProject })}>
              <Pencil size={14} /> 编辑项目
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => setSubTab('deploy')}>
            <Rocket size={14} /> 部署升级
          </button>
        </div>
      </div>

      {/* Project tabs: Overview, Packages, Envs, Env Deploy (Middleware/Xinchuang), App Deploy, Releases */}
      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'overview' ? 'active' : ''}`} onClick={() => setSubTab('overview')}>项目概览</button>
        <button type="button" className={`subtab-btn ${subTab === 'packages' ? 'active' : ''}`} onClick={() => setSubTab('packages')}>软件包 ({projectPackages.length})</button>
        <button type="button" className={`subtab-btn ${subTab === 'envs' ? 'active' : ''}`} onClick={() => setSubTab('envs')}>环境配置 ({activeProject?.environments.length || 0})</button>
        <button type="button" className={`subtab-btn ${subTab === 'env_deploy' ? 'active' : ''}`} onClick={() => setSubTab('env_deploy')}>
          环境部署 ({activeEnv?.envComponents?.length || 0})
        </button>
        <button type="button" className={`subtab-btn ${subTab === 'deploy' ? 'active' : ''}`} onClick={() => setSubTab('deploy')}>部署升级</button>
        <button type="button" className={`subtab-btn ${subTab === 'releases' ? 'active' : ''}`} onClick={() => setSubTab('releases')}>发布记录 ({projectReleases.length})</button>
      </div>

      {/* SUBTAB 1: Project Overview (UI-C01) */}
      {subTab === 'overview' && activeProject && (
        <div className="stack">
          <div className="grid-4">
            <div className="stat-card">
              <div className="stat-icon purple"><Layers size={20} /></div>
              <div>
                <div className="stat-label">环境</div>
                <div className="stat-val">{activeProject.environments.length} 个</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon blue"><Server size={20} /></div>
              <div>
                <div className="stat-label">关联主机</div>
                <div className="stat-val">{new Set(activeProject.environments.flatMap(e => e.hostIds)).size} 台</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon amber"><Box size={20} /></div>
              <div>
                <div className="stat-label">最新软件包</div>
                <div className="stat-val">{projectPackages[0] ? `v${projectPackages[0].version}` : '未导入'}</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon green"><History size={20} /></div>
              <div>
                <div className="stat-label">发布记录</div>
                <div className="stat-val">{projectReleases.length} 次</div>
              </div>
            </div>
          </div>

          <div className="between">
            <b>环境与关联主机</b>
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={() => setSubTab('envs')}><SlidersHorizontal size={13} /> 环境配置</button>
              <button type="button" className="btn btn-sm" onClick={() => setSubTab('env_deploy')}><Cpu size={13} /> 环境部署</button>
              <button type="button" className="btn btn-sm" onClick={() => setSubTab('packages')}><Package size={13} /> 查看软件包</button>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>环境</th>
                  <th>关联主机</th>
                  <th>基础环境组件</th>
                  <th>服务名</th>
                  <th>部署目录</th>
                  <th>最近发布</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {activeProject.environments.map(env => {
                  const lastRel = projectReleases.find(r => r.envId === env.id)
                  const envComps = env.envComponents || []
                  return (
                    <tr key={env.id}>
                      <td><Tag tone={envTone(env.kind)}>{env.name}</Tag></td>
                      <td>{env.hostIds.length} 台</td>
                      <td>
                        {envComps.length > 0
                          ? envComps.map(c => c.name).join(' · ')
                          : <span className="dim">未规划</span>}
                      </td>
                      <td className="mono">{env.serviceName}</td>
                      <td className="mono">{env.deployDir}</td>
                      <td>{lastRel ? `#${lastRel.seq} · v${lastRel.toVersion} (${lastRel.startedAt})` : '暂无发布'}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              switchEnvironment(env.id)
                              setSubTab('env_deploy')
                            }}
                          >
                            环境部署
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              switchEnvironment(env.id)
                              setSubTab('deploy')
                            }}
                          >
                            应用部署
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="card stack">
            <div className="between">
              <b>搜索本地项目（共 {projects.length} 个）</b>
              <div className="search-box" style={{ width: 240 }}>
                <Search size={14} />
                <input value={projectSearch} onChange={e => setProjectSearch(e.target.value)} placeholder="按名称或标识筛选" />
              </div>
            </div>
            {filteredProjects.map(p => (
              <div className="list-row" key={p.id}>
                <div style={{ flex: 1 }}>
                  <b>{p.name}</b> <span className="mono dim">{p.code}</span>
                  <div className="dim" style={{ fontSize: 12 }}>{p.description || '无说明'} · {p.environments.length} 个环境</div>
                </div>
                <div className="row">
                  {p.id === activeProject.id ? (
                    <Tag tone="green">当前项目</Tag>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={() => switchProject(p.id)}>切换</button>
                  )}
                  {projects.length > 1 && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteProject(p.id)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 2: Application Packages (F13: UI-C07, C08, C09) */}
      {subTab === 'packages' && activeProject && (
        <div className="stack">
          <div className="between">
            <span className="dim">「已计算」表示已取得本机 SHA-256；「已核验」表示与发布方提供的可信摘要比对一致。</span>
            <button type="button" className="btn btn-primary" onClick={() => setPkgImportModal(true)}>
              <Upload size={14} /> 导入软件包
            </button>
          </div>

          {projectPackages.length === 0 ? (
            <Notice tone="blue">当前项目尚未导入软件包。点击「导入软件包」选择本机 JAR 等构建产物，客户端将自动计算文件大小与 SHA-256。</Notice>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>版本</th>
                    <th>文件名</th>
                    <th>大小</th>
                    <th>导入时间</th>
                    <th>摘要状态</th>
                    <th>SHA-256</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {projectPackages.map(pkg => (
                    <tr key={pkg.id}>
                      <td className="mono"><b>v{pkg.version}</b></td>
                      <td className="mono">{pkg.fileName}</td>
                      <td>{formatBytes(pkg.size)}</td>
                      <td className="mono dim">{pkg.importedAt}</td>
                      <td>
                        {pkg.digestStatus === 'verified' ? <Tag tone="green">已核验</Tag> : <Tag tone="blue">已计算</Tag>}
                      </td>
                      <td className="mono" title={pkg.sha256}>{pkg.sha256.slice(0, 10)}…{pkg.sha256.slice(-8)}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <CopyButton text={pkg.sha256} label="摘要" />
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              invalidatePreflight('已切换目标软件包，请重新预检。', { packageId: pkg.id })
                              setSubTab('deploy')
                            }}
                          >
                            用于部署
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {selectedPkg && (
            <PackageVerifyCard pkg={selectedPkg} onVerify={onVerifyPackage} />
          )}
        </div>
      )}

      {/* SUBTAB 3: Environment Config (F12: UI-C04, C05, C06) */}
      {subTab === 'envs' && activeProject && (
        <div className="stack">
          <div className="between">
            <span className="dim">各环境独立保存部署目录、服务名与健康检查参数；修改配置后须重新预检。</span>
            <button type="button" className="btn btn-primary" onClick={() => setEnvModal({})}>
              <Plus size={14} /> 新建环境
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>环境</th>
                  <th>关联主机</th>
                  <th>服务名</th>
                  <th>部署目录</th>
                  <th>健康检查</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {activeProject.environments.map(env => (
                  <tr key={env.id}>
                    <td><Tag tone={envTone(env.kind)}>{env.name}</Tag></td>
                    <td>
                      {env.hostIds.length
                        ? env.hostIds.map(id => profileMap.get(id)?.name || id).join('、')
                        : <span className="dim">未关联</span>}
                    </td>
                    <td className="mono">{env.serviceName}</td>
                    <td className="mono">{env.deployDir}/{env.targetFileName}</td>
                    <td className="mono">{env.healthCheck.mode === 'http' ? env.healthCheck.url : env.healthCheck.command}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button type="button" className="btn btn-sm" onClick={() => setHostLinkEnvId(env.id)}>
                          <Link2 size={13} /> 关联主机
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setEnvModal({ env })}>
                          <Pencil size={13} /> 编辑
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3.5: Environment / Middleware & Xinchuang Base Deployment */}
      {subTab === 'env_deploy' && activeProject && (
        activeEnv ? (
          <EnvDeploySection
            project={activeProject}
            env={activeEnv}
            profiles={profiles}
            sessionTabs={sessionTabs}
            records={envDeployRecords}
            demoMode={demoMode}
            isMobile={isMobile}
            onSwitchEnvironment={switchEnvironment}
            onSaveEnvironmentComponents={(envId: string, nextComponents: EnvComponentConfig[]) => {
              const nextEnvs = activeProject.environments.map(e =>
                e.id === envId ? { ...e, envComponents: nextComponents } : e,
              )
              onSaveProject({ ...activeProject, environments: nextEnvs })
            }}
            onOpenHostLink={envId => setHostLinkEnvId(envId)}
            onOpenConnectForHost={onOpenConnectForHost}
            onOpenServiceCheck={onOpenServiceCheck}
            onCreateRecord={onCreateEnvDeployRecord}
            onUpdateRecord={onUpdateEnvDeployRecord}
            nextSeq={nextReleaseSeq}
            onAddNotification={onAddNotification}
          />
        ) : (
          <Notice tone="amber">当前项目尚未创建环境，请先前往「环境配置」新建环境并关联目标主机。</Notice>
        )
      )}

      {/* SUBTAB 4: Deployment & Rolling Upgrade (F14: UI-C10..C18) */}
      {subTab === 'deploy' && activeProject && activeEnv && (
        <div className="stack">
          <StepBar
            steps={['部署配置', '逐台预检', activeEnv.kind === 'prod' ? '生产确认' : '发布确认', '滚动升级', '结果核对']}
            current={
              deployStep === 'config' ? 0
                : deployStep === 'preflight' ? 1
                  : deployStep === 'confirm' ? 2
                    : deployStep === 'running' ? 3 : 4
            }
          />

          {deployState.preflightNotice && <Notice tone="blue">{deployState.preflightNotice}</Notice>}

          {/* STEP 1: Config */}
          {deployStep === 'config' && (
            <div className="stack">
              <div className="grid-3">
                <div className="field">
                  <label className="field-label">目标环境</label>
                  <select className="select-control" value={activeEnv.id} onChange={e => switchEnvironment(e.target.value)}>
                    {activeProject.environments.map(e => (
                      <option key={e.id} value={e.id}>{e.name}（{e.hostIds.length} 台主机）</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">应用软件包</label>
                  <select
                    className="select-control"
                    value={selectedPkg?.id || ''}
                    onChange={e => invalidatePreflight('已更换应用软件包，旧预检已失效。', { packageId: e.target.value })}
                  >
                    {projectPackages.length === 0 && <option value="">请先导入软件包</option>}
                    {projectPackages.map(pkg => (
                      <option key={pkg.id} value={pkg.id}>v{pkg.version} · {pkg.fileName} ({formatBytes(pkg.size)})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">发布方式</label>
                  <input className="input-control" readOnly value="滚动升级 · 每次 1 台（失败即停止后续批次）" />
                </div>
              </div>

              <div className="card stack">
                <div className="between">
                  <b>选择目标主机（仅显示当前环境「{activeEnv.name}」关联主机）</b>
                  <button type="button" className="btn btn-sm" onClick={() => setHostLinkEnvId(activeEnv.id)}>
                    <Link2 size={13} /> 调整关联主机
                  </button>
                </div>
                {activeEnv.hostIds.length === 0 ? (
                  <Notice tone="amber">当前环境尚未关联任何主机，请先点击「调整关联主机」绑定已有 SSH 会话。</Notice>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>选择</th>
                          <th>主机名称</th>
                          <th>地址</th>
                          <th>SSH 连接状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeEnv.hostIds.map(hid => {
                          const h = profileMap.get(hid)
                          if (!h) return null
                          const checked = deployState.selectedHostIds.includes(hid)
                          const conn = connectedSessionForHost(hid)
                          return (
                            <tr key={hid}>
                              <td>
                                <label className="checkbox-label">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = checked
                                        ? deployState.selectedHostIds.filter(x => x !== hid)
                                        : [...deployState.selectedHostIds, hid]
                                      invalidatePreflight('目标主机已调整，请重新执行预检。', { selectedHostIds: next })
                                    }}
                                  />
                                  {checked ? '已选' : '选择'}
                                </label>
                              </td>
                              <td><b>{h.name}</b></td>
                              <td className="mono">{h.username}@{h.host}:{h.port}</td>
                              <td>{conn ? <Tag tone="green">已连接</Tag> : <Tag tone="gray">未连接</Tag>}</td>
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

              <div className="card between">
                <div className="row">
                  <span className="dim">部署目录</span><span className="mono">{activeEnv.deployDir}/{activeEnv.targetFileName}</span>
                  <span className="dim">服务</span><span className="mono">{activeEnv.serviceName}</span>
                  <span className="dim">健康检查</span><span className="mono">{activeEnv.healthCheck.mode === 'http' ? activeEnv.healthCheck.url : activeEnv.healthCheck.command}</span>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isExecuting || !selectedPkg || deployState.selectedHostIds.length === 0}
                    onClick={runPreflight}
                  >
                    <ShieldCheck size={15} /> {isExecuting ? '正在预检…' : '开始逐台预检'}
                  </button>
                  <button type="button" className="btn" disabled title="预检全部通过后方可进入发布">
                    开始部署
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Preflight Results (UI-C12 / UI-C13) */}
          {deployStep === 'preflight' && (
            <div className="stack">
              {deployState.preflightValid ? (
                <div className="between">
                  <div className="row">
                    <Tag tone={envTone(activeEnv.kind)}>{activeEnv.name}</Tag>
                    <b>{selectedPkg?.fileName}</b>
                    <span className="mono green">→ v{selectedPkg?.version}</span>
                  </div>
                  <Tag tone="green">{deployState.preflight.length} / {deployState.preflight.length} 预检通过</Tag>
                </div>
              ) : (
                <Notice tone="red">
                  预检未通过，已阻止发布。所有主机应用均未变更，请先修复失败项后重新预检。
                </Notice>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>目标</th>
                      <th>系统</th>
                      <th>部署目录</th>
                      <th>写入权限</th>
                      <th>可用空间</th>
                      <th>当前版本</th>
                      <th>服务状态</th>
                      <th>结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deployState.preflight.map(r => (
                      <tr key={r.hostId}>
                        <td><b>{r.hostName}</b> <span className="mono dim">{r.hostAddr}</span></td>
                        <td>{r.osName}</td>
                        <td>{r.dirExists ? <Tag tone="green">存在</Tag> : <Tag tone="red">不存在</Tag>}</td>
                        <td>{r.writable ? <Tag tone="green">可写</Tag> : <Tag tone="red">无权限</Tag>}</td>
                        <td className="mono">{formatBytes(r.freeBytes)}</td>
                        <td className="mono">{r.currentVersion}</td>
                        <td>{r.serviceStatus}</td>
                        <td>{r.passed ? <Tag tone="green">通过</Tag> : <Tag tone="red">{r.error || '失败'}</Tag>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="between">
                <button type="button" className="btn" onClick={() => setDeployStep('config')}>
                  <ArrowLeft size={14} /> 修改配置
                </button>
                <div className="row">
                  <button type="button" className="btn" disabled={isExecuting} onClick={runPreflight}>
                    <RefreshCw size={14} /> 重新预检
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!deployState.preflightValid}
                    onClick={() => {
                      setProdConfirmChecked(false)
                      setDeployStep('confirm')
                    }}
                  >
                    核对发布清单 <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Production / Release Confirmation (UI-C14, Android scrollable) */}
          {deployStep === 'confirm' && (
            <div className="stack">
              <Notice tone={activeEnv.kind === 'prod' ? 'amber' : 'blue'}>
                {activeEnv.kind === 'prod'
                  ? `即将向「生产环境」逐台发布并重启服务 ${activeEnv.serviceName}。请逐项核对以下全部目标主机与版本差异。`
                  : `即将向「${activeEnv.name}」执行滚动升级，每次更新 1 台，健康检查失败即停止后续批次。`}
              </Notice>

              <div className="card stack">
                <div className="between">
                  <div className="row">
                    <Tag tone={envTone(activeEnv.kind)}>{activeEnv.name}</Tag>
                    <b>{selectedPkg?.fileName}</b>
                    <span className="dim">{formatBytes(selectedPkg?.size)}</span>
                  </div>
                  <Tag tone={selectedPkg?.digestStatus === 'verified' ? 'green' : 'blue'}>
                    SHA-256 {selectedPkg?.digestStatus === 'verified' ? '已核验' : '已计算'}
                  </Tag>
                </div>
                <div className="mono dim" style={{ fontSize: 12, wordBreak: 'break-all' }}>{selectedPkg?.sha256}</div>
              </div>

              <div className="card stack" style={{ maxHeight: isMobile ? 320 : undefined, overflowY: 'auto' }}>
                <b>完整发布目标清单（共 {deployState.preflight.length} 台 · 按顺序逐台执行）</b>
                {deployState.preflight.map((pf, idx) => (
                  <div className="list-row" key={pf.hostId}>
                    <Tag tone="gray">第 {idx + 1} 台</Tag>
                    <div style={{ flex: 1 }}>
                      <b>{pf.hostName}</b> <span className="mono dim">{pf.hostAddr}</span>
                      <div className="dim" style={{ fontSize: 12 }}>系统：{pf.osName} · 目录：{activeEnv.deployDir}</div>
                    </div>
                    <div className="mono">
                      {pf.currentVersion} <span className="dim">→</span> <span className="green">v{selectedPkg?.version}</span>
                    </div>
                  </div>
                ))}
              </div>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={prodConfirmChecked}
                  onChange={e => setProdConfirmChecked(e.target.checked)}
                />
                我已核对「{activeProject.name} / {activeEnv.name}」及上方全部 {deployState.preflight.length} 台主机，确认执行发布与服务重启。
              </label>

              <div className="between">
                <button type="button" className="btn" onClick={() => setDeployStep('preflight')}>
                  <ArrowLeft size={14} /> 返回预检结果
                </button>
                <button
                  type="button"
                  className={`btn ${activeEnv.kind === 'prod' ? 'btn-danger' : 'btn-primary'}`}
                  disabled={isExecuting || !prodConfirmChecked}
                  onClick={executeRollingDeploy}
                >
                  <Rocket size={15} />
                  {activeEnv.kind === 'prod' ? '确认发布到生产环境' : '开始滚动升级'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 4 & 5: Live Rolling Progress & Result (UI-C15, C16, C17, C18) */}
          {(deployStep === 'running' || deployStep === 'result') && activeRelease && (
            <div className="stack">
              {activeRelease.status === 'running' && (
                <div className="between">
                  <div className="row">
                    <Tag tone="blue">滚动升级进行中</Tag>
                    <b>发布 #{activeRelease.seq}</b>
                  </div>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setStopAfterCurrent(true)} disabled={stopAfterCurrent}>
                    {stopAfterCurrent ? '将在当前主机结束后停止' : '停止后续批次'}
                  </button>
                </div>
              )}

              {activeRelease.status === 'success' && (
                <Notice tone="green">
                  发布 #{activeRelease.seq} 已全部完成并通过健康检查。目标版本 v{activeRelease.toVersion} 已生效。
                </Notice>
              )}
              {(activeRelease.status === 'failed' || activeRelease.status === 'partial') && (
                <Notice tone="red">
                  发布 #{activeRelease.seq} 检测到健康检查或切换失败，已自动停止后续批次，未执行主机保持原版本不变。
                </Notice>
              )}
              {activeRelease.status === 'unknown' && (
                <Notice tone="amber">
                  <div className="between">
                    <span>发布期间 SSH 连接中断，远端结果未知。已阻止重复发布，请重连后执行只读核对。</span>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => reverifyUnknownRelease(activeRelease)}>
                      <RefreshCw size={13} /> 重新连接并核对
                    </button>
                  </div>
                </Notice>
              )}

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>目标主机</th>
                      <th>发布前</th>
                      <th>当前版本</th>
                      <th>状态</th>
                      <th>健康检查 / 详情</th>
                      <th>备份</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRelease.hosts.map(h => (
                      <tr key={h.hostId}>
                        <td><b>{h.hostName}</b> <span className="mono dim">{h.hostAddr}</span></td>
                        <td className="mono">{h.beforeVersion}</td>
                        <td className="mono">{h.afterVersion}</td>
                        <td>
                          {h.status === 'success' && <Tag tone="green">已完成</Tag>}
                          {h.status === 'running' && <Tag tone="blue">执行中</Tag>}
                          {h.status === 'pending' && <Tag tone="gray">等待首台通过</Tag>}
                          {h.status === 'skipped' && <Tag tone="gray">未执行</Tag>}
                          {h.status === 'unknown' && <Tag tone="amber">待核对</Tag>}
                          {h.status === 'failed' && <Tag tone="red">失败</Tag>}
                        </td>
                        <td>{h.healthText}</td>
                        <td>{h.backupPath ? <Tag tone="green">可用</Tag> : <span className="dim">无备份</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="code-box">
                <div className="code-box-head">
                  <span>逐台任务日志（已脱敏）</span>
                  <button type="button" className="btn btn-sm" onClick={() => exportSanitizedRelease(activeRelease)}>
                    <Download size={13} /> 导出脱敏日志
                  </button>
                </div>
                <pre>
                  {activeRelease.hosts
                    .flatMap(h => [`[${h.hostName}]`, ...h.logs.map(redactLogText)])
                    .join('\n') || '等待输出…'}
                </pre>
              </div>

              <div className="between">
                <div className="row">
                  <button type="button" className="btn" onClick={() => setSubTab('releases')}>
                    <History size={14} /> 查看发布记录
                  </button>
                  {activeRelease.status !== 'running' && activeRelease.hosts.some(h => h.status === 'failed') && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const failedHost = activeRelease.hosts.find(h => h.status === 'failed')
                        if (failedHost) onOpenServiceCheck(failedHost.hostName, activeEnv.serviceName)
                      }}
                    >
                      <Stethoscope size={14} /> 服务排查
                    </button>
                  )}
                </div>
                {activeRelease.status !== 'running' && (
                  <div className="row">
                    <button type="button" className="btn btn-primary" onClick={() => startRollbackPreflight(activeRelease)}>
                      <Undo2 size={14} /> 核对回滚版本
                    </button>
                    <button type="button" className="btn" onClick={() => setDeployStep('config')}>
                      新建部署
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 5: Release History & Rollback (F15: UI-C19..C24) */}
      {subTab === 'releases' && (
        <div className="stack">
          {projectReleases.length === 0 ? (
            <Notice tone="blue">该项目暂无发布或回滚记录。</Notice>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>类型</th>
                    <th>时间</th>
                    <th>环境</th>
                    <th>目标</th>
                    <th>版本变更</th>
                    <th>结果</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {projectReleases.map(rec => (
                    <tr key={rec.id}>
                      <td className="mono"><b>#{rec.seq}</b></td>
                      <td>{rec.type === 'rollback' ? <Tag tone="purple">回滚</Tag> : <Tag tone="blue">部署</Tag>}</td>
                      <td className="mono dim">{rec.startedAt}</td>
                      <td><Tag tone={envTone(rec.envKind)}>{rec.envName}</Tag></td>
                      <td>{rec.hosts.length} 台</td>
                      <td className="mono">{rec.fromVersion} → {rec.toVersion}</td>
                      <td>
                        {rec.status === 'success' && <Tag tone="green">成功</Tag>}
                        {rec.status === 'partial' && <Tag tone="amber">部分成功</Tag>}
                        {rec.status === 'failed' && <Tag tone="red">失败</Tag>}
                        {rec.status === 'unknown' && <Tag tone="amber">待核对</Tag>}
                        {rec.status === 'running' && <Tag tone="blue">进行中</Tag>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => setSelectedReleaseId(rec.id)}>详情</button>
                          {rec.type === 'deploy' && rec.status !== 'running' && (
                            <button type="button" className="btn btn-sm" onClick={() => startRollbackPreflight(rec)}>
                              <Undo2 size={13} /> 回滚
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {detailRelease && (
            <div className="card stack">
              <div className="between">
                <b>发布详情 #{detailRelease.seq} · {detailRelease.envName} · {detailRelease.packageFileName}</b>
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => exportSanitizedRelease(detailRelease)}>
                    <Download size={13} /> 导出脱敏日志
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setSelectedReleaseId(null)}>关闭</button>
                </div>
              </div>
              <div className="code-box">
                <pre>
                  {detailRelease.hosts
                    .flatMap(h => [`=== ${h.hostName} (${h.hostAddr}) [${h.status}] ${h.beforeVersion} → ${h.afterVersion} ===`, ...h.logs.map(redactLogText)])
                    .join('\n')}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODALS */}
      {projectModal && (
        <ProjectEditModal
          mode={projectModal.mode}
          project={projectModal.project}
          onClose={() => setProjectModal(null)}
          onSave={proj => {
            onSaveProject(proj)
            if (projectModal.mode === 'new') switchProject(proj.id)
            setProjectModal(null)
          }}
        />
      )}

      {envModal && activeProject && (
        <EnvEditModal
          env={envModal.env}
          onClose={() => setEnvModal(null)}
          onSave={env => {
            const exists = activeProject.environments.some(e => e.id === env.id)
            const nextEnvs = exists
              ? activeProject.environments.map(e => (e.id === env.id ? env : e))
              : [...activeProject.environments, env]
            onSaveProject({ ...activeProject, environments: nextEnvs })
            invalidatePreflight('环境配置已修改，请重新预检。')
            setEnvModal(null)
          }}
        />
      )}

      {hostLinkEnvId && activeProject && (
        <HostLinkModal
          env={activeProject.environments.find(e => e.id === hostLinkEnvId)!}
          profiles={profiles.filter(p => p.protocol === 'ssh')}
          onClose={() => setHostLinkEnvId(null)}
          onSave={hostIds => {
            const nextEnvs = activeProject.environments.map(e => (e.id === hostLinkEnvId ? { ...e, hostIds } : e))
            onSaveProject({ ...activeProject, environments: nextEnvs })
            invalidatePreflight('关联主机清单已更新，请重新选择目标并预检。', { selectedHostIds: [] })
            setHostLinkEnvId(null)
          }}
        />
      )}

      {pkgImportModal && activeProject && (
        <PackageImportModal
          project={activeProject}
          existingPackages={projectPackages}
          onClose={() => setPkgImportModal(false)}
          onImported={pkg => {
            onAddPackage(pkg)
            setPkgImportModal(false)
            onAddNotification('green', '已导入应用软件包', `${pkg.fileName} (v${pkg.version})`)
          }}
        />
      )}

      {rollbackTarget && (
        <Modal
          title={`回滚核对 · 关联发布 #${rollbackTarget.release.seq}`}
          subtitle={`${rollbackTarget.release.projectName} · ${rollbackTarget.release.envName}`}
          onClose={() => !rollbackTarget.running && setRollbackTarget(null)}
          footer={
            rollbackTarget.step === 'done' ? (
              <button type="button" className="btn btn-primary" onClick={() => setRollbackTarget(null)}>完成</button>
            ) : rollbackTarget.step === 'preflight' ? (
              <>
                <button type="button" className="btn" onClick={() => setRollbackTarget(null)}>取消</button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!rollbackTarget.checks.some(c => c.exists && c.writable && c.shaMatch)}
                  onClick={() => setRollbackTarget(prev => (prev ? { ...prev, step: 'confirm' } : null))}
                >
                  继续确认回滚 <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn" disabled={rollbackTarget.running} onClick={() => setRollbackTarget(prev => (prev ? { ...prev, step: 'preflight' } : null))}>返回</button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={!rollbackTarget.confirmed || rollbackTarget.running}
                  onClick={executeRollback}
                >
                  <Undo2 size={14} /> {rollbackTarget.running ? '正在回滚…' : '确认回滚并重启'}
                </button>
              </>
            )
          }
        >
          <StepBar steps={['核对备份', '确认回滚', '恢复与验证']} current={rollbackTarget.step === 'preflight' ? 0 : rollbackTarget.step === 'confirm' ? 1 : 2} />

          {!rollbackTarget.checks.some(c => c.exists && c.writable && c.shaMatch) && rollbackTarget.step === 'preflight' && (
            <Notice tone="red">未检测到可用且校验通过的上版备份，已禁用回滚，未改动任何文件。</Notice>
          )}

          {rollbackTarget.step === 'confirm' && (
            <Notice tone="amber">
              <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              仅恢复业务应用软件包并重启对应服务；<b>数据库迁移与系统软件变更不在回滚范围内</b>。
            </Notice>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>主机</th>
                  <th>当前版本</th>
                  <th>备份版本</th>
                  <th>校验结果</th>
                </tr>
              </thead>
              <tbody>
                {rollbackTarget.checks.map(c => (
                  <tr key={c.hostId}>
                    <td><b>{c.hostName}</b> <span className="mono dim">{c.hostAddr}</span></td>
                    <td className="mono">{c.currentVersion}</td>
                    <td className="mono">{c.backupVersion}</td>
                    <td>
                      {c.exists && c.writable && c.shaMatch
                        ? <Tag tone="green">备份可用 · SHA-256 一致</Tag>
                        : <Tag tone="red">{c.error || '不可回滚'}</Tag>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {rollbackTarget.step === 'confirm' && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={rollbackTarget.confirmed}
                onChange={e => setRollbackTarget(prev => (prev ? { ...prev, confirmed: e.target.checked } : null))}
              />
              我已核对备份版本与目标主机，理解本次仅回滚应用软件包并重启服务。
            </label>
          )}

          {rollbackTarget.step === 'done' && (
            <Notice tone="green">回滚流程已结束，完整记录和健康检查结果已写入「发布记录」。</Notice>
          )}
        </Modal>
      )}
    </div>
  )
}

function PackageVerifyCard({ pkg, onVerify }: { pkg: AppPackage; onVerify: (id: string, expected: string) => void }) {
  const [input, setInput] = useState(pkg.expectedSha256 || '')
  const [msg, setMsg] = useState('')
  function verify() {
    const clean = input.trim().toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(clean)) {
      setMsg('请输入 64 位十六进制 SHA-256 摘要')
      return
    }
    if (clean !== pkg.sha256.toLowerCase()) {
      setMsg('摘要不一致！请核对构建来源，未标记为已核验。')
      return
    }
    onVerify(pkg.id, clean)
    setMsg('摘要一致，已标记为「已核验」。')
  }
  return (
    <div className="card stack">
      <div className="between">
        <b>当前选中软件包 · v{pkg.version} ({pkg.fileName})</b>
        {pkg.digestStatus === 'verified' ? <Tag tone="green">已核验</Tag> : <Tag tone="blue">已计算</Tag>}
      </div>
      <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all', background: 'var(--input)', padding: 10, borderRadius: 7 }}>
        {pkg.sha256}
      </div>
      <div className="row-nowrap">
        <input className="input-control mono" value={input} onChange={e => setInput(e.target.value)} placeholder="粘贴发布方提供的 64 位 SHA-256 摘要进行比对" />
        <button type="button" className="btn" onClick={verify}><ShieldCheck size={14} /> 比对摘要</button>
      </div>
      {msg && <div className={msg.includes('一致，已标记') ? 'green' : 'red'} style={{ fontSize: 12.5 }}>{msg}</div>}
    </div>
  )
}

function ProjectEditModal({
  mode,
  project,
  onClose,
  onSave,
}: {
  mode: 'new' | 'edit'
  project?: Project
  onClose: () => void
  onSave: (proj: Project) => void
}) {
  const [name, setName] = useState(project?.name || '')
  const [code, setCode] = useState(project?.code || '')
  const [description, setDescription] = useState(project?.description || '')
  const [createDev, setCreateDev] = useState(true)
  const [createTest, setCreateTest] = useState(true)
  const [createProd, setCreateProd] = useState(true)

  function submit() {
    if (!name.trim()) return
    const slug = (code.trim() || name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'app').slice(0, 32)
    const defaultEnvs: EnvironmentConfig[] = []
    if (mode === 'new') {
      if (createDev) {
        defaultEnvs.push({
          id: uid('env'),
          name: '开发环境',
          kind: 'dev',
          hostIds: [],
          deployDir: `/opt/${slug}`,
          targetFileName: 'app.jar',
          serviceName: slug,
          restartCommand: `sudo -n systemctl restart ${slug}`,
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
        })
      }
      if (createTest) {
        defaultEnvs.push({
          id: uid('env'),
          name: '测试环境',
          kind: 'test',
          hostIds: [],
          deployDir: `/opt/${slug}`,
          targetFileName: 'app.jar',
          serviceName: slug,
          restartCommand: `sudo -n systemctl restart ${slug}`,
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
        })
      }
      if (createProd) {
        defaultEnvs.push({
          id: uid('env'),
          name: '生产环境',
          kind: 'prod',
          hostIds: [],
          deployDir: `/srv/${slug}`,
          targetFileName: 'app.jar',
          serviceName: slug,
          restartCommand: `sudo -n systemctl restart ${slug}`,
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
        })
      }
    }
    onSave({
      id: project?.id || uid('proj'),
      name: name.trim(),
      code: slug,
      description: description.trim(),
      createdAt: project?.createdAt || formatTimestamp(),
      environments: mode === 'edit' && project ? project.environments : defaultEnvs,
    })
  }

  return (
    <Modal
      title={mode === 'new' ? '新建项目' : '编辑项目'}
      subtitle="新建项目仅保存本地资料，不会自动连接任何服务器"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={submit}>
            <Save size={14} /> 保存项目
          </button>
        </>
      }
    >
      <div className="grid-2">
        <div className="field">
          <label className="field-label">项目名称</label>
          <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 业务平台" />
        </div>
        <div className="field">
          <label className="field-label">项目标识</label>
          <input className="input-control mono" value={code} onChange={e => setCode(e.target.value)} placeholder="demo-app" />
        </div>
      </div>
      <div className="field">
        <label className="field-label">项目说明</label>
        <input className="input-control" value={description} onChange={e => setDescription(e.target.value)} placeholder="用途与服务范围" />
      </div>
      {mode === 'new' && (
        <div className="card stack">
          <b>初始化环境</b>
          <div className="row">
            <label className="checkbox-label"><input type="checkbox" checked={createDev} onChange={e => setCreateDev(e.target.checked)} /> 开发环境</label>
            <label className="checkbox-label"><input type="checkbox" checked={createTest} onChange={e => setCreateTest(e.target.checked)} /> 测试环境</label>
            <label className="checkbox-label"><input type="checkbox" checked={createProd} onChange={e => setCreateProd(e.target.checked)} /> 生产环境（发布二次确认）</label>
          </div>
        </div>
      )}
    </Modal>
  )
}

function EnvEditModal({
  env,
  onClose,
  onSave,
}: {
  env?: EnvironmentConfig
  onClose: () => void
  onSave: (e: EnvironmentConfig) => void
}) {
  const [name, setName] = useState(env?.name || '')
  const [kind, setKind] = useState<EnvKind>(env?.kind || 'custom')
  const [deployDir, setDeployDir] = useState(env?.deployDir || '/opt/demo-app')
  const [targetFileName, setTargetFileName] = useState(env?.targetFileName || 'app.jar')
  const [serviceName, setServiceName] = useState(env?.serviceName || 'demo-app')
  const [restartCommand, setRestartCommand] = useState(env?.restartCommand || 'sudo -n systemctl restart demo-app')
  const [hcMode, setHcMode] = useState<'http' | 'command'>(env?.healthCheck.mode || 'http')
  const [hcUrl, setHcUrl] = useState(env?.healthCheck.url || 'http://127.0.0.1:8080/health')
  const [hcCmd, setHcCmd] = useState(env?.healthCheck.command || 'curl -fsS http://127.0.0.1:8080/health')
  const [expectedBody, setExpectedBody] = useState(env?.healthCheck.expectedBodyContains ?? 'UP')
  const [retries, setRetries] = useState(String(env?.healthCheck.retries ?? 3))
  const [timeoutSec, setTimeoutSec] = useState(String(env?.healthCheck.timeoutSec ?? 15))

  function submit() {
    if (!name.trim() || !deployDir.startsWith('/')) return
    onSave({
      id: env?.id || uid('env'),
      name: name.trim(),
      kind,
      hostIds: env?.hostIds || [],
      deployDir: deployDir.trim(),
      targetFileName: targetFileName.trim() || 'app.jar',
      serviceName: serviceName.trim(),
      restartCommand: restartCommand.trim(),
      envComponents: env?.envComponents || [],
      healthCheck: {
        mode: hcMode,
        url: hcUrl.trim(),
        command: hcCmd.trim(),
        expectedStatus: 200,
        expectedBodyContains: expectedBody.trim(),
        timeoutSec: Math.max(2, Number(timeoutSec) || 15),
        retries: Math.max(1, Number(retries) || 3),
        retryIntervalSec: 2,
      },
    })
  }

  return (
    <Modal
      title={env ? `编辑环境 · ${env.name}` : '新建环境'}
      subtitle="保存后须重新对目标主机执行预检"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" disabled={!name.trim() || !deployDir.startsWith('/')} onClick={submit}>
            <Save size={14} /> 保存环境
          </button>
        </>
      }
    >
      <div className="grid-2">
        <div className="field">
          <label className="field-label">环境名称</label>
          <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 预发布环境" />
        </div>
        <div className="field">
          <label className="field-label">环境类型</label>
          <select className="select-control" value={kind} onChange={e => setKind(e.target.value as EnvKind)}>
            <option value="prod">生产环境（琥珀色警示 + 二次确认）</option>
            <option value="test">测试环境</option>
            <option value="dev">开发环境</option>
            <option value="custom">自定义环境</option>
          </select>
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <label className="field-label">部署目录（绝对路径）</label>
          <input className="input-control mono" value={deployDir} onChange={e => setDeployDir(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">目标文件名</label>
          <input className="input-control mono" value={targetFileName} onChange={e => setTargetFileName(e.target.value)} />
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <label className="field-label">systemd 服务名</label>
          <input className="input-control mono" value={serviceName} onChange={e => setServiceName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">重启命令</label>
          <input className="input-control mono" value={restartCommand} onChange={e => setRestartCommand(e.target.value)} />
        </div>
      </div>
      <div className="card stack">
        <b>健康检查配置</b>
        <div className="grid-2">
          <div className="field">
            <label className="field-label">检查方式</label>
            <select className="select-control" value={hcMode} onChange={e => setHcMode(e.target.value as 'http' | 'command')}>
              <option value="http">HTTP GET（在目标机本地探测）</option>
              <option value="command">自定义检查命令</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">响应预期包含关键字</label>
            <input className="input-control mono" value={expectedBody} onChange={e => setExpectedBody(e.target.value)} />
          </div>
        </div>
        {hcMode === 'http' ? (
          <div className="field">
            <label className="field-label">HTTP 检查地址</label>
            <input className="input-control mono" value={hcUrl} onChange={e => setHcUrl(e.target.value)} />
          </div>
        ) : (
          <div className="field">
            <label className="field-label">检查命令</label>
            <input className="input-control mono" value={hcCmd} onChange={e => setHcCmd(e.target.value)} />
          </div>
        )}
        <div className="grid-2">
          <div className="field">
            <label className="field-label">单次超时（秒）</label>
            <input className="input-control mono" type="number" value={timeoutSec} onChange={e => setTimeoutSec(e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label">最大重试次数</label>
            <input className="input-control mono" type="number" value={retries} onChange={e => setRetries(e.target.value)} />
          </div>
        </div>
      </div>
    </Modal>
  )
}

function HostLinkModal({
  env,
  profiles,
  onClose,
  onSave,
}: {
  env: EnvironmentConfig
  profiles: HostProfile[]
  onClose: () => void
  onSave: (ids: string[]) => void
}) {
  const [selected, setSelected] = useState<string[]>(env.hostIds)
  function toggle(id: string) {
    setSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }
  return (
    <Modal
      title={`关联主机 · ${env.name}`}
      subtitle="复用已有 SSH 连接资料，移除关联不会删除原会话"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" onClick={() => onSave(selected)}>
            <Link2 size={14} /> 保存关联（已选 {selected.length} 台）
          </button>
        </>
      }
    >
      {profiles.length === 0 ? (
        <Notice tone="amber">尚未保存任何 SSH 主机，请先在会话管理中新建连接。</Notice>
      ) : (
        <div className="stack">
          {profiles.map(p => (
            <label className="list-row" key={p.id} style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggle(p.id)} />
              <div style={{ flex: 1 }}>
                <b>{p.name}</b> <span className="mono dim">{p.username}@{p.host}:{p.port}</span>
              </div>
              <Tag tone="gray">{p.tags.join(' · ') || 'SSH'}</Tag>
            </label>
          ))}
        </div>
      )}
    </Modal>
  )
}

function PackageImportModal({
  project,
  existingPackages,
  onClose,
  onImported,
}: {
  project: Project
  existingPackages: AppPackage[]
  onClose: () => void
  onImported: (pkg: AppPackage) => void
}) {
  const [file, setFile] = useState<{ path: string; name: string; size: number; sha256: string } | null>(null)
  const [version, setVersion] = useState('')
  const [notes, setNotes] = useState('')
  const [expectedSha, setExpectedSha] = useState('')
  const [error, setError] = useState('')

  async function chooseFile() {
    setError('')
    try {
      const picked = await bridge.pickFile({
        title: '选择应用软件包（如 .jar / .tar.gz / .zip）',
        inspect: true,
      })
      if (picked && 'sha256' in picked) {
        setFile(picked)
        const verMatch = picked.name.match(/(\d+\.\d+\.\d+(?:-[A-Za-z0-9._-]+)?)/)
        if (verMatch && !version) setVersion(verMatch[1])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const conflict = file && version.trim()
    ? checkPackageImportConflict(existingPackages, project.id, version.trim(), file.sha256)
    : { status: 'ok' as const }

  const expectedClean = expectedSha.trim().toLowerCase()
  const verifiedMatch = !!file && /^[a-f0-9]{64}$/.test(expectedClean) && expectedClean === file.sha256.toLowerCase()
  const verifiedMismatch = !!file && expectedClean.length > 0 && !verifiedMatch

  function submit() {
    if (!file || !version.trim()) return
    if (conflict.status === 'conflict_different') return
    if (conflict.status === 'duplicate_same') {
      setError('该项目已存在相同版本且内容一致的软件包。')
      return
    }
    onImported({
      id: uid('pkg'),
      projectId: project.id,
      version: version.trim(),
      fileName: file.name,
      localPath: file.path,
      size: file.size,
      sha256: file.sha256,
      importedAt: formatTimestamp(),
      notes: notes.trim(),
      expectedSha256: verifiedMatch ? expectedClean : '',
      digestStatus: verifiedMatch ? 'verified' : 'computed',
    })
  }

  return (
    <Modal
      title={`导入应用软件包 · ${project.name}`}
      subtitle="读取本机真实文件大小并计算 SHA-256 摘要，阻止同版本不同内容静默覆盖"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!file || !version.trim() || conflict.status === 'conflict_different'}
            onClick={submit}
          >
            <Upload size={14} /> 导入版本
          </button>
        </>
      }
    >
      {error && <Notice tone="red">{error}</Notice>}

      <div className="card between">
        <div>
          <b>{file ? file.name : '尚未选择本机文件'}</b>
          <div className="dim" style={{ fontSize: 12 }}>
            {file ? `${formatBytes(file.size)} · ${file.path}` : '支持 JAR、WAR、归档包等业务应用交付物'}
          </div>
        </div>
        <button type="button" className="btn" onClick={chooseFile}>选择文件</button>
      </div>

      {file && (
        <div className="card stack">
          <div className="between">
            <b>本机 SHA-256 摘要</b>
            {verifiedMatch ? <Tag tone="green">已核验</Tag> : <Tag tone="blue">已计算</Tag>}
          </div>
          <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{file.sha256}</div>
        </div>
      )}

      {conflict.status === 'conflict_different' && conflict.existing && (
        <Notice tone="red">
          <div>
            <b>版本冲突（已阻止覆盖）</b>：项目已存在版本 <span className="mono">v{version}</span>，且两个文件的 SHA-256 不一致！
            <div className="mono" style={{ fontSize: 11.5, marginTop: 4 }}>已有：{conflict.existing.sha256}</div>
            <div className="mono" style={{ fontSize: 11.5 }}>当前：{file?.sha256}</div>
            <div style={{ marginTop: 4 }}>请修改为新版本号，或重新选择正确的构建产物。</div>
          </div>
        </Notice>
      )}

      <div className="grid-2">
        <div className="field">
          <label className="field-label">版本号</label>
          <input className="input-control mono" value={version} onChange={e => setVersion(e.target.value)} placeholder="2.8.4" />
        </div>
        <div className="field">
          <label className="field-label">发布方提供的 SHA-256（可选，用于核验来源）</label>
          <input className="input-control mono" value={expectedSha} onChange={e => setExpectedSha(e.target.value)} placeholder="64 位十六进制摘要" />
        </div>
      </div>
      {verifiedMismatch && (
        <Notice tone="amber">输入的发布方摘要尚未与本机计算值匹配，导入后状态将保持为「已计算」。</Notice>
      )}
      <div className="field">
        <label className="field-label">版本说明</label>
        <input className="input-control" value={notes} onChange={e => setNotes(e.target.value)} placeholder="变更摘要" />
      </div>
    </Modal>
  )
}
