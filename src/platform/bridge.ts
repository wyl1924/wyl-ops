import { MobileDirectories, type FolderRequest } from './mobileDirectory.ts'
import type { Metrics } from '../core/monitor.ts'
import type { ProcessInfo, ServiceInfo, TaskSnapshot } from '../core/tasks.ts'
import type {
  DiagDnsResult,
  DiagHttpResult,
  DiagPingResult,
  DiagTcpResult,
  DiagTlsResult,
  DiagTracerouteResult,
  KnownHostEntry,
  PersistedStore,
  PlatformKind,
} from '../core/types.ts'

export interface BridgeEvent {
  event: string
  session?: string
  data?: string
  requestId?: string
  host?: string
  port?: number
  fingerprint?: string
  keyType?: string
  taskId?: string
  done?: number
  total?: number
  phase?: 'scan' | 'transfer'
  filesDone?: number
  filesTotal?: number
  skipped?: number
  currentFile?: string
  id?: string
  reason?: string
  frame?: { width: number; height: number; rects: Array<{ encoding: 'raw' | 'copy'; x: number; y: number; w: number; h: number; data?: string; srcX?: number; srcY?: number }> }
  size?: { width: number; height: number }
  text?: string
}

export interface FileEntry {
  name: string
  type: 'dir' | 'file' | 'link'
  size: number
  mode: string
  mtime: number
}

export interface DirListing {
  path: string
  entries: FileEntry[]
  separator?: string
}

export interface LocalFileInfo {
  path: string
  name: string
  size: number
  sha256: string
  mtime?: string
}

export interface AppInfo {
  platform: PlatformKind
  osName: string
  version: string
  homeDir: string
  downloadsDir: string
  dataDir: string
  openssh: { available: boolean; path: string; version: string; error: string }
}

declare global {
  interface Window {
    WylDesktop?: {
      platform: string
      invoke: (method: string, params?: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; error?: string }>
      onEvent: (listener: (ev: BridgeEvent) => void) => () => void
      respondHostTrust: (requestId: string, approved: boolean) => void
    }
    WylAndroid?: {
      postMessage: (msg: string) => void
      onmessage: ((ev: { data: string }) => void) | null
    }
    webkit?: {
      messageHandlers?: {
        wylIos?: {
          postMessage: (msg: string) => void
        }
      }
    }
    WylHarmony?: {
      postMessage: (msg: string) => void
    }
    __wylIosReceive?: (rawJson: string) => void
    __wylHarmonyReceive?: (rawJson: string) => void
  }
}

const LOCAL_STORAGE_KEY = 'wyl_ops_store_v1'
const FORBIDDEN_KEYS = new Set(['password', 'secret', 'passphrase', 'privateKey', 'privateKeyContent'])

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue
      out[k] = stripSecrets(v)
    }
    return out
  }
  return value
}

class PlatformBridge {
  private folders = new MobileDirectories()
  private listeners = new Set<(ev: BridgeEvent) => void>()
  private mobilePending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private mobileSeq = 0
  private initialized = false

  get kind(): PlatformKind {
    if (typeof window === 'undefined') return 'web'
    if (window.WylDesktop) {
      const p = window.WylDesktop.platform
      if (p === 'darwin' || p === 'win32' || p === 'linux') return p
      return 'darwin'
    }
    if (window.WylAndroid) return 'android'
    if (window.webkit?.messageHandlers?.wylIos) return 'ios'
    if (window.WylHarmony) return 'harmonyos'
    return 'web'
  }

  get isDesktop(): boolean {
    return typeof window !== 'undefined' && !!window.WylDesktop
  }

  get isAndroid(): boolean {
    return typeof window !== 'undefined' && !!window.WylAndroid
  }

  get isIos(): boolean {
    return typeof window !== 'undefined' && !!window.webkit?.messageHandlers?.wylIos
  }

  get isHarmony(): boolean {
    return typeof window !== 'undefined' && !!window.WylHarmony
  }

  get isMobileNative(): boolean {
    return this.isAndroid || this.isIos || this.isHarmony
  }

  get isNative(): boolean {
    return this.isDesktop || this.isMobileNative
  }

  private handleNativeMessage(rawJson: string) {
    try {
      const msg = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson
      if (msg?.id && this.mobilePending.has(msg.id)) {
        const p = this.mobilePending.get(msg.id)!
        this.mobilePending.delete(msg.id)
        if (msg.error) p.reject(new Error(String(msg.error)))
        else p.resolve(msg.result)
      } else if (msg?.event) {
        for (const fn of this.listeners) fn(msg as BridgeEvent)
      }
    } catch {
      // ignore malformed bridge message
    }
  }

  private ensureInit() {
    if (this.initialized || typeof window === 'undefined') return
    this.initialized = true
    if (window.WylDesktop) {
      window.WylDesktop.onEvent(ev => {
        for (const fn of this.listeners) fn(ev)
      })
    } else if (window.WylAndroid) {
      window.WylAndroid.onmessage = msgEvent => this.handleNativeMessage(msgEvent.data)
    }
    // Always register iOS WKWebView and HarmonyOS ArkWeb inbound dispatch hooks
    window.__wylIosReceive = (rawJson: string) => this.handleNativeMessage(rawJson)
    window.__wylHarmonyReceive = (rawJson: string) => this.handleNativeMessage(rawJson)
  }

  onEvent(listener: (ev: BridgeEvent) => void): () => void {
    this.ensureInit()
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  respondHostTrust(requestId: string, approved: boolean) {
    if (window.WylDesktop) {
      window.WylDesktop.respondHostTrust(requestId, approved)
      return
    }
    if (this.isIos || this.isHarmony) {
      void this.invoke('respondHostTrust', { requestId, approved }).catch(() => {})
    }
  }

  async invoke<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.ensureInit()
    if (window.WylDesktop) {
      const resp = await window.WylDesktop.invoke(method, params)
      if (!resp.ok) throw new Error(resp.error || '桌面端调用失败')
      return resp.result as T
    }
    if (window.WylAndroid) {
      const id = `a-${++this.mobileSeq}`
      return new Promise<T>((resolve, reject) => {
        this.mobilePending.set(id, { resolve: resolve as (v: unknown) => void, reject })
        window.WylAndroid!.postMessage(JSON.stringify({ id, method, params }))
      })
    }
    if (window.webkit?.messageHandlers?.wylIos) {
      const id = `i-${++this.mobileSeq}`
      return new Promise<T>((resolve, reject) => {
        this.mobilePending.set(id, { resolve: resolve as (v: unknown) => void, reject })
        window.webkit!.messageHandlers!.wylIos!.postMessage(JSON.stringify({ id, method, params }))
      })
    }
    if (window.WylHarmony) {
      const id = `h-${++this.mobileSeq}`
      return new Promise<T>((resolve, reject) => {
        this.mobilePending.set(id, { resolve: resolve as (v: unknown) => void, reject })
        window.WylHarmony!.postMessage(JSON.stringify({ id, method, params }))
      })
    }
    throw new Error('当前运行在纯浏览器预览模式，无法执行底层 SSH/网络操作，请在桌面端、iOS、鸿蒙或 Android 客户端中运行')
  }

  async appInfo(): Promise<AppInfo> {
    if (this.isDesktop || this.isIos || this.isHarmony) {
      try {
        return await this.invoke<AppInfo>('appInfo')
      } catch {
        // fallback below if native appInfo not yet ready
      }
    }
    if (this.isAndroid) {
      return {
        platform: 'android',
        osName: 'Android',
        version: '1.0.1',
        homeDir: '',
        downloadsDir: '系统文件选择器',
        dataDir: 'Android 应用私有目录',
        openssh: { available: true, path: 'JSch 内置直连', version: 'JSch 2.28.9', error: '' },
      }
    }
    if (this.isIos) {
      return {
        platform: 'ios',
        osName: 'iOS',
        version: '1.0.1',
        homeDir: '',
        downloadsDir: '系统“文件”应用',
        dataDir: 'iOS App Sandbox',
        openssh: { available: true, path: 'SwiftNIO SSH / Citadel', version: 'iOS Native', error: '' },
      }
    }
    if (this.isHarmony) {
      return {
        platform: 'harmonyos',
        osName: 'HarmonyOS NEXT',
        version: '1.0.1',
        homeDir: '',
        downloadsDir: '鸿蒙系统文件选择器',
        dataDir: 'HarmonyOS 应用沙箱',
        openssh: { available: true, path: 'NAPI libssh2', version: 'HarmonyOS NEXT', error: '' },
      }
    }
    return {
      platform: 'web',
      osName: 'Web 预览',
      version: '1.0.1',
      homeDir: '',
      downloadsDir: '',
      dataDir: 'localStorage',
      openssh: { available: false, path: '', version: '', error: '浏览器模式不支持原生 SSH' },
    }
  }

  async loadStore(): Promise<unknown> {
    if (this.isDesktop || this.isIos || this.isHarmony) {
      try {
        const disk = await this.invoke('storeLoad')
        if (disk) return disk
      } catch {
        // fallback below
      }
    }
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }

  async saveStore(state: PersistedStore): Promise<void> {
    const clean = stripSecrets(state)
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clean))
    } catch {
      // ignore quota
    }
    if (this.isDesktop || this.isIos || this.isHarmony) {
      try {
        await this.invoke('storeSave', { state: clean })
      } catch {
        // already cached in localStorage
      }
    }
  }

  windowAction(action: 'minimize' | 'maximize' | 'close') {
    if (this.isDesktop) void this.invoke('windowAction', { action })
  }

  knownHostsList(): Promise<KnownHostEntry[]> {
    if (this.isNative) return this.invoke<KnownHostEntry[]>('knownHostsList')
    return Promise.resolve([])
  }

  knownHostsRemove(id: string): Promise<KnownHostEntry[]> {
    return this.invoke<KnownHostEntry[]>('knownHostsRemove', { id })
  }

  secretSave(profileId: string, secret: string): Promise<{ saved: boolean }> {
    if (this.isNative) return this.invoke<{ saved: boolean }>('secretSave', { profileId, secret })
    return Promise.resolve({ saved: false })
  }

  secretDelete(profileId: string): Promise<{ removed: boolean }> {
    if (this.isNative) return this.invoke<{ removed: boolean }>('secretDelete', { profileId })
    return Promise.resolve({ removed: true })
  }

  secretClearAll(): Promise<{ cleared: boolean }> {
    if (this.isNative) return this.invoke<{ cleared: boolean }>('secretClearAll')
    return Promise.resolve({ cleared: true })
  }

  secretStatus(): Promise<{ backend: string; count: number; ids: string[] }> {
    if (this.isNative) return this.invoke<{ backend: string; count: number; ids: string[] }>('secretStatus')
    return Promise.resolve({ backend: '当前预览环境不可用', count: 0, ids: [] })
  }

  pickFile(options: { title?: string; inspect?: boolean; filters?: Array<{ name: string; extensions: string[] }> } = {}): Promise<LocalFileInfo | { path: string; name: string } | null> {
    return this.invoke('pickFile', options)
  }

  pickDirectory(title = '选择本地目录'): Promise<{ path: string } | null> {
    if (!this.isDesktop) return Promise.resolve(null)
    return this.invoke<{ path: string } | null>('pickDirectory', { title })
  }

  openLocalPath(path: string): Promise<{ opened: boolean }> {
    if (!this.isDesktop) return Promise.resolve({ opened: false })
    return this.invoke<{ opened: boolean }>('openLocalPath', { path })
  }

  pickFiles(options: { title?: string; inspect?: boolean; filters?: Array<{ name: string; extensions: string[] }> } = {}): Promise<LocalFileInfo[]> {
    if (this.isMobileNative) {
      return this.pickFile({ ...options, inspect: true }).then(f => (f ? [f as LocalFileInfo] : []))
    }
    return this.invoke('pickFiles', options)
  }

  pickSavePath(defaultName: string): Promise<{ path: string; name: string } | null> {
    return this.invoke('pickSavePath', { defaultName })
  }

  saveExportText(defaultName: string, content: string): Promise<{ path: string } | null> {
    if (this.isDesktop) return this.invoke('saveExportText', { defaultName, content })
    // Fallback browser/WebView download
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = defaultName
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return Promise.resolve({ path: defaultName })
  }

  localList(dirPath?: string): Promise<DirListing> {
    return this.invoke<DirListing>('localList', { path: dirPath || '' })
  }

  localMkdir(path: string) {
    return this.invoke('localMkdir', { path })
  }

  localRename(path: string, to: string) {
    return this.invoke('localRename', { path, to })
  }

  localRemove(path: string, isDir: boolean) {
    return this.invoke('localRemove', { path, isDir })
  }

  localCopy(path: string, to: string, overwrite = false) {
    return this.invoke<{ path: string }>('localCopy', { path, to, overwrite })
  }

  localMove(path: string, to: string, overwrite = false) {
    return this.invoke<{ path: string }>('localMove', { path, to, overwrite })
  }

  connect(params: Record<string, unknown>) {
    return this.invoke<{ session: string; latencyMs?: number; protocol?: string; negotiated?: unknown }>('connect', params)
  }

  openLocalTerminal(session: string, cols: number, rows: number) {
    return this.invoke<{ localUser: string; localShell: string }>('openLocalTerminal', { session, cols, rows })
  }

  localMetrics(session: string) {
    return this.invoke<Metrics>('localMetrics', { session })
  }

  localTasks(session: string) {
    return this.invoke<TaskSnapshot>('localTasks', { session })
  }

  stopLocalProcess(session: string, process: ProcessInfo) {
    return this.invoke<void>('stopLocalProcess', { session, process })
  }

  stopLocalService(session: string, service: ServiceInfo) {
    return this.invoke<void>('stopLocalService', { session, service })
  }

  listDevices(protocol: 'serial' | 'bluetooth'): Promise<Array<{ name: string; path: string; kind?: string }>> {
    if (this.isNative) {
      return this.invoke<Array<{ name: string; path: string; kind?: string }>>('devices', { protocol })
    }
    return Promise.resolve([])
  }

  close(session: string) {
    return this.invoke('close', { session })
  }

  shell(session: string, cols: number, rows: number) {
    return this.invoke('shell', { session, cols, rows })
  }

  write(session: string, data: string) {
    return this.invoke('write', { session, data })
  }

  resize(session: string, cols: number, rows: number) {
    return this.invoke('resize', { session, cols, rows })
  }

  exec(session: string, command: string, timeoutMs = 60_000) {
    return this.invoke<{ stdout: string; stderr: string; code: number; durationMs?: number }>('exec', {
      session,
      command,
      timeoutMs,
    })
  }

  sftpList(session: string, path = '.'): Promise<DirListing> {
    return this.invoke<DirListing>('list', { session, path })
  }

  sftpMkdir(session: string, path: string) {
    return this.invoke('mkdir', { session, path })
  }

  sftpRename(session: string, path: string, to: string) {
    return this.invoke('rename', { session, path, to })
  }

  sftpRemove(session: string, path: string, isDir: boolean) {
    return this.invoke('remove', { session, path, isDir })
  }

  sftpUpload(
    session: string,
    localPath: string,
    remotePath: string,
    conflict: 'error' | 'overwrite' | 'rename' | 'resume' | 'discard' = 'error',
    taskId?: string,
    protocol: 'sftp' | 'scp' = 'sftp',
  ) {
    return this.invoke<{ path?: string; bytes?: number; sha256?: string }>('upload', {
      session,
      localPath,
      remotePath,
      conflict,
      taskId,
      protocol,
    })
  }

  sftpDownload(
    session: string,
    remotePath: string,
    localPath: string,
    conflict: 'error' | 'overwrite' | 'rename' | 'resume' | 'discard' = 'error',
    taskId?: string,
    protocol: 'sftp' | 'scp' = 'sftp',
  ) {
    return this.invoke<{ path?: string; bytes?: number; sha256?: string }>('download', {
      session,
      remotePath,
      localPath,
      conflict,
      taskId,
      protocol,
    })
  }

  pickTransferDirectory(write: boolean) {
    return this.invoke<{ path: string; name: string } | null>('pickTransferDirectory', { write })
  }

  async releaseTransferDirectory(root: string) {
    if (this.isMobileNative) await this.invoke('directoryRelease', { root }).catch(() => {})
  }

  transferDirectory(params: FolderRequest) {
    if (this.isMobileNative) {
      return this.folders.run(params, this.invoke.bind(this), progress => {
        for (const listener of this.listeners) listener({ event: 'transfer-progress', taskId: params.taskId, ...progress })
      })
    }
    return this.invoke<{ path: string; bytes: number; filesDone: number; filesTotal: number; skipped: number }>(
      'transferDirectory', { ...params },
    )
  }

  transferPause(taskId: string) {
    if (this.isMobileNative) return Promise.resolve({ paused: this.folders.stop(taskId, 'pause') })
    return this.invoke<{ paused: boolean }>('transferPause', { taskId })
  }

  transferCancel(taskId: string) {
    if (this.isMobileNative) return Promise.resolve({ cancelled: this.folders.stop(taskId, 'cancel') })
    return this.invoke<{ cancelled: boolean }>('transferCancel', { taskId })
  }

  transferRelay(params: {
    sourceSession: string
    sourceRemotePath: string
    targetSession: string
    targetRemotePath: string
    conflict?: 'error' | 'overwrite' | 'rename'
    taskId?: string
  }) {
    return this.invoke<{ path?: string; bytes?: number; sha256?: string }>('transferRelay', params)
  }

  sftpReadDocument(session: string, path: string, kind: 'text' | 'media' | 'hex' = 'text', encoding = 'utf8') {
    return this.invoke<{ text?: string; revision?: string; bytes?: string; size?: number }>('sftpReadDocument', {
      session,
      path,
      kind,
      encoding,
    })
  }

  sftpSaveDocument(session: string, path: string, text: string, revision: string, encoding = 'utf8') {
    return this.invoke<{ revision: string }>('sftpSaveDocument', {
      session,
      path,
      text,
      revision,
      encoding,
    })
  }

  localReadDocument(path: string, kind: 'text' | 'media' | 'hex' = 'text', encoding = 'utf8') {
    return this.invoke<{ text?: string; revision?: string; bytes?: string; size?: number }>('localReadDocument', {
      path,
      kind,
      encoding,
    })
  }

  pickAndReadTextFile(title = '选择文件', filters?: Array<{ name: string; extensions: string[] }>) {
    if (this.isDesktop) {
      return this.invoke<{ path: string; name: string; size: number; content: string } | null>('pickAndReadTextFile', {
        title,
        filters,
      })
    }
    return new Promise<{ path: string; name: string; size: number; content: string } | null>(resolve => {
      const input = document.createElement('input')
      input.type = 'file'
      input.onchange = async () => {
        const f = input.files?.[0]
        if (!f) return resolve(null)
        resolve({ path: f.name, name: f.name, size: f.size, content: await f.text() })
      }
      input.click()
    })
  }

  openIsolatedBrowser(url: string, title?: string) {
    return this.invoke<{ opened: boolean; origin: string }>('openIsolatedBrowser', { url, title })
  }

  diagTraceroute(params: { opId: string; host: string; maxHops?: number; probes?: number }): Promise<DiagTracerouteResult> {
    return this.invoke<DiagTracerouteResult>('diagTraceroute', params)
  }

  diagHttp(params: { url: string; method?: 'GET' | 'HEAD'; timeoutMs?: number }): Promise<DiagHttpResult> {
    return this.invoke<DiagHttpResult>('diagHttp', params)
  }

  diagTls(params: { host: string; port?: number; timeoutMs?: number }): Promise<DiagTlsResult> {
    return this.invoke<DiagTlsResult>('diagTls', params)
  }

  probeResearch() {
    return this.invoke<{
      platform: string
      serialDevices: string[]
      sshfs: { supportedPlatform: boolean; macFuseInstalled: boolean; sshfsPath: string; ready: boolean }
      remoteDesktop: { freerdpPath: string; vncPath: string; usbRedirectionCommitted: boolean }
    }>('probeResearch')
  }

  // R21-R26: Built-in VNC (RFB 3.8) & RDP Certificate Probe / Launcher
  vncConnect(params: { host: string; port: number; password?: string; timeoutMs?: number }) {
    return this.invoke<{ id: string; width: number; height: number; desktopName: string }>('vncConnect', params)
  }

  vncKey(id: string, keysym: number, down: boolean) {
    return this.invoke('vncKey', { id, keysym, down })
  }

  vncPointer(id: string, x: number, y: number, buttonMask: number) {
    return this.invoke('vncPointer', { id, x, y, buttonMask })
  }

  vncClipboard(id: string, text: string) {
    return this.invoke('vncClipboard', { id, text })
  }

  vncRefresh(id: string) {
    return this.invoke('vncRefresh', { id })
  }

  vncClose(id: string) {
    return this.invoke('vncClose', { id })
  }

  rdpLoadWasm(): Promise<Uint8Array | null> {
    if (this.isDesktop) {
      return this.invoke<Uint8Array>('rdpLoadWasm')
    }
    return Promise.resolve(null)
  }

  rdpProbeCert(params: { host: string; port: number; sshSessionId?: string; timeoutMs?: number }) {
    return this.invoke<{
      host: string
      port: number
      authorized: boolean
      authError: string
      fingerprint256: string
      subject: string
      issuer: string
      validFrom: string
      validTo: string
      selectedProtocol?: number
      tlsProtocol?: string
      rsaKeyExchange?: boolean
      viaSshGateway?: boolean
    }>('rdpProbeCert', params)
  }

  rdpCreateProxySession(params: {
    host: string
    port: number
    profileId?: string
    secret?: string
    useSavedSecret?: boolean
    trustedFingerprint?: string
    allowRsaRetry?: boolean
    sshSessionId?: string
    timeoutMs?: number
  }) {
    return this.invoke<{
      sessionId: string
      proxyUrl: string
      authToken: string
      destination: string
      effectiveHost: string
      effectivePort: number
      resolvedSecret: string
      viaSshGateway?: boolean
    }>('rdpCreateProxySession', params)
  }

  rdpCloseProxySession(sessionId: string) {
    if (!sessionId) return Promise.resolve({ closed: true })
    return this.invoke<{ closed: boolean }>('rdpCloseProxySession', { sessionId })
  }

  async saveBinaryFile(defaultName: string, data: Uint8Array): Promise<{ path: string; size: number } | null> {
    if (this.isDesktop) {
      return this.invoke<{ path: string; size: number } | null>('saveBinaryFile', {
        defaultName,
        bytes: data,
      })
    }
    if (this.isAndroid) {
      let bin = ''
      const chunkSize = 0x8000
      for (let i = 0; i < data.length; i += chunkSize) {
        bin += String.fromCharCode(...data.subarray(i, Math.min(data.length, i + chunkSize)))
      }
      return this.invoke<{ path: string; size: number } | null>('saveBinaryFile', {
        defaultName,
        base64: btoa(bin),
      })
    }
    const blob = new Blob([data as unknown as BlobPart])
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = defaultName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return { path: defaultName, size: data.length }
  }

  rdpLaunch(params: {
    host: string
    port: number
    username?: string
    trustedFingerprint: string
    width?: number
    height?: number
    enableClipboard?: boolean
    sharedFolder?: string
  }) {
    return this.invoke<{ launched: boolean; binary: string; pid?: number; rdpContent: string; message: string }>('rdpLaunch', params)
  }

  // R27: macOS SSHFS Directory Mount Manager
  sshfsValidateMount(localPath: string) {
    return this.invoke<{ ok: boolean; reason?: string; resolvedPath?: string }>('sshfsValidateMount', { localPath })
  }

  sshfsMount(params: { host: string; port: number; username: string; remotePath: string; localPath: string; keyPath?: string; readOnly?: boolean }) {
    return this.invoke<{ id: string; host: string; port: number; username: string; remotePath: string; localPath: string; readOnly: boolean; mountedAt: string }>('sshfsMount', params)
  }

  sshfsList() {
    return this.invoke<Array<{ id: string; host: string; port: number; username: string; remotePath: string; localPath: string; readOnly: boolean; mountedAt: string; status: 'mounted' | 'disconnected' }>>('sshfsList', {})
  }

  sshfsUnmount(id: string, force = false) {
    return this.invoke<{ unmounted: boolean; id: string; localPath: string }>('sshfsUnmount', { id, force })
  }

  tunnelStart(params: { session: string; id: string; kind: 'local' | 'remote' | 'dynamic'; port: number; host?: string; targetPort?: number }) {
    if (this.isMobileNative) {
      return this.invoke('tunnel', params).then(() => ({ id: params.id, status: 'running', actualBind: `127.0.0.1:${params.port}` }))
    }
    return this.invoke<{ id: string; status: string; actualBind: string }>('tunnelStart', params)
  }

  tunnelStop(session: string, id: string) {
    if (this.isMobileNative) return this.invoke('stopTunnel', { session, id })
    return this.invoke('tunnelStop', { session, id })
  }

  diagPing(params: { opId: string; host: string; count: number; intervalSec: number; timeoutSec: number }): Promise<DiagPingResult> {
    return this.invoke<DiagPingResult>('diagPing', params)
  }

  diagAbort(opId: string) {
    return this.invoke('diagAbort', { opId })
  }

  diagTcp(params: { host: string; port: number; timeoutMs?: number }): Promise<DiagTcpResult> {
    return this.invoke<DiagTcpResult>('diagTcp', params)
  }

  diagDns(params: { domain: string; recordType?: 'A+AAAA' | 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS'; dnsServer?: string; timeoutMs?: number }): Promise<DiagDnsResult> {
    return this.invoke<DiagDnsResult>('diagDns', params)
  }
}

export const bridge = new PlatformBridge()
