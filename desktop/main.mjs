import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  checkLocalPortAvailable,
  checkOpenSsh,
  inspectLocalFile,
  listKnownHosts,
  localDnsQuery,
  localHttpCheck,
  localPing,
  localTcpTest,
  localTlsCheck,
  localTraceroute,
  probeResearchCapabilities,
  removeKnownHost,
} from './diagnostics.mjs'
import { readLocalDocument, saveLocalDocument } from './files.mjs'
import { sampleMacMetrics } from './mac-monitor.mjs'
import { sampleMacTasks, stopMacTask } from './mac-tasks.mjs'
import { startMacTerminal } from './mac-terminal.mjs'
import { createLocalRdpProxyServer, probeRdpCertificate } from './rdp-proxy.mjs'
import { connectSerial, listLocalSerialDevices } from './serial.mjs'
import { listSshfsMounts, mountSshfs, unmountAllAppSshfs, unmountSshfs, validateMountPoint } from './sshfs.mjs'
import { connectTelnet } from './telnet.mjs'
import { runDirectoryTask } from './transport/directory-task.mjs'
import { connect as connectSsh } from './transport/index.mjs'
import { createSecretVault } from './vault.mjs'
import { connectVnc, launchRdpSession } from './vnc.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'

const appPage = pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href
const devUrl = !app.isPackaged && process.env.WYL_DEV_URL
let mainWindow = null
const sessions = new Map() // id -> { kind, client?, shell, host?, port?, username?, tunnels? }
const vncSessions = new Map() // id -> VNC client instance
const rdpProxy = createLocalRdpProxyServer()
const pendingTrust = new Map() // requestId -> resolve(boolean)
const activeDiagAborts = new Map() // id -> AbortController
const activeTransfers = new Map() // taskId -> AbortController
const isolatedWindows = new Set() // R16 isolated browser windows

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

async function openEphemeralSshForward(sshSessionId, targetHost, targetPort) {
  const entry = sessions.get(sshSessionId)
  if (!entry || entry.kind !== 'ssh') {
    throw new Error('所选 SSH 网关会话未连接或已断开，请先连接该 SSH 跳板主机')
  }
  const localPort = await findFreeLoopbackPort()
  const tunnelId = `rdp-gw-${randomUUID()}`
  const handle = await entry.client.tunnel(
    { id: tunnelId, kind: 'local', port: localPort, host: String(targetHost).trim(), targetPort: Number(targetPort) || 3389 },
    () => {
      entry.tunnels.delete(tunnelId)
    },
  )
  entry.tunnels.set(tunnelId, handle)
  return {
    localPort,
    close: async () => {
      entry.tunnels.delete(tunnelId)
      try { await handle.close() } catch { /* ignore */ }
    },
  }
}

async function loadIronRdpWasmBytes() {
  const assetsDir = path.join(__dirname, '..', 'dist', 'assets')
  if (existsSync(assetsDir)) {
    const files = await readdir(assetsDir)
    const match = files.find(f => /^rdp_client_bg.*\.wasm$/i.test(f))
    if (match) {
      const buf = await readFile(path.join(assetsDir, match))
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    }
  }
  const devPath = path.join(__dirname, '..', 'node_modules', 'ironrdp-wasm', 'pkg', 'rdp_client_bg.wasm')
  if (existsSync(devPath)) {
    const buf = await readFile(devPath)
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  throw new Error('未找到内置 RDP WASM 引擎文件（rdp_client_bg.wasm），请先执行 npm run build')
}

function dataDir() {
  return process.env.WYL_DATA_DIR || app.getPath('userData')
}

function knownHostsPath() {
  return path.join(dataDir(), 'wyl_ops_known_hosts')
}

function storeFilePath() {
  return path.join(dataDir(), 'wyl-ops-store.json')
}

let vaultInstance = null
function getVault() {
  if (!vaultInstance) {
    vaultInstance = createSecretVault(dataDir(), {
      safeStorage,
      useOsKeychain: isWin,
    })
  }
  return vaultInstance
}

function sendEvent(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wyl:event', payload)
  }
}

// Recursively strip any sensitive credential keys before writing local storage.
const FORBIDDEN_KEYS = new Set(['password', 'secret', 'passphrase', 'privateKey', 'privateKeyContent'])
function sanitizeForDisk(value) {
  if (Array.isArray(value)) return value.map(sanitizeForDisk)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue
      out[k] = sanitizeForDisk(v)
    }
    return out
  }
  return value
}

async function listLocalDirectory(dirPath) {
  const target = dirPath && typeof dirPath === 'string' ? dirPath : homedir()
  const resolved = path.resolve(target)
  const names = await readdir(resolved)
  if (names.length > 50_000) throw new Error('目录过大，请选择更具体的子目录')
  const entries = []
  for (let i = 0; i < names.length; i += 32) {
    await Promise.all(
      names.slice(i, i + 32).map(async name => {
        try {
          const info = await lstat(path.join(resolved, name))
          entries.push({
            name,
            type: info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'link',
            size: info.size,
            mode: (info.mode & 0o7777).toString(8).padStart(4, '0'),
            mtime: Math.floor(info.mtimeMs / 1000),
          })
        } catch {
          // Ignore entries removed or unreadable during enumeration
        }
      }),
    )
  }
  entries.sort((a, b) => (a.type === 'dir') === (b.type === 'dir') ? a.name.localeCompare(b.name, 'zh-CN') : a.type === 'dir' ? -1 : 1)
  return { path: resolved, entries, separator: path.sep }
}

function askHostTrust({ host, port, fingerprint, keyType }) {
  return new Promise(resolve => {
    const requestId = randomUUID()
    const timer = setTimeout(() => {
      if (pendingTrust.delete(requestId)) resolve(false)
    }, 85_000)
    pendingTrust.set(requestId, approved => {
      clearTimeout(timer)
      resolve(approved === true)
    })
    sendEvent({
      event: 'host-trust-request',
      requestId,
      host,
      port,
      fingerprint,
      keyType,
    })
  })
}

async function closeSessionById(id) {
  const entry = sessions.get(id)
  if (!entry) return
  sessions.delete(id)
  if (entry.tunnels) {
    for (const [, t] of entry.tunnels) {
      try { await t.close() } catch { /* ignore */ }
    }
    entry.tunnels.clear()
  }
  try { entry.shell?.close() } catch { /* ignore */ }
  try { entry.client?.close() } catch { /* ignore */ }
}

function closeLocalTerminals() {
  for (const [id, entry] of sessions) {
    if (entry.kind === 'local') void closeSessionById(id)
  }
}

async function closeAllSessions() {
  for (const [, controller] of activeDiagAborts) controller.abort()
  activeDiagAborts.clear()
  for (const [, controller] of activeTransfers) controller.abort('cancel')
  activeTransfers.clear()
  for (const [, vnc] of vncSessions) {
    try { vnc.close() } catch { /* ignore */ }
  }
  vncSessions.clear()
  await rdpProxy.closeAll().catch(() => {})
  await unmountAllAppSshfs().catch(() => {})
  for (const win of isolatedWindows) {
    if (!win.isDestroyed()) win.destroy()
  }
  isolatedWindows.clear()
  for (const [, resolve] of pendingTrust) resolve(false)
  pendingTrust.clear()
  const ids = [...sessions.keys()]
  await Promise.all(ids.map(id => closeSessionById(id)))
}

/**
 * Inspect remote listening address for a remote forward port to catch GatewayPorts policy mismatch (F09/K07).
 */
async function verifyRemoteBindScope(sshClient, remotePort) {
  try {
    const res = await sshClient.exec(
      `sh -c 'ss -lntH 2>/dev/null || netstat -lnt 2>/dev/null || true'`,
      8_000,
    )
    const lines = res.stdout.split('\n')
    const suffix = `:${remotePort}`
    const matched = []
    for (const line of lines) {
      const cols = line.trim().split(/\s+/)
      for (const col of cols) {
        if (col.endsWith(suffix) && (col.includes('.') || col.includes(':') || col.startsWith('*'))) {
          matched.push(col)
          break
        }
      }
    }
    const wildcard = matched.find(addr =>
      addr.startsWith('0.0.0.0:') || addr.startsWith('*:') || addr.startsWith('[::]:') || addr.startsWith(':::'),
    )
    if (wildcard) {
      return { ok: false, actualBind: wildcard }
    }
    const loopback = matched.find(addr =>
      addr.startsWith('127.0.0.1:') || addr.startsWith('[::1]:') || addr.startsWith('::1:'),
    )
    return { ok: true, actualBind: loopback || `127.0.0.1:${remotePort}` }
  } catch {
    return { ok: true, actualBind: `127.0.0.1:${remotePort}` }
  }
}

async function handleInvoke(method, params = {}) {
  switch (method) {
    case 'appInfo': {
      const openssh = await checkOpenSsh()
      return {
        platform: process.platform,
        osName: isMac ? 'macOS' : isWin ? 'Windows' : 'Linux',
        version: app.getVersion(),
        homeDir: homedir(),
        downloadsDir: app.getPath('downloads'),
        dataDir: dataDir(),
        openssh,
      }
    }

    case 'windowAction': {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      if (params.action === 'minimize') mainWindow.minimize()
      else if (params.action === 'maximize') {
        if (mainWindow.isMaximized()) mainWindow.unmaximize()
        else mainWindow.maximize()
      } else if (params.action === 'close') mainWindow.close()
      return null
    }

    case 'storeLoad': {
      const file = storeFilePath()
      if (!existsSync(file)) return null
      try {
        return JSON.parse(await readFile(file, 'utf8'))
      } catch {
        return null
      }
    }

    case 'storeSave': {
      const dir = dataDir()
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const file = storeFilePath()
      const tmp = `${file}.${randomUUID()}.tmp`
      const clean = sanitizeForDisk(params.state ?? {})
      await writeFile(tmp, JSON.stringify(clean, null, 2), { mode: 0o600 })
      await rename(tmp, file)
      return { saved: true }
    }

    case 'secretSave':
      return getVault().save(params.profileId, params.secret)

    case 'secretDelete':
      return getVault().remove(params.profileId)

    case 'secretClearAll':
      return getVault().clearAll()

    case 'secretStatus':
      return getVault().status()

    case 'knownHostsList':
      return listKnownHosts(knownHostsPath())

    case 'knownHostsRemove':
      return removeKnownHost(knownHostsPath(), params.id)

    case 'devices':
      return listLocalSerialDevices(params.protocol || 'serial')

    case 'pickDirectory': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: params.title || '选择本地目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (res.canceled || !res.filePaths.length) return null
      return { path: res.filePaths[0] }
    }

    case 'openLocalPath': {
      if (typeof params.path === 'string' && params.path.trim() && existsSync(params.path.trim())) {
        await shell.openPath(params.path.trim())
        return { opened: true }
      }
      return { opened: false }
    }

    case 'pickFile': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: params.title || '选择文件',
        properties: ['openFile'],
        filters: Array.isArray(params.filters) ? params.filters : undefined,
      })
      if (res.canceled || !res.filePaths.length) return null
      if (params.inspect) return inspectLocalFile(res.filePaths[0])
      const fp = res.filePaths[0]
      return { path: fp, name: path.basename(fp) }
    }

    case 'pickFiles': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: params.title || '选择多个文件',
        properties: ['openFile', 'multiSelections'],
        filters: Array.isArray(params.filters) ? params.filters : undefined,
      })
      if (res.canceled || !res.filePaths.length) return []
      const results = []
      for (const fp of res.filePaths) {
        results.push(params.inspect ? await inspectLocalFile(fp) : { path: fp, name: path.basename(fp) })
      }
      return results
    }

    case 'pickSavePath': {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: params.title || '保存文件',
        defaultPath: params.defaultPath || path.join(app.getPath('downloads'), params.defaultName || 'download.bin'),
      })
      if (res.canceled || !res.filePath) return null
      return { path: res.filePath, name: path.basename(res.filePath) }
    }

    case 'inspectLocalFile':
      return inspectLocalFile(params.path)

    case 'saveExportText': {
      const defaultPath = path.join(app.getPath('downloads'), params.defaultName || 'wyl-ops-export.txt')
      const res = await dialog.showSaveDialog(mainWindow, {
        title: params.title || '导出文件',
        defaultPath,
      })
      if (res.canceled || !res.filePath) return null
      await writeFile(res.filePath, String(params.content ?? ''), 'utf8')
      return { path: res.filePath }
    }

    case 'saveBinaryFile': {
      const safeName = path.basename(String(params.defaultName || 'remote-file.bin'))
      const defaultPath = path.join(app.getPath('downloads'), safeName)
      const res = await dialog.showSaveDialog(mainWindow, {
        title: params.title || '保存远程桌面文件',
        defaultPath,
      })
      if (res.canceled || !res.filePath) return null
      const buf = params.bytes instanceof Uint8Array
        ? Buffer.from(params.bytes.buffer, params.bytes.byteOffset, params.bytes.byteLength)
        : Buffer.from(String(params.base64 || ''), 'base64')
      await writeFile(res.filePath, buf)
      return { path: res.filePath, size: buf.length }
    }

    case 'localList':
      return listLocalDirectory(params.path)

    case 'localMkdir': {
      const target = path.resolve(params.path)
      await mkdir(target, { recursive: false })
      return { path: target }
    }

    case 'localRename': {
      const from = path.resolve(params.path)
      const to = path.resolve(params.to)
      await rename(from, to)
      return { path: to }
    }

    case 'localRemove': {
      const target = path.resolve(params.path)
      if (params.isDir) await rmdir(target)
      else await unlink(target)
      return { removed: true }
    }

    case 'localCopy': {
      const from = path.resolve(params.path)
      const to = path.resolve(params.to)
      if (from === to) throw new Error('源路径与目标路径相同')
      await copyFile(from, to, params.overwrite ? 0 : constants.COPYFILE_EXCL)
      return { path: to }
    }

    case 'localMove': {
      const from = path.resolve(params.path)
      const to = path.resolve(params.to)
      if (from === to) throw new Error('源路径与目标路径相同')
      if (!params.overwrite && existsSync(to)) throw new Error('目标位置已存在同名文件')
      try {
        await rename(from, to)
      } catch (err) {
        if (err?.code === 'EXDEV') {
          await copyFile(from, to, params.overwrite ? 0 : constants.COPYFILE_EXCL)
          await unlink(from)
        } else {
          throw err
        }
      }
      return { path: to }
    }

    case 'openLocalTerminal': {
      if (!isMac) throw new Error('本机终端仅支持 macOS 桌面端')
      const id = params.session
      if (typeof id !== 'string' || !/^local-[\da-f-]{36}$/.test(id) || sessions.has(id)) {
        throw new Error('本机终端会话标识无效或已使用')
      }
      const terminal = startMacTerminal(
        data => sendEvent({ event: 'data', session: id, data }),
        reason => {
          if (sessions.get(id)?.shell !== terminal) return
          sessions.delete(id)
          sendEvent({ event: 'exit', session: id, data: reason })
        },
        params.cols, params.rows,
      )
      sessions.set(id, { kind: 'local', shell: terminal })
      return { localUser: terminal.localUser, localShell: terminal.localShell }
    }

    case 'localMetrics': {
      const entry = sessions.get(params.session)
      if (entry?.kind !== 'local') throw new Error('本机终端未打开')
      // Share a measurement if a manual refresh coincides with a polling tick.
      entry.sampling ??= sampleMacMetrics().finally(() => { entry.sampling = null })
      return entry.sampling
    }

    case 'localTasks':
    case 'stopLocalProcess':
    case 'stopLocalService': {
      const entry = sessions.get(params.session)
      if (entry?.kind !== 'local') throw new Error('本机终端未打开')
      const getAppPids = () => {
        // A session may close while ps is running. Check again before signalling.
        if (sessions.get(params.session) !== entry) throw new Error('本机终端已关闭')
        const pids = new Set(app.getAppMetrics().map(m => m.pid))
        for (const session of sessions.values()) {
          if (session.kind === 'local') pids.add(session.shell.pid)
        }
        return pids
      }
      if (method === 'localTasks') return sampleMacTasks(getAppPids)
      if (method === 'stopLocalService') return stopMacTask('service', params.service, getAppPids)
      return stopMacTask('process', params.process, getAppPids)
    }

    case 'connect': {
      const protocol = params.protocol || 'ssh'
      const sessionId = randomUUID()
      const started = performance.now()
      if (protocol === 'telnet') {
        const client = await connectTelnet({
          host: params.host,
          port: Number(params.port) || 23,
          cols: Number(params.cols) || 80,
          rows: Number(params.rows) || 24,
          terminalType: params.terminalType || 'xterm-256color',
          enableNaws: params.enableNaws !== false,
        })
        const latencyMs = Math.max(1, Math.round(performance.now() - started))
        sessions.set(sessionId, {
          kind: 'telnet',
          client,
          host: params.host,
          port: Number(params.port) || 23,
          tunnels: new Map(),
        })
        return { session: sessionId, latencyMs, protocol: 'telnet', negotiated: client.negotiated() }
      }

      if (protocol === 'serial' || protocol === 'bluetooth') {
        const client = await connectSerial({
          path: params.host,
          baud: Number(params.baud) || 115200,
          dataBits: Number(params.dataBits) || 8,
          stopBits: Number(params.stopBits) || 1,
          parity: params.parity || 'none',
        })
        const latencyMs = Math.max(1, Math.round(performance.now() - started))
        sessions.set(sessionId, {
          kind: protocol,
          client,
          shell: null,
          host: params.host,
          port: 0,
          username: '',
          tunnels: new Map(),
        })
        return { session: sessionId, latencyMs, protocol }
      }

      if (protocol !== 'ssh') {
        throw new Error(`桌面端暂不支持直接连接协议：${protocol}`)
      }

      let resolvedSecret = typeof params.secret === 'string' ? params.secret : ''
      if (!resolvedSecret && params.useSavedSecret && params.profileId) {
        const stored = await getVault().get(params.profileId)
        if (stored !== null) resolvedSecret = stored
      }

      const client = await connectSsh(
        {
          host: params.host,
          port: Number(params.port) || 22,
          username: params.username,
          auth: params.auth || 'password',
          keyPath: params.keyPath || '',
          secret: resolvedSecret,
          jump: params.jump || '',
          connectTimeoutSec: params.connectTimeoutSec,
          heartbeatIntervalSec: params.heartbeatIntervalSec,
          heartbeatMaxMisses: params.heartbeatMaxMisses,
        },
        (fingerprint, keyType) => askHostTrust({
          host: params.host,
          port: Number(params.port) || 22,
          fingerprint,
          keyType,
        }),
        knownHostsPath(),
      )
      const latencyMs = Math.max(1, Math.round(performance.now() - started))
      sessions.set(sessionId, {
        kind: 'ssh',
        client,
        shell: null,
        host: params.host,
        port: Number(params.port) || 22,
        username: params.username,
        tunnels: new Map(),
      })
      return { session: sessionId, latencyMs, protocol: 'ssh' }
    }

    case 'close':
      await closeSessionById(params.session)
      return null

    case 'shell': {
      const entry = sessions.get(params.session)
      if (!entry) throw new Error('会话已关闭或不存在')
      if (entry.kind === 'local') throw new Error('本机终端已经打开')
      if (entry.kind === 'telnet') {
        entry.client.start(
          data => sendEvent({ event: 'data', session: params.session, data }),
          reason => sendEvent({ event: 'exit', session: params.session, data: reason || '' }),
          params.cols || 80,
          params.rows || 24,
        )
        return { negotiated: entry.client.negotiated() }
      }
      if (entry.kind === 'serial' || entry.kind === 'bluetooth') {
        entry.client.start(
          data => sendEvent({ event: 'data', session: params.session, data }),
          reason => sendEvent({ event: 'exit', session: params.session, data: reason || '' }),
        )
        return { started: true }
      }
      if (entry.shell) {
        try { entry.shell.close() } catch { /* ignore */ }
      }
      entry.shell = await entry.client.shell(
        data => sendEvent({ event: 'data', session: params.session, data }),
        reason => sendEvent({ event: 'exit', session: params.session, data: reason || '' }),
        params.cols || 80,
        params.rows || 24,
      )
      return { started: true }
    }

    case 'write': {
      const entry = sessions.get(params.session)
      if (!entry) throw new Error('会话已关闭')
      if (entry.kind === 'telnet' || entry.kind === 'serial' || entry.kind === 'bluetooth') entry.client.write(params.data)
      else entry.shell?.write(params.data)
      return null
    }

    case 'resize': {
      const entry = sessions.get(params.session)
      if (!entry) return null
      if (entry.kind === 'telnet' || entry.kind === 'serial' || entry.kind === 'bluetooth') entry.client.resize(params.cols, params.rows)
      else entry.shell?.resize(params.cols, params.rows)
      return null
    }

    case 'closeShell': {
      const entry = sessions.get(params.session)
      if (!entry) return null
      if (entry.kind === 'local') return closeSessionById(params.session)
      if (entry.kind === 'telnet') entry.client.close()
      else {
        entry.shell?.close()
        entry.shell = null
      }
      return null
    }

    case 'exec': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      const timeoutMs = Math.max(1000, Math.min(600_000, Number(params.timeoutMs) || 60_000))
      const started = performance.now()
      const res = await entry.client.exec(params.command, timeoutMs)
      return { ...res, durationMs: Math.round(performance.now() - started) }
    }

    case 'list': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      return entry.client.list(params.path || '.')
    }

    case 'mkdir': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      await entry.client.mkdir(params.path)
      return { ok: true }
    }

    case 'rename': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      await entry.client.rename(params.path, params.to)
      return { ok: true }
    }

    case 'remove': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      await entry.client.remove(params.path, params.isDir === true)
      return { ok: true }
    }

    case 'upload': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      const taskId = params.taskId || randomUUID()
      const controller = new AbortController()
      activeTransfers.set(taskId, controller)
      try {
        return await entry.client.upload(params.localPath, params.remotePath, {
          conflict: params.conflict || 'error',
          autoResume: params.autoResume === true,
          protocol: params.protocol === 'scp' ? 'scp' : 'sftp',
          verify: params.verify !== false,
          signal: controller.signal,
          onProgress(done, total) {
            sendEvent({ event: 'transfer-progress', taskId, session: params.session, done, total })
          },
        })
      } finally {
        activeTransfers.delete(taskId)
      }
    }

    case 'download': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      const taskId = params.taskId || randomUUID()
      const controller = new AbortController()
      activeTransfers.set(taskId, controller)
      try {
        return await entry.client.download(params.remotePath, params.localPath, {
          conflict: params.conflict || 'error',
          autoResume: params.autoResume === true,
          protocol: params.protocol === 'scp' ? 'scp' : 'sftp',
          verify: params.verify !== false,
          signal: controller.signal,
          onProgress(done, total) {
            sendEvent({ event: 'transfer-progress', taskId, session: params.session, done, total })
          },
        })
      } finally {
        activeTransfers.delete(taskId)
      }
    }

    case 'transferDirectory': {
      const taskId = params.taskId
      if (!taskId || typeof taskId !== 'string' || activeTransfers.has(taskId)) {
        throw new Error('无效或正在使用的文件夹传输任务编号')
      }
      const controller = new AbortController()
      activeTransfers.set(taskId, controller)
      try {
        return await runDirectoryTask(sessions, params, path.join(dataDir(), 'transfers'), controller.signal,
          progress => sendEvent({ event: 'transfer-progress', taskId, ...progress }))
      } finally {
        activeTransfers.delete(taskId)
      }
    }

    case 'transferPause': {
      const ctrl = activeTransfers.get(params.taskId)
      if (ctrl) ctrl.abort('pause')
      return { paused: !!ctrl }
    }

    case 'transferCancel': {
      const ctrl = activeTransfers.get(params.taskId)
      if (ctrl) ctrl.abort('cancel')
      return { cancelled: !!ctrl }
    }

    case 'transferRelay': {
      // R09: Remote-to-Remote transfer staged cleanly through a private local temporary file.
      const src = sessions.get(params.sourceSession)
      const dst = sessions.get(params.targetSession)
      if (!src || src.kind !== 'ssh' || !dst || dst.kind !== 'ssh') {
        throw new Error('源主机和目标主机均需保持已连接的 SSH 会话')
      }
      const taskId = params.taskId || randomUUID()
      const controller = new AbortController()
      activeTransfers.set(taskId, controller)
      const stageDir = path.join(dataDir(), 'relay-tmp')
      await mkdir(stageDir, { recursive: true, mode: 0o700 })
      const tempFile = path.join(stageDir, `relay-${randomUUID()}.bin`)
      try {
        const down = await src.client.download(params.sourceRemotePath, tempFile, {
          conflict: 'overwrite',
          verify: true,
          signal: controller.signal,
          onProgress(done, total) {
            sendEvent({ event: 'transfer-progress', taskId, done: Math.floor(done / 2), total })
          },
        })
        const up = await dst.client.upload(tempFile, params.targetRemotePath, {
          conflict: params.conflict || 'error',
          verify: true,
          signal: controller.signal,
          onProgress(done, total) {
            sendEvent({ event: 'transfer-progress', taskId, done: Math.floor(total / 2 + done / 2), total })
          },
        })
        return { path: up.path, bytes: up.bytes, sha256: up.sha256 || down.sha256 }
      } finally {
        activeTransfers.delete(taskId)
        await rm(tempFile, { force: true }).catch(() => {})
      }
    }

    case 'sftpReadDocument': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      const tempFile = path.join(tmpdir(), `wyl-doc-read-${randomUUID()}`)
      try {
        await entry.client.download(params.path, tempFile, { conflict: 'overwrite', verify: false })
        return await readLocalDocument(tempFile, { kind: params.kind || 'text', encoding: params.encoding || 'utf8' })
      } finally {
        await rm(tempFile, { force: true }).catch(() => {})
      }
    }

    case 'sftpSaveDocument': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('该操作仅适用于已连接的 SSH 会话')
      const checkFile = path.join(tmpdir(), `wyl-doc-save-${randomUUID()}`)
      try {
        if (params.revision) {
          await entry.client.download(params.path, checkFile, { conflict: 'overwrite', verify: false })
          const res = await saveLocalDocument(checkFile, {
            text: params.text,
            revision: params.revision,
            encoding: params.encoding || 'utf8',
          })
          await entry.client.upload(checkFile, params.path, { conflict: 'overwrite', verify: true })
          return res
        } else {
          const res = await saveLocalDocument(checkFile, {
            text: params.text,
            revision: '',
            encoding: params.encoding || 'utf8',
          })
          await entry.client.upload(checkFile, params.path, { conflict: 'error', verify: true })
          return res
        }
      } finally {
        await rm(checkFile, { force: true }).catch(() => {})
      }
    }

    case 'localReadDocument':
      return readLocalDocument(params.path, { kind: params.kind || 'text', encoding: params.encoding || 'utf8' })

    case 'pickAndReadTextFile': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: params.title || '选择文件',
        properties: ['openFile'],
        filters: Array.isArray(params.filters) ? params.filters : undefined,
      })
      if (res.canceled || !res.filePaths.length) return null
      const fp = res.filePaths[0]
      const info = await lstat(fp)
      if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('文件不存在或超过 16 MiB 限制')
      const content = await readFile(fp, 'utf8')
      return { path: fp, name: path.basename(fp), size: info.size, content }
    }

    case 'openIsolatedBrowser': {
      // R16: Isolated remote browser bound strictly to local loopback tunnel endpoint.
      let parsedUrl
      try {
        parsedUrl = new URL(String(params.url || ''))
      } catch {
        throw new Error('请输入有效的本地隧道 URL（如 http://127.0.0.1:18080/）')
      }
      if (!['http:', 'https:'].includes(parsedUrl.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(parsedUrl.hostname)) {
        throw new Error('SSH 远程浏览器仅允许访问本机回环隧道地址（127.0.0.1 / localhost）')
      }
      const partition = `wyl-isolated-${randomUUID()}` // ephemeral, non-persistent storage/cookies
      const win = new BrowserWindow({
        width: 1180,
        height: 780,
        title: `${params.title || 'SSH 远程浏览器'}（会话隔离 · ${parsedUrl.origin}）`,
        backgroundColor: '#0e131b',
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
        },
      })
      isolatedWindows.add(win)
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', (ev, nextUrl) => {
        try {
          const next = new URL(nextUrl)
          if (!['127.0.0.1', 'localhost', '[::1]'].includes(next.hostname)) ev.preventDefault()
        } catch {
          ev.preventDefault()
        }
      })
      win.on('closed', () => isolatedWindows.delete(win))
      await win.loadURL(parsedUrl.toString())
      return { opened: true, origin: parsedUrl.origin }
    }

    case 'diagTraceroute': {
      const opId = params.opId || randomUUID()
      const controller = new AbortController()
      activeDiagAborts.set(opId, controller)
      try {
        return await localTraceroute({
          host: params.host,
          maxHops: params.maxHops,
          probes: params.probes,
          signal: controller.signal,
        })
      } finally {
        activeDiagAborts.delete(opId)
      }
    }

    case 'diagHttp':
      return localHttpCheck(params)

    case 'diagTls':
      return localTlsCheck(params)

    case 'probeResearch':
      return probeResearchCapabilities()

    case 'tunnelStart': {
      const entry = sessions.get(params.session)
      if (!entry || entry.kind !== 'ssh') throw new Error('请先选择已连接的 SSH 会话')
      const { id, kind, port, host, targetPort } = params
      const p = Number(port)
      if (kind === 'local' || kind === 'dynamic') {
        const check = await checkLocalPortAvailable(p, '127.0.0.1')
        if (!check.available) {
          throw new Error(`本地监听端口 127.0.0.1:${p} 已被其他进程占用（${check.code}），转发未启动`)
        }
      }
      const handle = await entry.client.tunnel(
        { id, kind, port: p, host, targetPort: targetPort ? Number(targetPort) : undefined },
        reason => {
          entry.tunnels.delete(id)
          sendEvent({ event: 'tunnel-exit', session: params.session, id, reason: reason || '' })
        },
      )
      if (kind === 'remote') {
        const scope = await verifyRemoteBindScope(entry.client, p)
        if (!scope.ok) {
          try { await handle.close() } catch { /* ignore */ }
          throw new Error(`远端监听策略冲突：服务器实际绑定到 ${scope.actualBind}（非回环地址），已自动撤销转发，请检查服务端 GatewayPorts 策略`)
        }
        entry.tunnels.set(id, handle)
        return { id, status: 'running', actualBind: scope.actualBind }
      }
      entry.tunnels.set(id, handle)
      return { id, status: 'running', actualBind: `127.0.0.1:${p}` }
    }

    case 'tunnelStop': {
      const entry = sessions.get(params.session)
      const handle = entry?.tunnels.get(params.id)
      if (handle) {
        await handle.close()
        entry.tunnels.delete(params.id)
      }
      return { stopped: true }
    }

    case 'checkLocalPort':
      return checkLocalPortAvailable(Number(params.port), '127.0.0.1')

    case 'diagPing': {
      const opId = params.opId || randomUUID()
      const controller = new AbortController()
      activeDiagAborts.set(opId, controller)
      try {
        return await localPing({
          host: params.host,
          count: params.count,
          intervalSec: params.intervalSec,
          timeoutSec: params.timeoutSec,
          signal: controller.signal,
        })
      } finally {
        activeDiagAborts.delete(opId)
      }
    }

    case 'diagAbort': {
      const controller = activeDiagAborts.get(params.opId)
      if (controller) {
        controller.abort()
        activeDiagAborts.delete(params.opId)
      }
      return { aborted: true }
    }

    case 'diagTcp':
      return localTcpTest(params)

    case 'diagDns':
      return localDnsQuery(params)

    // R21 / R25 / R26: Built-in VNC (RFB 3.8) live canvas session
    case 'vncConnect': {
      const vncId = randomUUID()
      const client = await connectVnc({
        host: params.host,
        port: Number(params.port) || 5900,
        password: params.password || '',
        timeoutMs: Number(params.timeoutMs) || 12_000,
        onFrame: frame => sendEvent({ event: 'vnc-frame', id: vncId, frame }),
        onResize: size => sendEvent({ event: 'vnc-resize', id: vncId, size }),
        onClipboard: text => sendEvent({ event: 'vnc-clipboard', id: vncId, text }),
        onClose: reason => {
          vncSessions.delete(vncId)
          sendEvent({ event: 'vnc-close', id: vncId, reason: reason || '' })
        },
      })
      vncSessions.set(vncId, client)
      return { id: vncId, width: client.width, height: client.height, desktopName: client.desktopName }
    }

    case 'vncKey': {
      vncSessions.get(params.id)?.sendKey(params.keysym, Boolean(params.down))
      return null
    }

    case 'vncPointer': {
      vncSessions.get(params.id)?.sendPointer(params.x, params.y, params.buttonMask || 0)
      return null
    }

    case 'vncClipboard': {
      vncSessions.get(params.id)?.sendClipboard(params.text || '')
      return null
    }

    case 'vncRefresh': {
      vncSessions.get(params.id)?.requestRefresh()
      return null
    }

    case 'vncClose': {
      const v = vncSessions.get(params.id)
      if (v) {
        vncSessions.delete(params.id)
        v.close()
      }
      return { closed: true }
    }

    // R21 / R22 / R24 / R26: In-Tab IronRDP WASM Local Proxy, Certificate SHA-256 Probe & External Launcher
    case 'rdpLoadWasm':
      return loadIronRdpWasmBytes()

    case 'rdpProbeCert': {
      if (params.sshSessionId) {
        const fwd = await openEphemeralSshForward(params.sshSessionId, params.host, Number(params.port) || 3389)
        try {
          const info = await probeRdpCertificate({
            host: '127.0.0.1',
            port: fwd.localPort,
            timeoutMs: Number(params.timeoutMs) || 12_000,
          })
          return { ...info, host: String(params.host || '').trim(), port: Number(params.port) || 3389, viaSshGateway: true }
        } finally {
          await fwd.close()
        }
      }
      return probeRdpCertificate(params)
    }

    case 'rdpCreateProxySession': {
      let resolvedSecret = typeof params.secret === 'string' ? params.secret : ''
      if (!resolvedSecret && params.useSavedSecret && params.profileId) {
        const stored = await getVault().get(String(params.profileId))
        if (stored) resolvedSecret = stored
      }
      let effectiveHost = String(params.host || '').trim()
      let effectivePort = Number(params.port) || 3389
      let cleanupGateway = null
      if (params.sshSessionId) {
        const fwd = await openEphemeralSshForward(params.sshSessionId, effectiveHost, effectivePort)
        effectiveHost = '127.0.0.1'
        effectivePort = fwd.localPort
        cleanupGateway = () => { void fwd.close() }
      }
      try {
        const ticket = await rdpProxy.issueTicket({
          host: effectiveHost,
          port: effectivePort,
          trustedFingerprint: String(params.trustedFingerprint || ''),
          allowRsaRetry: params.allowRsaRetry === true,
          timeoutMs: Number(params.timeoutMs) || 15_000,
          onCleanup: cleanupGateway,
        })
        return {
          ...ticket,
          effectiveHost,
          effectivePort,
          resolvedSecret,
          viaSshGateway: Boolean(params.sshSessionId),
        }
      } catch (err) {
        if (cleanupGateway) cleanupGateway()
        throw err
      }
    }

    case 'rdpCloseProxySession': {
      if (params.sessionId) rdpProxy.closeSession(String(params.sessionId))
      return { closed: true }
    }

    case 'rdpLaunch':
      return launchRdpSession(params)

    // R27: macOS SSHFS Directory Mount Manager
    case 'sshfsValidateMount':
      return validateMountPoint(params.localPath)

    case 'sshfsMount':
      return mountSshfs({ ...params, knownHostsFile: knownHostsPath() })

    case 'sshfsList':
      return listSshfsMounts()

    case 'sshfsUnmount':
      return unmountSshfs(params.id, Boolean(params.force))

    default:
      throw new Error(`不支持的桌面桥接方法：${method}`)
  }
}

function isAppPage(url) {
  if (!url) return false
  const page = new URL(url)
  if (devUrl && page.origin === new URL(devUrl).origin && ['127.0.0.1', 'localhost', '[::1]'].includes(page.hostname)) return true
  page.search = ''
  page.hash = ''
  return page.href === appPage
}

function createWindow() {
  const width = Number(process.env.WYL_WIN_WIDTH) || 1480
  const height = Number(process.env.WYL_WIN_HEIGHT) || 920

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#0e131b',
    title: 'WYL Ops',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: isMac ? { x: 16, y: 19 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppPage(url)) event.preventDefault()
  })
  mainWindow.webContents.on('did-start-loading', closeLocalTerminals)
  mainWindow.webContents.on('render-process-gone', closeLocalTerminals)

  mainWindow.loadURL(devUrl && isAppPage(devUrl) ? devUrl : appPage)

  mainWindow.on('closed', () => {
    closeLocalTerminals()
    mainWindow = null
  })
}

ipcMain.handle('wyl:invoke', async (event, method, params) => {
  try {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || !isAppPage(event.senderFrame?.url)) {
      throw new Error('仅允许 WYL Ops 主窗口调用桌面功能')
    }
    return { ok: true, result: await handleInvoke(method, params) }
  } catch (error) {
    return { ok: false, error: error?.message || String(error) }
  }
})

ipcMain.on('wyl:host-trust-reply', (_event, { requestId, approved }) => {
  const resolve = pendingTrust.get(requestId)
  if (resolve) {
    pendingTrust.delete(requestId)
    resolve(approved === true)
  }
})

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  closeAllSessions().catch(() => {})
})

app.on('window-all-closed', () => {
  closeAllSessions().finally(() => {
    if (!isMac) app.quit()
  })
})
