import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { createAskpass } from './askpass.mjs'
import { Sftp } from './sftp.mjs'

const windows = process.platform === 'win32'
const ssh = windows ? join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe') : '/usr/bin/ssh'
const scp = join(dirname(ssh), windows ? 'scp.exe' : 'scp')
const maxOutput = 4 * 1024 * 1024

function validHost(host) {
  return typeof host === 'string' && host.length <= 253 && !host.includes('%')
    && (isIP(host) || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(host))
}
function validPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

function validate({ host, port, username, auth, keyPath, secret, jump }) {
  if (!validHost(host)) {
    throw new Error('请输入主机名或 IP 地址')
  }
  if (!validPort(port)) throw new Error('无效的端口')
  if (typeof username !== 'string' || !/^[\w.][\w.@\\-]{0,127}$/.test(username)) throw new Error('无效的用户名')
  if (auth !== 'password' && auth !== 'key') throw new Error('无效的认证方式')
  if (typeof secret !== 'string' || /[\r\n\0]/.test(secret)) throw new Error('密码或口令不能包含换行符')
  if (auth === 'password' && !secret) throw new Error('请输入密码')
  if (auth === 'key' && (!keyPath || !isAbsolute(keyPath) || /[\r\n\0]/.test(keyPath))) throw new Error('请选择私钥文件')
  if (jump) {
    // ProxyJump internally constructs a command. Only permit literal hosts,
    // simple usernames, bracketed IPv6 and valid decimal ports.
    if (typeof jump !== 'string' || jump.split(',').length > 8) throw new Error('无效的跳板机配置')
    for (const hop of jump.split(',')) {
      const m = /^(?:[\w.][\w.-]{0,127}@)?(?:([\w.-]+)|\[([\da-fA-F:.]+)\])(?::(\d{1,5}))?$/.exec(hop)
      if (!m || !(m[1] ? validHost(m[1]) : isIP(m[2]) === 6) || (m[3] && !validPort(+m[3]))) {
        throw new Error('跳板机格式为 [user@]host[:port]，多级用逗号分隔')
      }
    }
  }
}

export function argsFor({ port, username, keyPath, auth, jump, connectTimeoutSec, heartbeatIntervalSec, heartbeatMaxMisses }, file) {
  const cto = Number.isFinite(Number(connectTimeoutSec)) ? Math.max(5, Math.min(120, Math.round(Number(connectTimeoutSec)))) : 15
  const alive = Number.isFinite(Number(heartbeatIntervalSec)) ? Math.max(10, Math.min(300, Math.round(Number(heartbeatIntervalSec)))) : 30
  const maxMiss = Number.isFinite(Number(heartbeatMaxMisses)) ? Math.max(1, Math.min(10, Math.round(Number(heartbeatMaxMisses)))) : 3
  // Never load ProxyCommand, Match exec, forwarding or aliases from local config.
  const args = [
    '-F', jump ? 'jump.conf' : 'none', '-o', 'Port=' + port, '-o', 'User=' + username,
    '-o', 'ConnectTimeout=' + cto, '-o', 'ServerAliveInterval=' + alive, '-o', 'ServerAliveCountMax=' + maxMiss,
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
    '-o', 'IdentityAgent=none', '-o', 'IdentitiesOnly=yes', '-o', 'NumberOfPasswordPrompts=1',
    '-o', 'UpdateHostKeys=no', '-o', 'CheckHostIP=no', '-o', 'GlobalKnownHostsFile=none',
    '-o', 'UserKnownHostsFile="' + file.replaceAll('\\', '/').replaceAll('%', '%%') + '"',
    '-o', 'PreferredAuthentications=' + (auth === 'password' ? 'password' : 'publickey'),
    '-o', 'LogLevel=ERROR',
  ]
  if (auth === 'key') args.push('-i', keyPath.replaceAll('%', '%%'))
  if (jump) args.push('-J', jump)
  return args
}

function failure(result) {
  if (result.error) return result.error
  const detail = result.stderr.trim().slice(-2048)
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(detail)) {
    return new Error('主机指纹校验失败，请通过可信渠道核实服务器身份。' + detail)
  }
  if (/Permission denied/i.test(detail)) return new Error('SSH 认证失败，请检查用户名、密码或私钥。' + detail)
  return new Error(detail || 'SSH 连接已断开')
}

function validPath(path) {
  if (typeof path !== 'string' || !path || path.includes('\0') || Buffer.byteLength(path) > 16_384) {
    throw new Error('无效的远程路径')
  }
  return path
}

export async function connect(profile, confirmHost, knownHosts = join(homedir(), '.ssh', 'wyl_ops_known_hosts')) {
  validate(profile)
  if (!existsSync(ssh)) throw new Error('未找到系统 OpenSSH 客户端，请先安装 OpenSSH Client')
  if (profile.auth === 'key' && !(await stat(profile.keyPath)).isFile()) throw new Error('无效的私钥文件')
  if (!isAbsolute(knownHosts) || /["\r\n\0]/.test(knownHosts)) throw new Error('无效的主机指纹文件路径')
  await mkdir(dirname(knownHosts), { recursive: true, mode: 0o700 })
  await (await open(knownHosts, 'a', 0o600)).close()
  const base = argsFor(profile, knownHosts)
  const { host, auth } = profile
  let secret = profile.secret
  const children = new Set()
  let closed = false
  // Win32-OpenSSH has no Unix ControlMaster support. There each operation
  // authenticates independently against the already pinned host key.
  const dir = await mkdtemp(join(windows ? tmpdir() : '/tmp', 'wyl-ssh-'))
  const control = !windows && join(dir, 'control')
  const tunnels = new Map()

  function close() {
    if (closed) return
    closed = true
    secret = ''
    for (const notify of tunnels.values()) notify('')
    tunnels.clear()
    for (const child of children) child.kill()
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  async function start(options, command, initial = false, forwarding = false, copyPaths = null) {
    if (closed) throw new Error('SSH 会话已关闭')
    const args = [...base, '-o', 'StrictHostKeyChecking=' + (initial ? 'ask' : 'yes')]
    args.push('-o', 'BatchMode=' + (control && !initial ? 'yes' : 'no'))
    if (!forwarding) args.push('-o', 'ClearAllForwardings=yes')
    if (control) {
      args.push('-o', 'ControlPath=' + control)
      if (initial) args.push('-M')
    }
    if (copyPaths) {
      // Require SFTP mode explicitly. Old scp implementations must refuse
      // this switch instead of falling back to remote shell interpolation.
      args.push('-s', '-q', '-S', ssh, '--', ...copyPaths)
    } else {
      args.push('-e', 'none', ...options, '--', host)
      if (command !== undefined) args.push(command)
    }
    const helper = initial || windows ? await createAskpass({ auth, secret, verify: confirmHost }) : null
    if (closed) {
      helper?.close()
      throw new Error('SSH 会话已关闭')
    }
    const env = { ...process.env, LC_ALL: 'C', TERM: 'xterm-256color', ...helper?.env }
    let child
    try {
      child = spawn(copyPaths ? scp : ssh, args, { windowsHide: true, env, stdio: 'pipe', cwd: dir })
    } catch (error) {
      helper?.close()
      throw error
    }
    children.add(child)
    let error
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', text => { stderr = (stderr + text).slice(-65536) })
    child.once('error', cause => { error = cause })
    child.stdin.on('error', () => child.kill())
    child.stdout.on('error', cause => { error = cause; child.kill() })
    const done = new Promise(resolve => child.once('close', code => {
      children.delete(child)
      helper?.close()
      resolve({ code, stderr, error: helper?.failure ?? error })
    }))
    return { child, done, helper }
  }

  async function login() {
    const { child, done, helper } = await start(control ? ['-N'] : ['-T'], control ? undefined : 'true', true)
    const timer = setTimeout(() => child.kill(), 100_000)
    let check
    try {
      if (control) {
        // The control socket becomes available only after authentication.
        await new Promise((resolve, reject) => {
          check = setInterval(() => { if (existsSync(control)) resolve() }, 40)
          done.then(result => { close(); reject(failure(result)) })
        })
        secret = ''
      } else {
        child.stdin.end()
        const result = await done
        if (result.code !== 0 || result.error) throw failure(result)
      }
    } finally {
      clearInterval(check)
      clearTimeout(timer)
      helper.close()
    }
  }

  async function exec(command, timeoutMs = 60_000) {
    if (typeof command !== 'string' || !command.trim() || command.includes('\0')) throw new Error('请输入有效的命令')
    const { child, done } = await start(['-T'], command)
    child.stdin.end()
    let stdout = ''
    let abort
    const timer = setTimeout(() => {
      abort = new Error('远程命令执行超时')
      child.kill()
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      if (stdout.length + chunk.length > maxOutput) {
        abort = new Error('命令输出过大，请缩小查询范围或使用终端')
        child.kill()
      } else stdout += chunk
    })
    const result = await done
    clearTimeout(timer)
    if (abort) throw abort
    if (result.code === 255 || result.code === null || result.error) throw failure(result)
    return { stdout, stderr: result.stderr, code: result.code }
  }

  async function files(operation) {
    const { child, done } = await start(['-T', '-s'], 'sftp')
    let expired = false
    // During a relay the other host may spend minutes scanning or verifying.
    // Only count time waiting for an outstanding SFTP reply.
    let timer
    const client = new Sftp(child, waiting => {
      if (waiting) timer = setTimeout(() => { expired = true; child.kill() }, 45_000)
      else clearTimeout(timer)
    })
    try {
      await client.init()
      return await operation(client)
    } catch (error) {
      if (expired) throw new Error('SFTP 操作超时')
      if (child.stdout.readableEnded) {
        const result = await done
        if (result.code || result.error) throw failure(result)
      }
      throw error
    } finally {
      clearTimeout(timer)
      child.kill()
    }
  }

  async function copy(local, remote, upload, signal, report) {
    if (!isAbsolute(local) || !remote.startsWith('/') || /[?*\\[\]{}\r\n]/.test(remote)) {
      throw new Error('SCP 仅支持无通配符的绝对路径，请选择 SFTP')
    }
    const location = (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + remote
    const paths = upload ? [local, location] : [location, local]
    const { child, done } = await start([], undefined, false, false, paths)
    child.stdin.end()
    const abort = () => child.kill()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    let pending
    const poll = setInterval(() => {
      if (!pending) pending = report().catch(abort).finally(() => { pending = null })
    }, 1000)
    const result = await done
    clearInterval(poll)
    signal?.removeEventListener('abort', abort)
    await pending
    if (result.code !== 0 || result.error) throw failure(result)
  }

  const endpoint = JSON.stringify([host, profile.port, profile.username, profile.jump || ''])
  const transferOptions = options => ({
    metadataDir: join(dirname(knownHosts), 'transfers'),
    endpoint,
    ...options,
    scp: options?.protocol === 'scp' ? copy : undefined,
  })

  async function tunnel({ id, kind, port, host: target, targetPort }, onExit) {
    const flag = { local: '-L', remote: '-R', dynamic: '-D' }[kind]
    if (typeof flag !== 'string' || !validPort(port) || tunnels.has(id)) throw new Error('无效或重复的隧道')
    let spec = '127.0.0.1:' + port
    if (kind !== 'dynamic') {
      if (!validHost(target) || !validPort(targetPort)) throw new Error('无效的隧道目标')
      spec += ':' + (isIP(target) === 6 ? '[' + target + ']' : target) + ':' + targetPort
    }
    const rule = ['-o', 'ExitOnForwardFailure=yes', flag, spec]
    const fail = result => new Error('隧道未能建立，请检查端口占用和转发权限。' + failure(result).message)
    if (control) {
      const request = async op => {
        const { child, done } = await start(['-O', op, ...rule], undefined, false, true)
        child.stdin.end()
        const result = await done
        if (result.code !== 0 || result.error) throw fail(result)
      }
      await request('forward')
      tunnels.set(id, onExit)
      return { async close() {
        if (!tunnels.has(id)) return
        await request('cancel')
        if (tunnels.delete(id)) onExit('')
      } }
    }
    // A short startup marker avoids guessing when ssh has actually bound.
    const { child, done } = await start(['-T', ...rule], 'echo WYL_TUNNEL_READY; exec cat >/dev/null', false, true)
    const timer = setTimeout(() => child.kill(), 30_000)
    let stopped = false
    await new Promise((resolve, reject) => {
      let data = ''
      child.stdout.on('data', chunk => {
        data = (data + chunk).slice(-4096)
        if (data.includes('WYL_TUNNEL_READY')) resolve()
      })
      done.then(result => {
        if (tunnels.delete(id)) onExit(stopped ? '' : failure(result).message)
        else reject(fail(result))
      })
    }).finally(() => clearTimeout(timer))
    tunnels.set(id, onExit)
    return { close() { stopped = true; child.kill() } }
  }

  try {
    // Only the outer process is permitted to prompt. Intermediate hops
    // use system known_hosts and agent/default keys without target secrets.
    if (profile.jump) await writeFile(join(dir, 'jump.conf'),
      'BatchMode yes\nStrictHostKeyChecking yes\nForwardAgent no\nServerAliveInterval 100\nConnectTimeout 10\n',
      { mode: 0o600, flag: 'wx' })
    await login()
  } catch (error) { close(); throw error }
  return {
    exec,
    endpoint,
    close,
    tunnel,
    files,
    shell: (onData, onExit, cols, rows) => shell(start, exec, onData, onExit, cols, rows),
    list: path => files(s => s.list(validPath(path))),
    upload: (local, remote, options) => files(s => s.upload(local, validPath(remote), transferOptions(options))),
    download: (remote, local, options) => files(s => s.download(validPath(remote), local, transferOptions(options))),
    mkdir: path => files(async s => { await s.mkdir(validPath(path)) }),
    rename: (path, to) => files(async s => { await s.rename(validPath(path), validPath(to)) }),
    remove: (path, dir) => files(async s => { await s.remove(validPath(path), dir === true) }),
  }
}

function size(value, fallback) {
  return Number.isInteger(value) && value > 0 && value < 10000 ? value : fallback
}

async function shell(start, exec, onData, onExit, cols, rows) {
  // A forced remote PTY lets SSH carry terminal bytes even with local pipes.
  // Because local stdin/stdout are pipes (no local TTY), OpenSSH sends raw/empty
  // termios modes (-opost -onlcr -isig -echo -icrnl), which causes staircase output
  // and broken Ctrl+C/Backspace unless we restore cooked TTY modes before exec.
  // Only validated numbers enter these scripts. Resize via a separate channel
  // to avoid inserting a shell command into a running program (e.g. vim).
  const init = 'sh -c \'stty sane erase "^?" cols ' + size(cols, 80) + ' rows ' + size(rows, 24)
    + ' 2>/dev/null; stty opost onlcr icrnl isig icanon iexten echo echoe echok 2>/dev/null || true;'
    + ' stty iutf8 2>/dev/null || true; printf "\\033]wyl-pid=%s\\007" "$$"; exec "$SHELL" -l\''
  const { child, done } = await start(['-tt'], init)
  let pid
  let pending = ''
  let stopped = false
  let timer
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', data => {
    if (pid) return onData(data)
    pending += data
    const marker = /\x1b\]wyl-pid=(\d{1,10})\x07/.exec(pending)
    if (marker) {
      pid = marker[1]
      onData(pending.replace(marker[0], ''))
      pending = ''
    } else if (!pending.includes('\x1b') || pending.length > 8192) {
      onData(pending)
      pending = ''
    }
  })
  done.then(result => {
    clearTimeout(timer)
    if (pending) onData(pending)
    onExit(stopped || result.code === 0 ? '' : failure(result).message)
  })
  return {
    write(data) {
      if (!stopped && child.stdin.writable && typeof data === 'string') child.stdin.write(data)
    },
    resize(width, height) {
      clearTimeout(timer)
      if (!pid || stopped || !size(width) || !size(height)) return
      timer = setTimeout(() => {
        exec('stty -F /proc/' + pid + '/fd/0 cols ' + width + ' rows ' + height, 10_000).catch(() => {})
      }, 250)
    },
    close() {
      stopped = true
      clearTimeout(timer)
      child.kill()
    },
  }
}
