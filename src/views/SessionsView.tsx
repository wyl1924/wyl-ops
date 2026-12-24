import React, { useMemo, useState } from 'react'
import {
  Activity,
  Bluetooth,
  Cable,
  CornerDownLeft,
  Folder,
  FolderPlus,
  FolderTree,
  KeyRound,
  LockKeyhole,
  Monitor,
  MonitorUp,
  Pencil,
  Plug,
  Plus,
  Search,
  Server,
  ShieldCheck,
  SquareTerminal,
  Star,
  Trash2,
  Unplug,
  Usb,
  Wrench,
} from 'lucide-react'
import { canUseRdpPassword } from '../core/rdpLogin.ts'
import { envLabel, envTone, uid } from '../core/store.ts'
import type { EnvKind, HostGroup, HostProfile, ProtocolKind, SessionTab, TunnelRule, TunnelRuntime } from '../core/types.ts'
import { CopyButton, Dot, Modal, Notice, StepBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge } from '../platform/bridge.ts'

export interface ConnectDialogState {
  mode: 'new' | 'edit' | 'auth'
  requireFreshSecret?: boolean
  initialProtocol?: ProtocolKind
  profile?: HostProfile
}

export function ConnectionModal({
  state,
  groups,
  profiles = [],
  tunnels = [],
  tunnelRuntimes = {},
  isMobile,
  demoMode,
  onClose,
  onSaveProfile,
  onConnect,
  onForgetSecret,
}: {
  state: ConnectDialogState
  groups: HostGroup[]
  profiles?: HostProfile[]
  tunnels?: TunnelRule[]
  tunnelRuntimes?: Record<string, TunnelRuntime>
  isMobile: boolean
  demoMode: boolean
  onClose: () => void
  onSaveProfile: (profile: HostProfile, opts?: { secret?: string; rememberSecret?: boolean }) => Promise<HostProfile> | HostProfile
  onConnect: (profile: HostProfile, secret: string, saveProfile: boolean, rememberSecret: boolean, useSavedSecret: boolean) => void
  onForgetSecret?: (profileId: string) => Promise<void>
}) {
  const existing = state.profile
  const initProto: ProtocolKind = existing?.protocol || state.initialProtocol || 'ssh'
  const [protoTab, setProtoTab] = useState<ProtocolKind>(initProto)
  const sshGatewayProfiles = useMemo(() => profiles.filter(p => p.protocol === 'ssh'), [profiles])
  const runningLocalTunnels = useMemo(
    () => tunnels.filter(t => t.kind === 'local' && tunnelRuntimes[t.id]?.status === 'running'),
    [tunnels, tunnelRuntimes],
  )
  // R31: Independent per-protocol draft map so switching protocol tabs preserves entered fields,
  // and closing modal clears all drafts & secrets from memory.
  const [drafts, setDrafts] = useState<Record<ProtocolKind, {
    name: string
    host: string
    port: string
    username: string
    auth: 'password' | 'key'
    keyPath: string
    groupId: string
    tagsText: string
    jumpHops: string[]
    telnetLineEnding: 'crlf' | 'lf'
    telnetEnableNaws: boolean
    serialBaud: number
    serialDataBits: 7 | 8
    serialStopBits: 1 | 2
    serialParity: 'none' | 'even' | 'odd'
    rdpDomain: string
    rdpGatewayMode: 'direct' | 'ssh' | 'tunnel'
    rdpGatewayProfileId: string
    rdpGatewayTunnelId: string
    rdpResolution: 'auto' | '1280x800' | '1440x900' | '1920x1080' | '2560x1440'
    rdpScaleFactor: 100 | 125 | 150 | 200
    rdpEnableCredssp: boolean
    rdpLegacyGraphics: boolean
    rdpEnableClipboard: boolean
    rdpEnableFileTransfer: boolean
  }>>(() => {
    const defaultRdpFields = {
      rdpDomain: existing?.rdpDomain || '',
      rdpGatewayMode: existing?.rdpGatewayMode || 'direct',
      rdpGatewayProfileId: existing?.rdpGatewayProfileId || '',
      rdpGatewayTunnelId: existing?.rdpGatewayTunnelId || '',
      rdpResolution: existing?.rdpResolution || 'auto',
      rdpScaleFactor: existing?.rdpScaleFactor || 100,
      rdpEnableCredssp: existing?.rdpEnableCredssp !== false,
      rdpLegacyGraphics: Boolean(existing?.rdpLegacyGraphics),
      rdpEnableClipboard: existing?.rdpEnableClipboard !== false,
      rdpEnableFileTransfer: existing?.rdpEnableFileTransfer !== false,
    }
    return {
      ssh: {
        name: initProto === 'ssh' ? (existing?.name || '') : '',
        host: initProto === 'ssh' ? (existing?.host || '') : '',
        port: String(initProto === 'ssh' ? (existing?.port ?? 22) : 22),
        username: initProto === 'ssh' ? (existing?.username || 'ops') : 'ops',
        auth: existing?.auth || 'password',
        keyPath: existing?.keyPath || '',
        groupId: existing?.groupId || groups[0]?.id || 'grp-dev',
        tagsText: existing?.tags?.join(', ') || '',
        jumpHops: (existing?.jump || '').split(',').map(s => s.trim()).filter(Boolean),
        telnetLineEnding: 'crlf',
        telnetEnableNaws: true,
        serialBaud: 115200,
        serialDataBits: 8,
        serialStopBits: 1,
        serialParity: 'none',
        ...defaultRdpFields,
      },
      rdp: {
        name: initProto === 'rdp' ? (existing?.name || '') : '',
        host: initProto === 'rdp' ? (existing?.host || '') : '',
        port: String(initProto === 'rdp' ? (existing?.port ?? 3389) : 3389),
        username: initProto === 'rdp' ? (existing?.username || 'Administrator') : 'Administrator',
        auth: 'password',
        keyPath: '',
        groupId: existing?.groupId || groups[0]?.id || 'grp-dev',
        tagsText: existing?.tags?.join(', ') || '',
        jumpHops: [],
        telnetLineEnding: 'crlf',
        telnetEnableNaws: false,
        serialBaud: 115200,
        serialDataBits: 8,
        serialStopBits: 1,
        serialParity: 'none',
        ...defaultRdpFields,
      },
      telnet: {
        name: initProto === 'telnet' ? (existing?.name || '') : '',
        host: initProto === 'telnet' ? (existing?.host || '') : '',
        port: String(initProto === 'telnet' ? (existing?.port ?? 23) : 23),
        username: '',
        auth: 'password',
        keyPath: '',
        groupId: existing?.groupId || groups[0]?.id || 'grp-dev',
        tagsText: existing?.tags?.join(', ') || '',
        jumpHops: [],
        telnetLineEnding: existing?.telnetLineEnding || 'crlf',
        telnetEnableNaws: existing?.telnetEnableNaws !== false,
        serialBaud: 115200,
        serialDataBits: 8,
        serialStopBits: 1,
        serialParity: 'none',
        ...defaultRdpFields,
      },
      serial: {
        name: initProto === 'serial' ? (existing?.name || '') : '',
        host: initProto === 'serial' ? (existing?.host || '') : '',
        port: '0',
        username: '',
        auth: 'password',
        keyPath: '',
        groupId: existing?.groupId || groups[0]?.id || 'grp-dev',
        tagsText: existing?.tags?.join(', ') || '',
        jumpHops: [],
        telnetLineEnding: 'crlf',
        telnetEnableNaws: false,
        serialBaud: existing?.serialBaud || 115200,
        serialDataBits: existing?.serialDataBits || 8,
        serialStopBits: existing?.serialStopBits || 1,
        serialParity: existing?.serialParity || 'none',
        ...defaultRdpFields,
      },
      bluetooth: {
        name: initProto === 'bluetooth' ? (existing?.name || '') : '',
        host: initProto === 'bluetooth' ? (existing?.host || '') : '',
        port: '0',
        username: '',
        auth: 'password',
        keyPath: '',
        groupId: existing?.groupId || groups[0]?.id || 'grp-dev',
        tagsText: existing?.tags?.join(', ') || '',
        jumpHops: [],
        telnetLineEnding: 'crlf',
        telnetEnableNaws: false,
        serialBaud: existing?.serialBaud || 9600,
        serialDataBits: 8,
        serialStopBits: 1,
        serialParity: 'none',
        ...defaultRdpFields,
      },
    }
  })
  const curKey = protoTab
  const curDraft = drafts[curKey]
  const patchDraft = (patch: Partial<typeof curDraft>) =>
    setDrafts(prev => ({ ...prev, [curKey]: { ...prev[curKey], ...patch } }))

  const name = curDraft.name
  const host = curDraft.host
  const port = curDraft.port
  const username = curDraft.username
  const auth = curDraft.auth
  const keyPath = curDraft.keyPath
  const groupId = curDraft.groupId
  const tagsText = curDraft.tagsText
  const jumpHops = curDraft.jumpHops
  const telnetLineEnding = curDraft.telnetLineEnding
  const telnetEnableNaws = curDraft.telnetEnableNaws
  const serialBaud = curDraft.serialBaud
  const serialDataBits = curDraft.serialDataBits
  const serialStopBits = curDraft.serialStopBits
  const serialParity = curDraft.serialParity

  const setName = (v: string) => patchDraft({ name: v })
  const setHost = (v: string) => patchDraft({ host: v })
  const setPort = (v: string) => patchDraft({ port: v })
  const setUsername = (v: string) => patchDraft({ username: v })
  const setAuth = (v: 'password' | 'key') => patchDraft({ auth: v })
  const setKeyPath = (v: string) => patchDraft({ keyPath: v })
  const setGroupId = (v: string) => patchDraft({ groupId: v })
  const setTagsText = (v: string) => patchDraft({ tagsText: v })
  const setJumpHops = (v: string[]) => patchDraft({ jumpHops: v })
  const setTelnetLineEnding = (v: 'crlf' | 'lf') => patchDraft({ telnetLineEnding: v })
  const setTelnetEnableNaws = (v: boolean) => patchDraft({ telnetEnableNaws: v })

  const [newHopInput, setNewHopInput] = useState('')
  const [secret, setSecret] = useState('')
  const [hasSavedSecret, setHasSavedSecret] = useState<boolean>(Boolean(existing?.hasSavedSecret))
  const [rememberSecret, setRememberSecret] = useState<boolean>(existing ? (existing.hasSavedSecret !== false) : true)
  const mayReuseRdpPassword = hasSavedSecret && rememberSecret && !state.requireFreshSecret
    && canUseRdpPassword(existing, { ...curDraft, port: Number(port) })
  const [saveProfile, setSaveProfile] = useState(() => initProto !== 'rdp' || !existing || profiles.some(p => p.id === existing.id))
  const [ackPlaintext, setAckPlaintext] = useState(false)
  const [detectedDevices, setDetectedDevices] = useState<Array<{ name: string; path: string }>>([])
  const [scanningDevices, setScanningDevices] = useState(false)
  const [error, setError] = useState('')

  async function refreshDevices(proto: 'serial' | 'bluetooth') {
    setScanningDevices(true)
    setError('')
    try {
      const list = await bridge.listDevices(proto)
      setDetectedDevices(list)
      if (list.length > 0 && !drafts[proto].host) {
        setDrafts(prev => ({
          ...prev,
          [proto]: { ...prev[proto], host: list[0].path, name: prev[proto].name || list[0].name },
        }))
      }
    } catch (err) {
      setDetectedDevices([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setScanningDevices(false)
    }
  }

  function switchProto(next: ProtocolKind) {
    setProtoTab(next)
    setError('')
    if (next === 'serial' || next === 'bluetooth') {
      void refreshDevices(next)
    }
  }

  async function pickKeyFile() {
    try {
      const picked = await bridge.pickFile({ title: '选择 SSH 私钥文件' })
      if (picked?.path) setKeyPath(picked.path)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function buildProfile(): HostProfile | null {
    const cleanHost = host.trim()
    const isDeviceProto = protoTab === 'serial' || protoTab === 'bluetooth'
    const isTunnelOnlyRdp = protoTab === 'rdp' && curDraft.rdpGatewayMode === 'tunnel'
    const portNum = isDeviceProto ? 0 : Number(port)
    if (!cleanHost && !isTunnelOnlyRdp) {
      setError(isDeviceProto ? '请选择或输入串口/蓝牙设备路径' : '请输入服务器主机名或 IP 地址')
      return null
    }
    if (!isDeviceProto && !isTunnelOnlyRdp && (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
      setError('端口必须为 1–65535 之间的整数')
      return null
    }
    if (protoTab === 'ssh') {
      if (!username.trim()) {
        setError('请输入 SSH 用户名')
        return null
      }
      if (auth === 'key' && !keyPath.trim() && state.mode !== 'edit') {
        setError('请选择私钥文件')
        return null
      }
    }
    if (protoTab === 'rdp') {
      if (!username.trim()) {
        setError('请输入 Windows 登录用户名（例如 Administrator）')
        return null
      }
      if (curDraft.rdpGatewayMode === 'ssh' && !curDraft.rdpGatewayProfileId) {
        setError('请选择用于跳板转发的 SSH 网关主机')
        return null
      }
      if (curDraft.rdpGatewayMode === 'tunnel' && !curDraft.rdpGatewayTunnelId && runningLocalTunnels.length === 0) {
        setError('当前没有运行中的 SSH 本地隧道，请先在「SSH 隧道」启动本地转发或切换为「经 SSH 网关主机」')
        return null
      }
    }
    const tags = tagsText
      .split(/[,，\s]+/)
      .map(s => s.trim())
      .filter(Boolean)
    const effectiveRdpTunnel = isTunnelOnlyRdp
      ? (runningLocalTunnels.find(t => t.id === curDraft.rdpGatewayTunnelId) || runningLocalTunnels[0])
      : null
    const finalHost = isTunnelOnlyRdp ? (cleanHost || effectiveRdpTunnel?.targetHost || '127.0.0.1') : cleanHost
    const finalPort = isTunnelOnlyRdp ? (Number.isInteger(portNum) && portNum > 0 ? portNum : (effectiveRdpTunnel?.targetPort || 3389)) : portNum
    return {
      id: existing?.id || uid('host'),
      name: name.trim() || finalHost,
      host: finalHost,
      port: finalPort,
      protocol: protoTab,
      username: protoTab === 'ssh' || protoTab === 'rdp' ? username.trim() : '',
      auth: protoTab === 'rdp' ? 'password' : auth,
      keyPath: protoTab === 'ssh' ? keyPath.trim() : '',
      groupId,
      tags,
      favorite: existing?.favorite ?? false,
      lastUsedAt: existing?.lastUsedAt ?? null,
      telnetLineEnding,
      telnetTerminalType: 'xterm-256color',
      telnetEnableNaws,
      serialBaud,
      serialDataBits,
      serialStopBits,
      serialParity,
      rdpRequirePassword: (protoTab === 'rdp' && hasSavedSecret && rememberSecret && !secret && !mayReuseRdpPassword) || undefined,
      rdpDomain: protoTab === 'rdp' ? curDraft.rdpDomain.trim() : undefined,
      rdpGatewayMode: protoTab === 'rdp' ? curDraft.rdpGatewayMode : undefined,
      rdpGatewayProfileId: protoTab === 'rdp' ? curDraft.rdpGatewayProfileId : undefined,
      rdpGatewayTunnelId: protoTab === 'rdp' ? (curDraft.rdpGatewayTunnelId || effectiveRdpTunnel?.id || '') : undefined,
      rdpResolution: protoTab === 'rdp' ? curDraft.rdpResolution : undefined,
      rdpScaleFactor: protoTab === 'rdp' ? curDraft.rdpScaleFactor : undefined,
      rdpEnableCredssp: protoTab === 'rdp' ? curDraft.rdpEnableCredssp : undefined,
      rdpLegacyGraphics: protoTab === 'rdp' ? curDraft.rdpLegacyGraphics : undefined,
      rdpEnableClipboard: protoTab === 'rdp' ? curDraft.rdpEnableClipboard : undefined,
      rdpEnableFileTransfer: protoTab === 'rdp' ? curDraft.rdpEnableFileTransfer : undefined,
      jump: protoTab === 'ssh' ? jumpHops.map(s => s.trim()).filter(Boolean).join(',') : '',
      hasSavedSecret: (protoTab === 'ssh' || protoTab === 'rdp')
        ? (rememberSecret ? (Boolean(secret) || hasSavedSecret) : false)
        : false,
      demoOs: existing?.demoOs,
    }
  }

  async function handleSaveOnly() {
    const built = buildProfile()
    if (!built) return
    await onSaveProfile(built, { secret, rememberSecret })
    onClose()
  }

  function handleConnectClick() {
    setError('')
    const built = buildProfile()
    if (!built) return
    const canReuseSaved = !secret && (protoTab === 'rdp' ? mayReuseRdpPassword : hasSavedSecret)
    if (protoTab === 'ssh' && auth === 'password' && !secret && !canReuseSaved && !demoMode) {
      setError('请输入登录密码')
      return
    }
    if (protoTab === 'rdp' && !secret && !canReuseSaved && !demoMode) {
      setError('请输入 Windows 登录密码')
      return
    }
    if (protoTab === 'telnet' && !ackPlaintext) {
      setError('请先勾选确认您已了解 Telnet 明文传输风险')
      return
    }
    onConnect(built, secret, saveProfile || rememberSecret, rememberSecret, canReuseSaved)
  }

  const title = state.mode === 'auth'
    ? `连接到 ${existing?.name || existing?.host}`
    : state.mode === 'edit'
      ? '编辑主机连接资料'
      : '新建连接'

  return (
    <Modal
      title={title}
      subtitle={state.mode === 'auth' ? '勾选「记住密码」后将以本地加密保险库保存，下次可一键直连' : '选择协议并填写主机信息'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          {state.mode !== 'auth' && (
            <button type="button" className="btn" onClick={handleSaveOnly}>仅保存资料</button>
          )}
          <button type="button" className="btn btn-primary" onClick={handleConnectClick}>
            <Plug size={15} /> {protoTab === 'rdp' ? '打开远程桌面' : protoTab === 'ssh' ? '立即连接' : '连接设备'}
          </button>
        </>
      }
    >
      {state.mode === 'new' && (
        <div className="subtabs">
          <button type="button" className={`subtab-btn ${protoTab === 'ssh' ? 'active' : ''}`} onClick={() => switchProto('ssh')}>SSH</button>
          <button type="button" className={`subtab-btn ${protoTab === 'rdp' ? 'active' : ''}`} onClick={() => switchProto('rdp')}>Windows 远程桌面 (RDP)</button>
          <button type="button" className={`subtab-btn ${protoTab === 'telnet' ? 'active' : ''}`} onClick={() => switchProto('telnet')}>Telnet</button>
          <button type="button" className={`subtab-btn ${protoTab === 'serial' ? 'active' : ''}`} onClick={() => switchProto('serial')}>USB 串口</button>
          <button type="button" className={`subtab-btn ${protoTab === 'bluetooth' ? 'active' : ''}`} onClick={() => switchProto('bluetooth')}>蓝牙 Console</button>
        </div>
      )}

      {error && <Notice tone="red">{error}</Notice>}

      {(protoTab === 'serial' || protoTab === 'bluetooth') && (
        <div className="stack">
          <Notice tone="blue">
            {protoTab === 'serial' ? <Usb size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> : <Bluetooth size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />}
            {protoTab === 'serial'
              ? '通过 macOS/Linux POSIX TTY（stty）或 Android USB Host 直连串口设备；拔出设备将自动检测并断开会话。'
              : '通过已配对的经典蓝牙串口（macOS /dev/cu.*Bluetooth* 或 Android RFCOMM SPP）打开交互控制台。'}
          </Notice>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">会话名称</label>
              <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder={protoTab === 'serial' ? '例如 核心交换机 Console' : '例如 蓝牙串口设备'} />
            </div>
            <div className="field">
              <label className="field-label">所在分组</label>
              <select className="select-control" value={groupId} onChange={e => setGroupId(e.target.value)}>
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <div className="between">
              <label className="field-label">{protoTab === 'serial' ? '串口设备节点' : '已配对蓝牙设备'}</label>
              <button type="button" className="btn btn-sm" disabled={scanningDevices} onClick={() => void refreshDevices(protoTab)}>
                {scanningDevices ? '扫描中…' : '刷新设备'}
              </button>
            </div>
            {detectedDevices.length > 0 && (
              <select
                className="select-control mono"
                value={detectedDevices.some(d => d.path === host) ? host : ''}
                onChange={e => {
                  const found = detectedDevices.find(d => d.path === e.target.value)
                  if (found) patchDraft({ host: found.path, name: name || found.name })
                }}
              >
                <option value="">选择扫描到的本机设备（共 {detectedDevices.length} 个）</option>
                {detectedDevices.map(d => (
                  <option key={d.path} value={d.path}>{d.name} ({d.path})</option>
                ))}
              </select>
            )}
            <input
              className="input-control mono"
              value={host}
              onChange={e => setHost(e.target.value)}
              placeholder={protoTab === 'serial' ? '/dev/cu.usbserial-0001 或 /dev/ttyUSB0' : '/dev/cu.Bluetooth-Incoming-Port 或蓝牙 MAC'}
            />
          </div>
          {protoTab === 'serial' && (
            <div className="grid-2">
              <div className="field">
                <label className="field-label">波特率 (Baud)</label>
                <select className="select-control mono" value={serialBaud} onChange={e => patchDraft({ serialBaud: Number(e.target.value) })}>
                  {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map(b => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">帧格式（数据位 / 校验 / 停止位）</label>
                <div className="row" style={{ gap: 6 }}>
                  <select className="select-control mono" value={serialDataBits} onChange={e => patchDraft({ serialDataBits: Number(e.target.value) as 7 | 8 })}>
                    <option value={8}>8 位</option>
                    <option value={7}>7 位</option>
                  </select>
                  <select className="select-control mono" value={serialParity} onChange={e => patchDraft({ serialParity: e.target.value as 'none' | 'even' | 'odd' })}>
                    <option value="none">无校验 (N)</option>
                    <option value="even">偶校验 (E)</option>
                    <option value="odd">奇校验 (O)</option>
                  </select>
                  <select className="select-control mono" value={serialStopBits} onChange={e => patchDraft({ serialStopBits: Number(e.target.value) as 1 | 2 })}>
                    <option value={1}>1 停止位</option>
                    <option value={2}>2 停止位</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {protoTab === 'rdp' && (
        <div className="stack">
          <Notice tone="blue">
            <Monitor size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            内嵌标签页交互式 Windows 远程桌面（IronRDP 引擎 + 本机回环代理）：支持 macOS / Windows / Android 直接鼠标键盘操作、中文输入、动态分辨率、全屏与剪贴板/文件传输。需目标为 Windows 专业版/企业版/教育版或 Windows Server 并开启远程桌面。
          </Notice>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">会话名称</label>
              <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 win-erp-01" />
            </div>
            <div className="field">
              <label className="field-label">所在分组</label>
              <select className="select-control" value={groupId} onChange={e => setGroupId(e.target.value)}>
                {groups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}（{envLabel(g.envKind)}）</option>
                ))}
              </select>
            </div>
          </div>

          <div className="card stack-sm">
            <div className="between">
              <span className="card-title">连接路径（L02 直连 / L03 SSH 网关）</span>
              <Tag tone={curDraft.rdpGatewayMode === 'direct' ? 'green' : 'purple'}>
                {curDraft.rdpGatewayMode === 'direct' ? '直连 3389' : curDraft.rdpGatewayMode === 'ssh' ? '经 SSH 网关主机' : '经已启动 SSH 隧道'}
              </Tag>
            </div>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <label className="checkbox-label">
                <input
                  type="radio"
                  name="rdp-gw-mode"
                  checked={curDraft.rdpGatewayMode === 'direct'}
                  onChange={() => patchDraft({ rdpGatewayMode: 'direct' })}
                />
                直接连接
              </label>
              <label className="checkbox-label">
                <input
                  type="radio"
                  name="rdp-gw-mode"
                  checked={curDraft.rdpGatewayMode === 'ssh'}
                  onChange={() => patchDraft({
                    rdpGatewayMode: 'ssh',
                    rdpGatewayProfileId: curDraft.rdpGatewayProfileId || sshGatewayProfiles[0]?.id || '',
                  })}
                />
                经 SSH 跳板主机自动转发（{sshGatewayProfiles.length} 台可用）
              </label>
              <label className="checkbox-label">
                <input
                  type="radio"
                  name="rdp-gw-mode"
                  checked={curDraft.rdpGatewayMode === 'tunnel'}
                  onChange={() => patchDraft({
                    rdpGatewayMode: 'tunnel',
                    rdpGatewayTunnelId: curDraft.rdpGatewayTunnelId || runningLocalTunnels[0]?.id || '',
                  })}
                />
                复用已运行 SSH 本地隧道（{runningLocalTunnels.length} 条）
              </label>
            </div>

            {curDraft.rdpGatewayMode === 'ssh' && (
              <div className="field">
                <label className="field-label">选择 SSH 网关跳板主机（连接 RDP 前请先连接该 SSH 主机）</label>
                <select
                  className="select-control mono"
                  value={curDraft.rdpGatewayProfileId}
                  onChange={e => patchDraft({ rdpGatewayProfileId: e.target.value })}
                >
                  {sshGatewayProfiles.length === 0 ? (
                    <option value="">暂无已保存的 SSH 主机，请先添加一台 SSH 跳板机</option>
                  ) : (
                    sshGatewayProfiles.map(sp => (
                      <option key={sp.id} value={sp.id}>{sp.name}（{sp.username}@{sp.host}:{sp.port}）</option>
                    ))
                  )}
                </select>
              </div>
            )}

            {curDraft.rdpGatewayMode === 'tunnel' && (
              <div className="field">
                <label className="field-label">选择已启动的 SSH 本地隧道</label>
                <select
                  className="select-control mono"
                  value={curDraft.rdpGatewayTunnelId}
                  onChange={e => patchDraft({ rdpGatewayTunnelId: e.target.value })}
                >
                  {runningLocalTunnels.length === 0 ? (
                    <option value="">当前无运行中的本地隧道</option>
                  ) : (
                    runningLocalTunnels.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name} · 127.0.0.1:{t.listenPort} → {t.targetHost}:{t.targetPort}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {curDraft.rdpGatewayMode !== 'tunnel' && (
              <div className="cols-wide">
                <div className="field">
                  <label className="field-label">
                    {curDraft.rdpGatewayMode === 'ssh' ? '内网 Windows 主机地址（跳板机视角）' : 'Windows 主机地址（IP 或域名）'}
                  </label>
                  <input className="input-control mono" value={host} onChange={e => setHost(e.target.value)} placeholder="192.168.1.100" />
                </div>
                <div className="field">
                  <label className="field-label">RDP 端口</label>
                  <input className="input-control mono" type="number" value={port} onChange={e => setPort(e.target.value)} />
                </div>
              </div>
            )}
          </div>

          <div className="card stack">
            <div className="between">
              <span className="card-title"><KeyRound size={15} /> Windows 账号与安全凭据</span>
              <Tag tone="blue">NLA / CredSSP</Tag>
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Windows 用户名</label>
                <input className="input-control mono" value={username} onChange={e => setUsername(e.target.value)} placeholder="Administrator" />
              </div>
              <div className="field">
                <label className="field-label">域（Domain，可选）</label>
                <input className="input-control mono" value={curDraft.rdpDomain} onChange={e => patchDraft({ rdpDomain: e.target.value })} placeholder="留空表示本机账户" />
              </div>
            </div>
            <div className="field">
              <label className="field-label">
                登录密码{mayReuseRdpPassword ? '（已加密记住，留空即使用已保存密码）' : ''}
              </label>
              <input
                className="input-control mono"
                type="password"
                autoComplete="off"
                value={secret}
                onChange={e => setSecret(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleConnectClick()}
                placeholder={mayReuseRdpPassword ? '••••••••（留空沿用已保存密码，输入新密码可更新）' : '输入 Windows 登录密码'}
              />
            </div>
            {(state.requireFreshSecret || existing?.rdpRequirePassword) && (
              <Notice tone="amber">请重新输入 Windows 登录密码。本次连接不会自动使用已保存的密码。</Notice>
            )}
            <div className="between" style={{ gap: 8 }}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={rememberSecret}
                  onChange={e => setRememberSecret(e.target.checked)}
                />
                记住登录密码（连接成功后加密保存）
              </label>
              {hasSavedSecret && existing?.id && onForgetSecret && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    await onForgetSecret(existing.id)
                    setHasSavedSecret(false)
                    setRememberSecret(false)
                  }}
                >
                  清除已保存密码
                </button>
              )}
            </div>
          </div>

          <div className="grid-2">
            <div className="card stack-sm">
              <span className="card-title">分辨率与画质（L04）</span>
              <div className="field">
                <label className="field-label">桌面分辨率</label>
                <select
                  className="select-control mono"
                  value={curDraft.rdpResolution}
                  onChange={e => patchDraft({ rdpResolution: e.target.value as 'auto' | '1280x800' | '1440x900' | '1920x1080' | '2560x1440' })}
                >
                  <option value="auto">自适应标签窗口（推荐 · DisplayControl）</option>
                  <option value="1280x800">1280 × 800</option>
                  <option value="1440x900">1440 × 900</option>
                  <option value="1920x1080">1920 × 1080 (FHD)</option>
                  <option value="2560x1440">2560 × 1440 (QHD / Retina)</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">DPI 缩放比例</label>
                <select
                  className="select-control mono"
                  value={curDraft.rdpScaleFactor}
                  onChange={e => patchDraft({ rdpScaleFactor: Number(e.target.value) as 100 | 125 | 150 | 200 })}
                >
                  <option value={100}>100% 标准</option>
                  <option value={125}>125%</option>
                  <option value={150}>150% 高清</option>
                  <option value={200}>200% Retina</option>
                </select>
              </div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={curDraft.rdpEnableCredssp}
                  onChange={e => patchDraft({ rdpEnableCredssp: e.target.checked })}
                />
                启用 CredSSP / NLA（Windows 10/11/Server 推荐开启）
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={curDraft.rdpLegacyGraphics}
                  onChange={e => patchDraft({ rdpLegacyGraphics: e.target.checked })}
                />
                强制旧版兼容图形模式（Win7 / Server 2008 R2 32位无损；TLS 1.0 主机已自动开启）
              </label>
            </div>

            <div className="card stack-sm">
              <span className="card-title">剪贴板与文件权限（L05 / R24）</span>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={curDraft.rdpEnableClipboard}
                  onChange={e => patchDraft({ rdpEnableClipboard: e.target.checked })}
                />
                启用双向文本剪贴板同步
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={curDraft.rdpEnableFileTransfer}
                  onChange={e => patchDraft({ rdpEnableFileTransfer: e.target.checked })}
                />
                允许文件拖拽上传与远程复制下载（CLIPRDR）
              </label>
              <div className="field">
                <label className="field-label">标签（逗号分隔）</label>
                <input className="input-control" value={tagsText} onChange={e => setTagsText(e.target.value)} placeholder="Windows, 办公机, IIS" />
              </div>
              <div className="dim" style={{ fontSize: 11.5 }}>
                首次连接将按标签页核对 TLS 证书 SHA-256 指纹（R22）；USB 重定向（R23）保持停用。
              </div>
            </div>
          </div>

          {state.mode === 'new' && (
            <label className="checkbox-label">
              <input type="checkbox" checked={saveProfile || rememberSecret} onChange={e => setSaveProfile(e.target.checked)} />
              保存 Windows 主机连接资料
            </label>
          )}
        </div>
      )}

      {protoTab === 'ssh' && (
        <div className="stack">
          <div className="grid-2">
            <div className="field">
              <label className="field-label">会话名称</label>
              <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 app-01" />
            </div>
            <div className="field">
              <label className="field-label">所在分组</label>
              <select className="select-control" value={groupId} onChange={e => setGroupId(e.target.value)}>
                {groups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}（{envLabel(g.envKind)}）</option>
                ))}
              </select>
            </div>
          </div>

          <div className="cols-wide">
            <div className="field">
              <label className="field-label">主机地址（IP 或域名）</label>
              <input className="input-control mono" value={host} onChange={e => setHost(e.target.value)} placeholder="127.0.0.1" />
            </div>
            <div className="field">
              <label className="field-label">SSH 端口</label>
              <input className="input-control mono" type="number" value={port} onChange={e => setPort(e.target.value)} />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">用户名</label>
              <input className="input-control mono" value={username} onChange={e => setUsername(e.target.value)} placeholder="ops" />
            </div>
            <div className="field">
              <label className="field-label">标签（逗号分隔）</label>
              <input className="input-control" value={tagsText} onChange={e => setTagsText(e.target.value)} placeholder="网关, 核心服务" />
            </div>
          </div>

          <div className="card stack">
            <div className="between">
              <span className="card-title"><KeyRound size={15} /> 身份认证</span>
              <Tag tone="gray">{isMobile ? 'Android 内置 JSch' : '系统 OpenSSH'}</Tag>
            </div>
            <div className="row">
              <label className="checkbox-label">
                <input type="radio" name="ssh-auth" checked={auth === 'password'} onChange={() => setAuth('password')} />
                密码认证
              </label>
              <label className="checkbox-label">
                <input type="radio" name="ssh-auth" checked={auth === 'key'} onChange={() => setAuth('key')} />
                私钥文件（支持加密私钥）
              </label>
            </div>

            {auth === 'password' ? (
              <div className="field">
                <label className="field-label">
                  登录密码{hasSavedSecret ? '（已加密记住，留空即使用已保存密码）' : ''}
                </label>
                <input
                  className="input-control mono"
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={e => setSecret(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleConnectClick()}
                  placeholder={hasSavedSecret ? '••••••••（留空沿用已保存密码，输入新密码可更新）' : '输入登录密码'}
                />
              </div>
            ) : (
              <div className="stack">
                <div className="field">
                  <label className="field-label">私钥文件路径</label>
                  <div className="row-nowrap">
                    <input
                      className="input-control mono"
                      value={keyPath}
                      onChange={e => setKeyPath(e.target.value)}
                      placeholder="/path/to/id_ed25519"
                    />
                    <button type="button" className="btn" onClick={pickKeyFile}>选择文件</button>
                  </div>
                </div>
                <div className="field">
                  <label className="field-label">
                    私钥口令{hasSavedSecret ? '（已加密记住，留空即沿用）' : '（未加密私钥可留空）'}
                  </label>
                  <input
                    className="input-control mono"
                    type="password"
                    autoComplete="off"
                    value={secret}
                    onChange={e => setSecret(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleConnectClick()}
                    placeholder={hasSavedSecret ? '••••••••（留空沿用已保存口令，输入新口令可更新）' : '如私钥设置了口令请在此输入'}
                  />
                </div>
              </div>
            )}

            <div className="between" style={{ gap: 8 }}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={rememberSecret}
                  onChange={e => setRememberSecret(e.target.checked)}
                />
                {auth === 'password' ? '记住登录密码（本地加密保存，下次一键直连）' : '记住私钥口令（本地加密保存）'}
              </label>
              {hasSavedSecret && existing?.id && onForgetSecret && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    await onForgetSecret(existing.id)
                    setHasSavedSecret(false)
                    setRememberSecret(false)
                  }}
                >
                  清除已保存密码
                </button>
              )}
            </div>

            <div className="dim" style={{ fontSize: 12 }}>
              <LockKeyhole size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {rememberSecret
                ? '密码/口令将以 AES-256-GCM / 系统安全存储独立加密保存（0600 权限），绝不写入普通配置文件、日志或导出清单。'
                : '未勾选记住密码时，凭据仅保留于本次连接内存，关闭会话后自动清除。'}
            </div>
          </div>

          <div className="card stack-sm">
            <div className="between">
              <span className="card-title">跳板机链（ProxyJump / R17，可选）</span>
              <span className="dim" style={{ fontSize: 11.5 }}>每跳均严格校验主机指纹</span>
            </div>
            {jumpHops.length > 0 && (
              <div className="stack-sm">
                {jumpHops.map((hop, idx) => (
                  <div key={`${hop}-${idx}`} className="row" style={{ gap: 6 }}>
                    <Tag tone="blue">第 {idx + 1} 跳</Tag>
                    <span className="mono" style={{ flex: 1 }}>{hop}</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={idx === 0}
                      onClick={() => {
                        const next = jumpHops.slice()
                        ;[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]]
                        setJumpHops(next)
                      }}
                    >
                      上移
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => setJumpHops(jumpHops.filter((_, i) => i !== idx))}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="row-nowrap" style={{ gap: 6 }}>
              <input
                className="input-control mono"
                value={newHopInput}
                onChange={e => setNewHopInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && newHopInput.trim()) {
                    e.preventDefault()
                    setJumpHops([...jumpHops, newHopInput.trim()])
                    setNewHopInput('')
                  }
                }}
                placeholder="例如 ops@bastion.internal:22"
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={!newHopInput.trim()}
                onClick={() => {
                  setJumpHops([...jumpHops, newHopInput.trim()])
                  setNewHopInput('')
                }}
              >
                <Plus size={13} /> 添加跳板
              </button>
            </div>
          </div>

          {state.mode === 'new' && (
            <label className="checkbox-label">
              <input type="checkbox" checked={saveProfile || rememberSecret} onChange={e => setSaveProfile(e.target.checked)} />
              保存主机连接资料
            </label>
          )}
        </div>
      )}

      {protoTab === 'telnet' && (
        <div className="stack">
          <Notice tone="amber">
            Telnet 以明文发送所有输入与回显。请仅在可信隔离网络内使用，绝不复用 SSH 凭据。
          </Notice>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">会话名称</label>
              <input className="input-control" value={name} onChange={e => setName(e.target.value)} placeholder="例如 telnet-lab" />
            </div>
            <div className="field">
              <label className="field-label">所在分组</label>
              <select className="select-control" value={groupId} onChange={e => setGroupId(e.target.value)}>
                {groups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="cols-wide">
            <div className="field">
              <label className="field-label">设备地址</label>
              <input className="input-control mono" value={host} onChange={e => setHost(e.target.value)} placeholder="127.0.0.1" />
            </div>
            <div className="field">
              <label className="field-label">端口（默认 23）</label>
              <input className="input-control mono" type="number" value={port} onChange={e => setPort(e.target.value)} />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">换行发送方式</label>
              <select className="select-control" value={telnetLineEnding} onChange={e => setTelnetLineEnding(e.target.value as 'crlf' | 'lf')}>
                <option value="crlf">CR LF (\r\n)</option>
                <option value="lf">LF (\n)</option>
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label className="checkbox-label">
                <input type="checkbox" checked={telnetEnableNaws} onChange={e => setTelnetEnableNaws(e.target.checked)} />
                启用 RFC 1073 窗口大小协商（NAWS）
              </label>
            </div>
          </div>
          <label className="checkbox-label">
            <input type="checkbox" checked={ackPlaintext} onChange={e => setAckPlaintext(e.target.checked)} />
            我已了解 Telnet 明文传输风险，确认连接该设备
          </label>
        </div>
      )}
    </Modal>
  )
}

export function HostTrustModal({
  request,
  onDecide,
}: {
  request: { requestId: string; host: string; port: number; fingerprint: string; keyType: string }
  onDecide: (approved: boolean) => void
}) {
  const [checked, setChecked] = useState(false)
  return (
    <Modal
      title="首次连接确认 · 核对主机指纹"
      subtitle={`SSH · ${request.host}:${request.port}`}
      onClose={() => onDecide(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onDecide(false)}>拒绝并取消</button>
          <button type="button" className="btn btn-primary" disabled={!checked} onClick={() => onDecide(true)}>
            <ShieldCheck size={15} /> 信任并连接
          </button>
        </>
      }
    >
      <StepBar steps={['连接主机', '核对指纹', '身份认证', '打开会话']} current={1} />
      <div className="card stack">
        <div className="between">
          <b>主机公钥指纹（{request.keyType}）</b>
          <CopyButton text={request.fingerprint} />
        </div>
        <div className="mono" style={{ padding: 12, background: 'var(--input)', borderRadius: 8, wordBreak: 'break-all' }}>
          {request.fingerprint}
        </div>
        <div className="pair-list">
          <div className="pair-row"><span className="dim">目标主机</span><span className="mono">{request.host}:{request.port}</span></div>
          <div className="pair-row"><span className="dim">本机记录</span><Tag tone="blue">首次连接</Tag></div>
        </div>
      </div>
      <Notice tone="amber">
        请通过管理员或可信控制台逐字符核对上述 SHA-256 指纹。确认一致后再信任并继续认证；若无法核实，请取消连接。
      </Notice>
      <label className="checkbox-label">
        <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
        我已通过独立渠道确认主机地址与 SHA-256 指纹一致
      </label>
    </Modal>
  )
}

export function SessionsView({
  groups,
  profiles,
  sessionTabs,
  isMobile,
  demoMode,
  onOpenLocal,
  onOpenConnectModal,
  onQuickSwitchOrConnect,
  onDeleteProfile,
  onToggleFavorite,
  onSaveGroup,
  onDeleteGroup,
  onOpenSftp,
  onOpenMonitor,
  onDisconnect,
  onOpenTools,
  onToggleDemoMode,
}: {
  groups: HostGroup[]
  profiles: HostProfile[]
  sessionTabs: SessionTab[]
  isMobile: boolean
  demoMode: boolean
  onOpenLocal?: () => void
  onOpenConnectModal: (s: ConnectDialogState) => void
  onQuickSwitchOrConnect: (profile: HostProfile) => void
  onDeleteProfile: (id: string) => void
  onToggleFavorite: (id: string) => void
  onSaveGroup: (g: HostGroup) => void
  onDeleteGroup: (id: string) => void
  onOpenSftp: (tab: SessionTab) => void
  onOpenMonitor: (tab: SessionTab) => void
  onDisconnect: (tab: SessionTab) => void
  onOpenTools: () => void
  onToggleDemoMode: () => void
}) {
  const [subTab, setSubTab] = useState<'all' | 'recent' | 'fav' | 'groups'>('all')
  const [query, setQuery] = useState('')
  const [protoFilter, setProtoFilter] = useState<'all' | 'ssh' | 'rdp' | 'telnet' | 'serial' | 'bluetooth'>('all')
  const [groupEdit, setGroupEdit] = useState<{ id?: string; name: string; envKind: EnvKind; description: string } | null>(null)

  const groupMap = useMemo(() => new Map(groups.map(g => [g.id, g])), [groups])
  const tabByProfile = useMemo(() => {
    const m = new Map<string, SessionTab>()
    for (const t of sessionTabs) {
      if (t.kind === 'session' && t.profileId) m.set(t.profileId, t)
    }
    return m
  }, [sessionTabs])

  const filtered = useMemo(() => {
    let list = profiles.slice()
    if (subTab === 'recent') {
      list = list.filter(p => !!p.lastUsedAt).sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)))
    } else if (subTab === 'fav') {
      list = list.filter(p => p.favorite)
    }
    if (protoFilter !== 'all') list = list.filter(p => p.protocol === protoFilter)
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      list = list.filter(p =>
        p.name.toLowerCase().includes(q)
        || p.host.toLowerCase().includes(q)
        || p.tags.some(t => t.toLowerCase().includes(q))
        || (groupMap.get(p.groupId)?.name.toLowerCase().includes(q) ?? false),
      )
    }
    return list
  }, [profiles, subTab, protoFilter, query, groupMap])

  const activeSession = sessionTabs.find(t => t.kind === 'session' && t.status === 'connected')
  const localButton = onOpenLocal && (
    <button type="button" className="btn" onClick={onOpenLocal} title="在这台 Mac 上运行命令并查看实时监控">
      <SquareTerminal size={15} className="green" /> 本机终端
    </button>
  )

  function statusTag(profileId: string) {
    const t = tabByProfile.get(profileId)
    if (!t) return <Tag tone="gray">未连接</Tag>
    if (t.status === 'connected') return <Tag tone="green">已连接</Tag>
    if (t.status === 'connecting') return <Tag tone="amber">连接中</Tag>
    if (t.status === 'auth_failed') return <Tag tone="red">认证失败</Tag>
    if (t.status === 'unreachable') return <Tag tone="red">失联</Tag>
    return <Tag tone="gray">已断开</Tag>
  }

  // Empty first-run welcome view (UI-A02)
  if (profiles.length === 0 && subTab !== 'groups') {
    return (
      <div className="work-scroll">
        <div className="page-head">
          <div>
            <h1 className="page-title">添加第一台主机</h1>
            <div className="page-hint">{onOpenLocal ? '直接使用这台 Mac 的终端和监控，或添加远程主机。' : '尚未配置任何服务器连接 · 正常启动默认为空状态，不会自动探测示例地址'}</div>
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={onToggleDemoMode}>
              {demoMode ? '退出演示模式' : '启用离线演示模式'}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'ssh' })}>
              <Plus size={15} /> 新建连接
            </button>
          </div>
        </div>

        <div className="card" style={{ padding: '44px 20px', textAlign: 'center' }}>
          <MonitorUp size={40} className="green" />
          <div style={{ fontSize: 19, fontWeight: 610, marginTop: 12 }}>从一个 SSH 会话开始</div>
          <div className="dim" style={{ marginTop: 6, maxWidth: 480, marginInline: 'auto' }}>
            填写服务器地址与用户名，登录时按需提供密码或私钥。首次连接将校验 SHA-256 主机指纹，凭据不落盘。
          </div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 18 }}>
            {localButton}
            <button type="button" className="btn btn-primary" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'ssh' })}>
              <Plus size={15} /> 新建 SSH 连接
            </button>
            <button type="button" className="btn" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'rdp' })}>
              <Monitor size={15} /> 新建 Windows 远程桌面 (RDP)
            </button>
            <button type="button" className="btn" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'telnet' })}>
              <Cable size={15} /> 新建 Telnet 连接
            </button>
          </div>
        </div>

        <div className="grid-3">
          <div className="card stack">
            <b>连接设备</b>
            <span className="dim">通过 SSH 或 Telnet 建立交互终端，支持多标签隔离与批量输出刷新。</span>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'telnet' })}>
                <Cable size={14} /> 选择协议
              </button>
            </div>
          </div>
          <div className="card stack">
            <b>整理主机分组</b>
            <span className="dim">按项目、运行环境（生产/测试/开发）或团队组织主机列表。</span>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => setSubTab('groups')}>
                <FolderPlus size={14} /> 管理分组
              </button>
            </div>
          </div>
          <div className="card stack">
            <b>离线运维工具</b>
            <span className="dim">无需登录即可在本机执行 Ping / TCP / DNS 诊断或翻阅 31 条离线命令笔记。</span>
            <div>
              <button type="button" className="btn btn-sm" onClick={onOpenTools}>
                <Wrench size={14} /> 查看工具
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">会话列表</h1>
          <div className="page-hint">{groups.length} 个分组 · {profiles.length} 台主机</div>
        </div>
        <div className="row">
          {localButton}
          <button type="button" className="btn" onClick={() => setSubTab(subTab === 'groups' ? 'all' : 'groups')}>
            <FolderTree size={15} /> {subTab === 'groups' ? '返回主机列表' : '管理分组'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onOpenConnectModal({ mode: 'new', initialProtocol: 'ssh' })}>
            <Plus size={15} /> 新建连接
          </button>
        </div>
      </div>

      <div className="subtabs">
        <button type="button" className={`subtab-btn ${subTab === 'all' ? 'active' : ''}`} onClick={() => setSubTab('all')}>全部会话</button>
        <button type="button" className={`subtab-btn ${subTab === 'recent' ? 'active' : ''}`} onClick={() => setSubTab('recent')}>最近使用</button>
        <button type="button" className={`subtab-btn ${subTab === 'fav' ? 'active' : ''}`} onClick={() => setSubTab('fav')}>收藏</button>
        <button type="button" className={`subtab-btn ${subTab === 'groups' ? 'active' : ''}`} onClick={() => setSubTab('groups')}>分组管理</button>
      </div>

      {subTab === 'groups' ? (
        <div className="cols-wide">
          <div className="card stack">
            <div className="between">
              <b>全部分组</b>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setGroupEdit({ name: '', envKind: 'custom', description: '' })}
              >
                <FolderPlus size={14} /> 新建分组
              </button>
            </div>
            {groups.map(g => {
              const count = profiles.filter(p => p.groupId === g.id).length
              return (
                <div className="list-row" key={g.id}>
                  <div className="list-icon"><Folder size={17} /></div>
                  <div style={{ flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <b>{g.name}</b>
                      <Tag tone={envTone(g.envKind)}>{envLabel(g.envKind)}</Tag>
                    </div>
                    <div className="dim" style={{ fontSize: 12 }}>{count} 台主机 · {g.description || '无说明'}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setGroupEdit({ id: g.id, name: g.name, envKind: g.envKind, description: g.description })}
                    >
                      <Pencil size={13} /> 编辑
                    </button>
                    {groups.length > 1 && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteGroup(g.id)}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="card stack">
            <b>{groupEdit ? (groupEdit.id ? '编辑分组' : '新建分组') : '分组说明'}</b>
            {groupEdit ? (
              <div className="stack">
                <div className="field">
                  <label className="field-label">分组名称</label>
                  <input className="input-control" value={groupEdit.name} onChange={e => setGroupEdit({ ...groupEdit, name: e.target.value })} placeholder="例如 华东生产集群" />
                </div>
                <div className="field">
                  <label className="field-label">环境标识</label>
                  <select className="select-control" value={groupEdit.envKind} onChange={e => setGroupEdit({ ...groupEdit, envKind: e.target.value as EnvKind })}>
                    <option value="prod">生产环境（琥珀色警示）</option>
                    <option value="test">测试环境</option>
                    <option value="dev">开发环境</option>
                    <option value="custom">自定义分组</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">说明</label>
                  <input className="input-control" value={groupEdit.description} onChange={e => setGroupEdit({ ...groupEdit, description: e.target.value })} />
                </div>
                <div className="row">
                  <button type="button" className="btn" onClick={() => setGroupEdit(null)}>取消</button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!groupEdit.name.trim()}
                    onClick={() => {
                      onSaveGroup({
                        id: groupEdit.id || uid('grp'),
                        name: groupEdit.name.trim(),
                        envKind: groupEdit.envKind,
                        description: groupEdit.description.trim(),
                      })
                      setGroupEdit(null)
                    }}
                  >
                    保存分组
                  </button>
                </div>
              </div>
            ) : (
              <div className="dim">选择左侧分组进行编辑，或点击「新建分组」按项目、环境、团队组织主机。</div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="between">
            <div className="search-box" style={{ flex: 1, maxWidth: 380 }}>
              <Search size={15} />
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索名称、地址、分组或标签" />
            </div>
            <div className="row">
              <select className="select-control" style={{ width: 'auto', minHeight: 34 }} value={protoFilter} onChange={e => setProtoFilter(e.target.value as 'all' | 'ssh' | 'rdp' | 'telnet' | 'serial' | 'bluetooth')}>
                <option value="all">所有协议</option>
                <option value="ssh">SSH</option>
                <option value="rdp">Windows RDP</option>
                <option value="telnet">Telnet</option>
                <option value="serial">USB 串口</option>
                <option value="bluetooth">蓝牙 Console</option>
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <Notice tone="blue">没有匹配的主机记录，请调整搜索条件或新建连接。</Notice>
          ) : isMobile ? (
            <div className="card stack">
              {filtered.map(p => {
                const g = groupMap.get(p.groupId)
                const active = tabByProfile.get(p.id)
                return (
                  <div className="list-row" key={p.id}>
                    <div className="list-icon"><Server size={17} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <b>{p.name}</b>
                        {g && <Tag tone={envTone(g.envKind)}>{g.name}</Tag>}
                      </div>
                      <div className="mono dim" style={{ fontSize: 12 }}>
                        {p.protocol.toUpperCase()} · {p.host}:{p.port}
                      </div>
                      <div className="dim" style={{ fontSize: 11.5 }}>{p.tags.join(' · ') || '无标签'}</div>
                    </div>
                    <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
                      {statusTag(p.id)}
                      <button type="button" className="btn btn-sm" onClick={() => onQuickSwitchOrConnect(p)}>
                        {active?.status === 'connected' ? '切换' : '连接'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>会话</th>
                    <th>地址</th>
                    <th>分组</th>
                    <th>协议</th>
                    <th>状态</th>
                    <th>上次使用</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => {
                    const g = groupMap.get(p.groupId)
                    const active = tabByProfile.get(p.id)
                    return (
                      <tr key={p.id}>
                        <td>
                          <div className="row" style={{ gap: 8 }}>
                            <button
                              type="button"
                              aria-label={p.favorite ? '取消收藏' : '收藏主机'}
                              onClick={() => onToggleFavorite(p.id)}
                            >
                              <Star size={15} className={p.favorite ? 'amber' : 'gray'} fill={p.favorite ? 'currentColor' : 'none'} />
                            </button>
                            <div>
                              <b style={{ color: 'var(--text)' }}>{p.name}</b>
                              {p.tags.length > 0 && <div className="dim" style={{ fontSize: 11.5 }}>{p.tags.join(' · ')}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="mono">
                          {p.username ? `${p.username}@` : ''}{p.host}:{p.port}
                          <div className="row" style={{ gap: 4, marginTop: 2 }}>
                            {p.rdpRequirePassword ? <Tag tone="amber">需重新输入密码</Tag> : p.hasSavedSecret && <Tag tone="green">已记住密码</Tag>}
                            {p.jump && <Tag tone="purple">ProxyJump · {p.jump.split(',').filter(Boolean).length} 跳</Tag>}
                            {p.protocol === 'rdp' && p.rdpGatewayMode && p.rdpGatewayMode !== 'direct' && (
                              <Tag tone="purple">SSH 网关</Tag>
                            )}
                          </div>
                        </td>
                        <td>{g ? <Tag tone={envTone(g.envKind)}>{g.name}</Tag> : '—'}</td>
                        <td>
                          {p.protocol === 'rdp' ? <Tag tone="blue">RDP</Tag> : p.protocol.toUpperCase()}
                        </td>
                        <td>{statusTag(p.id)}</td>
                        <td className="mono dim">{p.lastUsedAt || '—'}</td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className={`btn btn-sm ${active?.status === 'connected' ? '' : 'btn-primary'}`}
                              onClick={() => onQuickSwitchOrConnect(p)}
                            >
                              {active?.status === 'connected' ? <CornerDownLeft size={13} /> : <Plug size={13} />}
                              {active?.status === 'connected' ? '切换' : '连接'}
                            </button>
                            <button type="button" className="btn btn-sm" onClick={() => onOpenConnectModal({ mode: 'edit', profile: p })}>
                              <Pencil size={13} />
                            </button>
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteProfile(p.id)}>
                              <Trash2 size={13} />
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

          {activeSession && (
            <div className="card stack">
              <div className="between">
                <div className="row">
                  <Dot tone="green" />
                  <b>当前已连接会话 · {activeSession.title}</b>
                </div>
                <Tag tone="green">已连接</Tag>
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (activeSession.protocol === 'local') return onOpenLocal?.()
                    const p = profiles.find(x => x.id === activeSession.profileId)
                    if (p) onQuickSwitchOrConnect(p)
                  }}
                >
                  {activeSession.protocol === 'rdp' ? '进入远程桌面' : '进入终端'}
                </button>
                {activeSession.protocol === 'ssh' && (
                    <button type="button" className="btn btn-sm" onClick={() => onOpenSftp(activeSession)}>
                      <Folder size={13} /> SFTP
                    </button>
                )}
                {(activeSession.protocol === 'ssh' || activeSession.protocol === 'local') && (
                    <button type="button" className="btn btn-sm" onClick={() => onOpenMonitor(activeSession)}>
                      <Activity size={13} /> 设备看板
                    </button>
                )}
                <button type="button" className="btn btn-sm btn-danger" onClick={() => onDisconnect(activeSession)}>
                  <Unplug size={13} /> 断开连接
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
