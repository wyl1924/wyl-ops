// Run with Electron after npm run build. Use a disposable account home and store.
import { app } from 'electron'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

if (process.platform !== 'darwin') throw new Error('Run this test on macOS')
const home = await realpath(await mkdtemp(join(os.tmpdir(), 'wyl-local-ui-')))
const store = join(home, 'wyl-ops-store.json')
const account = os.userInfo()
os.userInfo = () => ({ ...account, username: 'test', homedir: home, shell: '/bin/zsh' })
app.setPath('userData', home)
process.env.WYL_DATA_DIR = home
delete process.env.WYL_DEV_URL
await writeFile(join(home, '.zshrc'), "HISTFILE=/dev/null\nSAVEHIST=0\nPROMPT='WYL_TEST> '\n")
await writeFile(store, JSON.stringify({ preferences: { saveSessionHistory: true, monitorIntervalSec: 3 } }))

async function verifyLocalTerminal() {
  let win
  let status = 1
  try {
    const created = new Promise(resolve => app.once('browser-window-created', (_, window) => resolve(window)))
    const entry = process.argv[2]
      ? pathToFileURL(join(process.argv[2], 'desktop', 'main.mjs'))
      : new URL('../desktop/main.mjs', import.meta.url)
    await import(entry.href)
    win = await created
    const wc = win.webContents
    // Keep resize and sampling events running when the test window is occluded.
    wc.setBackgroundThrottling(false)
    const js = code => wc.executeJavaScript(code)
    async function waitFor(expr) {
      for (let i = 0; i < 120; i++) {
        if (await js(expr)) return
        await delay(60)
      }
      throw new Error('UI timeout: ' + expr + '\n' + await js('document.body.innerText.slice(0, 900)'))
    }
    async function click(selector) {
      await waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`)
      await js(`document.querySelector(${JSON.stringify(selector)}).click()`)
    }
    async function enter(command) {
      await waitFor("document.activeElement.matches('.xterm-helper-textarea')")
      wc.insertText(command)
      await delay(100)
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
    }
    async function capture(name) {
      if (!process.env.WYL_TEST_SCREENSHOTS) return
      await delay(250)
      const img = await wc.capturePage()
      await writeFile(join(process.env.WYL_TEST_SCREENSHOTS, name + '.png'), img.toPNG())
    }

    await waitFor("document.querySelector('.sidebar-explorer .host-row')?.innerText.includes('本机终端')")
    assert.equal(await js("document.querySelectorAll('[data-session-tab]').length"), 0)
    await js(`window.output = ''; window.WylDesktop.onEvent(e => {
      if (e.event === 'data') { window.output += e.data; window.ptyId = e.session }
    }); true`)
    await capture('home')
    await click('.sidebar-explorer .host-row')
    await waitFor("window.output.includes('WYL_TEST> ')")
    await enter('printf "本机=%s " "$(uname -s)" && tty')
    await waitFor("window.output.includes('本机=Darwin /dev/ttys')")
    await waitFor("document.querySelector('.compact-inspector')?.innerText.includes('macOS ')")
    assert.match(await js("document.querySelectorAll('.spark-section:not([aria-label]) b')[1].innerText"), /\d+%/)
    assert.match(await js("document.querySelector('.spark-section b').innerText"), /\d+%/)
    assert.equal(await js("document.querySelector('.term-toolbar').innerText.includes('SFTP')"), false)
    assert.equal(await js("(async () => (await WylDesktop.invoke('exec', {session: window.ptyId, command: 'true'})).ok)()"), false)
    assert.equal((await readFile(store, 'utf8')).includes('printf'), false)
    const temperature = await js("document.querySelector('.compact-inspector [aria-label=设备温度]').innerText")
    assert.match(temperature, /°C|不可用/)
    assert.doesNotMatch(temperature, /无法运行本机温度采集工具/)
    console.log('Hardware temperature:', temperature.replaceAll('\n', ' '))
    await capture('terminal')
    await click('.sidebar-explorer .host-row')
    assert.equal(await js("document.querySelectorAll('[data-session-tab]').length"), 1)
    await click('.term-toolbar .term-action-link')
    await waitFor("document.querySelector('[aria-label=监控设备]')?.value === 'local-mac'")
    assert.equal(await js("document.querySelector('.work-scroll').innerText.includes('/proc')"), false)
    const stamp = "document.querySelector('.work-scroll .page-hint').innerText"
    const start = await js(stamp)
    await waitFor(stamp + ' !== ' + JSON.stringify(start))
    assert.match(await js("document.querySelector('.work-scroll [aria-label=设备温度]').innerText"), /°C|不可用/)
    await capture('monitor')
    const openTasks = () => js("[...document.querySelectorAll('.monitor-tabs button')].find(b => b.innerText === '进程与服务').click()")
    await openTasks()
    await waitFor("document.querySelectorAll('.task-process').length > 1")
    await click('.task-switch button:last-child')
    await waitFor("document.querySelector('.task-service') !== null")
    await click('.task-switch button:first-child')
    await click('.task-table th:nth-child(6) button')
    await waitFor("document.querySelector('.task-table [aria-sort=descending]')?.innerText.includes('常驻内存')")
    const updates = "document.querySelector('.task-meta').innerText"
    await waitFor(updates + ' !== ' + JSON.stringify(await js(updates)))
    await js("[...document.querySelectorAll('.work-scroll button')].find(b => b.innerText.trim() === '暂停').click()")
    await waitFor("document.querySelector('.work-scroll').innerText.includes('已暂停')")
    const paused = await js(stamp)
    const pausedTasks = await js(updates)
    await delay(3500)
    assert.equal(await js(stamp), paused)
    assert.equal(await js(updates), pausedTasks)
    // Only ever confirm a stop for this test's own disposable child.
    const child = spawn('/bin/sleep', ['60'])
    await once(child, 'spawn')
    try {
      await js("[...document.querySelectorAll('.work-scroll button')].find(b => b.innerText.trim() === '手动刷新').click()")
      await waitFor(stamp + ' !== ' + JSON.stringify(paused))
      await waitFor(updates + ' !== ' + JSON.stringify(pausedTasks))
      await js("document.querySelector('.task-search input').focus()")
      wc.insertText(String(child.pid))
      const stop = `[aria-label="结束进程 sleep ${child.pid}"]`
      await click(stop)
      await waitFor(`document.querySelector('.task-dialog')?.innerText.includes("PID ${child.pid}")`)
      await click('.task-dialog .modal-footer button:first-child')
      await waitFor("!document.querySelector('.task-dialog')")
      assert.equal(child.signalCode, null)
      await click(stop)
      await click('.task-dialog .btn-danger')
      await waitFor("document.querySelector('.task-panel .notice.green')?.innerText.includes('SIGTERM')")
      await waitFor(`!document.querySelector('${stop}')`)
      assert.equal(child.signalCode, 'SIGTERM')
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill()
    }
    await click('.sidebar-explorer .host-row')
    await enter('exit')
    await waitFor("document.querySelector('.term-toolbar').innerText.includes('重新打开')")
    assert.equal(await js("(async () => (await WylDesktop.invoke('localMetrics', {session: window.ptyId})).ok)()"), false)
    assert.equal(await js("(async () => (await WylDesktop.invoke('localTasks', {session: window.ptyId})).ok)()"), false)
    await js("window.output = ''")
    await click('.term-toolbar .btn-primary')
    await waitFor("window.output.includes('WYL_TEST> ')")
    win.setSize(960, 700)
    await waitFor("document.querySelector('[aria-label=展开设备看板]') !== null")
    await capture('narrow')
    await click('[aria-label="关闭标签 本机终端"]')
    await waitFor("document.querySelectorAll('[data-session-tab]').length === 0")
    assert.equal(await js("(async () => (await WylDesktop.invoke('localMetrics', {session: window.ptyId})).ok)()"), false)
    await js("window.output = ''")
    await click('.work-scroll .page-head .btn-primary')
    await waitFor("window.output.includes('WYL_TEST> ') && document.querySelector('.work-scroll .page-hint')?.innerText.includes('macOS ')")
    await click('.sidebar-explorer .host-row')
    await click('[aria-label="断开当前会话"]')
    await waitFor("document.querySelector('.term-toolbar').innerText.includes('重新打开')")
    await click('[aria-label="关闭标签 本机终端"]')
    await click('[aria-label="关闭标签 设备监控"]')
    await js("[...document.querySelectorAll('.work-scroll button')].find(b => b.innerText.includes('启用离线演示模式')).click()")
    await waitFor("document.querySelector('.demo-pill') !== null")
    assert.equal(await js("document.querySelector('.sidebar-explorer').innerText.includes('本机终端')"), false)
    await click('.rail-btn[aria-label=监控]')
    await waitFor("document.querySelector('.work-scroll [aria-label=设备温度]')?.innerText.includes('52.5 °C')")
    await openTasks()
    await waitFor("document.querySelector('.task-process .btn-danger')?.disabled")
    await click('.task-switch button:last-child')
    await waitFor("document.querySelector('.task-service .btn-danger')?.disabled")
    await capture('demo-services')
    await js("const select = document.querySelector('[aria-label=监控设备]'); select.value = 'demo-tab-api01'; select.dispatchEvent(new Event('change', { bubbles: true }))")
    await waitFor("document.querySelector('.work-scroll [aria-label=设备温度]')?.innerText.includes('不可用')")
    console.log('PASS local Mac UI: PTY, SSH isolation, sampling, task lists, cancel/confirm SIGTERM, pause, refresh, reopen and demo isolation')
    status = 0
  } catch (err) {
    console.error(err)
  } finally {
    win?.destroy()
    await delay(200)
    await rm(home, { recursive: true, force: true })
    app.exit(status)
  }
}

void verifyLocalTerminal()
