import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startMacTerminal } from '../desktop/mac-terminal.mjs'

const macOnly = { skip: process.platform !== 'darwin', timeout: 12_000 }

async function startIsolatedTerminal(t, cols, rows) {
  const home = await realpath(await mkdtemp(join(os.tmpdir(), 'wyl-terminal-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  t.mock.method(os, 'userInfo', () => ({ username: 'wyl-test', homedir: home, shell: '/bin/zsh' }))
  await writeFile(join(home, '.zshrc'), `
    HISTFILE=/dev/null
    SAVEHIST=0
    PROMPT='WYL_READY> '
    [[ -t 0 && -t 1 && -t 2 && -o login && -o interactive ]] && print PTY_OK
    print -r -- "$HOME|$PWD|$USER|$SHELL|$TERM|$LANG"
    [[ -z "$WYL_SSH_TOKEN$WYL_DEV_URL$ELECTRON_RUN_AS_NODE$NODE_OPTIONS$SSH_ASKPASS" ]] && print ENV_OK
    /bin/stty size
  `)

  const exited = Promise.withResolvers()
  const reasons = []
  let output = ''
  let term
  const savedEnv = process.env
  try {
    // No real launch environment, user shell config, or history should enter this test.
    process.env = {
      HOME: '/', SHELL: '/bin/false', LANG: 'C', WYL_SSH_TOKEN: 'mock',
      WYL_DEV_URL: 'mock', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: 'mock', SSH_ASKPASS: 'mock',
    }
    term = startMacTerminal(data => { output += data }, reason => {
      reasons.push(reason)
      exited.resolve(reason)
    }, cols, rows)
  } finally {
    process.env = savedEnv
  }
  t.after(() => term.close())

  async function readUntil(marker) {
    const deadline = Date.now() + 3000
    while (!output.includes(marker) && !reasons.length && Date.now() < deadline) await delay(15)
    assert.ok(output.includes(marker), `Missing ${marker} in ${JSON.stringify(output)} (${reasons})`)
    const result = output
    output = ''
    return result
  }
  return { term, home, readUntil, exited: exited.promise, reasons }
}

test('macOS local login PTY uses account home, isolated environment, UTF-8 and real window sizes', macOnly, async t => {
  const { term, home, readUntil, exited, reasons } = await startIsolatedTerminal(t, 101, 32)
  const startup = await readUntil('WYL_READY> ')
  assert.match(startup, /PTY_OK\r\n/)
  assert.ok(startup.includes(`${home}|${home}|wyl-test|/bin/zsh|xterm-256color|en_US.UTF-8`))
  assert.match(startup, /ENV_OK\r\n32 101\r\n/)

  term.resize(134, 42)
  term.resize(0, -2)
  term.resize(123.5, Infinity)
  term.write('print -r -- "你好，终端"; /bin/stty size\r')
  await readUntil('\r\n你好，终端\r\n42 134\r\n')
  term.write('exit 7\r')
  assert.match(await exited, /本机终端.*退出码 7/)
  term.close()
  term.write('exit\r')
  term.resize(80, 24)
  assert.equal(reasons.length, 1)
})

test('macOS local PTY handles Ctrl+C and idempotent manual closure', macOnly, async t => {
  const { term, readUntil, exited, reasons } = await startIsolatedTerminal(t, -1, 90_000)
  assert.match(await readUntil('WYL_READY> '), /24 80\r\n/)
  term.write('print RUNNING; /bin/sleep 15\r')
  await readUntil('\r\nRUNNING\r\n')
  term.write('\x03')
  await readUntil('WYL_READY> ')
  term.close()
  term.close()
  term.write('exit\r')
  term.resize(100, 50)
  assert.equal(await exited, '已关闭本机终端')
  assert.equal(reasons.length, 1)
})
