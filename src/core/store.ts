import type {
  AppPackage,
  AppPreferences,
  CustomCommand,
  EnvComponentConfig,
  EnvKind,
  HealthCheckConfig,
  HostGroup,
  HostProfile,
  PersistedStore,
  Project,
  ShortcutActionId,
} from './types.ts'

export const DEFAULT_SHORTCUTS: Record<ShortcutActionId, string> = {
  globalSearch: 'Mod+K',
  newConnection: 'Mod+N',
  focusMode: 'Mod+Shift+F',
  toggleSidebar: 'Mod+B',
  toggleInspector: 'Mod+I',
  splitScreen: 'Mod+\\',
}

export const TERMINAL_RESERVED_SHORTCUTS = new Set([
  'Ctrl+C',
  'Ctrl+D',
  'Ctrl+Z',
  'Ctrl+L',
  'Ctrl+R',
  'Ctrl+A',
  'Ctrl+E',
])

export function normalizeShortcutString(raw: string): string {
  return String(raw || '')
    .split('+')
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => {
      const low = p.toLowerCase()
      if (low === 'cmd' || low === 'meta' || low === 'mod' || low === '⌘') return 'Mod'
      if (low === 'ctrl' || low === 'control') return 'Ctrl'
      if (low === 'shift' || low === '⇧') return 'Shift'
      if (low === 'alt' || low === 'option' || low === '⌥') return 'Alt'
      return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)
    })
    .join('+')
}

export function detectShortcutConflicts(
  shortcuts: Record<ShortcutActionId, string>,
): Array<{ actionId: ShortcutActionId; shortcut: string; kind: 'duplicate' | 'terminal_reserved'; detail: string }> {
  const conflicts: Array<{ actionId: ShortcutActionId; shortcut: string; kind: 'duplicate' | 'terminal_reserved'; detail: string }> = []
  const byKey = new Map<string, ShortcutActionId[]>()
  for (const [id, raw] of Object.entries(shortcuts) as Array<[ShortcutActionId, string]>) {
    const norm = normalizeShortcutString(raw)
    if (!norm) continue
    if (TERMINAL_RESERVED_SHORTCUTS.has(norm)) {
      conflicts.push({
        actionId: id,
        shortcut: norm,
        kind: 'terminal_reserved',
        detail: `${norm} 为终端控制键（如中断/EOF/清屏），绑定将干扰远程 Shell 交互`,
      })
    }
    const list = byKey.get(norm) || []
    list.push(id)
    byKey.set(norm, list)
  }
  for (const [norm, ids] of byKey.entries()) {
    if (ids.length > 1) {
      for (const id of ids) {
        conflicts.push({
          actionId: id,
          shortcut: norm,
          kind: 'duplicate',
          detail: `快捷键 ${norm} 同时绑定了 ${ids.length} 个功能`,
        })
      }
    }
  }
  return conflicts
}

export const DEFAULT_HEALTH_CHECK: HealthCheckConfig = {
  mode: 'http',
  url: 'http://127.0.0.1:8080/health',
  command: 'curl -fsS http://127.0.0.1:8080/health',
  expectedStatus: 200,
  expectedBodyContains: 'UP',
  timeoutSec: 20,
  retries: 3,
  retryIntervalSec: 2,
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'dark',
  highContrast: true,
  terminalFontSize: 14,
  terminalLineHeight: 1.2,
  terminalCursorStyle: 'block',
  terminalCursorBlink: true,
  terminalScrollback: 5000,
  terminalSemanticHighlight: true,
  terminalCompactDocker: true,
  terminalColorScheme: 'default',
  batchFlushEnabled: true,
  monitorIntervalSec: 5,
  showInspectorByDefault: true,
  stopMonitorOnDisconnect: true,
  confirmProdDeploy: true,
  confirmTelnetPlaintext: true,
  confirmRemoteDelete: true,
  transferConflictPolicy: 'ask',
  maskNotificationDetails: true,
  sanitizeExports: true,
  recordRecentUsage: true,
  demoMode: false,
  saveSessionHistory: false,
  enableHistoryCompletion: false,
  connectTimeoutSec: 10,
  heartbeatIntervalSec: 20,
  heartbeatMaxMisses: 5,
  autoReconnectMaxRetries: 3,
  shortcuts: { ...DEFAULT_SHORTCUTS },
}

export const DEFAULT_CUSTOM_COMMANDS: CustomCommand[] = [
  {
    id: 'cmd-svc-active',
    name: '查看服务状态',
    category: '系统管理',
    description: '检查指定 systemd 服务是否处于运行状态',
    template: 'systemctl is-active {{服务}}',
    params: [{ name: '服务', defaultValue: 'demo-app', description: 'systemd 服务单元名' }],
    timeoutSec: 15,
    highRisk: false,
    confirmBeforeRun: false,
    favorite: true,
  },
  {
    id: 'cmd-svc-logs',
    name: '查看最近日志',
    category: '日志排查',
    description: '读取指定服务的最近若干条 systemd 日志',
    template: 'journalctl -u {{服务}} -n {{行数}} --no-pager',
    params: [
      { name: '服务', defaultValue: 'demo-app', description: '服务名称' },
      { name: '行数', defaultValue: '50', description: '1–500 之间的整数' },
    ],
    timeoutSec: 30,
    highRisk: false,
    confirmBeforeRun: false,
    favorite: true,
  },
  {
    id: 'cmd-root-disk',
    name: '检查根分区空间',
    category: '存储',
    description: '查看根分区挂载点与可用容量',
    template: 'df -h /',
    params: [],
    timeoutSec: 15,
    highRisk: false,
    confirmBeforeRun: false,
    favorite: false,
  },
  {
    id: 'cmd-svc-restart',
    name: '重启指定服务',
    category: '高风险维护',
    description: '重启目标主机上的业务服务，可能导致短暂中断',
    template: 'sudo -n systemctl restart {{服务}}',
    params: [{ name: '服务', defaultValue: 'demo-app', description: '要重启的服务名' }],
    timeoutSec: 30,
    highRisk: true,
    confirmBeforeRun: true,
    favorite: false,
  },
]

export function createEmptyStore(): PersistedStore {
  return {
    version: 1,
    groups: [
      { id: 'grp-prod', name: '生产环境', envKind: 'prod', description: '生产主机分组，操作前需二次确认' },
      { id: 'grp-test', name: '测试环境', envKind: 'test', description: '测试与联调主机分组' },
      { id: 'grp-dev', name: '开发环境', envKind: 'dev', description: '日常开发与验证主机分组' },
    ],
    profiles: [],
    projects: [],
    packages: [],
    releases: [],
    envDeployRecords: [],
    releaseSeq: 1,
    customCommands: DEFAULT_CUSTOM_COMMANDS,
    favoriteNoteIds: ['uptime', 'disk'],
    tunnels: [],
    diagHistory: [],
    serviceHistory: [],
    offlineHistory: [],
    commandHistory: [],
    macros: [
      {
        id: 'macro-patrol',
        name: '基础巡检流程',
        description: '依次核对负载、根分区与运行中失败服务',
        stopOnError: true,
        createdAt: '2026-12-20 00:00:00',
        steps: [
          { id: 'ms-1', label: '系统负载', command: 'uptime' },
          { id: 'ms-2', label: '根分区容量', command: 'df -h /' },
          { id: 'ms-3', label: '失败服务检查', command: 'systemctl --failed --type=service --no-pager || true' },
        ],
      },
    ],
    recordings: [],
    alertRules: [
      { id: 'ar-cpu', hostId: '', metric: 'cpu', threshold: 85, recoveryThreshold: 75, durationSec: 30, enabled: true, silenced: false },
      { id: 'ar-mem', hostId: '', metric: 'memPct', threshold: 90, recoveryThreshold: 80, durationSec: 30, enabled: true, silenced: false },
      { id: 'ar-disk', hostId: '', metric: 'diskPct', threshold: 85, recoveryThreshold: 80, durationSec: 10, enabled: true, silenced: false },
    ],
    alertEvents: [],
    workspaces: [],
    preferences: { ...DEFAULT_PREFERENCES },
    activeProjectId: '',
  }
}

/**
 * Explicit offline-only Demo Mode fixtures.
 * NEVER used on normal startup and NEVER allowed to initiate network connections.
 * web-01 (192.0.2.76) displays "麒麟 V10" strictly inside Demo Mode per specification;
 * the other three example hosts intentionally keep OS unknown.
 */
export function createDemoStore(): PersistedStore {
  const groups: HostGroup[] = [
    { id: 'demo-grp-prod', name: '生产环境', projectId: 'demo-proj-platform', envKind: 'prod', description: '对外网关与业务接口' },
    { id: 'demo-grp-test', name: '测试环境', projectId: 'demo-proj-platform', envKind: 'test', description: '集成与联调验证' },
    { id: 'demo-grp-dev', name: '开发环境', projectId: 'demo-proj-platform', envKind: 'dev', description: '日常开发调试' },
  ]
  const profiles: HostProfile[] = [
    {
      id: 'demo-web-01',
      name: 'web-01',
      host: '192.0.2.76',
      port: 22,
      protocol: 'ssh',
      username: 'ops',
      auth: 'key',
      keyPath: '',
      groupId: 'demo-grp-prod',
      tags: ['网关', '核心服务'],
      favorite: true,
      lastUsedAt: '2026-12-19 14:32:06',
      demoOs: '麒麟 V10',
    },
    {
      id: 'demo-api-01',
      name: 'api-01',
      host: '192.0.2.84',
      port: 22,
      protocol: 'ssh',
      username: 'ops',
      auth: 'key',
      keyPath: '',
      groupId: 'demo-grp-prod',
      tags: ['业务接口'],
      favorite: true,
      lastUsedAt: '2026-12-19 14:18:00',
    },
    {
      id: 'demo-test-01',
      name: 'test-01',
      host: '192.0.2.73',
      port: 22,
      protocol: 'ssh',
      username: 'ops',
      auth: 'password',
      keyPath: '',
      groupId: 'demo-grp-test',
      tags: ['联调'],
      favorite: false,
      lastUsedAt: '2026-12-19 11:42:00',
    },
    {
      id: 'demo-dev-01',
      name: 'dev-01',
      host: '192.0.2.185',
      port: 22,
      protocol: 'ssh',
      username: 'ops',
      auth: 'password',
      keyPath: '',
      groupId: 'demo-grp-dev',
      tags: ['开发'],
      favorite: false,
      lastUsedAt: '2026-12-19 09:15:00',
    },
  ]
  const projects: Project[] = [
    {
      id: 'demo-proj-platform',
      name: '业务平台',
      code: 'platform',
      description: '业务接口服务 · 开发、测试与生产发布（离线演示数据）',
      createdAt: '2026-12-19 08:00:00',
      environments: [
        {
          id: 'demo-env-prod',
          name: '生产环境',
          kind: 'prod',
          hostIds: ['demo-web-01', 'demo-api-01'],
          deployDir: '/srv/platform-api',
          targetFileName: 'app.jar',
          serviceName: 'platform-api',
          restartCommand: 'sudo -n systemctl restart platform-api',
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
          envComponents: [
            {
              id: 'demo-comp-jdk',
              kind: 'openjdk',
              name: 'OpenJDK',
              version: '17',
              installSource: 'online_repo',
              localPackagePath: '',
              localPackageName: '',
              localPackageSize: 0,
              localPackageSha256: '',
              remotePackagePath: '',
              licenseSource: 'none',
              localLicensePath: '',
              localLicenseName: '',
              localLicenseSha256: '',
              remoteLicensePath: '',
              installDir: '/usr/local/jdk-17',
              dataDir: '',
              port: 0,
              serviceName: '',
              runUser: 'root',
              extraOptions: { setDefaultJava: 'true' },
              customInstallScript: '',
              verifyCommand: '',
              notes: '业务应用 Java 17 运行时',
            },
            {
              id: 'demo-comp-nginx',
              kind: 'nginx',
              name: 'Nginx',
              version: '1.24',
              installSource: 'online_repo',
              localPackagePath: '',
              localPackageName: '',
              localPackageSize: 0,
              localPackageSha256: '',
              remotePackagePath: '',
              licenseSource: 'none',
              localLicensePath: '',
              localLicenseName: '',
              localLicenseSha256: '',
              remoteLicensePath: '',
              installDir: '/etc/nginx',
              dataDir: '/var/log/nginx',
              port: 80,
              serviceName: 'nginx',
              runUser: 'nginx',
              extraOptions: { workerConnections: '2048' },
              customInstallScript: '',
              verifyCommand: '',
              notes: '统一反向代理与静态资源网关',
            },
            {
              id: 'demo-comp-tongrds',
              kind: 'tongrds',
              name: '东方通 TongRDS',
              version: '2.2.1.6',
              installSource: 'remote_path',
              localPackagePath: '',
              localPackageName: '',
              localPackageSize: 0,
              localPackageSha256: '',
              remotePackagePath: '/opt/soft/TongRDS-2.2.1.6.MC.tar.gz',
              licenseSource: 'remote',
              localLicensePath: '',
              localLicenseName: '',
              localLicenseSha256: '',
              remoteLicensePath: '/opt/soft/license.dat',
              installDir: '/opt/tongrds',
              dataDir: '/data/tongrds',
              port: 6379,
              serviceName: 'tongrds',
              runUser: 'root',
              extraOptions: { maxMemory: '2048', bindAddr: '0.0.0.0' },
              customInstallScript: '',
              verifyCommand: '',
              notes: '信创缓存中间件（Redis 协议兼容）',
            },
            {
              id: 'demo-comp-dm8',
              kind: 'dameng',
              name: '达梦数据库 DM8',
              version: '8.1',
              installSource: 'remote_path',
              localPackagePath: '',
              localPackageName: '',
              localPackageSize: 0,
              localPackageSha256: '',
              remotePackagePath: '/opt/soft/dm8_setup.iso',
              licenseSource: 'remote',
              localLicensePath: '',
              localLicenseName: '',
              localLicenseSha256: '',
              remoteLicensePath: '/opt/soft/dm.key',
              installDir: '/opt/dmdbms',
              dataDir: '/data/dmdata',
              port: 5236,
              serviceName: 'DmServiceDMSERVER',
              runUser: 'dmdba',
              extraOptions: { instanceName: 'DMSERVER', dbName: 'DAMENG', pageSize: '32', charset: '1', caseSensitive: '0' },
              customInstallScript: '',
              verifyCommand: '',
              notes: '信创主库（UTF-8 · 大小写不敏感 · 32K 页）',
            },
          ] satisfies EnvComponentConfig[],
        },
        {
          id: 'demo-env-test',
          name: '测试环境',
          kind: 'test',
          hostIds: ['demo-test-01'],
          deployDir: '/srv/platform-api',
          targetFileName: 'app.jar',
          serviceName: 'platform-api',
          restartCommand: 'sudo -n systemctl restart platform-api',
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
        },
        {
          id: 'demo-env-dev',
          name: '开发环境',
          kind: 'dev',
          hostIds: ['demo-dev-01'],
          deployDir: '/opt/platform-api',
          targetFileName: 'app.jar',
          serviceName: 'platform-api',
          restartCommand: 'sudo -n systemctl restart platform-api',
          healthCheck: { ...DEFAULT_HEALTH_CHECK },
        },
      ],
    },
  ]
  const packages: AppPackage[] = [
    {
      id: 'demo-pkg-284',
      projectId: 'demo-proj-platform',
      version: '2.8.4',
      fileName: 'platform-api-2.8.4.jar',
      localPath: '',
      size: 90_596_966,
      sha256: '6cb1873af67de33aa0c197f6f06e0bdcaf1e97de5166c819657a21f700b47b52',
      importedAt: '2026-12-19 09:12:00',
      notes: '修复会话超时后重复请求的问题（演示条目）',
      expectedSha256: '6cb1873af67de33aa0c197f6f06e0bdcaf1e97de5166c819657a21f700b47b52',
      digestStatus: 'verified',
    },
    {
      id: 'demo-pkg-283',
      projectId: 'demo-proj-platform',
      version: '2.8.3',
      fileName: 'platform-api-2.8.3.jar',
      localPath: '',
      size: 90_072_678,
      sha256: '3f1c7712b65a98d44f08203f97ef1ab44d38cf80982290af21cc0171a8321b09',
      importedAt: '2026-12-19 08:05:00',
      notes: '当前生产在用基线版本（演示条目）',
      expectedSha256: '3f1c7712b65a98d44f08203f97ef1ab44d38cf80982290af21cc0171a8321b09',
      digestStatus: 'verified',
    },
  ]

  return {
    ...createEmptyStore(),
    groups,
    profiles,
    projects,
    packages,
    activeProjectId: 'demo-proj-platform',
    tunnels: [
      {
        id: 'demo-tun-1',
        name: '业务看板',
        kind: 'local',
        profileId: 'demo-web-01',
        bindHost: '127.0.0.1',
        listenPort: 18080,
        targetHost: '192.0.2.84',
        targetPort: 8080,
      },
      {
        id: 'demo-tun-2',
        name: '内部代理',
        kind: 'dynamic',
        profileId: 'demo-api-01',
        bindHost: '127.0.0.1',
        listenPort: 1080,
        targetHost: '',
        targetPort: 0,
      },
    ],
    preferences: { ...DEFAULT_PREFERENCES, demoMode: true },
  }
}

export function normalizeStore(raw: unknown): PersistedStore {
  const base = createEmptyStore()
  if (!raw || typeof raw !== 'object') return base
  const data = raw as Partial<PersistedStore>
  return {
    ...base,
    ...data,
    groups: Array.isArray(data.groups) && data.groups.length ? data.groups : base.groups,
    profiles: Array.isArray(data.profiles) ? data.profiles : [],
    projects: Array.isArray(data.projects) ? data.projects : [],
    packages: Array.isArray(data.packages) ? data.packages : [],
    releases: Array.isArray(data.releases) ? data.releases : [],
    envDeployRecords: Array.isArray(data.envDeployRecords) ? data.envDeployRecords : [],
    releaseSeq: typeof data.releaseSeq === 'number' && data.releaseSeq >= 1 ? data.releaseSeq : 1,
    customCommands: Array.isArray(data.customCommands) && data.customCommands.length
      ? data.customCommands
      : base.customCommands,
    favoriteNoteIds: Array.isArray(data.favoriteNoteIds) ? data.favoriteNoteIds : base.favoriteNoteIds,
    tunnels: Array.isArray(data.tunnels) ? data.tunnels : [],
    diagHistory: Array.isArray(data.diagHistory) ? data.diagHistory : [],
    serviceHistory: Array.isArray(data.serviceHistory) ? data.serviceHistory : [],
    offlineHistory: Array.isArray(data.offlineHistory) ? data.offlineHistory : [],
    commandHistory: Array.isArray(data.commandHistory) ? data.commandHistory : [],
    macros: Array.isArray(data.macros) && data.macros.length ? data.macros : base.macros,
    recordings: Array.isArray(data.recordings) ? data.recordings : [],
    alertRules: Array.isArray(data.alertRules) && data.alertRules.length ? data.alertRules : base.alertRules,
    alertEvents: Array.isArray(data.alertEvents) ? data.alertEvents : [],
    workspaces: Array.isArray(data.workspaces) ? data.workspaces : [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      ...(data.preferences || {}),
      // Older clients persisted the previous fixed line height in every store.
      terminalLineHeight: data.preferences?.terminalLineHeight === 1.55
        ? DEFAULT_PREFERENCES.terminalLineHeight
        : data.preferences?.terminalLineHeight ?? DEFAULT_PREFERENCES.terminalLineHeight,
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(data.preferences?.shortcuts || {}) },
      demoMode: false,
    },
    activeProjectId: typeof data.activeProjectId === 'string' ? data.activeProjectId : '',
  }
}

/**
 * F13 invariant: prevent silently replacing an existing version with different file content.
 */
export function checkPackageImportConflict(
  existingPackages: AppPackage[],
  projectId: string,
  version: string,
  sha256: string,
): { status: 'ok' | 'duplicate_same' | 'conflict_different'; existing?: AppPackage } {
  const normVersion = version.trim()
  const match = existingPackages.find(
    p => p.projectId === projectId && p.version.trim() === normVersion,
  )
  if (!match) return { status: 'ok' }
  if (match.sha256.toLowerCase() === sha256.toLowerCase()) {
    return { status: 'duplicate_same', existing: match }
  }
  return { status: 'conflict_different', existing: match }
}

/**
 * F04: expand `{{param}}` placeholders safely for preview & execution.
 */
export function expandCommandTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key) => {
    const k = String(key).trim()
    return values[k] ?? ''
  })
}

export function extractTemplateParams(template: string): string[] {
  const found = new Set<string>()
  const re = /\{\{\s*([^}]+?)\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(template)) !== null) {
    const name = m[1].trim()
    if (name) found.add(name)
  }
  return [...found]
}

/**
 * Redact potential secrets/passwords/tokens before exporting logs or records.
 */
export function redactLogText(text: string): string {
  return String(text || '')
    .replace(/(password|passwd|passphrase|secret|token|authorization)\s*([=:])\s*\S+/gi, '$1$2[已脱敏]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[私钥内容已脱敏]')
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '未知'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`
}

export function formatRate(bytesPerSec: number | null | undefined): string {
  if (bytesPerSec === null || bytesPerSec === undefined || !Number.isFinite(bytesPerSec)) return '不可用'
  return `${formatBytes(bytesPerSec)}/s`
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '未知'
  const totalMin = Math.floor(seconds / 60)
  const days = Math.floor(totalMin / 1440)
  const hours = Math.floor((totalMin % 1440) / 60)
  const mins = totalMin % 60
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${mins} 分钟`
  return `${mins} 分钟`
}

export function formatTimestamp(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date
  if (Number.isNaN(d.getTime())) return String(date)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function formatClock(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date
  if (Number.isNaN(d.getTime())) return String(date)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function envTone(kind: EnvKind): 'amber' | 'blue' | 'purple' | 'gray' {
  if (kind === 'prod') return 'amber'
  if (kind === 'test') return 'blue'
  if (kind === 'dev') return 'purple'
  return 'gray'
}

export function envLabel(kind: EnvKind): string {
  if (kind === 'prod') return '生产环境'
  if (kind === 'test') return '测试环境'
  if (kind === 'dev') return '开发环境'
  return '自定义环境'
}

export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
