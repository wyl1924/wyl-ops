import { createRequire } from 'node:module'
import os from 'node:os'
import { isAbsolute } from 'node:path'

const require = createRequire(import.meta.url)

function validSize(n) {
  return Number.isInteger(n) && n > 0 && n < 10_000
}

export function startMacTerminal(onData, onExit, cols, rows) {
  if (process.platform !== 'darwin') throw new Error('本机终端仅支持 macOS 桌面端')
  const { username, homedir, shell } = os.userInfo()
  if (!shell || !isAbsolute(shell) || !isAbsolute(homedir)) throw new Error('无法确定当前账户的登录 Shell 或主目录')

  // Start with a login environment. Do not pass Electron, askpass, or WYL credentials.
  const env = {
    HOME: homedir,
    USER: username,
    LOGNAME: username,
    SHELL: shell,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: /\.utf-?8$/i.test(process.env.LANG) ? process.env.LANG : 'en_US.UTF-8',
    COLORTERM: 'truecolor',
    TERM_PROGRAM: 'WYL Ops',
  }
  for (const key of ['TMPDIR', 'SSH_AUTH_SOCK']) {
    if (process.env[key]) env[key] = process.env[key]
  }

  const pty = require('node-pty').spawn(shell, ['-l'], {
    name: 'xterm-256color',
    cols: validSize(cols) ? cols : 80,
    rows: validSize(rows) ? rows : 24,
    cwd: homedir,
    encoding: 'utf8',
    env,
  })

  let closing = false
  let exited = false
  let killTimer
  const output = pty.onData(data => {
    if (!closing && !exited) onData(data)
  })
  pty.onExit(({ exitCode, signal }) => {
    if (exited) return
    exited = true
    clearTimeout(killTimer)
    output.dispose()
    if (closing) onExit('已关闭本机终端')
    else if (signal) onExit(`本机终端被信号 ${signal} 终止`)
    else onExit(exitCode === 0 ? '本机终端已退出' : `本机终端已退出（退出码 ${exitCode}）`)
  })

  return {
    pid: pty.pid,
    localUser: username,
    localShell: shell,
    write(data) {
      if (!closing && !exited && typeof data === 'string') pty.write(data)
    },
    resize(width, height) {
      if (closing || exited || !validSize(width) || !validSize(height)) return
      pty.resize(width, height)
    },
    close() {
      if (closing || exited) return
      closing = true
      pty.kill('SIGHUP')
      // An interactive program may trap SIGHUP and otherwise leave the PTY alive.
      killTimer = setTimeout(() => pty.kill('SIGKILL'), 1500)
      killTimer.unref()
    },
  }
}
