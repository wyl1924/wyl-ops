import { shQuote, validateRemoteDir, validateServiceName } from './remoteOps.ts'
import { formatTimestamp, redactLogText, uid } from './store.ts'
import type {
  EnvComponentCategory,
  EnvComponentConfig,
  EnvComponentKind,
  EnvDeployHostPreflight,
  EnvDeployPreflightCheck,
  EnvHostInventoryItem,
  EnvHostInventoryResult,
  EnvInstallSource,
} from './types.ts'

export interface EnvExtraFieldSpec {
  key: string
  label: string
  type: 'text' | 'select'
  defaultValue: string
  placeholder?: string
  options?: Array<{ value: string; label: string }>
}

export interface EnvComponentTemplate {
  kind: EnvComponentKind
  name: string
  shortName: string
  category: EnvComponentCategory
  xinchuang: boolean
  description: string
  supportedSources: EnvInstallSource[]
  defaultSource: EnvInstallSource
  defaultVersion: string
  versionOptions: string[]
  defaultInstallDir: string
  defaultDataDir: string
  defaultPort: number
  defaultServiceName: string
  defaultRunUser: string
  supportsLicense: boolean
  licenseHint: string
  packageHint: string
  needsSecret: boolean
  secretLabel: string
  secretPlaceholder: string
  extraFields: EnvExtraFieldSpec[]
}

export const ENV_COMPONENT_CATALOG: EnvComponentTemplate[] = [
  {
    kind: 'openjdk',
    name: 'OpenJDK',
    shortName: 'JDK',
    category: 'runtime',
    xinchuang: false,
    description: 'Java 运行环境（自动配置 JAVA_HOME 与全局 PATH，支持 8/11/17/21）',
    supportedSources: ['online_repo', 'offline_package', 'remote_path'],
    defaultSource: 'online_repo',
    defaultVersion: '17',
    versionOptions: ['8', '11', '17', '21'],
    defaultInstallDir: '/usr/local/jdk',
    defaultDataDir: '',
    defaultPort: 0,
    defaultServiceName: '',
    defaultRunUser: 'root',
    supportsLicense: false,
    licenseHint: '',
    packageHint: '.tar.gz / .rpm / .deb（如 OpenJDK17U-jdk_x64_linux.tar.gz）',
    needsSecret: false,
    secretLabel: '',
    secretPlaceholder: '',
    extraFields: [
      {
        key: 'setDefaultJava',
        label: '写入全局 JAVA_HOME (/etc/profile.d/wyl-java.sh)',
        type: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: '是（推荐，同时链接 /usr/local/bin/java）' },
          { value: 'false', label: '否（仅解压安装到目标目录）' },
        ],
      },
    ],
  },
  {
    kind: 'nginx',
    name: 'Nginx',
    shortName: 'Nginx',
    category: 'middleware',
    xinchuang: false,
    description: '高性能 HTTP / 反向代理与静态资源网关（含 nginx -t 语法校验与 systemd 托管）',
    supportedSources: ['online_repo', 'offline_package', 'remote_path'],
    defaultSource: 'online_repo',
    defaultVersion: '1.24',
    versionOptions: ['1.24', '1.26', '1.22'],
    defaultInstallDir: '/usr/local/nginx',
    defaultDataDir: '/var/log/nginx',
    defaultPort: 80,
    defaultServiceName: 'nginx',
    defaultRunUser: 'nginx',
    supportsLicense: false,
    licenseHint: '',
    packageHint: '.rpm / .deb / .tar.gz（离线源码或预编译包）',
    needsSecret: false,
    secretLabel: '',
    secretPlaceholder: '',
    extraFields: [
      { key: 'workerConnections', label: 'worker_connections', type: 'text', defaultValue: '2048', placeholder: '2048' },
      { key: 'clientMaxBodySize', label: '上传大小上限 (client_max_body_size)', type: 'text', defaultValue: '100m', placeholder: '100m' },
    ],
  },
  {
    kind: 'redis',
    name: 'Redis',
    shortName: 'Redis',
    category: 'middleware',
    xinchuang: false,
    description: '开源内存缓存与消息队列（自动写入 redis.conf、端口/内存上限/密码与 systemd 托管）',
    supportedSources: ['online_repo', 'offline_package', 'remote_path'],
    defaultSource: 'online_repo',
    defaultVersion: '7.2',
    versionOptions: ['7.2', '7.0', '6.2'],
    defaultInstallDir: '/usr/local/redis',
    defaultDataDir: '/data/redis',
    defaultPort: 6379,
    defaultServiceName: 'redis',
    defaultRunUser: 'redis',
    supportsLicense: false,
    licenseHint: '',
    packageHint: '.rpm / .deb / .tar.gz',
    needsSecret: true,
    secretLabel: 'Redis 访问密码 (requirepass，留空则不设密码)',
    secretPlaceholder: '仅部署时注入，绝不落盘保存',
    extraFields: [
      { key: 'bindAddr', label: '监听地址 (bind)', type: 'text', defaultValue: '127.0.0.1', placeholder: '127.0.0.1 或 0.0.0.0' },
      { key: 'maxMemory', label: '最大内存 (maxmemory)', type: 'text', defaultValue: '1024mb', placeholder: '1024mb / 2gb' },
      {
        key: 'appendonly',
        label: 'AOF 持久化',
        type: 'select',
        defaultValue: 'yes',
        options: [
          { value: 'yes', label: '开启 (appendonly yes)' },
          { value: 'no', label: '关闭 (appendonly no)' },
        ],
      },
    ],
  },
  {
    kind: 'mysql',
    name: 'MySQL',
    shortName: 'MySQL',
    category: 'database',
    xinchuang: false,
    description: '开源关系型数据库（自动初始化数据目录、utf8mb4 字符集、端口与 systemd 托管）',
    supportedSources: ['online_repo', 'offline_package', 'remote_path'],
    defaultSource: 'online_repo',
    defaultVersion: '8.0',
    versionOptions: ['8.0', '8.4', '5.7'],
    defaultInstallDir: '/usr/local/mysql',
    defaultDataDir: '/data/mysql',
    defaultPort: 3306,
    defaultServiceName: 'mysqld',
    defaultRunUser: 'mysql',
    supportsLicense: false,
    licenseHint: '',
    packageHint: '.tar.xz / .tar.gz 二进制包或 .rpm / .deb',
    needsSecret: true,
    secretLabel: 'MySQL root 初始密码（部署时注入）',
    secretPlaceholder: '建议包含大小写字母与数字，不写入本地配置',
    extraFields: [
      { key: 'bindAddr', label: '监听地址 (bind-address)', type: 'text', defaultValue: '0.0.0.0', placeholder: '0.0.0.0' },
      { key: 'charset', label: '默认字符集', type: 'text', defaultValue: 'utf8mb4', placeholder: 'utf8mb4' },
      {
        key: 'lowerCaseTableNames',
        label: '表名大小写策略 (lower_case_table_names)',
        type: 'select',
        defaultValue: '1',
        options: [
          { value: '1', label: '1 · 不区分大小写（推荐业务迁移）' },
          { value: '0', label: '0 · 严格区分大小写（Linux 默认）' },
        ],
      },
    ],
  },
  {
    kind: 'postgresql',
    name: 'PostgreSQL',
    shortName: 'PG',
    category: 'database',
    xinchuang: false,
    description: '开源对象关系型数据库（支持在线源与离线包初始化、端口配置与 systemd 托管）',
    supportedSources: ['online_repo', 'offline_package', 'remote_path'],
    defaultSource: 'online_repo',
    defaultVersion: '16',
    versionOptions: ['16', '15', '14'],
    defaultInstallDir: '/usr/local/pgsql',
    defaultDataDir: '/data/pgsql',
    defaultPort: 5432,
    defaultServiceName: 'postgresql',
    defaultRunUser: 'postgres',
    supportsLicense: false,
    licenseHint: '',
    packageHint: '.rpm / .deb / .tar.gz',
    needsSecret: true,
    secretLabel: 'postgres 超级用户密码（可选）',
    secretPlaceholder: '仅部署时注入，绝不落盘',
    extraFields: [
      { key: 'listenAddresses', label: 'listen_addresses', type: 'text', defaultValue: '*', placeholder: '* 或 localhost' },
      { key: 'encoding', label: '数据库编码', type: 'text', defaultValue: 'UTF8', placeholder: 'UTF8' },
    ],
  },
  {
    kind: 'tongrds',
    name: '东方通 TongRDS',
    shortName: 'TongRDS',
    category: 'xinchuang',
    xinchuang: true,
    description: '国产化分布式内存数据缓存（Redis 协议兼容 · 离线包 + license.dat 授权 + systemd 托管）',
    supportedSources: ['offline_package', 'remote_path'],
    defaultSource: 'offline_package',
    defaultVersion: '2.2.1.6',
    versionOptions: ['2.2.1.6', '2.2.1.4', '2.2.1.2'],
    defaultInstallDir: '/opt/tongrds',
    defaultDataDir: '/data/tongrds',
    defaultPort: 6379,
    defaultServiceName: 'tongrds',
    defaultRunUser: 'root',
    supportsLicense: true,
    licenseHint: 'license.dat（东方通授权文件）',
    packageHint: '.tar.gz / .zip（如 TongRDS-2.2.1.6.MC.tar.gz，需已装 JDK）',
    needsSecret: true,
    secretLabel: 'TongRDS 服务访问密码（可选，写入 dynamic.xml）',
    secretPlaceholder: '仅部署时注入，绝不落盘保存',
    extraFields: [
      { key: 'bindAddr', label: '绑定地址', type: 'text', defaultValue: '0.0.0.0', placeholder: '0.0.0.0' },
      { key: 'maxMemory', label: '最大内存 (MB)', type: 'text', defaultValue: '2048', placeholder: '2048' },
      {
        key: 'deployMode',
        label: '部署形态',
        type: 'select',
        defaultValue: 'standalone',
        options: [
          { value: 'standalone', label: '单机服务节点 (pMemDB / Server)' },
          { value: 'center_node', label: '中心节点 + 服务节点 (Center + Node)' },
        ],
      },
    ],
  },
  {
    kind: 'kingbase',
    name: '人大金仓 KingbaseES',
    shortName: '人大金仓',
    category: 'xinchuang',
    xinchuang: true,
    description: '国产化关系型数据库（支持 ISO / tar.gz 静默应答安装、license.dat 授权与多兼容模式）',
    supportedSources: ['offline_package', 'remote_path'],
    defaultSource: 'remote_path',
    defaultVersion: 'V8R6',
    versionOptions: ['V8R6', 'V9R1', 'V8R3'],
    defaultInstallDir: '/opt/Kingbase/ES/V8',
    defaultDataDir: '/data/kingbase/data',
    defaultPort: 54321,
    defaultServiceName: 'kingbased',
    defaultRunUser: 'kingbase',
    supportsLicense: true,
    licenseHint: 'license.dat（金仓数据库授权文件）',
    packageHint: '.iso / .tar.gz / .rpm / .deb（如 KingbaseES_V008R006C008B0014_Lin64_install.iso）',
    needsSecret: true,
    secretLabel: '数据库管理员密码 (DB_PASS，建议 8 位以上)',
    secretPlaceholder: '仅部署时写入临时 silent.cfg 并在完成后清理',
    extraFields: [
      {
        key: 'dbMode',
        label: '数据库兼容模式 (DB_MODE)',
        type: 'select',
        defaultValue: 'PG',
        options: [
          { value: 'PG', label: 'PostgreSQL 兼容模式 (PG)' },
          { value: 'ORACLE', label: 'Oracle 兼容模式 (ORACLE)' },
          { value: 'MYSQL', label: 'MySQL 兼容模式 (MYSQL)' },
        ],
      },
      { key: 'dbUser', label: '管理员用户名 (DB_USER)', type: 'text', defaultValue: 'system', placeholder: 'system' },
      { key: 'encoding', label: '字符集编码', type: 'text', defaultValue: 'UTF8', placeholder: 'UTF8 / GBK' },
      {
        key: 'caseInsensitive',
        label: '大小写不敏感 (CASE_INSENSITIVE)',
        type: 'select',
        defaultValue: 'YES',
        options: [
          { value: 'YES', label: 'YES · 不区分大小写' },
          { value: 'NO', label: 'NO · 区分大小写' },
        ],
      },
    ],
  },
  {
    kind: 'dameng',
    name: '达梦数据库 DM8',
    shortName: '达梦 DM8',
    category: 'xinchuang',
    xinchuang: true,
    description: '国产化关系型数据库（自动挂载 ISO、XML 静默安装、dminit 初始化实例与 DmService 注册）',
    supportedSources: ['offline_package', 'remote_path'],
    defaultSource: 'remote_path',
    defaultVersion: '8.1',
    versionOptions: ['8.1', '8.4'],
    defaultInstallDir: '/opt/dmdbms',
    defaultDataDir: '/data/dmdata',
    defaultPort: 5236,
    defaultServiceName: 'DmServiceDMSERVER',
    defaultRunUser: 'dmdba',
    supportsLicense: true,
    licenseHint: 'dm.key（达梦授权文件，留空则使用试用许可）',
    packageHint: '.iso / .bin / .tar.gz（如 dm8_2024_x86_rh7_64.iso 或 DMInstall.bin）',
    needsSecret: true,
    secretLabel: 'SYSDBA 管理员密码（DM8 要求至少 9 位）',
    secretPlaceholder: '仅部署时传给 dminit，绝不落盘保存',
    extraFields: [
      { key: 'instanceName', label: '实例名 (INSTANCE_NAME)', type: 'text', defaultValue: 'DMSERVER', placeholder: 'DMSERVER' },
      { key: 'dbName', label: '数据库名 (DB_NAME)', type: 'text', defaultValue: 'DAMENG', placeholder: 'DAMENG' },
      {
        key: 'pageSize',
        label: '页大小 (PAGE_SIZE)',
        type: 'select',
        defaultValue: '32',
        options: [
          { value: '32', label: '32 KB（推荐信创生产）' },
          { value: '16', label: '16 KB' },
          { value: '8', label: '8 KB' },
        ],
      },
      {
        key: 'charset',
        label: '字符集 (CHARSET)',
        type: 'select',
        defaultValue: '1',
        options: [
          { value: '1', label: '1 · UTF-8（推荐）' },
          { value: '0', label: '0 · GB18030' },
        ],
      },
      {
        key: 'caseSensitive',
        label: '大小写敏感 (CASE_SENSITIVE)',
        type: 'select',
        defaultValue: '0',
        options: [
          { value: '0', label: '0 · 不敏感（兼容 MySQL 常见业务）' },
          { value: '1', label: '1 · 敏感（DM8 默认）' },
        ],
      },
    ],
  },
  {
    kind: 'xugu',
    name: '虚谷数据库 XuGuDB',
    shortName: '虚谷 DB',
    category: 'xinchuang',
    xinchuang: true,
    description: '国产化分布式关系型数据库（离线包解压、License 授权、端口与数据目录配置及 systemd 托管）',
    supportedSources: ['offline_package', 'remote_path'],
    defaultSource: 'offline_package',
    defaultVersion: '12.0',
    versionOptions: ['12.0', '11.0'],
    defaultInstallDir: '/opt/xugudb',
    defaultDataDir: '/data/xugudb',
    defaultPort: 5138,
    defaultServiceName: 'xugudb',
    defaultRunUser: 'xugu',
    supportsLicense: true,
    licenseHint: 'license / xugu.lic（虚谷授权文件）',
    packageHint: '.tar.gz / .zip / .rpm（如 XuguServer-12.0-linux-x86_64.tar.gz）',
    needsSecret: true,
    secretLabel: 'SYSDBA 初始密码（可选）',
    secretPlaceholder: '仅部署时使用，绝不落盘保存',
    extraFields: [
      { key: 'dbName', label: '默认库名', type: 'text', defaultValue: 'SYSTEM', placeholder: 'SYSTEM' },
      { key: 'maxConnections', label: '最大连接数', type: 'text', defaultValue: '500', placeholder: '500' },
      { key: 'charset', label: '字符集', type: 'text', defaultValue: 'UTF8', placeholder: 'UTF8' },
    ],
  },
  {
    kind: 'tongweb',
    name: '东方通 TongWeb',
    shortName: 'TongWeb',
    category: 'xinchuang',
    xinchuang: true,
    description: '国产化 Java EE 应用服务器（离线包 + license.dat 授权 + JVM 内存参数 + systemd 托管）',
    supportedSources: ['offline_package', 'remote_path'],
    defaultSource: 'offline_package',
    defaultVersion: '7.0',
    versionOptions: ['7.0', '8.0'],
    defaultInstallDir: '/opt/tongweb',
    defaultDataDir: '/opt/tongweb/logs',
    defaultPort: 8088,
    defaultServiceName: 'tongweb',
    defaultRunUser: 'root',
    supportsLicense: true,
    licenseHint: 'license.dat（东方通 TongWeb 授权文件）',
    packageHint: '.tar.gz / .zip / .bin（如 TongWeb7.0.4.9_Enterprise_Linux.tar.gz）',
    needsSecret: false,
    secretLabel: '',
    secretPlaceholder: '',
    extraFields: [
      { key: 'adminPort', label: '控制台端口', type: 'text', defaultValue: '9060', placeholder: '9060' },
      { key: 'jvmXms', label: 'JVM 初始堆 (-Xms)', type: 'text', defaultValue: '1024m', placeholder: '1024m' },
      { key: 'jvmXmx', label: 'JVM 最大堆 (-Xmx)', type: 'text', defaultValue: '2048m', placeholder: '2048m' },
    ],
  },
  {
    kind: 'custom',
    name: '自定义环境组件',
    shortName: '自定义',
    category: 'custom',
    xinchuang: false,
    description: '扩展部署任意中间件/数据库/运行时（如 MinIO、Kafka、GBase、神通、金蝶 Apusic 等）',
    supportedSources: ['offline_package', 'remote_path', 'online_repo'],
    defaultSource: 'offline_package',
    defaultVersion: '1.0',
    versionOptions: ['1.0'],
    defaultInstallDir: '/opt/custom-service',
    defaultDataDir: '/data/custom-service',
    defaultPort: 8080,
    defaultServiceName: 'custom-service',
    defaultRunUser: 'root',
    supportsLicense: true,
    licenseHint: '可选授权文件（将复制到安装目录）',
    packageHint: '.tar.gz / .tgz / .zip / .rpm / .deb / .sh',
    needsSecret: true,
    secretLabel: '运行时密码 / Token（可选，通过 $WYL_SECRET 注入脚本）',
    secretPlaceholder: '仅在执行时通过环境变量注入，绝不落盘',
    extraFields: [
      {
        key: 'archiveMode',
        label: '安装包处理方式',
        type: 'select',
        defaultValue: 'auto',
        options: [
          { value: 'auto', label: '自动按后缀解压或安装（tar.gz/zip/rpm/deb）' },
          { value: 'script_only', label: '仅准备安装包变量 $PKG_FILE，由自定义脚本处理' },
        ],
      },
    ],
  },
]

export function getEnvComponentTemplate(kind: EnvComponentKind): EnvComponentTemplate {
  return ENV_COMPONENT_CATALOG.find(t => t.kind === kind) || ENV_COMPONENT_CATALOG[ENV_COMPONENT_CATALOG.length - 1]
}

export function createDefaultEnvComponent(kind: EnvComponentKind, overrides: Partial<EnvComponentConfig> = {}): EnvComponentConfig {
  const tpl = getEnvComponentTemplate(kind)
  const extraOptions: Record<string, string> = {}
  for (const f of tpl.extraFields) extraOptions[f.key] = f.defaultValue
  return {
    id: uid('envcomp'),
    kind: tpl.kind,
    name: tpl.name,
    version: tpl.defaultVersion,
    installSource: tpl.defaultSource,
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
    installDir: tpl.defaultInstallDir,
    dataDir: tpl.defaultDataDir,
    port: tpl.defaultPort,
    serviceName: tpl.defaultServiceName,
    runUser: tpl.defaultRunUser,
    extraOptions,
    customInstallScript: '',
    verifyCommand: '',
    notes: '',
    ...overrides,
  }
}

export interface EnvStackPreset {
  id: string
  name: string
  badge: string
  xinchuang: boolean
  description: string
  kinds: EnvComponentKind[]
}

export const ENV_STACK_PRESETS: EnvStackPreset[] = [
  {
    id: 'java-standard',
    name: 'Java 标准栈',
    badge: '通用开源',
    xinchuang: false,
    description: 'OpenJDK 17 + Nginx + Redis + MySQL 8.0',
    kinds: ['openjdk', 'nginx', 'redis', 'mysql'],
  },
  {
    id: 'xinchuang-dm8',
    name: '信创达梦栈',
    badge: '国产化',
    xinchuang: true,
    description: 'OpenJDK 17 + Nginx + 东方通 TongRDS + 达梦 DM8',
    kinds: ['openjdk', 'nginx', 'tongrds', 'dameng'],
  },
  {
    id: 'xinchuang-kingbase',
    name: '信创金仓栈',
    badge: '国产化',
    xinchuang: true,
    description: 'OpenJDK 17 + Nginx + 东方通 TongRDS + 人大金仓 KingbaseES',
    kinds: ['openjdk', 'nginx', 'tongrds', 'kingbase'],
  },
  {
    id: 'xinchuang-xugu',
    name: '信创虚谷栈',
    badge: '国产化',
    xinchuang: true,
    description: 'OpenJDK 17 + Nginx + 东方通 TongRDS + 虚谷 XuGuDB',
    kinds: ['openjdk', 'nginx', 'tongrds', 'xugu'],
  },
]

export function validateLinuxUser(user: string): string {
  const s = user.trim() || 'root'
  if (s.length > 64 || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(s)) {
    throw new Error('运行用户仅支持字母、数字、下划线、点或横线，且须以字母或下划线开头')
  }
  return s
}

export function validatePortNumber(port: number): number {
  const n = Math.floor(Number(port) || 0)
  if (n < 0 || n > 65535) throw new Error('端口号必须在 0–65535 之间（0 表示无监听端口）')
  return n
}

export function validateBindAddress(addr: string, fallback = '0.0.0.0'): string {
  const s = (addr || '').trim() || fallback
  if (s.length > 128 || !/^[*A-Za-z0-9_.,:\s-]+$/.test(s)) {
    throw new Error('监听地址包含非法字符（仅支持 IP、主机名、*、逗号与空格）')
  }
  return s
}

export function validateIdentifierToken(value: string, label: string): string {
  const s = value.trim()
  if (!s || s.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(s)) {
    throw new Error(`${label}仅支持字母、数字、下划线、点或横线`)
  }
  return s
}

/**
 * Redacts standard secret patterns AND any runtime deployment secrets so passwords never leak into logs or exports.
 */
export function sanitizeEnvDeployLog(text: string, runtimeSecrets: string[] = []): string {
  let out = redactLogText(text)
    .replace(/(SYSDBA_PWD|SYSAUDITOR_PWD|DB_PASS|requirepass|IDENTIFIED BY|WYL_SECRET)\s*([=:\s]+)\s*['"]?[^\s'"\n;]+['"]?/gi, '$1$2[已脱敏]')
  for (const sec of runtimeSecrets) {
    if (sec && sec.length >= 2) {
      out = out.split(sec).join('[已脱敏]')
    }
  }
  return out
}

// ============================================================================
// 1. Read-Only Host Environment Inventory Probe
// ============================================================================

export function buildHostEnvInventoryCommand(): string {
  const script = `
export LC_ALL=C
printf 'WYL_ENV_INV_BEGIN\\n'
OS=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
ID=$(sed -n 's/^ID=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
printf 'OS=%s\\nID=%s\\nARCH=%s\\nKERNEL=%s\\n' "\${OS:-未知}" "\${ID:-unknown}" "$(uname -m 2>/dev/null || echo 未知)" "$(uname -r 2>/dev/null || echo 未知)"
MGR=未知
if command -v apt-get >/dev/null 2>&1; then MGR=apt
elif command -v dnf >/dev/null 2>&1; then MGR=dnf
elif command -v yum >/dev/null 2>&1; then MGR=yum
elif command -v zypper >/dev/null 2>&1; then MGR=zypper
fi
printf 'MGR=%s\\n' "$MGR"
if [ "$(id -u)" -eq 0 ]; then
  printf 'PRIV=1\\nPRIV_DETAIL=root 直接执行\\n'
elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  printf 'PRIV=1\\nPRIV_DETAIL=sudo 免密授权\\n'
else
  printf 'PRIV=0\\nPRIV_DETAIL=当前用户无 root 或免密 sudo 权限\\n'
fi
PORTS=""
if command -v ss >/dev/null 2>&1; then
  PORTS=$(ss -lntH 2>/dev/null | awk '{print $4}' | sed 's/.*://' | grep -E '^[0-9]+$' | sort -nu | paste -sd ',' -)
elif command -v netstat >/dev/null 2>&1; then
  PORTS=$(netstat -lnt 2>/dev/null | awk 'NR>2 {print $4}' | sed 's/.*://' | grep -E '^[0-9]+$' | sort -nu | paste -sd ',' -)
fi
printf 'PORTS=%s\\n' "$PORTS"

svc_state() {
  if ! command -v systemctl >/dev/null 2>&1; then echo "no-systemd"; return; fi
  for u in "$@"; do
    st=$(systemctl is-active "$u" 2>/dev/null || true)
    if [ "$st" = "active" ] || [ "$st" = "activating" ] || [ "$st" = "failed" ]; then
      echo "$st"
      return
    fi
  done
  echo "inactive"
}

# OpenJDK
JAVA_BIN=$(command -v java 2>/dev/null || ls /usr/local/jdk*/bin/java /opt/jdk*/bin/java 2>/dev/null | head -n 1 || true)
if [ -n "$JAVA_BIN" ]; then
  JVER=$("$JAVA_BIN" -version 2>&1 | head -n 1 | tr '|' ' ')
  printf 'COMP=openjdk|1|%s|n/a\\n' "$JVER"
else
  printf 'COMP=openjdk|0||\\n'
fi

# Nginx
if command -v nginx >/dev/null 2>&1 || [ -x /usr/local/nginx/sbin/nginx ]; then
  NBIN=$(command -v nginx 2>/dev/null || echo /usr/local/nginx/sbin/nginx)
  NVER=$("$NBIN" -v 2>&1 | head -n 1 | tr '|' ' ')
  NST=$(svc_state nginx)
  printf 'COMP=nginx|1|%s|%s\\n' "$NVER" "$NST"
else
  printf 'COMP=nginx|0||\\n'
fi

# Redis
if command -v redis-server >/dev/null 2>&1 || [ -x /usr/local/redis/bin/redis-server ]; then
  RBIN=$(command -v redis-server 2>/dev/null || echo /usr/local/redis/bin/redis-server)
  RVER=$("$RBIN" --version 2>&1 | head -n 1 | tr '|' ' ')
  RST=$(svc_state redis redis-server)
  printf 'COMP=redis|1|%s|%s\\n' "$RVER" "$RST"
else
  printf 'COMP=redis|0||\\n'
fi

# MySQL / MariaDB
if command -v mysqld >/dev/null 2>&1 || command -v mysql >/dev/null 2>&1 || [ -x /usr/local/mysql/bin/mysqld ]; then
  MBIN=$(command -v mysqld 2>/dev/null || command -v mysql 2>/dev/null || echo /usr/local/mysql/bin/mysqld)
  MVER=$("$MBIN" --version 2>&1 | head -n 1 | tr '|' ' ')
  MST=$(svc_state mysqld mysql mariadb)
  printf 'COMP=mysql|1|%s|%s\\n' "$MVER" "$MST"
else
  printf 'COMP=mysql|0||\\n'
fi

# PostgreSQL
if command -v postgres >/dev/null 2>&1 || command -v psql >/dev/null 2>&1; then
  PBIN=$(command -v postgres 2>/dev/null || command -v psql 2>/dev/null)
  PVER=$("$PBIN" --version 2>&1 | head -n 1 | tr '|' ' ')
  PST=$(svc_state postgresql postgresql-16 postgresql-15 postgresql-14)
  printf 'COMP=postgresql|1|%s|%s\\n' "$PVER" "$PST"
else
  printf 'COMP=postgresql|0||\\n'
fi

# TongRDS
if [ -d /opt/tongrds ] || pgrep -f 'TongRDS|pMemDB' >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -qi tongrds; then
  TST=$(svc_state tongrds)
  [ "$TST" = "inactive" ] && pgrep -f 'TongRDS|pMemDB' >/dev/null 2>&1 && TST="running(proc)"
  printf 'COMP=tongrds|1|已检测到 TongRDS 目录/进程|%s\\n' "$TST"
else
  printf 'COMP=tongrds|0||\\n'
fi

# KingbaseES
KBIN=$(command -v kingbase 2>/dev/null || ls /opt/Kingbase/ES/*/Server/bin/kingbase /opt/Kingbase/ES/*/KESRealPro/*/bin/kingbase 2>/dev/null | head -n 1 || true)
if [ -n "$KBIN" ] || [ -d /opt/Kingbase ] || pgrep -f 'kingbase' >/dev/null 2>&1; then
  KVER=""
  [ -n "$KBIN" ] && KVER=$("$KBIN" --version 2>&1 | head -n 1 | tr '|' ' ')
  KST=$(svc_state kingbased kingbase8d)
  [ "$KST" = "inactive" ] && pgrep -f 'kingbase' >/dev/null 2>&1 && KST="running(proc)"
  printf 'COMP=kingbase|1|%s|%s\\n' "\${KVER:-已检测到 Kingbase 目录}" "$KST"
else
  printf 'COMP=kingbase|0||\\n'
fi

# Dameng DM8
DBIN=$(command -v dmserver 2>/dev/null || ls /opt/dmdbms/bin/dmserver /home/dmdba/dmdbms/bin/dmserver 2>/dev/null | head -n 1 || true)
if [ -n "$DBIN" ] || [ -d /opt/dmdbms ] || pgrep -f 'dmserver' >/dev/null 2>&1; then
  DM_UNIT=$(systemctl list-unit-files 'DmService*' 2>/dev/null | awk '/DmService/{print $1; exit}' || true)
  DST=$([ -n "$DM_UNIT" ] && svc_state "$DM_UNIT" || echo "inactive")
  [ "$DST" = "inactive" ] && pgrep -f 'dmserver' >/dev/null 2>&1 && DST="running(proc)"
  printf 'COMP=dameng|1|%s|%s\\n' "\${DBIN:-/opt/dmdbms}" "$DST"
else
  printf 'COMP=dameng|0||\\n'
fi

# XuGuDB
if [ -d /opt/xugudb ] || pgrep -f 'xugu_linux|xugudb' >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -qi xugu; then
  XST=$(svc_state xugudb xugu)
  [ "$XST" = "inactive" ] && pgrep -f 'xugu_linux|xugudb' >/dev/null 2>&1 && XST="running(proc)"
  printf 'COMP=xugu|1|已检测到 XuGuDB 目录/进程|%s\\n' "$XST"
else
  printf 'COMP=xugu|0||\\n'
fi

# TongWeb
if [ -d /opt/tongweb ] || pgrep -f 'TongWeb|tongweb' >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -qi tongweb; then
  TWST=$(svc_state tongweb)
  [ "$TWST" = "inactive" ] && pgrep -f 'TongWeb|tongweb' >/dev/null 2>&1 && TWST="running(proc)"
  printf 'COMP=tongweb|1|已检测到 TongWeb 目录/进程|%s\\n' "$TWST"
else
  printf 'COMP=tongweb|0||\\n'
fi
printf 'WYL_ENV_INV_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseHostEnvInventory(
  stdout: string,
  meta: { hostId: string; hostName: string; hostAddr: string },
): EnvHostInventoryResult {
  const body = stdout.replaceAll('\r', '').match(/WYL_ENV_INV_BEGIN\n([\s\S]*?)\nWYL_ENV_INV_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  const items: EnvHostInventoryItem[] = []
  let allPorts: number[] = []
  for (const line of body.split('\n')) {
    if (line.startsWith('COMP=')) {
      const [kindRaw, instRaw, verRaw, svcRaw] = line.slice(5).split('|')
      const kind = kindRaw as EnvComponentKind
      const tpl = getEnvComponentTemplate(kind)
      const listeningPorts = tpl.defaultPort > 0 && allPorts.includes(tpl.defaultPort) ? [tpl.defaultPort] : []
      items.push({
        kind,
        installed: instRaw === '1',
        version: (verRaw || '').trim(),
        serviceStatus: (svcRaw || '').trim(),
        listeningPorts,
      })
    } else {
      const i = line.indexOf('=')
      if (i > 0) {
        const k = line.slice(0, i)
        const v = line.slice(i + 1).trim()
        map.set(k, v)
        if (k === 'PORTS') {
          allPorts = v.split(',').map(Number).filter(n => Number.isInteger(n) && n > 0)
        }
      }
    }
  }
  return {
    hostId: meta.hostId,
    hostName: meta.hostName,
    hostAddr: meta.hostAddr,
    connected: true,
    osName: map.get('OS') || '未知',
    distroId: map.get('ID') || 'unknown',
    arch: map.get('ARCH') || '未知',
    kernel: map.get('KERNEL') || '未知',
    pkgManager: map.get('MGR') || '未知',
    hasPrivilege: map.get('PRIV') === '1',
    privilegeDetail: map.get('PRIV_DETAIL') || '未知',
    items,
    probedAt: formatTimestamp(),
    error: '',
  }
}

// ============================================================================
// 2. Read-Only Environment Deployment Preflight
// ============================================================================

export function buildEnvDeployPreflightCommand(components: EnvComponentConfig[]): string {
  const checksSnippets = components.map((comp, idx) => {
    const dir = validateRemoteDir(comp.installDir || '/opt')
    const port = validatePortNumber(comp.port)
    const svc = comp.serviceName.trim() ? validateServiceName(comp.serviceName) : ''
    const remotePkg = comp.installSource === 'remote_path' && comp.remotePackagePath.trim()
      ? validateRemoteDir(comp.remotePackagePath)
      : ''
    const remoteLic = comp.licenseSource === 'remote' && comp.remoteLicensePath.trim()
      ? validateRemoteDir(comp.remoteLicensePath)
      : ''

    return `
# Component ${idx}: ${comp.kind}
C_DIR=${shQuote(dir)}
C_PORT=${port}
C_SVC=${shQuote(svc)}
C_RPKG=${shQuote(remotePkg)}
C_RLIC=${shQuote(remoteLic)}
DIR_NONEMPTY=0
if [ -d "$C_DIR" ] && [ -n "$(ls -A "$C_DIR" 2>/dev/null)" ]; then DIR_NONEMPTY=1; fi
SVC_ACT=0
if [ -n "$C_SVC" ] && command -v systemctl >/dev/null 2>&1; then
  [ "$(systemctl is-active "$C_SVC" 2>/dev/null || true)" = "active" ] && SVC_ACT=1
fi
PORT_USED=0
PORT_OCC=""
if [ "$C_PORT" -gt 0 ]; then
  if command -v ss >/dev/null 2>&1; then
    PLINE=$(ss -lntupH "sport = :$C_PORT" 2>/dev/null | head -n 1 || ss -lntH "sport = :$C_PORT" 2>/dev/null | head -n 1 || true)
    if [ -n "$PLINE" ]; then PORT_USED=1; PORT_OCC=$(printf '%s' "$PLINE" | tr '|' ' '); fi
  elif command -v netstat >/dev/null 2>&1; then
    PLINE=$(netstat -lntp 2>/dev/null | awk -v p=":$C_PORT" '$4 ~ p"$"' | head -n 1 || true)
    if [ -n "$PLINE" ]; then PORT_USED=1; PORT_OCC=$(printf '%s' "$PLINE" | tr '|' ' '); fi
  fi
fi
RPKG_OK=-1
if [ -n "$C_RPKG" ]; then
  [ -f "$C_RPKG" ] && RPKG_OK=1 || RPKG_OK=0
fi
RLIC_OK=-1
if [ -n "$C_RLIC" ]; then
  [ -f "$C_RLIC" ] && RLIC_OK=1 || RLIC_OK=0
fi
printf 'CHK=%s|%s|%s|%s|%s|%s|%s\\n' ${shQuote(comp.id)} "$PORT_USED" "$PORT_OCC" "$DIR_NONEMPTY" "$SVC_ACT" "$RPKG_OK" "$RLIC_OK"
`
  }).join('\n')

  const script = `
export LC_ALL=C
printf 'WYL_ENV_PRE_BEGIN\\n'
OS=$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)
printf 'OS=%s\\nARCH=%s\\n' "\${OS:-未知}" "$(uname -m 2>/dev/null || echo 未知)"
MGR=none
if command -v apt-get >/dev/null 2>&1; then MGR=apt
elif command -v dnf >/dev/null 2>&1; then MGR=dnf
elif command -v yum >/dev/null 2>&1; then MGR=yum
fi
printf 'MGR=%s\\n' "$MGR"
if [ "$(id -u)" -eq 0 ]; then
  printf 'PRIV=1\\nPRIV_DETAIL=root 直接执行\\n'
elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  printf 'PRIV=1\\nPRIV_DETAIL=sudo 免密授权\\n'
else
  printf 'PRIV=0\\nPRIV_DETAIL=需要 root 或免密 sudo 权限\\n'
fi
TMP_KB=$(df -Pk /tmp 2>/dev/null | awk 'NR==2 {print $(NF-2)}')
OPT_BASE=/opt; [ -d /opt ] || OPT_BASE=/
OPT_KB=$(df -Pk "$OPT_BASE" 2>/dev/null | awk 'NR==2 {print $(NF-2)}')
printf 'TMP_KB=%s\\nOPT_KB=%s\\n' "\${TMP_KB:-}" "\${OPT_KB:-}"
${checksSnippets}
printf 'WYL_ENV_PRE_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseEnvDeployPreflight(
  stdout: string,
  meta: {
    hostId: string
    hostName: string
    hostAddr: string
    sessionTabId: string
    components: EnvComponentConfig[]
  },
): EnvDeployHostPreflight {
  const body = stdout.replaceAll('\r', '').match(/WYL_ENV_PRE_BEGIN\n([\s\S]*?)\nWYL_ENV_PRE_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  const rawChecks = new Map<string, string[]>()

  for (const line of body.split('\n')) {
    if (line.startsWith('CHK=')) {
      const parts = line.slice(4).split('|')
      if (parts[0]) rawChecks.set(parts[0], parts)
    } else {
      const i = line.indexOf('=')
      if (i > 0) map.set(line.slice(0, i), line.slice(i + 1).trim())
    }
  }

  const hasPrivilege = map.get('PRIV') === '1'
  const pkgManager = map.get('MGR') || 'none'
  const tmpKb = Number(map.get('TMP_KB') || '')
  const optKb = Number(map.get('OPT_KB') || '')
  const tmpFreeBytes = Number.isFinite(tmpKb) && tmpKb > 0 ? tmpKb * 1024 : null
  const installFreeBytes = Number.isFinite(optKb) && optKb > 0 ? optKb * 1024 : null

  const totalUploadBytes = meta.components.reduce(
    (sum, c) => sum + (c.installSource === 'offline_package' ? c.localPackageSize || 0 : 0),
    0,
  )
  const requiredTmpBytes = Math.max(totalUploadBytes * 2, 50 * 1024 * 1024)
  const tmpSpaceOk = tmpFreeBytes === null || tmpFreeBytes >= requiredTmpBytes

  const checks: EnvDeployPreflightCheck[] = meta.components.map(comp => {
    const parts = rawChecks.get(comp.id)
    const portInUse = parts?.[1] === '1'
    const portOccupier = parts?.[2] || ''
    const dirNonEmpty = parts?.[3] === '1'
    const serviceActive = parts?.[4] === '1'
    const remotePkgExists = parts?.[5] === '1' ? true : parts?.[5] === '0' ? false : null
    const remoteLicenseExists = parts?.[6] === '1' ? true : parts?.[6] === '0' ? false : null

    const blockReasons: string[] = []
    const warnings: string[] = []

    if (comp.installSource === 'offline_package' && !comp.localPackagePath) {
      blockReasons.push('未选择本机离线安装包')
    }
    if (comp.installSource === 'remote_path') {
      if (!comp.remotePackagePath.trim()) blockReasons.push('未填写远端安装包路径')
      else if (remotePkgExists === false) blockReasons.push(`远端安装包不存在: ${comp.remotePackagePath}`)
    }
    if (comp.installSource === 'online_repo' && pkgManager === 'none' && !comp.customInstallScript.trim()) {
      blockReasons.push('远端未检测到 apt / dnf / yum 包管理器')
    }
    if (comp.licenseSource === 'local' && !comp.localLicensePath) {
      blockReasons.push('已选本机授权文件但尚未选择文件')
    }
    if (comp.licenseSource === 'remote') {
      if (!comp.remoteLicensePath.trim()) blockReasons.push('未填写远端授权文件路径')
      else if (remoteLicenseExists === false) blockReasons.push(`远端授权文件不存在: ${comp.remoteLicensePath}`)
    }

    if (portInUse) warnings.push(`端口 ${comp.port} 已被监听`)
    if (serviceActive) warnings.push(`服务 ${comp.serviceName} 已处于运行态`)
    if (dirNonEmpty) warnings.push(`安装目录 ${comp.installDir} 非空`)

    return {
      componentId: comp.id,
      componentName: comp.name,
      kind: comp.kind,
      port: comp.port,
      portInUse,
      portOccupier,
      dirNonEmpty,
      serviceActive,
      remotePkgExists,
      remoteLicenseExists,
      warning: warnings.join('；'),
      blockingError: blockReasons.join('；'),
    }
  })

  const hostErrors: string[] = []
  if (!hasPrivilege) hostErrors.push(map.get('PRIV_DETAIL') || '缺少 root / 免密 sudo 权限')
  if (!tmpSpaceOk) hostErrors.push('/tmp 临时空间不足以存放安装包')
  const compBlockers = checks.filter(c => c.blockingError)
  for (const cb of compBlockers) hostErrors.push(`${cb.componentName}: ${cb.blockingError}`)

  return {
    hostId: meta.hostId,
    hostName: meta.hostName,
    hostAddr: meta.hostAddr,
    sessionTabId: meta.sessionTabId,
    connected: true,
    osName: map.get('OS') || '未知',
    arch: map.get('ARCH') || '未知',
    pkgManager,
    hasPrivilege,
    privilegeDetail: map.get('PRIV_DETAIL') || '未知',
    tmpFreeBytes,
    installFreeBytes,
    checks,
    passed: hostErrors.length === 0,
    error: hostErrors.join(' | '),
    checkedAt: formatTimestamp(),
  }
}

// ============================================================================
// 3. Component Installation Script Generator (Transparent, Auditable & Safe)
// ============================================================================

export interface BuildInstallScriptContext {
  stagingDir: string
  uploadedPackageRemotePath: string
  uploadedLicenseRemotePath: string
  expectedPackageSha256: string
  /** When true, generates human-readable script without binding actual secret value. */
  previewOnly?: boolean
  /** Ephemeral secret value injected ONLY at execution time, NEVER persisted. */
  runtimeSecret?: string
}

function commonShellHeader(ctx: BuildInstallScriptContext, comp: EnvComponentConfig): string {
  const pkgPath = comp.installSource === 'offline_package'
    ? ctx.uploadedPackageRemotePath
    : comp.installSource === 'remote_path'
      ? comp.remotePackagePath.trim()
      : ''
  const licPath = comp.licenseSource === 'local'
    ? ctx.uploadedLicenseRemotePath
    : comp.licenseSource === 'remote'
      ? comp.remoteLicensePath.trim()
      : ''
  const installDir = validateRemoteDir(comp.installDir || '/opt')
  const dataDir = comp.dataDir.trim() ? validateRemoteDir(comp.dataDir) : ''
  const runUser = validateLinuxUser(comp.runUser)
  const port = validatePortNumber(comp.port)
  const svc = comp.serviceName.trim() ? validateServiceName(comp.serviceName) : ''

  const shaGuard = comp.installSource === 'offline_package' && ctx.expectedPackageSha256
    ? `
if [ -n "$PKG_FILE" ] && [ -f "$PKG_FILE" ]; then
  ACTUAL_SHA=$(sha256sum "$PKG_FILE" | awk '{print $1}')
  if [ "$ACTUAL_SHA" != ${shQuote(ctx.expectedPackageSha256.toLowerCase())} ]; then
    echo "WYL_SHA_MISMATCH actual=$ACTUAL_SHA" >&2
    exit 21
  fi
  echo "WYL_STEP=SHA_VERIFIED $ACTUAL_SHA"
fi`
    : ''

  return `#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    SUDO="sudo -n"
  else
    echo "需要 root 或免密 sudo 权限" >&2
    exit 13
  fi
fi

PKG_MGR="none"
if command -v apt-get >/dev/null 2>&1; then PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then PKG_MGR="dnf"
elif command -v yum >/dev/null 2>&1; then PKG_MGR="yum"
fi

INSTALL_DIR=${shQuote(installDir)}
DATA_DIR=${shQuote(dataDir)}
RUN_USER=${shQuote(runUser)}
PORT=${port}
SERVICE_NAME=${shQuote(svc)}
VERSION=${shQuote(comp.version.trim() || 'latest')}
STAGING_DIR=${shQuote(validateRemoteDir(ctx.stagingDir))}
PKG_FILE=${shQuote(pkgPath)}
LICENSE_FILE=${shQuote(licPath)}
WYL_SECRET="\${WYL_SECRET:-}"

ensure_user() {
  local u="$1"
  local g="\${2:-$1}"
  [ "$u" = "root" ] && return 0
  getent group "$g" >/dev/null 2>&1 || $SUDO groupadd "$g"
  id "$u" >/dev/null 2>&1 || $SUDO useradd -r -g "$g" -m -s /bin/bash "$u"
}

extract_archive() {
  local archive="$1"
  local dest="$2"
  $SUDO mkdir -p "$dest"
  case "$archive" in
    *.tar.gz|*.tgz)
      $SUDO tar -xzf "$archive" -C "$dest" --strip-components=1 2>/dev/null || $SUDO tar -xzf "$archive" -C "$dest"
      ;;
    *.tar.xz)
      $SUDO tar -xJf "$archive" -C "$dest" --strip-components=1 2>/dev/null || $SUDO tar -xJf "$archive" -C "$dest"
      ;;
    *.tar.bz2)
      $SUDO tar -xjf "$archive" -C "$dest" --strip-components=1 2>/dev/null || $SUDO tar -xjf "$archive" -C "$dest"
      ;;
    *.zip)
      if command -v unzip >/dev/null 2>&1; then
        $SUDO unzip -qo "$archive" -d "$dest"
      elif command -v python3 >/dev/null 2>&1; then
        $SUDO python3 -m zipfile -e "$archive" "$dest"
      else
        echo "缺少 unzip 或 python3，无法解压 zip" >&2; exit 1
      fi
      ;;
    *.rpm)
      $SUDO rpm -Uvh --nodeps "$archive" || $SUDO rpm -Uvh "$archive"
      ;;
    *.deb)
      $SUDO dpkg -i "$archive"
      ;;
    *)
      echo "WYL_NOTE=保留原安装包 $archive 供后续步骤处理"
      ;;
  esac
}
${shaGuard}
echo "WYL_STEP=ENV_START component=${comp.kind} mgr=$PKG_MGR arch=$(uname -m)"
`
}

function buildOpenJdkBody(comp: EnvComponentConfig): string {
  const major = (comp.version.match(/\d+/)?.[0] || '17')
  const setDefault = (comp.extraOptions.setDefaultJava ?? 'true') !== 'false'
  const profileBlock = setDefault
    ? `
if [ -n "$DETECTED_JAVA_HOME" ] && [ -x "$DETECTED_JAVA_HOME/bin/java" ]; then
  $SUDO tee /etc/profile.d/wyl-java.sh >/dev/null <<EOF
export JAVA_HOME="$DETECTED_JAVA_HOME"
export PATH="\\$JAVA_HOME/bin:\\$PATH"
EOF
  $SUDO chmod 644 /etc/profile.d/wyl-java.sh
  $SUDO ln -sfn "$DETECTED_JAVA_HOME/bin/java" /usr/local/bin/java
  [ -x "$DETECTED_JAVA_HOME/bin/javac" ] && $SUDO ln -sfn "$DETECTED_JAVA_HOME/bin/javac" /usr/local/bin/javac || true
fi`
    : ''

  if (comp.installSource === 'online_repo') {
    return `
if [ "$PKG_MGR" = "apt" ]; then
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get update -y
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y "openjdk-${major}-jdk" || $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y default-jdk
elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
  if [ "${major}" = "8" ]; then
    $SUDO $PKG_MGR install -y java-1.8.0-openjdk-devel || $SUDO $PKG_MGR install -y java-1.8.0-openjdk
  else
    $SUDO $PKG_MGR install -y "java-${major}-openjdk-devel" || $SUDO $PKG_MGR install -y "java-${major}-openjdk"
  fi
else
  echo "未识别到可用包管理器" >&2; exit 1
fi
JAVA_REAL=$(readlink -f "$(command -v java)" 2>/dev/null || true)
DETECTED_JAVA_HOME="\${JAVA_REAL%/bin/java}"
${profileBlock}
java -version 2>&1
echo "WYL_STEP=DONE"
`
  }

  return `
[ -f "$PKG_FILE" ] || { echo "安装包不存在: $PKG_FILE" >&2; exit 1; }
case "$PKG_FILE" in
  *.rpm) $SUDO rpm -Uvh "$PKG_FILE" ;;
  *.deb) $SUDO dpkg -i "$PKG_FILE" ;;
  *) extract_archive "$PKG_FILE" "$INSTALL_DIR" ;;
esac
DETECTED_JAVA_HOME="$INSTALL_DIR"
if [ ! -x "$DETECTED_JAVA_HOME/bin/java" ]; then
  FOUND_JAVA=$(find "$INSTALL_DIR" -maxdepth 3 -type f -name java -path '*/bin/java' 2>/dev/null | head -n 1 || true)
  [ -n "$FOUND_JAVA" ] && DETECTED_JAVA_HOME="\${FOUND_JAVA%/bin/java}"
fi
if [ ! -x "$DETECTED_JAVA_HOME/bin/java" ] && command -v java >/dev/null 2>&1; then
  JAVA_REAL=$(readlink -f "$(command -v java)")
  DETECTED_JAVA_HOME="\${JAVA_REAL%/bin/java}"
fi
${profileBlock}
"$DETECTED_JAVA_HOME/bin/java" -version 2>&1 || java -version 2>&1
echo "WYL_STEP=DONE"
`
}

function buildNginxBody(comp: EnvComponentConfig): string {
  const workerConn = validateIdentifierToken(comp.extraOptions.workerConnections || '2048', 'worker_connections')
  const maxBody = validateIdentifierToken(comp.extraOptions.clientMaxBodySize || '100m', 'client_max_body_size')

  if (comp.installSource === 'online_repo') {
    return `
if [ "$PKG_MGR" = "apt" ]; then
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get update -y
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
  $SUDO $PKG_MGR install -y nginx
else
  echo "未识别到可用包管理器" >&2; exit 1
fi
[ -n "$DATA_DIR" ] && $SUDO mkdir -p "$DATA_DIR"
$SUDO mkdir -p /etc/nginx/conf.d
$SUDO tee /etc/nginx/conf.d/wyl-default.conf >/dev/null <<EOF
server {
    listen $PORT;
    server_name _;
    client_max_body_size ${maxBody};
    location / {
        return 200 "WYL Ops Nginx OK\\n";
        add_header Content-Type text/plain;
    }
}
EOF
$SUDO nginx -t
$SUDO systemctl enable --now "$SERVICE_NAME" || $SUDO systemctl restart "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
  }

  return `
[ -f "$PKG_FILE" ] || { echo "安装包不存在: $PKG_FILE" >&2; exit 1; }
ensure_user "$RUN_USER"
case "$PKG_FILE" in
  *.rpm) $SUDO rpm -Uvh "$PKG_FILE" ;;
  *.deb) $SUDO dpkg -i "$PKG_FILE" ;;
  *)
    extract_archive "$PKG_FILE" "$INSTALL_DIR"
    if [ -f "$INSTALL_DIR/configure" ] && [ ! -x "$INSTALL_DIR/sbin/nginx" ]; then
      (cd "$INSTALL_DIR" && ./configure --prefix="$INSTALL_DIR" --with-http_ssl_module --with-http_stub_status_module && make -j"$(nproc 2>/dev/null || echo 2)" && $SUDO make install)
    fi
    ;;
esac
NGINX_BIN=$(command -v nginx 2>/dev/null || echo "$INSTALL_DIR/sbin/nginx")
[ -x "$NGINX_BIN" ] || { echo "未找到 nginx 可执行文件" >&2; exit 1; }
if [ ! -f "/etc/systemd/system/$SERVICE_NAME.service" ] && [ ! -f "/lib/systemd/system/$SERVICE_NAME.service" ] && [ ! -f "/usr/lib/systemd/system/$SERVICE_NAME.service" ]; then
  $SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=Nginx HTTP Server (WYL Ops)
After=network.target

[Service]
Type=forking
ExecStartPre=$NGINX_BIN -t
ExecStart=$NGINX_BIN
ExecReload=/bin/kill -s HUP \\$MAINPID
ExecStop=/bin/kill -s QUIT \\$MAINPID
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
  $SUDO systemctl daemon-reload
fi
$SUDO "$NGINX_BIN" -t || true
$SUDO systemctl enable --now "$SERVICE_NAME" || $SUDO systemctl restart "$SERVICE_NAME"
echo "WYL_STEP=DONE worker_connections=${workerConn}"
`
}

function buildRedisBody(comp: EnvComponentConfig): string {
  const bindAddr = validateBindAddress(comp.extraOptions.bindAddr, '127.0.0.1')
  const maxMem = validateIdentifierToken(comp.extraOptions.maxMemory || '1024mb', 'maxmemory')
  const appendOnly = comp.extraOptions.appendonly === 'no' ? 'no' : 'yes'

  return `
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR" /etc/redis
${comp.installSource === 'online_repo'
    ? `if [ "$PKG_MGR" = "apt" ]; then
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get update -y
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y redis-server
elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
  $SUDO $PKG_MGR install -y redis
else
  echo "未识别到可用包管理器" >&2; exit 1
fi`
    : `[ -f "$PKG_FILE" ] || { echo "安装包不存在: $PKG_FILE" >&2; exit 1; }
case "$PKG_FILE" in
  *.rpm) $SUDO rpm -Uvh "$PKG_FILE" ;;
  *.deb) $SUDO dpkg -i "$PKG_FILE" ;;
  *)
    extract_archive "$PKG_FILE" "$INSTALL_DIR"
    if [ -f "$INSTALL_DIR/Makefile" ] && [ ! -x "$INSTALL_DIR/bin/redis-server" ] && [ ! -x "$INSTALL_DIR/src/redis-server" ]; then
      (cd "$INSTALL_DIR" && make -j"$(nproc 2>/dev/null || echo 2)" && $SUDO make PREFIX="$INSTALL_DIR" install)
    fi
    ;;
esac`}
REDIS_BIN=$(command -v redis-server 2>/dev/null || ls "$INSTALL_DIR/bin/redis-server" "$INSTALL_DIR/src/redis-server" 2>/dev/null | head -n 1 || true)
[ -x "$REDIS_BIN" ] || { echo "未找到 redis-server 可执行文件" >&2; exit 1; }
CONF_FILE="/etc/redis/wyl-$SERVICE_NAME.conf"
$SUDO tee "$CONF_FILE" >/dev/null <<EOF
bind ${bindAddr}
port $PORT
daemonize no
supervised systemd
dir $DATA_DIR
appendonly ${appendOnly}
maxmemory ${maxMem}
maxmemory-policy allkeys-lru
EOF
if [ -n "$WYL_SECRET" ]; then
  printf 'requirepass %s\\n' "$WYL_SECRET" | $SUDO tee -a "$CONF_FILE" >/dev/null
fi
$SUDO chown -R "$RUN_USER:$RUN_USER" "$DATA_DIR" "$CONF_FILE" 2>/dev/null || true
$SUDO chmod 640 "$CONF_FILE"
$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=Redis In-Memory Data Store ($SERVICE_NAME)
After=network.target

[Service]
Type=simple
User=$RUN_USER
ExecStart=$REDIS_BIN $CONF_FILE
Restart=always
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"
$SUDO systemctl restart "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
}

function buildMySqlBody(comp: EnvComponentConfig): string {
  const bindAddr = validateBindAddress(comp.extraOptions.bindAddr, '0.0.0.0')
  const charset = validateIdentifierToken(comp.extraOptions.charset || 'utf8mb4', '字符集')
  const lowerCase = comp.extraOptions.lowerCaseTableNames === '0' ? '0' : '1'

  if (comp.installSource === 'online_repo') {
    return `
if [ "$PKG_MGR" = "apt" ]; then
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get update -y
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y mysql-server
  UNIT_NAME="mysql"
elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
  $SUDO $PKG_MGR install -y mysql-server || $SUDO $PKG_MGR install -y mariadb-server
  UNIT_NAME=$(systemctl list-unit-files 'mysqld.service' 'mariadb.service' 2>/dev/null | awk '/service/{print $1; exit}' | sed 's/\\.service$//' || echo "$SERVICE_NAME")
else
  echo "未识别到可用包管理器" >&2; exit 1
fi
$SUDO mkdir -p /etc/mysql/conf.d /etc/my.cnf.d "$DATA_DIR"
CONF_DROPIN="/etc/my.cnf.d/wyl-ops.cnf"
[ -d /etc/mysql/conf.d ] && CONF_DROPIN="/etc/mysql/conf.d/wyl-ops.cnf"
$SUDO tee "$CONF_DROPIN" >/dev/null <<EOF
[mysqld]
port=$PORT
bind-address=${bindAddr}
character-set-server=${charset}
EOF
$SUDO systemctl enable --now "\${UNIT_NAME:-$SERVICE_NAME}"
if [ -n "$WYL_SECRET" ] && command -v mysql >/dev/null 2>&1; then
  SQL_PASS="\${WYL_SECRET//\\'/\\'\\'}"
  $SUDO mysql -u root -e "ALTER USER 'root'@'localhost' IDENTIFIED BY '$SQL_PASS'; FLUSH PRIVILEGES;" 2>/dev/null || true
fi
echo "WYL_STEP=DONE"
`
  }

  return `
[ -f "$PKG_FILE" ] || { echo "安装包不存在: $PKG_FILE" >&2; exit 1; }
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR"
case "$PKG_FILE" in
  *.rpm) $SUDO rpm -Uvh "$PKG_FILE" ;;
  *.deb) $SUDO dpkg -i "$PKG_FILE" ;;
  *) extract_archive "$PKG_FILE" "$INSTALL_DIR" ;;
esac
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR"
MYSQLD_BIN=$(command -v mysqld 2>/dev/null || echo "$INSTALL_DIR/bin/mysqld")
[ -x "$MYSQLD_BIN" ] || { echo "未找到 mysqld 可执行文件" >&2; exit 1; }
CNF="$INSTALL_DIR/my.cnf"
$SUDO tee "$CNF" >/dev/null <<EOF
[mysqld]
basedir=$INSTALL_DIR
datadir=$DATA_DIR
port=$PORT
bind-address=${bindAddr}
socket=$DATA_DIR/mysql.sock
character-set-server=${charset}
lower_case_table_names=${lowerCase}
max_connections=1000
EOF
if [ -z "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
  $SUDO "$MYSQLD_BIN" --defaults-file="$CNF" --initialize-insecure --user="$RUN_USER" --basedir="$INSTALL_DIR" --datadir="$DATA_DIR"
fi
$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=MySQL Database Server ($SERVICE_NAME)
After=network.target

[Service]
Type=simple
User=$RUN_USER
ExecStart=$MYSQLD_BIN --defaults-file=$CNF
Restart=on-failure
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"
sleep 2
if [ -n "$WYL_SECRET" ] && [ -x "$INSTALL_DIR/bin/mysql" ]; then
  SQL_PASS="\${WYL_SECRET//\\'/\\'\\'}"
  "$INSTALL_DIR/bin/mysql" -S "$DATA_DIR/mysql.sock" -u root -e "ALTER USER 'root'@'localhost' IDENTIFIED BY '$SQL_PASS'; FLUSH PRIVILEGES;" 2>/dev/null || true
fi
echo "WYL_STEP=DONE"
`
}

function buildPostgreSqlBody(comp: EnvComponentConfig): string {
  const listenAddr = validateBindAddress(comp.extraOptions.listenAddresses, '*')
  const encoding = validateIdentifierToken(comp.extraOptions.encoding || 'UTF8', '编码')

  return `
ensure_user "$RUN_USER"
${comp.installSource === 'online_repo'
    ? `if [ "$PKG_MGR" = "apt" ]; then
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get update -y
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql postgresql-contrib
elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
  $SUDO $PKG_MGR install -y postgresql-server postgresql
  if command -v postgresql-setup >/dev/null 2>&1; then
    $SUDO postgresql-setup --initdb 2>/dev/null || true
  fi
else
  echo "未识别到可用包管理器" >&2; exit 1
fi
$SUDO systemctl enable --now "$SERVICE_NAME"
if [ -n "$WYL_SECRET" ] && command -v psql >/dev/null 2>&1; then
  SQL_PASS="\${WYL_SECRET//\\'/\\'\\'}"
  $SUDO env SQL_PASS="$SQL_PASS" su "$RUN_USER" -s /bin/bash -c 'psql -c "ALTER USER postgres WITH PASSWORD '\''$SQL_PASS'\'';"' 2>/dev/null || true
fi`
    : `[ -f "$PKG_FILE" ] || { echo "安装包不存在: $PKG_FILE" >&2; exit 1; }
extract_archive "$PKG_FILE" "$INSTALL_DIR"
$SUDO mkdir -p "$DATA_DIR"
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR"
INITDB_BIN=$(command -v initdb 2>/dev/null || echo "$INSTALL_DIR/bin/initdb")
PGCTL_BIN=$(command -v pg_ctl 2>/dev/null || echo "$INSTALL_DIR/bin/pg_ctl")
if [ -z "$(ls -A "$DATA_DIR" 2>/dev/null)" ] && [ -x "$INITDB_BIN" ]; then
  $SUDO su - "$RUN_USER" -c "$INITDB_BIN -D '$DATA_DIR' -E '${encoding}'"
fi
if [ -f "$DATA_DIR/postgresql.conf" ]; then
  printf "\\nlisten_addresses = '%s'\\nport = %s\\n" ${shQuote(listenAddr)} "$PORT" | $SUDO tee -a "$DATA_DIR/postgresql.conf" >/dev/null
fi
$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=PostgreSQL Database Server ($SERVICE_NAME)
After=network.target

[Service]
Type=forking
User=$RUN_USER
ExecStart=$PGCTL_BIN -D $DATA_DIR start
ExecStop=$PGCTL_BIN -D $DATA_DIR stop
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"`}
echo "WYL_STEP=DONE"
`
}

function buildTongRdsBody(comp: EnvComponentConfig): string {
  const bindAddr = validateBindAddress(comp.extraOptions.bindAddr, '0.0.0.0')
  const maxMem = validateIdentifierToken(comp.extraOptions.maxMemory || '2048', '最大内存')
  const mode = comp.extraOptions.deployMode === 'center_node' ? 'center_node' : 'standalone'

  return `
[ -f "$PKG_FILE" ] || { echo "TongRDS 安装包不存在: $PKG_FILE" >&2; exit 1; }
command -v java >/dev/null 2>&1 || [ -f /etc/profile.d/wyl-java.sh ] || { echo "未检测到 Java 环境，请先部署 OpenJDK" >&2; exit 1; }
[ -f /etc/profile.d/wyl-java.sh ] && . /etc/profile.d/wyl-java.sh
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR"
extract_archive "$PKG_FILE" "$INSTALL_DIR"

# Locate TongRDS pMemDB / center directories inside unpacked tree
PMEM_DIR=$(find "$INSTALL_DIR" -maxdepth 4 -type d \\( -name 'pMemDB' -o -name 'pmemdb' \\) 2>/dev/null | head -n 1 || true)
[ -z "$PMEM_DIR" ] && PMEM_DIR="$INSTALL_DIR"
CENTER_DIR=$(find "$INSTALL_DIR" -maxdepth 4 -type d -name 'center' 2>/dev/null | head -n 1 || true)

# Deploy license.dat if provided
if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
  $SUDO cp -f "$LICENSE_FILE" "$PMEM_DIR/license.dat"
  [ -n "$CENTER_DIR" ] && $SUDO cp -f "$LICENSE_FILE" "$CENTER_DIR/license.dat"
  echo "WYL_STEP=LICENSE_COPIED"
fi

# Update cfg.xml / dynamic.xml port, bind, memory and optional password if present
CFG_XML=$(find "$PMEM_DIR" -maxdepth 3 -type f -name 'cfg.xml' 2>/dev/null | head -n 1 || true)
if [ -n "$CFG_XML" ]; then
  $SUDO sed -i "s|<ListenPort>[^<]*</ListenPort>|<ListenPort>$PORT</ListenPort>|g" "$CFG_XML" || true
  $SUDO sed -i "s|<BindAddress>[^<]*</BindAddress>|<BindAddress>${bindAddr}</BindAddress>|g" "$CFG_XML" || true
  $SUDO sed -i "s|<MaxMemory>[^<]*</MaxMemory>|<MaxMemory>${maxMem}</MaxMemory>|g" "$CFG_XML" || true
fi
DYN_XML=$(find "$PMEM_DIR" -maxdepth 3 -type f -name 'dynamic.xml' 2>/dev/null | head -n 1 || true)
if [ -n "$DYN_XML" ] && [ -n "$WYL_SECRET" ]; then
  $SUDO sed -i "s|<Password>[^<]*</Password>|<Password>$WYL_SECRET</Password>|g" "$DYN_XML" || true
fi

START_SH=$(find "$PMEM_DIR" -maxdepth 3 -type f \\( -name 'StartServer.sh' -o -name 'start.sh' \\) 2>/dev/null | head -n 1 || true)
STOP_SH=$(find "$PMEM_DIR" -maxdepth 3 -type f \\( -name 'StopServer.sh' -o -name 'stop.sh' \\) 2>/dev/null | head -n 1 || true)
[ -n "$START_SH" ] || { echo "未在 $PMEM_DIR 中找到 TongRDS 启动脚本 (StartServer.sh)" >&2; exit 1; }
$SUDO chmod +x "$START_SH"
[ -n "$STOP_SH" ] && $SUDO chmod +x "$STOP_SH" || true
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR" 2>/dev/null || true

JAVA_HOME_VAL="\${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")}"
$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=TongRDS Distributed In-Memory Cache ($SERVICE_NAME · ${mode})
After=network.target

[Service]
Type=forking
User=$RUN_USER
Environment=JAVA_HOME=$JAVA_HOME_VAL
WorkingDirectory=$(dirname "$START_SH")
ExecStart=/bin/bash $START_SH
$([ -n "$STOP_SH" ] && printf 'ExecStop=/bin/bash %s' "$STOP_SH" || true)
Restart=on-failure
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
}

function buildKingbaseBody(comp: EnvComponentConfig): string {
  const dbMode = validateIdentifierToken(comp.extraOptions.dbMode || 'PG', '兼容模式')
  const dbUser = validateIdentifierToken(comp.extraOptions.dbUser || 'system', '管理员用户名')
  const encoding = validateIdentifierToken(comp.extraOptions.encoding || 'UTF8', '字符集')
  const caseInsens = comp.extraOptions.caseInsensitive === 'NO' ? 'NO' : 'YES'

  return `
[ -f "$PKG_FILE" ] || { echo "人大金仓 KingbaseES 安装包不存在: $PKG_FILE" >&2; exit 1; }
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR" "$STAGING_DIR/kb_src"
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR"

MOUNTED_ISO=0
cleanup_iso() {
  if [ "$MOUNTED_ISO" -eq 1 ]; then
    $SUDO umount "$STAGING_DIR/kb_src" 2>/dev/null || true
  fi
}
trap cleanup_iso EXIT

case "$PKG_FILE" in
  *.iso)
    $SUDO mount -o loop,ro "$PKG_FILE" "$STAGING_DIR/kb_src"
    MOUNTED_ISO=1
    ;;
  *.rpm)
    $SUDO rpm -Uvh "$PKG_FILE"
    ;;
  *.deb)
    $SUDO dpkg -i "$PKG_FILE"
    ;;
  *)
    extract_archive "$PKG_FILE" "$STAGING_DIR/kb_src"
    ;;
esac

SETUP_SH=$(find "$STAGING_DIR/kb_src" -maxdepth 3 -type f -name 'setup.sh' 2>/dev/null | head -n 1 || true)
if [ -n "$SETUP_SH" ]; then
  SILENT_CFG="$STAGING_DIR/kingbase-silent.cfg"
  cat > "$SILENT_CFG" <<EOF
INSTALLER_UI=silent
KB_LICENSE_PATH=$LICENSE_FILE
USER_INSTALL_DIR=$INSTALL_DIR
USER_SELECTED_INSTALLATION_SETS=Full
USER_DATA_DIR=$DATA_DIR
DB_PORT=$PORT
DB_USER=${dbUser}
DB_PASS=$WYL_SECRET
DB_MODE=${dbMode}
ENCODING_PARAM=${encoding}
CASE_INSENSITIVE=${caseInsens}
EOF
  chmod 600 "$SILENT_CFG"
  $SUDO chown "$RUN_USER:$RUN_USER" "$SILENT_CFG"
  $SUDO su - "$RUN_USER" -c "sh '$SETUP_SH' -i silent -f '$SILENT_CFG'"
  rm -f "$SILENT_CFG"
  ROOT_SH=$(find "$INSTALL_DIR" -maxdepth 4 -type f -name 'root.sh' 2>/dev/null | head -n 1 || true)
  [ -n "$ROOT_SH" ] && $SUDO sh "$ROOT_SH" || true
else
  # Fallback for pre-built tarball without setup.sh
  $SUDO cp -a "$STAGING_DIR/kb_src/." "$INSTALL_DIR/" 2>/dev/null || true
  if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
    $SUDO cp -f "$LICENSE_FILE" "$INSTALL_DIR/license.dat"
  fi
  $SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR"
  INITDB_BIN=$(find "$INSTALL_DIR" -maxdepth 5 -type f -name 'initdb' 2>/dev/null | head -n 1 || true)
  SYSCTL_BIN=$(find "$INSTALL_DIR" -maxdepth 5 -type f -name 'sys_ctl' 2>/dev/null | head -n 1 || true)
  if [ -n "$INITDB_BIN" ] && [ -z "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
    $SUDO su - "$RUN_USER" -c "'$INITDB_BIN' -U '${dbUser}' -D '$DATA_DIR' -E '${encoding}' -m '${dbMode}'"
  fi
  if [ -n "$SYSCTL_BIN" ]; then
    $SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=KingbaseES Database Server ($SERVICE_NAME)
After=network.target

[Service]
Type=forking
User=$RUN_USER
ExecStart=$SYSCTL_BIN -D $DATA_DIR start
ExecStop=$SYSCTL_BIN -D $DATA_DIR stop
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
    $SUDO systemctl daemon-reload
    $SUDO systemctl enable --now "$SERVICE_NAME"
  fi
fi
echo "WYL_STEP=DONE"
`
}

function buildDamengBody(comp: EnvComponentConfig): string {
  const instanceName = validateIdentifierToken(comp.extraOptions.instanceName || 'DMSERVER', '实例名')
  const dbName = validateIdentifierToken(comp.extraOptions.dbName || 'DAMENG', '数据库名')
  const pageSize = ['8', '16', '32'].includes(comp.extraOptions.pageSize) ? comp.extraOptions.pageSize : '32'
  const charset = comp.extraOptions.charset === '0' ? '0' : '1'
  const caseSensitive = comp.extraOptions.caseSensitive === '1' ? '1' : '0'

  return `
[ -f "$PKG_FILE" ] || { echo "达梦 DM8 安装包不存在: $PKG_FILE" >&2; exit 1; }
ensure_user "$RUN_USER" "dinstall"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR" "$STAGING_DIR/dm_src"
$SUDO chown -R "$RUN_USER:dinstall" "$INSTALL_DIR" "$DATA_DIR"

MOUNTED_ISO=0
cleanup_iso() {
  if [ "$MOUNTED_ISO" -eq 1 ]; then
    $SUDO umount "$STAGING_DIR/dm_src" 2>/dev/null || true
  fi
}
trap cleanup_iso EXIT

case "$PKG_FILE" in
  *.iso)
    $SUDO mount -o loop,ro "$PKG_FILE" "$STAGING_DIR/dm_src"
    MOUNTED_ISO=1
    DM_BIN=$(find "$STAGING_DIR/dm_src" -maxdepth 2 -type f -name 'DMInstall.bin' 2>/dev/null | head -n 1 || true)
    ;;
  *.bin)
    DM_BIN="$PKG_FILE"
    $SUDO chmod +x "$DM_BIN"
    ;;
  *)
    extract_archive "$PKG_FILE" "$STAGING_DIR/dm_src"
    DM_BIN=$(find "$STAGING_DIR/dm_src" -maxdepth 3 -type f -name 'DMInstall.bin' 2>/dev/null | head -n 1 || true)
    ;;
esac
[ -n "\${DM_BIN:-}" ] || { echo "未在安装包中找到 DMInstall.bin" >&2; exit 1; }

SILENT_XML="$STAGING_DIR/dm_silent.xml"
KEY_TAG=""
if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
  KEY_TAG="<KEY>$LICENSE_FILE</KEY>"
fi
cat > "$SILENT_XML" <<EOF
<?xml version="1.0"?>
<DATABASE>
  <LANGUAGE>zh</LANGUAGE>
  <TIME_ZONE>+08:00</TIME_ZONE>
  $KEY_TAG
  <INSTALL_TYPE>0</INSTALL_TYPE>
  <INSTALL_PATH>$INSTALL_DIR</INSTALL_PATH>
  <INIT_DB>n</INIT_DB>
</DATABASE>
EOF
$SUDO chown "$RUN_USER:dinstall" "$SILENT_XML"
$SUDO su - "$RUN_USER" -c "'$DM_BIN' -q '$SILENT_XML'"
rm -f "$SILENT_XML"

# Execute root post-install script (registers DmAPService)
[ -x "$INSTALL_DIR/script/root/root_installer.sh" ] && $SUDO "$INSTALL_DIR/script/root/root_installer.sh" || true

# Initialize DM8 database instance if not already initialized
DM_INI="$DATA_DIR/${dbName}/dm.ini"
if [ ! -f "$DM_INI" ]; then
  if [ -n "$WYL_SECRET" ]; then
    $SUDO env INSTALL_DIR="$INSTALL_DIR" DATA_DIR="$DATA_DIR" PORT="$PORT" WYL_SECRET="$WYL_SECRET" \
      su "$RUN_USER" -s /bin/bash -c '"$INSTALL_DIR/bin/dminit" path="$DATA_DIR" PAGE_SIZE=${pageSize} CHARSET=${charset} CASE_SENSITIVE=${caseSensitive} PORT_NUM="$PORT" DB_NAME=${dbName} INSTANCE_NAME=${instanceName} SYSDBA_PWD="$WYL_SECRET"'
  else
    $SUDO env INSTALL_DIR="$INSTALL_DIR" DATA_DIR="$DATA_DIR" PORT="$PORT" \
      su "$RUN_USER" -s /bin/bash -c '"$INSTALL_DIR/bin/dminit" path="$DATA_DIR" PAGE_SIZE=${pageSize} CHARSET=${charset} CASE_SENSITIVE=${caseSensitive} PORT_NUM="$PORT" DB_NAME=${dbName} INSTANCE_NAME=${instanceName}'
  fi
fi

# Register and start systemd DmService
if [ -x "$INSTALL_DIR/script/root/dm_service_installer.sh" ]; then
  $SUDO "$INSTALL_DIR/script/root/dm_service_installer.sh" -t dmserver -dm_ini "$DM_INI" -p "${instanceName}" || true
fi
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME" || $SUDO systemctl restart "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
}

function buildXuguBody(comp: EnvComponentConfig): string {
  const maxConn = validateIdentifierToken(comp.extraOptions.maxConnections || '500', '最大连接数')

  return `
[ -f "$PKG_FILE" ] || { echo "虚谷 XuGuDB 安装包不存在: $PKG_FILE" >&2; exit 1; }
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR" "$DATA_DIR/log"
extract_archive "$PKG_FILE" "$INSTALL_DIR"

if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
  $SUDO cp -f "$LICENSE_FILE" "$INSTALL_DIR/"
  [ -d "$INSTALL_DIR/SETUP" ] && $SUDO cp -f "$LICENSE_FILE" "$INSTALL_DIR/SETUP/" || true
  echo "WYL_STEP=LICENSE_COPIED"
fi

XUGU_INI=$(find "$INSTALL_DIR" -maxdepth 3 -type f -name 'xugu.ini' 2>/dev/null | head -n 1 || true)
if [ -n "$XUGU_INI" ]; then
  $SUDO sed -i "s/^port_num.*/port_num = $PORT/g" "$XUGU_INI" || true
  $SUDO sed -i "s/^max_sessions.*/max_sessions = ${maxConn}/g" "$XUGU_INI" || true
fi

XUGU_BIN=$(find "$INSTALL_DIR" -maxdepth 4 -type f \\( -name 'xugu_linux*' -o -name 'xugu_start.sh' -o -name 'xuguserver' \\) 2>/dev/null | head -n 1 || true)
[ -n "$XUGU_BIN" ] || { echo "未在 $INSTALL_DIR 中找到虚谷数据库启动文件" >&2; exit 1; }
$SUDO chmod +x "$XUGU_BIN"
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR"

$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=XuGuDB Distributed Database Server ($SERVICE_NAME)
After=network.target

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$(dirname "$XUGU_BIN")
ExecStart=$XUGU_BIN -child
Restart=on-failure
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
}

function buildTongWebBody(comp: EnvComponentConfig): string {
  const xms = validateIdentifierToken(comp.extraOptions.jvmXms || '1024m', 'JVM -Xms')
  const xmx = validateIdentifierToken(comp.extraOptions.jvmXmx || '2048m', 'JVM -Xmx')

  return `
[ -f "$PKG_FILE" ] || { echo "东方通 TongWeb 安装包不存在: $PKG_FILE" >&2; exit 1; }
[ -f /etc/profile.d/wyl-java.sh ] && . /etc/profile.d/wyl-java.sh
command -v java >/dev/null 2>&1 || { echo "未检测到 Java 环境，请先部署 OpenJDK" >&2; exit 1; }
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR" "$DATA_DIR"
extract_archive "$PKG_FILE" "$INSTALL_DIR"

if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
  $SUDO cp -f "$LICENSE_FILE" "$INSTALL_DIR/license.dat"
  echo "WYL_STEP=LICENSE_COPIED"
fi

START_SH=$(find "$INSTALL_DIR" -maxdepth 4 -type f -name 'startservernohup.sh' 2>/dev/null | head -n 1 || true)
STOP_SH=$(find "$INSTALL_DIR" -maxdepth 4 -type f -name 'stopserver.sh' 2>/dev/null | head -n 1 || true)
[ -n "$START_SH" ] || { echo "未在 $INSTALL_DIR 中找到 TongWeb 启动脚本 (startservernohup.sh)" >&2; exit 1; }
$SUDO chmod +x "$START_SH"
[ -n "$STOP_SH" ] && $SUDO chmod +x "$STOP_SH" || true
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" "$DATA_DIR" 2>/dev/null || true

JAVA_HOME_VAL="\${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")}"
$SUDO tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null <<EOF
[Unit]
Description=TongWeb Application Server ($SERVICE_NAME)
After=network.target

[Service]
Type=forking
User=$RUN_USER
Environment=JAVA_HOME=$JAVA_HOME_VAL
Environment="JAVA_OPTS=-Xms${xms} -Xmx${xmx}"
WorkingDirectory=$(dirname "$START_SH")
ExecStart=/bin/bash $START_SH
$([ -n "$STOP_SH" ] && printf 'ExecStop=/bin/bash %s' "$STOP_SH" || true)
Restart=on-failure
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "$SERVICE_NAME"
echo "WYL_STEP=DONE"
`
}

function buildCustomBody(comp: EnvComponentConfig): string {
  const mode = comp.extraOptions.archiveMode === 'script_only' ? 'script_only' : 'auto'
  return `
ensure_user "$RUN_USER"
$SUDO mkdir -p "$INSTALL_DIR"
[ -n "$DATA_DIR" ] && $SUDO mkdir -p "$DATA_DIR"
${mode === 'auto'
    ? `if [ -n "$PKG_FILE" ] && [ -f "$PKG_FILE" ]; then
  extract_archive "$PKG_FILE" "$INSTALL_DIR"
fi`
    : 'echo "WYL_STEP=PKG_READY $PKG_FILE"'}
if [ -n "$LICENSE_FILE" ] && [ -f "$LICENSE_FILE" ]; then
  $SUDO cp -f "$LICENSE_FILE" "$INSTALL_DIR/"
fi
$SUDO chown -R "$RUN_USER:$RUN_USER" "$INSTALL_DIR" 2>/dev/null || true
if [ -n "$SERVICE_NAME" ] && systemctl list-unit-files "$SERVICE_NAME.service" 2>/dev/null | grep -q "$SERVICE_NAME"; then
  $SUDO systemctl enable --now "$SERVICE_NAME"
fi
echo "WYL_STEP=DONE"
`
}

export function buildComponentInstallScript(
  comp: EnvComponentConfig,
  ctx: BuildInstallScriptContext,
): string {
  const header = commonShellHeader(ctx, comp)
  let body = ''
  if (comp.customInstallScript.trim()) {
    body = `\n# --- 用户自定义部署脚本 ---\n${comp.customInstallScript.trim()}\n`
  } else {
    switch (comp.kind) {
      case 'openjdk': body = buildOpenJdkBody(comp); break
      case 'nginx': body = buildNginxBody(comp); break
      case 'redis': body = buildRedisBody(comp); break
      case 'mysql': body = buildMySqlBody(comp); break
      case 'postgresql': body = buildPostgreSqlBody(comp); break
      case 'tongrds': body = buildTongRdsBody(comp); break
      case 'kingbase': body = buildKingbaseBody(comp); break
      case 'dameng': body = buildDamengBody(comp); break
      case 'xugu': body = buildXuguBody(comp); break
      case 'tongweb': body = buildTongWebBody(comp); break
      default: body = buildCustomBody(comp); break
    }
  }
  return `${header}${body}`
}

export function wrapInstallScriptForExec(script: string, runtimeSecret = ''): string {
  let delim = 'WYL_ENV_EOF'
  while (script.includes(delim)) delim += '_X'
  const envPrefix = runtimeSecret ? `WYL_SECRET=${shQuote(runtimeSecret)} ` : ''
  return `${envPrefix}bash -s <<'${delim}'\n${script}\n${delim}`
}

// ============================================================================
// 4. Post-Install Component Health Verification & Staging Cleanup
// ============================================================================

export function buildEnvComponentVerifyCommand(comp: EnvComponentConfig): string {
  if (comp.verifyCommand.trim()) {
    return `sh -c ${shQuote(`export LC_ALL=C\n${comp.verifyCommand.trim()}\n`)}`
  }
  const installDir = validateRemoteDir(comp.installDir || '/opt')
  const port = validatePortNumber(comp.port)
  const svc = comp.serviceName.trim() ? validateServiceName(comp.serviceName) : ''

  const script = `
export LC_ALL=C
printf 'WYL_ENV_VER_BEGIN\\n'
INSTALL_DIR=${shQuote(installDir)}
SVC=${shQuote(svc)}
PORT=${port}
${comp.kind === 'openjdk'
    ? `[ -f /etc/profile.d/wyl-java.sh ] && . /etc/profile.d/wyl-java.sh
JAVA_BIN=$(command -v java 2>/dev/null || ls "$INSTALL_DIR/bin/java" 2>/dev/null | head -n 1 || true)
if [ -n "$JAVA_BIN" ]; then
  VER=$("$JAVA_BIN" -version 2>&1 | head -n 1)
  printf 'OK=1\\nDETAIL=%s\\n' "$VER"
else
  printf 'OK=0\\nDETAIL=未检测到 java 命令\\n'
fi`
    : `SVC_OK=1
SVC_STATE="n/a"
if [ -n "$SVC" ] && command -v systemctl >/dev/null 2>&1; then
  SVC_STATE=$(systemctl is-active "$SVC" 2>/dev/null || echo inactive)
  [ "$SVC_STATE" = "active" ] && SVC_OK=1 || SVC_OK=0
fi
PORT_OK=1
if [ "$PORT" -gt 0 ]; then
  PORT_OK=0
  if command -v ss >/dev/null 2>&1 && ss -lntH "sport = :$PORT" 2>/dev/null | grep -q .; then
    PORT_OK=1
  elif command -v netstat >/dev/null 2>&1 && netstat -lnt 2>/dev/null | awk -v p=":$PORT" '$4 ~ p"$"' | grep -q .; then
    PORT_OK=1
  fi
fi
if [ "$SVC_OK" -eq 1 ] && [ "$PORT_OK" -eq 1 ]; then
  printf 'OK=1\\nDETAIL=服务 %s 运行中，端口 %s 已监听\\n' "$SVC_STATE" "$PORT"
elif [ "$PORT_OK" -eq 1 ] && [ "$PORT" -gt 0 ]; then
  printf 'OK=1\\nDETAIL=端口 %s 已监听（服务状态 %s）\\n' "$PORT" "$SVC_STATE"
else
  printf 'OK=0\\nDETAIL=服务状态 %s，端口 %s 未监听\\n' "$SVC_STATE" "$PORT"
fi`}
printf 'WYL_ENV_VER_END\\n'
`
  return `sh -c ${shQuote(script)}`
}

export function parseEnvComponentVerify(
  stdout: string,
  exitCode: number,
  comp: EnvComponentConfig,
): { ok: boolean; summary: string } {
  const clean = stdout.replaceAll('\r', '').trim()
  if (comp.verifyCommand.trim()) {
    return {
      ok: exitCode === 0,
      summary: exitCode === 0
        ? `自定义验证通过${clean ? ` · ${clean.split('\n')[0].slice(0, 80)}` : ''}`
        : `自定义验证失败 (exit ${exitCode})`,
    }
  }
  const body = clean.match(/WYL_ENV_VER_BEGIN\n([\s\S]*?)\nWYL_ENV_VER_END/)?.[1] ?? ''
  const map = new Map<string, string>()
  for (const line of body.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) map.set(line.slice(0, i), line.slice(i + 1).trim())
  }
  const ok = map.get('OK') === '1'
  const detail = map.get('DETAIL') || (ok ? '验证通过' : '验证未通过')
  return { ok, summary: detail }
}

export function buildEnvCleanupCommand(remoteDir: string): string {
  const dir = validateRemoteDir(remoteDir)
  if (!dir.startsWith('/tmp/wyl-env-')) throw new Error('仅允许清理环境部署任务的临时目录')
  const script = `
DIR=${shQuote(dir)}
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo -n"; fi
$SUDO rm -rf -- "$DIR" 2>/dev/null || rm -rf -- "$DIR"
`
  return `sh -c ${shQuote(script)}`
}
