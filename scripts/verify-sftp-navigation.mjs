// Run with Electron after vite build. Load the real App and preload, with no SSH or disk backend.
import { app, BrowserWindow, ipcMain } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const appDir = resolve(process.argv[2] || '.')
const home = mkdtempSync(join(tmpdir(), 'wyl-sftp-ui-'))
app.setPath('userData', home)
const profile = {
  id: 'fixture', name: 'fixture', groupId: 'grp-test', host: 'server.invalid', port: 22,
  protocol: 'ssh', username: 'root', auth: 'password', hasSavedSecret: true, tags: [],
}
const requests = []
let releaseSlow
let releaseUpload
let uploadPath
const second = { ...profile, id: 'second', name: 'second', host: 'second.invalid' }

async function invoke(method, params) {
  switch (method) {
    case 'appInfo': return { platform: process.platform, homeDir: home, openssh: { available: true } }
    case 'storeLoad': return { profiles: [profile, second] }
    case 'connect': return { session: 'ssh-' + params.profileId }
    case 'exec': return { stdout: '', stderr: 'No monitoring in fixture', code: 1 }
    case 'localList': return { path: home, entries: [] }
    case 'pickFile': return { path: join(home, 'example.txt'), name: 'example.txt', size: 1 }
    case 'upload':
      uploadPath = params.remotePath
      await new Promise(resolve => { releaseUpload = resolve })
      return { path: uploadPath, bytes: 1 }
    case 'list': {
      requests.push(params.path)
      const login = params.session === 'ssh-second' ? '/home/second' : '/root'
      const path = params.path === '.' ? login : params.path
      if (path === '/slow') await new Promise(resolve => { releaseSlow = resolve })
      return {
        path,
        entries: [
          { name: 'logs', type: 'dir', mode: '0755', size: 0, mtime: 0 },
          { name: path.replaceAll('/', '_') + '.txt', type: 'file', mode: '0644', size: 1, mtime: 0 },
        ],
      }
    }
    default: return null
  }
}

// These helpers run in the renderer. Use the native value setter to simulate editing a controlled input.
function installHelpers() {
  const pane = () => [...document.querySelectorAll('.sftp-pane')].find(el => el.querySelector('b')?.textContent.includes('远端目录'))
  const input = () => pane()?.querySelector('input')
  window.sftpButton = () => [...document.querySelectorAll('.term-toolbar .term-action-link:enabled')]
    .find(button => button.getClientRects().length && button.textContent.includes('SFTP'))
  window.listed = () => [input()?.value, pane()?.querySelector('.sftp-entry[draggable=true] span')?.textContent]
  window.typePath = (path, action) => {
    const field = input()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, path)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    if (action === 'enter') field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    if (action === 'go') field.nextElementSibling.click()
  }
  window.enterDirectory = () => pane().querySelector('.sftp-entry[draggable=false]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  window.goUp = () => pane().querySelector('[title=上级目录]').click()
  window.activateTab = title => [...document.querySelectorAll('.tab-item-title')].find(el => el.textContent === title).click()
}

async function verify() {
  ipcMain.handle('wyl:invoke', async (_, method, params) => ({ ok: true, result: await invoke(method, params) }))
  const win = new BrowserWindow({
    width: 1440, height: 960, show: false,
    webPreferences: { preload: join(appDir, 'desktop/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  })
  const js = code => win.webContents.executeJavaScript(code)
  async function waitFor(expression) {
    for (let n = 0; n < 120; n++) {
      if (await js(expression)) return
      await delay(25)
    }
    throw new Error('UI timeout: ' + expression + ' | ' + await js('document.body.innerText.slice(0, 700)'))
  }
  async function checkPath(path) {
    const expected = [path, path.replaceAll('/', '_') + '.txt']
    await waitFor(`JSON.stringify(listed()) === '${JSON.stringify(expected)}'`)
    // Allow effects from the successful listing to settle before checking both path and files.
    await delay(80)
    assert.deepEqual(await js('listed()'), expected)
  }
  try {
    await win.loadFile(join(appDir, 'dist/index.html'))
    await js(`(${installHelpers})()`)
    await waitFor("document.querySelector('.tree-group .host-row') !== null")
    await js("[...document.querySelectorAll('.tree-group .host-row')].find(el => el.innerText.includes('fixture')).click()")
    await waitFor("Boolean(sftpButton())")
    await js("sftpButton().click()")
    await checkPath('/root')
    await js("typePath('/srv', 'enter')")
    await checkPath('/srv')
    await js('enterDirectory()')
    await checkPath('/srv/logs')
    await js('goUp()')
    await checkPath('/srv')
    await js("typePath('/var', 'go')")
    await checkPath('/var')

    // A parent render must not reload the initial directory or replace unsubmitted edits.
    await js("typePath('/unsubmitted'); document.querySelector('[aria-label=收起主机树]').click()")
    await waitFor("document.querySelector('[aria-label=展开主机树]') !== null")
    await delay(80)
    assert.deepEqual(await js('listed()'), ['/unsubmitted', '_var.txt'])

    await js("typePath('/slow', 'enter')")
    await js("typePath('/etc', 'go')")
    await checkPath('/etc')
    releaseSlow()
    await delay(100)
    await checkPath('/etc')
    assert.deepEqual(requests, ['.', '/srv', '/srv/logs', '/srv', '/var', '/slow', '/etc'])

    const beforeSwitch = requests.length
    await js("activateTab('fixture')")
    await waitFor("document.querySelector('.tab-item.active .tab-item-title').textContent === 'fixture'")
    await js("activateTab('SFTP 文件')")
    await checkPath('/etc')
    assert.deepEqual(requests.slice(beforeSwitch), ['/etc'])

    // A transfer that finishes after navigation must not refresh the original directory.
    await js("[...document.querySelectorAll('.page-head button')].find(b => b.textContent.includes('选择文件上传')).click()")
    await waitFor("document.body.innerText.includes('example.txt') && document.body.innerText.includes('剩余')")
    assert.equal(uploadPath, '/etc/example.txt')
    await js("typePath('/opt', 'go')")
    await checkPath('/opt')
    releaseUpload()
    await waitFor("document.body.innerText.includes('已完成')")
    await checkPath('/opt')
    assert.equal(requests.at(-1), '/opt')

    // Open the same files tab from another terminal. Never send the first host's path to the second.
    await js("document.querySelector('[aria-label=展开主机树]').click()")
    await waitFor("document.querySelector('.tree-group .host-row') !== null")
    await js("[...document.querySelectorAll('.tree-group .host-row')].find(el => el.innerText.includes('second')).click()")
    await waitFor("document.querySelector('.tab-item.active .tab-item-title')?.textContent === 'second'")
    await waitFor("Boolean(sftpButton())")
    await js("sftpButton().click()")
    await checkPath('/home/second')
    assert.equal(requests.at(-1), '.')
    console.log('PASS SFTP navigation: Enter, Go, double-click, up, parent render, late replies, tab restore, upload and host switch')
  } finally {
    win.destroy()
  }
}

app.whenReady().then(verify).catch(err => {
  console.error(err, 'SFTP requests:', requests.slice(0, 20))
  process.exitCode = 1
}).finally(() => {
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  } finally {
    app.exit(process.exitCode || 0)
  }
})
