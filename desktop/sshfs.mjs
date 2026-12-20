import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// Track ONLY mounts created by this WYL Ops process (R27 safety invariant)
const appMounts = new Map() // id -> { id, host, port, username, remotePath, localPath, readOnly, mountedAt }

function findSshfsBinary() {
  for (const p of ['/usr/local/bin/sshfs', '/opt/homebrew/bin/sshfs', '/usr/bin/sshfs']) {
    if (existsSync(p)) return p
  }
  return ''
}

export function detectSshfsEnv() {
  const supportedPlatform = process.platform === 'darwin'
  const macFuseInstalled = supportedPlatform && (
    existsSync('/Library/Filesystems/macfuse.fs') || existsSync('/Library/Filesystems/osxfuse.fs')
  )
  const sshfsPath = findSshfsBinary()
  return {
    supportedPlatform,
    macFuseInstalled,
    sshfsPath,
    ready: supportedPlatform && macFuseInstalled && Boolean(sshfsPath),
  }
}

async function getCurrentOsMounts() {
  try {
    const { stdout } = await execFileAsync('mount', [], { timeout: 4000 })
    return String(stdout || '')
  } catch {
    return ''
  }
}

/**
 * R27 Pre-mount safety checks (UI-L18):
 * 1. Local mountpoint exists and is a directory
 * 2. Mountpoint is strictly EMPTY
 * 3. Mountpoint is owned by the current user
 * 4. Mountpoint is not already mounted
 */
export async function validateMountPoint(localPath) {
  const raw = String(localPath || '').trim()
  if (!raw || !path.isAbsolute(raw)) {
    return { ok: false, reason: '挂载点必须为本机绝对路径' }
  }
  const resolved = await realpath(raw).catch(() => null)
  if (!resolved) {
    return { ok: false, reason: `挂载点目录不存在：${raw}` }
  }
  const st = await stat(resolved).catch(() => null)
  if (!st || !st.isDirectory()) {
    return { ok: false, reason: `挂载点不是目录：${resolved}` }
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    return { ok: false, reason: `挂载点目录属主不是当前用户，已拒绝挂载以防权限越界：${resolved}` }
  }
  const entries = await readdir(resolved).catch(() => null)
  if (!entries) {
    return { ok: false, reason: `无法读取挂载点目录：${resolved}` }
  }
  if (entries.length > 0) {
    return { ok: false, reason: `挂载点目录非空（包含 ${entries.length} 项），请选择空目录以防覆盖遮挡原有文件` }
  }
  const osMounts = await getCurrentOsMounts()
  if (osMounts.includes(` on ${resolved} `)) {
    return { ok: false, reason: `该目录当前已被挂载：${resolved}` }
  }
  return { ok: true, resolvedPath: resolved }
}

export async function mountSshfs({
  id,
  host,
  port = 22,
  username,
  remotePath = '/',
  localPath,
  keyPath = '',
  readOnly = false,
  knownHostsFile,
}) {
  const env = detectSshfsEnv()
  if (!env.supportedPlatform) {
    throw new Error('SSHFS 目录挂载仅支持 macOS 平台（R27）')
  }
  if (!env.macFuseInstalled || !env.sshfsPath) {
    throw new Error('未检测到 macFUSE 内核扩展或 sshfs 命令，请先安装 macFUSE 与 sshfs 后再试')
  }
  const check = await validateMountPoint(localPath)
  if (!check.ok) {
    throw new Error(check.reason)
  }

  const cleanHost = String(host || '').trim()
  const cleanUser = String(username || '').trim()
  const cleanRemote = String(remotePath || '/').trim()
  if (!cleanHost || !cleanUser) throw new Error('缺少远端主机地址或用户名')

  const opts = [
    'reconnect',
    'ServerAliveInterval=15',
    'ServerAliveCountMax=3',
    'StrictHostKeyChecking=yes',
    `UserKnownHostsFile=${knownHostsFile}`,
    'BatchMode=yes',
    `volname=WYL-${cleanHost}`,
  ]
  if (readOnly) opts.push('ro')
  if (keyPath) opts.push(`IdentityFile=${keyPath}`)

  const args = [
    '-p', String(Number(port) || 22),
    `${cleanUser}@${cleanHost}:${cleanRemote}`,
    check.resolvedPath,
    '-o', opts.join(','),
  ]

  try {
    await execFileAsync(env.sshfsPath, args, { timeout: 20_000 })
  } catch (err) {
    throw new Error(`SSHFS 挂载失败：${err.stderr?.trim() || err.message}`)
  }

  const mountId = id || `sshfs-${Date.now()}`
  const record = {
    id: mountId,
    host: cleanHost,
    port: Number(port) || 22,
    username: cleanUser,
    remotePath: cleanRemote,
    localPath: check.resolvedPath,
    readOnly: Boolean(readOnly),
    mountedAt: new Date().toISOString(),
  }
  appMounts.set(mountId, record)
  return record
}

export async function listSshfsMounts() {
  const osMounts = await getCurrentOsMounts()
  const list = []
  for (const rec of appMounts.values()) {
    const alive = osMounts.includes(` on ${rec.localPath} `)
    list.push({ ...rec, status: alive ? 'mounted' : 'disconnected' })
  }
  return list
}

/**
 * R27 Safety Invariant: ONLY unmount mounts created and tracked by this WYL Ops instance.
 */
export async function unmountSshfs(id, force = false) {
  const rec = appMounts.get(id)
  if (!rec) {
    throw new Error('拒绝卸载：该挂载点不是由当前 WYL Ops 会话创建的受管挂载（R27 安全约束）')
  }
  try {
    if (force && process.platform === 'darwin') {
      await execFileAsync('diskutil', ['unmount', 'force', rec.localPath], { timeout: 10_000 })
    } else {
      await execFileAsync('umount', [rec.localPath], { timeout: 10_000 })
    }
  } catch (err) {
    if (!force && process.platform === 'darwin') {
      await execFileAsync('diskutil', ['unmount', 'force', rec.localPath], { timeout: 10_000 }).catch(() => {
        throw new Error(`卸载挂载点失败（${rec.localPath}）：${err.stderr?.trim() || err.message}`)
      })
    } else {
      throw new Error(`卸载挂载点失败（${rec.localPath}）：${err.stderr?.trim() || err.message}`)
    }
  }
  appMounts.delete(id)
  return { unmounted: true, id, localPath: rec.localPath }
}

export async function unmountAllAppSshfs() {
  const ids = [...appMounts.keys()]
  for (const id of ids) {
    await unmountSshfs(id, true).catch(() => {})
  }
}
