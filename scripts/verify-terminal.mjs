// Run with Electron after vite build. The renderer and preload are real, all SSH traffic is simulated.
import { app, BrowserWindow, ipcMain } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const home = mkdtempSync(join(tmpdir(), 'wyl-terminal-ui-'))
app.setPath('userData', home)
const appDir = resolve(process.argv[2] || '.')
const profiles = ['edge', 'cache'].map((name, i) => ({
  id: name, name, host: '192.0.2.' + (10 + i), port: 22, groupId: 'grp-test',
  protocol: 'ssh', username: 'ops', auth: 'password', hasSavedSecret: true, tags: [],
}))
const writes = []
const holdCache = Promise.withResolvers()
const prompt = session => '\x1b[?2004h[ops@' + session + ' ~]$ '
const output = (wc, session, data) => wc.send('wyl:event', { event: 'data', session, data })

async function invoke(wc, method, params) {
  switch (method) {
    case 'appInfo': return { platform: process.platform, homeDir: home, openssh: { available: true } }
    case 'storeLoad': return { profiles, preferences: {
      showInspectorByDefault: false, terminalColorScheme: 'dracula', terminalCursorBlink: false,
    } }
    case 'connect': return { session: params.profileId }
    case 'shell':
      if (params.session === 'cache') await holdCache.promise
      // A fast server may already have sent the prompt before the IPC reply reaches React.
      output(wc, params.session, prompt(params.session))
      await delay(50)
      return { started: true }
    case 'write':
      writes.push(params)
      output(wc, params.session, params.data)
      return
    case 'exec': return { stdout: '', stderr: '', code: 1 }
  }
}

function dockerOutput() {
  const ports = [554, 1935, 3478, 8010, 8443, 10000].flatMap(port =>
    ['0.0.0.0', '[::]'].map(ip => `${ip}:${port}->${port}/tcp`)).join(', ')
  const table = [
    ['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'],
    ['a1b2c3d4e5f6', 'media:latest', '"python3 app.py"', '6 hours ago', 'Up 3 minutes (healthy)', ports, 'media-gateway'],
    ['cc0033dd4455', 'redis:alpine', '"redis-server"', '6 months ago', 'Up 3 minutes', '0.0.0.0:6379->6379/tcp', 'redis'],
    ['bca986abc001', 'mysql:8.4', '"mysqld"', '6 months ago', 'Up 3 minutes', '0.0.0.0:3306->3306/tcp', 'mysql'],
  ]
  const widths = table[0].map((_, i) => Math.max(...table.map(row => row[i].length)))
  const lines = table.map(row => row.map((v, i) => v.padEnd(widths[i])).join('   ').trimEnd())
  return ['ocker ps', '\x1b[?2004l\r' + lines[0], ...lines.slice(1), prompt('edge')].join('\r\n')
}

async function verify() {
  ipcMain.handle('wyl:invoke', async ({ sender }, method, params) =>
    ({ ok: true, result: await invoke(sender, method, params) }))
  const win = new BrowserWindow({
    width: 1460, height: 880, show: false,
    webPreferences: { preload: join(appDir, 'desktop/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  })
  const wc = win.webContents
  const js = code => wc.executeJavaScript(code)
  async function capture(name) {
    if (!process.env.WYL_TEST_SCREENSHOTS) return
    await delay(100)
    writeFileSync(join(process.env.WYL_TEST_SCREENSHOTS, name + '.png'), (await wc.capturePage()).toPNG())
  }
  async function waitFor(expression) {
    for (let i = 0; i < 120; i++) {
      if (await js(expression)) return
      await delay(25)
    }
    throw new Error('Timeout: ' + expression + '\n' + await js(`JSON.stringify({
      active: document.activeElement.className,
      title: document.querySelector('.tab-item.active .tab-item-title')?.textContent,
      terminal: document.querySelector('.xterm')?.className,
      cursor: document.querySelector('.xterm-cursor')?.className,
      cursorRow: document.querySelector('.xterm.focus .xterm-cursor')?.parentElement.textContent,
      rendered: document.querySelector('.xterm.focus .xterm-rows')?.textContent.slice(-500),
    })`))
  }
  async function click(selector, name) {
    const target = `[...document.querySelectorAll('${selector}')].find(el => el.getClientRects().length && el.textContent.includes('${name}'))`
    await waitFor(`Boolean(${target})`)
    // DOM click() alone would not move focus away from the terminal on reselection.
    await js(`{ const el = ${target}; el.focus(); el.click() }`)
  }
  const host = name => click('.tree-group .host-row', name)
  const tab = name => click('.tab-item', name)
  const focused = name => waitFor(`document.querySelector('.tab-item.active .tab-item-title')?.textContent === '${name}' &&
    document.activeElement.matches('.xterm-helper-textarea') &&
    document.activeElement.closest('[data-session-tab]').querySelector('.xterm-rows')?.textContent.includes('[ops@${name} ~]$') &&
    document.querySelectorAll('.xterm.focus .xterm-cursor').length === 1`)
  try {
    // A hidden BrowserWindow sets activeElement but suppresses focus events and the cursor.
    await win.loadFile(join(appDir, 'dist/index.html'))
    wc.debugger.attach()
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await host('edge')
    await focused('edge')
    await capture('terminal-login')
    await wc.insertText('d')
    await waitFor("document.querySelector('.xterm-rows').textContent.includes('[ops@edge ~]$ d')")
    assert.deepEqual(writes, [{ session: 'edge', data: 'd' }])
    output(wc, 'edge', dockerOutput())
    await waitFor("document.querySelector('.xterm-rows').textContent.includes('mysql')")
    const rows = await js("[...document.querySelectorAll('.xterm-rows > div')].map(row => row.textContent)")
    assert.match(rows[1], /CONTAINER ID.*NAMES/)
    assert.match(rows[2], /a1b2c3d4e5f6.*media-gateway/)
    assert(rows.some(line => line.includes('[::]:10000->10000/tcp')))
    await capture('terminal-docker')
    await host('edge')
    await focused('edge')
    await tab('edge')
    await focused('edge')

    await host('cache')
    await waitFor("document.querySelector('.tab-item.active .tab-item-title')?.textContent === 'cache'")
    const search = "document.querySelector('.sidebar-explorer input')"
    await js(search + '.focus()')
    holdCache.resolve()
    await waitFor("document.querySelectorAll('.term-toolbar [title=SFTP]:enabled').length === 2")
    await delay(100)
    assert.equal(await js('document.activeElement === ' + search), true, 'Late SSH connection stole the search field')
    await tab('edge')
    await focused('edge')
    await tab('cache')
    await focused('cache')
    await click('.term-toolbar button', '分屏')
    await waitFor("document.querySelector('.terminal-split-grid') !== null")
    await focused('cache')
    await tab('edge')
    await focused('edge')
    await tab('cache')
    await focused('cache')
    await wc.insertText('x')
    await waitFor("document.querySelector('.xterm.focus .xterm-rows').textContent.includes('[ops@cache ~]$ x')")
    assert.deepEqual(writes, [{ session: 'edge', data: 'd' }, { session: 'cache', data: 'x' }])
    await capture('terminal-split')
    await click('.term-toolbar button', '合屏')
    await waitFor("document.querySelector('.split-horizontal') !== null")
    await click('.term-toolbar button', '合屏')
    await waitFor("document.querySelector('.terminal-single-wrap') !== null")
    await click('.term-toolbar [aria-label=断开当前会话]', '')
    await click('.term-toolbar button', '重新连接')
    await waitFor("document.querySelectorAll('.term-toolbar [title=SFTP]:enabled').length === 2")
    await focused('cache')
    await waitFor("document.querySelector('.xterm.focus .xterm-cursor')?.parentElement.textContent.includes('[ops@cache ~]$')")
    win.setSize(960, 700)
    await waitFor("window.innerWidth === 960")
    await tab('edge')
    await focused('edge')
    output(wc, 'edge', '\x1b[2J\x1b[H' + prompt('edge') + 'd' + dockerOutput())
    await waitFor("[...document.querySelectorAll('.xterm.focus .xterm-rows > div')].some(row => row.textContent.includes('COMMAND') && row.textContent.includes('python3 app.py'))")
    await capture('terminal-narrow')
    win.setSize(375, 812)
    await waitFor("document.querySelector('.app-window.is-mobile') !== null")
    await click('.mobile-nav-btn', '连接')
    await click('.mobile-nav-btn', '终端')
    await waitFor("document.activeElement.matches('.xterm-helper-textarea')")
    await click('.term-toolbar [aria-label=打开终端键盘]', '')
    await waitFor("document.activeElement.matches('.xterm-helper-textarea')")
    await wc.insertText('m')
    await waitFor("document.querySelector('.xterm.focus .xterm-rows').textContent.includes('[ops@edge ~]$ m')")
    assert.deepEqual(writes.at(-1), { session: 'edge', data: 'm' })
    output(wc, 'edge', '\x1b[2J\x1b[H' + prompt('edge') + 'd' + dockerOutput())
    await waitFor("document.querySelector('.xterm.focus .xterm-rows').textContent.includes('mysql')")
    await capture('terminal-mobile')
    console.log('PASS early SSH prompt, first character, Docker rows, host/tab reselection, search focus, split routing, reconnect, narrow window and mobile input')
  } finally {
    win.destroy()
  }
}

app.whenReady().then(verify).catch(err => {
  console.error(err)
  process.exitCode = 1
}).finally(() => {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  app.exit(process.exitCode || 0)
})
