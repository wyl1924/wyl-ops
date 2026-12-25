import type { Metrics } from './monitor.ts'

export type PlatformKind = 'darwin' | 'win32' | 'linux' | 'android' | 'ios' | 'harmonyos' | 'web'
export type EnvKind = 'prod' | 'test' | 'dev' | 'custom'
export type ProtocolKind = 'ssh' | 'telnet' | 'rdp' | 'serial' | 'bluetooth'
export type AuthKind = 'password' | 'key'
export type SessionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'auth_failed'
  | 'unreachable'

export type NavSection =
  | 'terminal'
  | 'project'
  | 'files'
  | 'book'
  | 'monitor'
  | 'tools'
  | 'settings'

export interface HostGroup {
  id: string
  name: string
  projectId?: string
  envKind: EnvKind
  description: string
}

export interface HostProfile {
  id: string
  name: string
  host: string
  port: number
  protocol: ProtocolKind
  username: string
  auth: AuthKind
  keyPath: string
  groupId: string
  tags: string[]
  favorite: boolean
  lastUsedAt: string | null
  // Telnet display options (never stores credentials)
  telnetLineEnding?: 'crlf' | 'lf'
  telnetTerminalType?: string
  telnetEnableNaws?: boolean
  // Serial / Bluetooth Console options (R01)
  serialBaud?: number
  serialDataBits?: 7 | 8
  serialStopBits?: 1 | 2
  serialParity?: 'none' | 'even' | 'odd'
  // Windows RDP options (R21–R26, never stores passwords)
  rdpDomain?: string
  rdpRequirePassword?: boolean
  rdpGatewayMode?: 'direct' | 'ssh' | 'tunnel'
  rdpGatewayProfileId?: string
  rdpGatewayTunnelId?: string
  rdpResolution?: 'auto' | '1280x800' | '1440x900' | '1920x1080' | '2560x1440'
  rdpScaleFactor?: 100 | 125 | 150 | 200
  rdpEnableCredssp?: boolean
  rdpLegacyGraphics?: boolean
  rdpEnableClipboard?: boolean
  rdpEnableFileTransfer?: boolean
  // Optional ProxyJump chain (R17: comma-separated [user@]host[:port])
  jump?: string
  // Non-sensitive flag indicating password/passphrase is encrypted in OS/local native vault
  hasSavedSecret?: boolean
  // Optional detected OS hint only for demo mode; live sessions always probe dynamically
  demoOs?: string
}

export interface MetricsPoint {
  ts: number
  cpu: number | null
  temperatureC: number | null
  memPct: number | null
  diskPct: number | null
  rx: number | null
  tx: number | null
  load1: number | null
}

export interface SessionTab {
  tabId: string
  kind: 'session' | 'project' | 'files' | 'book' | 'monitor' | 'tools' | 'diagnostics' | 'capture' | 'tunnels' | 'service' | 'offline' | 'settings' | 'macros' | 'recordings' | 'import_export' | 'workspaces' | 'benchmark' | 'research'
  title: string
  profileId?: string
  runtimeId?: string
  // A local shell exists only in memory. It cannot be imported as a host profile.
  protocol?: ProtocolKind | 'local'
  // The saved profile can be edited while an SSH runtime is still connected.
  sshEndpoint?: Pick<HostProfile, 'name' | 'host' | 'port' | 'username' | 'groupId'>
  localUser?: string
  localShell?: string
  status?: SessionStatus
  errorMessage?: string
  errorStage?: 'resolve' | 'connect' | 'fingerprint' | 'auth' | 'runtime'
  latencyMs?: number | null
  connectedAt?: string | null
  lastActiveAt?: string | null
  // Detected remote host info (always null/unknown until probed, never hardcoded by IP)
  metrics?: Metrics | null
  metricsHistory?: MetricsPoint[]
  lastSampleAt?: string | null
  monitorPaused?: boolean
  monitorError?: string | null
  // For SFTP tab bound to a session
  boundSessionTabId?: string
  initialRemotePath?: string
  // R34 Backoff auto-reconnect countdown state
  reconnectAttempt?: number
  reconnectMax?: number
  reconnectCountdownSec?: number | null
  // Telnet negotiation info
  negotiated?: {
    remoteEcho: boolean
    sgaAgreed: boolean
    nawsAgreed: boolean
    terminalType: string
  } | null
  // RDP live desktop metadata (R21–R26)
  rdpProfile?: HostProfile // Connection snapshot, including one-off profiles, without credentials
  rdpDesktopSize?: { width: number; height: number } | null
  rdpTrustedFingerprint?: string
  rdpViaGateway?: string
}

export interface HostTrustRequest {
  requestId: string
  host: string
  port: number
  fingerprint: string
  keyType: string
}

export interface KnownHostEntry {
  id: string
  lineIndex: number
  host: string
  keyType: string
  fingerprint: string
}

// F12–F15 Project Management & Deployment
export interface HealthCheckConfig {
  mode: 'http' | 'command'
  url: string
  command: string
  expectedStatus: number
  expectedBodyContains: string
  timeoutSec: number
  retries: number
  retryIntervalSec: number
}

export interface EnvironmentConfig {
  id: string
  name: string
  kind: EnvKind
  hostIds: string[]
  deployDir: string
  targetFileName: string
  serviceName: string
  restartCommand: string
  healthCheck: HealthCheckConfig
  envComponents?: EnvComponentConfig[]
}

// Environment / Middleware & Xinchuang Base Deployment
export type EnvComponentKind =
  | 'openjdk'
  | 'nginx'
  | 'redis'
  | 'mysql'
  | 'postgresql'
  | 'tongrds'
  | 'kingbase'
  | 'dameng'
  | 'xugu'
  | 'tongweb'
  | 'custom'

export type EnvComponentCategory = 'runtime' | 'middleware' | 'database' | 'xinchuang' | 'custom'

export type EnvInstallSource = 'offline_package' | 'remote_path' | 'online_repo'

export interface EnvComponentConfig {
  id: string
  kind: EnvComponentKind
  name: string
  version: string
  installSource: EnvInstallSource
  // Local package metadata (for offline_package; never stores secrets)
  localPackagePath: string
  localPackageName: string
  localPackageSize: number
  localPackageSha256: string
  // Remote pre-staged package path (for remote_path)
  remotePackagePath: string
  // Optional license file (local upload or remote path, e.g. dm.key / license.dat)
  licenseSource: 'none' | 'local' | 'remote'
  localLicensePath: string
  localLicenseName: string
  localLicenseSha256: string
  remoteLicensePath: string
  // Deployment parameters
  installDir: string
  dataDir: string
  port: number
  serviceName: string
  runUser: string
  // Component-specific non-sensitive options (e.g. dbMode, pageSize, charset, maxMemory, instanceName, bindAddr)
  extraOptions: Record<string, string>
  // Optional user-customized install script override (empty = auto-generated)
  customInstallScript: string
  // Optional custom verification command override (empty = built-in component verifier)
  verifyCommand: string
  notes: string
}

export interface EnvHostInventoryItem {
  kind: EnvComponentKind
  installed: boolean
  version: string
  serviceStatus: string
  listeningPorts: number[]
}

export interface EnvHostInventoryResult {
  hostId: string
  hostName: string
  hostAddr: string
  connected: boolean
  osName: string
  distroId: string
  arch: string
  kernel: string
  pkgManager: string
  hasPrivilege: boolean
  privilegeDetail: string
  items: EnvHostInventoryItem[]
  probedAt: string
  error: string
}

export interface EnvDeployPreflightCheck {
  componentId: string
  componentName: string
  kind: EnvComponentKind
  port: number
  portInUse: boolean
  portOccupier: string
  dirNonEmpty: boolean
  serviceActive: boolean
  remotePkgExists: boolean | null
  remoteLicenseExists: boolean | null
  warning: string
  blockingError: string
}

export interface EnvDeployHostPreflight {
  hostId: string
  hostName: string
  hostAddr: string
  sessionTabId: string | null
  connected: boolean
  osName: string
  arch: string
  pkgManager: string
  hasPrivilege: boolean
  privilegeDetail: string
  tmpFreeBytes: number | null
  installFreeBytes: number | null
  checks: EnvDeployPreflightCheck[]
  passed: boolean
  error: string
  checkedAt: string
}

export interface EnvDeployComponentResult {
  componentId: string
  componentName: string
  kind: EnvComponentKind
  version: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped'
  verifySummary: string
  startedAt: string
  finishedAt: string
  logs: string[]
}

export interface EnvDeployHostResult {
  hostId: string
  hostName: string
  hostAddr: string
  status: 'pending' | 'running' | 'success' | 'partial' | 'failed' | 'skipped'
  components: EnvDeployComponentResult[]
  startedAt: string
  finishedAt: string
}

export interface EnvDeployRecord {
  id: string
  seq: number
  projectId: string
  projectName: string
  envId: string
  envName: string
  envKind: EnvKind
  componentNames: string[]
  status: 'running' | 'success' | 'partial' | 'failed'
  startedAt: string
  finishedAt: string
  hosts: EnvDeployHostResult[]
}

export interface AppPackage {
  id: string
  projectId: string
  version: string
  fileName: string
  localPath: string
  size: number
  sha256: string
  importedAt: string
  notes: string
  expectedSha256: string
  digestStatus: 'computed' | 'verified'
}

export interface Project {
  id: string
  name: string
  code: string
  description: string
  createdAt: string
  environments: EnvironmentConfig[]
}

export interface PreflightHostResult {
  hostId: string
  hostName: string
  hostAddr: string
  sessionTabId: string | null
  connected: boolean
  dirExists: boolean
  writable: boolean
  freeBytes: number | null
  currentVersion: string
  serviceStatus: string
  osName: string
  passed: boolean
  error: string
  checkedAt: string
}

export interface HostReleaseResult {
  hostId: string
  hostName: string
  hostAddr: string
  beforeVersion: string
  afterVersion: string
  targetVersion: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped' | 'unknown'
  backupPath: string
  backupSha256: string
  healthText: string
  startedAt: string
  finishedAt: string
  logs: string[]
}

export interface ReleaseRecord {
  id: string
  seq: number
  type: 'deploy' | 'rollback'
  projectId: string
  projectName: string
  envId: string
  envName: string
  envKind: EnvKind
  packageId: string
  packageFileName: string
  fromVersion: string
  toVersion: string
  sourceReleaseId?: string
  status: 'running' | 'success' | 'partial' | 'failed' | 'unknown'
  startedAt: string
  finishedAt: string
  hosts: HostReleaseResult[]
}

// F04 Custom Commands
export interface CustomCommandParam {
  name: string
  defaultValue: string
  description: string
}

export interface CustomCommand {
  id: string
  name: string
  category: string
  description: string
  template: string
  params: CustomCommandParam[]
  timeoutSec: number
  highRisk: boolean
  confirmBeforeRun: boolean
  favorite: boolean
}

export interface CommandRunResult {
  id: string
  commandName: string
  expandedCommand: string
  hostName: string
  hostAddr: string
  startedAt: string
  durationMs: number | null
  exitCode: number | null
  status: 'running' | 'success' | 'failed' | 'timeout' | 'unknown'
  stdout: string
  stderr: string
  note: string
}

// F07 Service Troubleshooting
export interface ServiceCheckResult {
  id: string
  hostName: string
  hostAddr: string
  serviceName: string
  checkedAt: string
  durationMs: number
  state: 'running' | 'stopped' | 'failed' | 'permission_denied' | 'not_found' | 'unknown'
  loadState: string
  activeState: string
  subState: string
  mainPid: number | null
  result: string
  memoryCurrent: string
  workDir: string
  user: string
  since: string
  statusRaw: string
  logsRaw: string
  logsPermissionDenied: boolean
  processesRaw: string
  ports: Array<{ proto: string; localAddr: string; process: string; state: string }>
  portsRaw: string
  diskSummary: string
  clues: Array<{ level: 'ok' | 'warn' | 'error' | 'info'; title: string; detail: string; time: string }>
}

// F06 Offline System Package Installation
export interface OfflineHostProbe {
  hostName: string
  hostAddr: string
  osName: string
  distroId: string
  arch: string
  kernel: string
  pkgFormat: 'deb' | 'rpm' | 'unknown'
  pkgManager: string
  freeBytes: number | null
  hasPrivilege: boolean
  privilegeDetail: string
  probedAt: string
}

export interface OfflineLocalFile {
  id: string
  name: string
  localPath: string
  size: number
  sha256: string
  expectedSha256: string
  digestVerified: boolean
}

export interface OfflinePreflightResult {
  taskId: string
  remoteDir: string
  passed: boolean
  checksumResults: Array<{
    name: string
    localSha256: string
    remoteSha256: string
    matched: boolean
  }>
  missingDependencies: string[]
  plannedChanges: string[]
  rawOutput: string
  error: string
  checkedAt: string
}

export interface OfflineInstallRecord {
  id: string
  hostName: string
  hostAddr: string
  pkgFormat: string
  files: string[]
  status: 'success' | 'failed' | 'blocked'
  startedAt: string
  finishedAt: string
  cleaned: boolean
  logs: string
  recoveryAdvice: string[]
}

// F08 Remote Capture (tcpdump)
export interface CapturePreflight {
  hostName: string
  hostAddr: string
  osName: string
  tcpdumpAvailable: boolean
  tcpdumpVersion: string
  hasPermission: boolean
  permissionNote: string
  hasTimeout: boolean
  interfaces: string[]
  checkedAt: string
}

export interface CaptureFilter {
  iface: string
  protocol: 'any' | 'tcp' | 'udp' | 'icmp'
  peerHost: string
  port: string
  excludeCurrentSsh: boolean
  sshPort: number
  durationSec: number
  maxSizeMiB: number
}

export interface CaptureTask {
  id: string
  sessionTabId: string
  hostName: string
  hostAddr: string
  remoteDir: string
  remoteFile: string
  fileName: string
  filterExpr: string
  iface: string
  durationSec: number
  maxSizeMiB: number
  status: 'running' | 'completed' | 'stopped' | 'disconnected_unknown' | 'error'
  startedAt: string
  finishedAt: string
  elapsedSec: number
  sizeBytes: number
  packetsCaptured: number | null
  localSavedPath: string
  cleaned: boolean
  logs: string[]
}

// F09 SSH Tunnels
export interface TunnelRule {
  id: string
  name: string
  kind: 'local' | 'remote' | 'dynamic'
  profileId: string
  bindHost: string
  listenPort: number
  targetHost: string
  targetPort: number
}

export interface TunnelRuntime {
  ruleId: string
  sessionTabId: string
  hostName: string
  status: 'stopped' | 'starting' | 'running' | 'port_conflict' | 'policy_conflict' | 'error'
  actualBind: string
  error: string
  startedAt: string | null
}

// F11 Network Diagnostics
export interface DiagPingResult {
  source: string
  target: string
  protocol: 'ICMP'
  status: 'ok' | 'partial' | 'no_reply' | 'dns_failed' | 'icmp_unavailable' | 'cancelled'
  statusText: string
  transmitted: number
  received: number
  lossPercent: number | null
  minMs: number | null
  avgMs: number | null
  maxMs: number | null
  samples: Array<{ seq: number; ip: string; latencyMs: number; ok: boolean }>
  rawOutput: string
  timestamp: string
}

export interface DiagTcpResult {
  source: string
  target: string
  resolvedIp: string
  port: number
  protocol: 'TCP'
  ok: boolean
  status: 'connected' | 'refused' | 'timeout' | 'dns_failed' | 'error'
  statusText: string
  latencyMs: number
  rawError: string
  timestamp: string
}

export interface DiagDnsRecord {
  type: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS'
  status: 'resolved' | 'nodata' | 'nxdomain' | 'timeout' | 'error'
  statusText: string
  values: string[]
  ttl: number | null
  latencyMs: number
  code: string
  rawError?: string
}

export interface DiagDnsResult {
  source: string
  domain: string
  resolver: string
  protocol: 'DNS'
  records: DiagDnsRecord[]
  timestamp: string
}

export interface DiagHistoryEntry {
  id: string
  tool: 'ping' | 'tcp' | 'dns' | 'capture'
  source: string
  target: string
  statusText: string
  tone: 'green' | 'amber' | 'red' | 'gray'
  detail: string
  timestamp: string
}

// Tasks & Notifications & Preferences
export interface AppTask {
  id: string
  kind: 'transfer' | 'deploy' | 'rollback' | 'offline' | 'capture' | 'command' | 'env_deploy'
  title: string
  hostName: string
  status: 'running' | 'done' | 'failed' | 'cancelled' | 'unknown'
  progress: number
  detail: string
  startedAt: string
  finishedAt?: string
}

export interface AppNotification {
  id: string
  tone: 'green' | 'blue' | 'amber' | 'red'
  title: string
  detail: string
  time: string
  read: boolean
}

export type ShortcutActionId =
  | 'globalSearch'
  | 'newConnection'
  | 'focusMode'
  | 'toggleSidebar'
  | 'toggleInspector'
  | 'splitScreen'

export interface AppPreferences {
  theme: 'dark' | 'light' | 'system'
  highContrast: boolean
  terminalFontSize: number
  terminalLineHeight: number
  terminalCursorStyle: 'block' | 'bar' | 'underline'
  terminalCursorBlink: boolean
  terminalScrollback: number
  terminalSemanticHighlight: boolean
  terminalCompactDocker: boolean
  terminalColorScheme: 'default' | 'vivid' | 'matrix' | 'amber' | 'dracula'
  batchFlushEnabled: boolean
  monitorIntervalSec: number
  showInspectorByDefault: boolean
  stopMonitorOnDisconnect: boolean
  confirmProdDeploy: boolean
  confirmTelnetPlaintext: boolean
  confirmRemoteDelete: boolean
  transferConflictPolicy: 'ask' | 'overwrite' | 'rename'
  maskNotificationDetails: boolean
  sanitizeExports: boolean
  recordRecentUsage: boolean
  demoMode: boolean
  // Next-phase terminal & heartbeat preferences (M13, M15)
  saveSessionHistory: boolean
  enableHistoryCompletion: boolean
  connectTimeoutSec: number
  heartbeatIntervalSec: number
  heartbeatMaxMisses: number
  autoReconnectMaxRetries: number
  // M05 / M06 Customizable Keyboard Shortcuts
  shortcuts: Record<ShortcutActionId, string>
}

// R06 Command History Entry
export interface CommandHistoryItem {
  id: string
  profileId: string
  hostName: string
  command: string
  executedAt: string
}

// R07 Terminal Macro
export interface TerminalMacroStep {
  id: string
  label: string
  command: string
}

export interface TerminalMacro {
  id: string
  name: string
  description: string
  stopOnError: boolean
  steps: TerminalMacroStep[]
  createdAt: string
}

// R36 Terminal Recording (asciinema v2)
export interface RecordingEvent {
  time: number
  type: 'o' | 'i'
  data: string
}

export interface TerminalRecording {
  id: string
  title: string
  hostName: string
  width: number
  height: number
  startedAt: string
  durationSec: number
  events: RecordingEvent[]
}

// R19 Custom Alert Rules & Events
export type AlertMetricKey = 'cpu' | 'memPct' | 'diskPct' | 'rxMbps'

export interface AlertRule {
  id: string
  hostId: string // '' means all hosts
  metric: AlertMetricKey
  threshold: number
  recoveryThreshold: number
  durationSec: number
  enabled: boolean
  silenced: boolean
}

export interface AlertEvent {
  id: string
  ruleId: string
  hostName: string
  metric: AlertMetricKey
  state: 'firing' | 'recovered'
  value: number
  threshold: number
  time: string
}

// R41 Recoverable Hybrid Workspace Preset
export interface WorkspacePreset {
  id: string
  name: string
  groupId: string
  splitMode: 'single' | 'vertical' | 'horizontal'
  splitRatio: number
  sessionProfileIds: string[]
  sftpDirectories: Array<{ profileId: string; remotePath: string }>
  savedAt: string
}

// R10/R37/R38 Persistent Transfer Queue Item
export interface TransferQueueItem {
  id: string
  direction: 'upload' | 'download' | 'relay' | 'copy'
  protocol: 'sftp' | 'scp'
  sourceSessionTabId?: string
  targetSessionTabId?: string
  hostName: string
  fileName: string
  isDirectory: boolean
  phase?: 'scan' | 'transfer'
  filesDone: number
  filesTotal: number
  skipped: number
  currentFile?: string
  sourcePath: string
  targetPath: string
  conflict: 'error' | 'skip' | 'overwrite' | 'rename' | 'resume'
  status: 'queued' | 'running' | 'stopping' | 'conflict' | 'paused' | 'done' | 'failed' | 'cancelled'
  totalBytes: number
  doneBytes: number
  baseBytes: number
  startedAtMs: number
  speedBps: number
  etaSec: number | null
  sha256: string
  error: string
  retries: number
}

// Section 3.5 Advanced Network Diagnostics Types
export interface DiagTracerouteResult {
  source: string
  target: string
  protocol: 'Traceroute'
  hops: Array<{ hop: number; address: string; rtts: number[]; status: 'ok' | 'timeout'; raw: string }>
  rawOutput: string
  timestamp: string
}

export interface DiagMtrResult {
  source: string
  target: string
  protocol: 'MTR'
  hops: Array<{ hop: number; host: string; lossPct: number; sent: number; lastMs: number; avgMs: number; bestMs: number; worstMs: number }>
  rawOutput: string
  timestamp: string
}

export interface DiagHttpResult {
  source: string
  url: string
  protocol: 'HTTP' | 'HTTPS'
  statusCode: number
  statusMessage: string
  redirects: number
  httpVersion: string
  timings: { dnsMs: number; tcpMs: number; tlsMs: number; ttfbMs: number; totalMs: number }
  bodySnippet: string
  error: string
  timestamp: string
}

export interface DiagTlsResult {
  source: string
  host: string
  port: number
  ok: boolean
  authorized: boolean
  authError: string
  subject: string
  issuer: string
  san: string
  validFrom: string
  validTo: string
  daysRemaining: number | null
  protocol: string
  cipher: string
  fingerprint256: string
  latencyMs: number
  timestamp: string
}

export interface RemoteNetDetails {
  interfaces: Array<{ name: string; state: string; addresses: string; isVirtual: boolean; rxBps: number | null; txBps: number | null }>
  routes: Array<{ dest: string; via: string; dev: string; raw: string }>
  sockets: Array<{ proto: string; state: string; local: string; peer: string; process: string }>
  capturedAt: string
}

export interface DetailedMonitorSnapshot {
  mounts: Array<{ fs: string; type: string; mount: string; totalBytes: number; usedBytes: number; availBytes: number; usePct: number }>
  blockIo: Array<{ device: string; readBps: number; writeBps: number }>
  nics: Array<{ name: string; ip: string; state: string; isVirtual: boolean; rxBps: number; txBps: number }>
  capturedAt: string
}

export interface PersistedStore {
  version: number
  groups: HostGroup[]
  profiles: HostProfile[]
  projects: Project[]
  packages: AppPackage[]
  releases: ReleaseRecord[]
  envDeployRecords: EnvDeployRecord[]
  releaseSeq: number
  customCommands: CustomCommand[]
  favoriteNoteIds: string[]
  tunnels: TunnelRule[]
  diagHistory: DiagHistoryEntry[]
  serviceHistory: Array<{
    id: string
    hostName: string
    serviceName: string
    state: ServiceCheckResult['state']
    checkedAt: string
  }>
  offlineHistory: OfflineInstallRecord[]
  commandHistory: CommandHistoryItem[]
  macros: TerminalMacro[]
  recordings: TerminalRecording[]
  alertRules: AlertRule[]
  alertEvents: AlertEvent[]
  workspaces: WorkspacePreset[]
  preferences: AppPreferences
  activeProjectId: string
}
