import React, { useMemo, useState } from 'react'
import {
  Activity,
  BookOpen,
  Cable,
  ChevronRight,
  Film,
  Folder,
  FolderKanban,
  Gauge,
  HardDrive,
  Layers,
  Monitor,
  Network,
  Package,
  Radio,
  ScanLine,
  Search,
  Server,
  Stethoscope,
  Upload,
  Waypoints,
  Workflow,
} from 'lucide-react'
import { notes } from '../core/notes.ts'
import type { HostProfile, Project, SessionTab } from '../core/types.ts'
import { Modal, Tag } from '../components/UiPrimitives.tsx'

export type ToolNavTarget =
  | 'diagnostics'
  | 'capture'
  | 'tunnels'
  | 'service'
  | 'offline'
  | 'files'
  | 'project'
  | 'monitor'
  | 'book'
  | 'macros'
  | 'recordings'
  | 'import_export'
  | 'workspaces'
  | 'benchmark'
  | 'research'

export function ToolsHubView({
  isMobile,
  platform,
  activeSession,
  onOpenTool,
  onNewTelnet,
  onNewRdp,
}: {
  isMobile: boolean
  platform: string
  activeSession: SessionTab | null
  onOpenTool: (tool: ToolNavTarget) => void
  onNewTelnet: () => void
  onNewRdp?: () => void
}) {
  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">{isMobile ? '工具首页' : '更多工具'}</h1>
          <div className="page-hint">
            {activeSession
              ? `当前活跃会话：${activeSession.title}（${activeSession.status === 'connected' ? '已连接' : '未连接'}）`
              : '未选择活跃会话 · 本机诊断、命令笔记与项目配置仍可直接使用'}
          </div>
        </div>
      </div>

      {isMobile && (
        <div className="mobile-tools-grid">
          {([
            ['files', 'SFTP', Folder],
            ['project', '项目部署', Layers],
            ['monitor', '设备看板', Activity],
            ['diagnostics', '网络诊断', Network],
            ['tunnels', 'SSH 隧道', Waypoints],
            ['service', '服务排查', Stethoscope],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              className="card stack"
              style={{ alignItems: 'center', padding: '16px 8px', gap: 8 }}
              onClick={() => onOpenTool(key)}
            >
              <Icon size={21} className="green" />
              <span style={{ fontSize: 12.5, fontWeight: 550 }}>{label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="grid-2">
        <div className="card stack">
          <b>网络与连接（首版已开放）</b>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('diagnostics')}>
            <div className="list-icon"><Network size={17} /></div>
            <div style={{ flex: 1 }}><b>网络诊断 (F11)</b><div className="dim" style={{ fontSize: 12 }}>本机与远端 Ping、TCP 单端口测试、DNS 查询</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('capture')}>
            <div className="list-icon"><ScanLine size={17} /></div>
            <div style={{ flex: 1 }}><b>远端抓包 (F08)</b><div className="dim" style={{ fontSize: 12 }}>通过已连接 SSH 执行限时限量 tcpdump 与 PCAP 下载</div></div>
            <Tag tone="green">首版</Tag>
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('tunnels')}>
            <div className="list-icon"><Waypoints size={17} /></div>
            <div style={{ flex: 1 }}><b>SSH 隧道 (F09)</b><div className="dim" style={{ fontSize: 12 }}>本地、远端与动态 SOCKS5 端口转发管理</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={onNewTelnet}>
            <div className="list-icon"><Cable size={17} /></div>
            <div style={{ flex: 1 }}><b>Telnet 交互终端 (F10)</b><div className="dim" style={{ fontSize: 12 }}>支持 RFC 854 协议协商与自定义端口</div></div>
            <Tag tone="amber">明文</Tag>
          </button>
        </div>

        <div className="card stack">
          <b>服务器维护（首版已开放）</b>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('service')}>
            <div className="list-icon"><Stethoscope size={17} /></div>
            <div style={{ flex: 1 }}><b>服务排查 (F07)</b><div className="dim" style={{ fontSize: 12 }}>systemd 只读诊断：状态、日志、进程、监听端口与磁盘</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('offline')}>
            <div className="list-icon"><Package size={17} /></div>
            <div style={{ flex: 1 }}><b>离线安装 (F06)</b><div className="dim" style={{ fontSize: 12 }}>断网 Linux 服务器 DEB / RPM 离线包上传、校验与预检</div></div>
            <Tag tone="blue">有条件</Tag>
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('files')}>
            <div className="list-icon"><Folder size={17} /></div>
            <div style={{ flex: 1 }}><b>SFTP 文件传输 (F02)</b><div className="dim" style={{ fontSize: 12 }}>图形化目录浏览、中文路径、同名冲突与 SHA-256 校验</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('book')}>
            <div className="list-icon"><BookOpen size={17} /></div>
            <div style={{ flex: 1 }}><b>命令笔记与自定义指令 (F03/F04)</b><div className="dim" style={{ fontSize: 12 }}>31 条离线笔记与参数化指令执行</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
        </div>
      </div>

      {/* Phase 2 Completed Next-Phase Tools & Transparent Research Capabilities */}
      <div className="grid-2">
        <div className="card stack">
          <b>效率与高级工具（已开放）</b>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('macros')}>
            <div className="list-icon"><Workflow size={17} /></div>
            <div style={{ flex: 1 }}><b>终端宏回放 (R07)</b><div className="dim" style={{ fontSize: 12 }}>有序多步命令编排、出错即停与语义高亮输出</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('recordings')}>
            <div className="list-icon"><Film size={17} /></div>
            <div style={{ flex: 1 }}><b>终端录制与回放 (R36)</b><div className="dim" style={{ fontSize: 12 }}>asciinema v2 (.cast) 导入/导出、RTF 导出与只读回放</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('import_export')}>
            <div className="list-icon"><Upload size={17} /></div>
            <div style={{ flex: 1 }}><b>会话批量导入导出 / XTerminal (R40/R30)</b><div className="dim" style={{ fontSize: 12 }}>脱敏 JSON 三步去重导入与剪贴板解析</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('workspaces')}>
            <div className="list-icon"><FolderKanban size={17} /></div>
            <div style={{ flex: 1 }}><b>可恢复混合工作区 (R41)</b><div className="dim" style={{ fontSize: 12 }}>保存多主机与分屏布局，恢复时按待认证清单逐台接入</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('benchmark')}>
            <div className="list-icon"><Gauge size={17} /></div>
            <div style={{ flex: 1 }}><b>高吞吐输出稳定性压测 (R32/R33)</b><div className="dim" style={{ fontSize: 12 }}>本机实测多路并发高频输出零丢字节与合批效率</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
        </div>

        <div className="card stack">
          <b>远程桌面、挂载与硬件接入（R01 / R21–R27）</b>
          {onNewRdp && (
            <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={onNewRdp}>
              <div className="list-icon"><Monitor size={17} className="blue" /></div>
              <div style={{ flex: 1 }}><b>Windows 远程桌面 (RDP · 标签页内嵌)</b><div className="dim" style={{ fontSize: 12 }}>IronRDP 引擎直连或经 SSH 网关，支持鼠标键盘、中文输入、剪贴板与文件传输</div></div>
              <Tag tone="green">已开放</Tag>
            </button>
          )}
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('research')}>
            <div className="list-icon"><Monitor size={17} /></div>
            <div style={{ flex: 1 }}><b>VNC 桌面 / 外部 RDP 与环境工作台 (R21–R26)</b><div className="dim" style={{ fontSize: 12 }}>内置 VNC 画布、外部 FreeRDP 启动器与证书探测；USB 重定向 (R23) 停用</div></div>
            <ChevronRight size={16} className="dim" />
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('research')}>
            <div className="list-icon"><HardDrive size={17} /></div>
            <div style={{ flex: 1 }}><b>SSHFS 双向目录挂载探测 (R27)</b><div className="dim" style={{ fontSize: 12 }}>{platform === 'darwin' ? '检测本机 macFUSE 与 sshfs 状态与挂载保护条件' : '仅计划在 macOS 上开展预研'}</div></div>
            <Tag tone="purple">探测</Tag>
          </button>
          <button type="button" className="list-row" style={{ textAlign: 'left', width: '100%' }} onClick={() => onOpenTool('research')}>
            <div className="list-icon"><Radio size={17} /></div>
            <div style={{ flex: 1 }}><b>USB 串口与经典蓝牙 Console 探测 (R01)</b><div className="dim" style={{ fontSize: 12 }}>枚举本机真实串口设备节点，等待实体硬件闭环实测</div></div>
            <Tag tone="purple">探测</Tag>
          </button>
        </div>
      </div>
    </div>
  )
}

export function GlobalSearchModal({
  profiles,
  projects,
  onClose,
  onSelectProfile,
  onSelectProject,
  onOpenTool,
  onInsertNote,
}: {
  profiles: HostProfile[]
  projects: Project[]
  onClose: () => void
  onSelectProfile: (p: HostProfile) => void
  onSelectProject: (projectId: string) => void
  onOpenTool: (tool: ToolNavTarget) => void
  onInsertNote: (cmd: string) => void
}) {
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()

  const hostMatches = useMemo(
    () => profiles.filter(p => !query || p.name.toLowerCase().includes(query) || p.host.toLowerCase().includes(query) || p.tags.some(t => t.toLowerCase().includes(query))).slice(0, 6),
    [profiles, query],
  )
  const projMatches = useMemo(
    () => projects.filter(p => !query || p.name.toLowerCase().includes(query) || p.code.toLowerCase().includes(query)).slice(0, 4),
    [projects, query],
  )
  const noteMatches = useMemo(
    () => (query ? notes.filter(n => n.title.toLowerCase().includes(query) || n.command.toLowerCase().includes(query)).slice(0, 5) : []),
    [query],
  )

  const allToolEntries: Array<{ key: ToolNavTarget; name: string; desc: string }> = [
    { key: 'project', name: '项目部署与环境部署', desc: 'F12–F15 项目、环境部署（OpenJDK/Nginx/Redis/MySQL/TongRDS/人大金仓/达梦/虚谷）、滚动升级与回滚' },
    { key: 'files', name: 'SFTP / SCP 文件管理', desc: 'F02 / R08–R14 双窗格、断点续传队列、编辑与预览' },
    { key: 'monitor', name: '设备监控看板', desc: 'F05 / R18–R20 实时指标、磁盘 I/O、网卡细分与告警' },
    { key: 'diagnostics', name: '网络诊断', desc: 'F11 Ping、TCP、DNS、Traceroute、MTR、HTTP、TLS' },
    { key: 'capture', name: '远端抓包', desc: 'F08 tcpdump 受限采集与 PCAP 下载' },
    { key: 'tunnels', name: 'SSH 隧道与跳板机', desc: 'F09 / R16 / R17 端口转发、隔离浏览器与 ProxyJump' },
    { key: 'service', name: '服务排查', desc: 'F07 / R04 systemd 只读诊断与日志语义高亮' },
    { key: 'offline', name: '离线安装', desc: 'F06 DEB / RPM 断网安装与预检' },
    { key: 'book', name: '命令库', desc: 'F03/F04 命令笔记与自定义指令' },
    { key: 'macros', name: '终端宏回放', desc: 'R07 有序多步巡检命令回放' },
    { key: 'recordings', name: '终端录制与回放', desc: 'R36 asciinema v2 (.cast) 与 RTF 导出' },
    { key: 'import_export', name: '批量导入导出 / XTerminal', desc: 'R40 / R30 脱敏导出、去重导入与剪贴板解析' },
    { key: 'workspaces', name: '混合工作区预设', desc: 'R41 多主机布局保存与待认证恢复' },
    { key: 'benchmark', name: '输出稳定性压测', desc: 'R32 / R33 并发高频输出零丢字节自测' },
    { key: 'research', name: '预研能力环境探测', desc: 'R01 / R21–R27 串口、SSHFS、RDP/VNC 本机依赖探测' },
  ]
  const toolEntries = allToolEntries.filter(t => !query || t.name.toLowerCase().includes(query) || t.desc.toLowerCase().includes(query))

  const empty = !hostMatches.length && !projMatches.length && !toolEntries.length && !noteMatches.length

  return (
    <Modal title="全局搜索" subtitle="仅搜索本机已保存的主机、项目、工具入口与离线命令笔记" onClose={onClose}>
      <div className="search-box">
        <Search size={16} />
        <input
          autoFocus
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="输入主机名、IP、项目名、工具名或命令关键字…"
        />
      </div>

      {empty && <div className="dim" style={{ padding: '18px 4px', textAlign: 'center' }}>没有匹配的结果</div>}

      {hostMatches.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="dim" style={{ fontSize: 12 }}>主机连接</div>
          {hostMatches.map(p => (
            <button
              key={p.id}
              type="button"
              className="list-row"
              style={{ textAlign: 'left', width: '100%' }}
              onClick={() => { onSelectProfile(p); onClose() }}
            >
              <Server size={16} className="green" />
              <div style={{ flex: 1 }}><b>{p.name}</b> <span className="mono dim">{p.host}:{p.port}</span></div>
              <Tag tone="gray">{p.protocol.toUpperCase()}</Tag>
            </button>
          ))}
        </div>
      )}

      {projMatches.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="dim" style={{ fontSize: 12 }}>项目</div>
          {projMatches.map(p => (
            <button
              key={p.id}
              type="button"
              className="list-row"
              style={{ textAlign: 'left', width: '100%' }}
              onClick={() => { onSelectProject(p.id); onClose() }}
            >
              <Layers size={16} className="blue" />
              <div style={{ flex: 1 }}><b>{p.name}</b> <span className="mono dim">{p.code}</span></div>
            </button>
          ))}
        </div>
      )}

      {toolEntries.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="dim" style={{ fontSize: 12 }}>工具入口</div>
          {toolEntries.map(t => (
            <button
              key={t.key}
              type="button"
              className="list-row"
              style={{ textAlign: 'left', width: '100%' }}
              onClick={() => { onOpenTool(t.key); onClose() }}
            >
              <div style={{ flex: 1 }}><b>{t.name}</b> <span className="dim" style={{ fontSize: 12 }}>· {t.desc}</span></div>
              <ChevronRight size={15} className="dim" />
            </button>
          ))}
        </div>
      )}

      {noteMatches.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="dim" style={{ fontSize: 12 }}>离线命令笔记（点击填入终端）</div>
          {noteMatches.map(n => (
            <button
              key={n.id}
              type="button"
              className="list-row"
              style={{ textAlign: 'left', width: '100%' }}
              onClick={() => { onInsertNote(n.command); onClose() }}
            >
              <BookOpen size={15} className="amber" />
              <div style={{ flex: 1 }}>
                <b>{n.title}</b>
                <div className="mono dim" style={{ fontSize: 12 }}>{n.command}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}
