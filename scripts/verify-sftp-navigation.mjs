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
const folders = []
const mobileCalls = []
const transfers = new Map()
let mode = 'conflict'
let releaseSlow
let releaseUpload
let uploadPath
const second = { ...profile, id: 'second', name: 'second', host: 'second.invalid' }

async function invoke(method, params, sender) {
  switch (method) {
    case 'appInfo': return { platform: process.platform, homeDir: home, openssh: { available: true } }
    case 'storeLoad': return { profiles: [profile, second] }
    case 'connect': return { session: 'ssh-' + params.profileId }
    case 'exec': return { stdout: '', stderr: 'No monitoring in fixture', code: 1 }
    case 'localList': return {
      path: params.path || home, separator: process.platform === 'win32' ? '\\' : '/',
      entries: [{ name: 'source', type: 'dir', mode: '0755', size: 0, mtime: 0 }],
    }
    case 'pickDirectory': return { path: join(home, 'picked') }
    case 'transferDirectory': {
      folders.push(params)
      if (mode === 'conflict' && params.conflict === 'error') throw new Error('目标目录已存在')
      if (mode === 'pause' && params.conflict === 'error') {
        const send = done => sender.send('wyl:event', {
          event: 'transfer-progress', taskId: params.taskId, done, total: 64,
          filesDone: 1, filesTotal: 2, currentFile: 'a.txt', phase: 'transfer',
        })
        send(0)
        send(32)
        await new Promise((_, reject) => transfers.set(params.taskId, reject))
      }
      if (params.conflict === 'discard') return
      return { path: params.targetPath, bytes: 64, filesDone: 2, filesTotal: 2, skipped: params.conflict === 'skip' ? 1 : 0 }
    }
    case 'transferPause':
    case 'transferCancel':
      transfers.get(params.taskId)?.(new Error(method === 'transferPause' ? '传输已暂停' : '传输已取消'))
      transfers.delete(params.taskId)
      return { paused: true, cancelled: true }
    case 'pickTransferDirectory': return { path: 'fixture-token', name: 'source' }
    case 'directoryList': return { entries: [{ name: 'a.txt', type: 'file', size: 10, mtime: 1 }] }
    case 'directoryMkdir':
    case 'directoryRelay':
    case 'directoryUpload':
    case 'directoryDownload':
    case 'directoryRelease':
      mobileCalls.push({ method, ...params })
      return true
    case 'pickFile': return { path: join(home, 'example.txt'), name: 'example.txt', size: 1 }
    case 'upload':
      uploadPath = params.remotePath
      await new Promise(resolve => { releaseUpload = resolve })
      return { path: uploadPath, bytes: 1 }
    case 'list': {
      requests.push(params.path)
      const login = params.session === 'ssh-second' ? '/home/second' : '/root'
      const path = params.path === '.' ? login : params.path
      if (path === '/home/second/logs/' || path === '/home/second/logs') {
        return { path, entries: [{ name: 'custom.txt', type: 'file', size: 30, mtime: 2 }] }
      }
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
  window.listed = () => [input()?.value, pane()?.querySelector('.sftp-entry[data-type=file] span')?.textContent]
  window.editPath = (field, path) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, path)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  window.typePath = (path, action) => {
    const field = input()
    editPath(field, path)
    if (action === 'enter') field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    if (action === 'go') field.nextElementSibling.click()
  }
  window.paneAt = index => document.querySelectorAll('.sftp-pane')[index]
  window.folderAt = index => paneAt(index)?.querySelector('.sftp-entry[data-type=dir][draggable=true]')
  window.topTask = () => document.querySelector('.work-scroll .card .list-row')
  window.button = (name, parent) => [...(parent?.querySelectorAll('button:enabled') || [])].find(el => el.textContent.trim() === name)
  window.drag = (from, to) => {
    const dataTransfer = new DataTransfer()
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, dataTransfer }))
    fire(folderAt(from), 'dragstart')
    fire(paneAt(to), 'dragover')
    fire(paneAt(to), 'drop')
  }
  window.enterDirectory = () => pane().querySelector('.sftp-entry[data-type=dir]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  window.goUp = () => pane().querySelector('[title=上级目录]').click()
  window.activateTab = title => [...document.querySelectorAll('.tab-item-title')].find(el => el.textContent === title).click()
}

async function verify() {
  ipcMain.handle('wyl:invoke', async ({ sender }, method, params) => {
    try {
      return { ok: true, result: await invoke(method, params, sender) }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })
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
  async function click(name, root = 'document') {
    const expression = `button('${name}', ${root})`
    await waitFor(`Boolean(${expression})`)
    await js(expression + '.click()')
    await delay(25)
  }
  async function drag(from, to) {
    await waitFor(`Boolean(folderAt(${from}) && paneAt(${to}))`)
    await js(`drag(${from}, ${to})`)
    await delay(25)
  }
  const top = text => waitFor(`topTask()?.innerText.includes('${text}')`)
  const dialog = "document.querySelector('[role=dialog]')"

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

    // The file protocol preference cannot switch directory jobs away from SFTP.
    await click('SCP')
    await js('folderAt(0).click()')
    await click('上传', 'paneAt(0)')
    await click('合并并跳过同名文件', dialog)
    await top('已跳过 1 项')
    await top('SFTP')
    assert.equal(folders.at(-1).targetSession, 'ssh-fixture')
    assert.equal(folders.at(-1).targetPath, '/opt/source')
    await drag(1, 0)
    await click('自动重命名文件夹', dialog)
    assert.equal(folders.at(-1).sourcePath, '/opt/logs')
    assert.equal(folders.at(-1).targetPath, join(home, 'logs'))
    assert.equal(folders.at(-1).conflict, 'rename')
    await click('选择文件夹上传')
    await click('合并并覆盖同名文件', dialog)
    assert.equal(folders.at(-1).sourcePath, join(home, 'picked'))
    assert.equal(folders.at(-1).conflict, 'overwrite')
    console.log('PASS folder upload, drag download, picker and all conflict choices')

    mode = 'pause'
    await drag(0, 1)
    await top('50%')
    await top('a.txt')
    await click('暂停', 'topTask()')
    await top('已暂停')
    const pausedId = folders.at(-1).taskId
    await js("activateTab('fixture')")
    await waitFor("Boolean(sftpButton())")
    await js("activateTab('SFTP 文件')")
    await checkPath('/opt')
    await click('断点续传', 'topTask()')
    await top('已完成')
    assert.equal(folders.at(-1).taskId, pausedId)
    assert.equal(folders.at(-1).conflict, 'resume')
    await drag(1, 0)
    await top('50%')
    await click('暂停', 'topTask()')
    await top('已暂停')
    await click('取消', 'topTask()')
    await top('已取消')
    assert.equal(folders.at(-1).conflict, 'discard')
    await drag(0, 1)
    await top('50%')
    await click('取消', 'topTask()')
    await top('已取消')
    assert.equal(transfers.size, 0)
    console.log('PASS folder pause, resume across tabs, cancellation and discard')

    mode = 'ok'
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

    await click('2×2 网格')
    await drag(3, 1)
    await click('确认开始中转传输', dialog)
    await top('已完成')
    assert.equal(folders.at(-1).sourceSession, 'ssh-fixture')
    assert.equal(folders.at(-1).targetSession, 'ssh-second')
    await drag(1, 3)
    await click('确认开始中转传输', dialog)
    assert.equal(folders.at(-1).sourceSession, 'ssh-second')
    assert.equal(folders.at(-1).targetSession, 'ssh-fixture')
    await drag(2, 3)
    assert.equal(folders.at(-1).sourceSession, undefined)
    assert.equal(folders.at(-1).targetSession, 'ssh-fixture')
    await drag(3, 0)
    assert.equal(folders.at(-1).sourceSession, 'ssh-fixture')
    assert.equal(folders.at(-1).targetSession, undefined)
    console.log('PASS four-pane folder relay in both directions, upload and download')

    // Exercise mobile UI and the JS folder engine, keeping native document-provider
    // calls on our test IPC channel. This does not exercise a real system picker.
    await js("window.WylAndroid = {}; window.dispatchEvent(new Event('resize'))")
    win.setSize(410, 840)
    await waitFor("document.querySelectorAll('.sftp-pane').length === 1")
    await click('选择文件夹上传')
    await top('已完成')
    assert(mobileCalls.some(call => call.method === 'directoryUpload' && call.remotePath === '/home/second/source/a.txt'))
    await js("paneAt(0).querySelector('[data-type=dir]').click()")
    await click('下载', 'paneAt(0)')
    await top('已完成')
    assert(mobileCalls.some(call => call.method === 'directoryDownload' && call.path === 'logs/custom.txt'))
    await js("paneAt(0).querySelector('[data-type=dir]').click()")
    await click('中转文件夹')
    await js("editPath(document.querySelector('[role=dialog] input'), '/dst')")
    await click('确认开始中转传输', dialog)
    await click('自动重命名文件夹', dialog)
    await top('已完成')
    assert(mobileCalls.some(call => call.method === 'directoryRelay' && call.targetPath === '/dst/logs (1)/custom.txt'))
    assert.equal(mobileCalls.filter(call => call.method === 'directoryRelease').length, 2)
    assert.equal(await js("document.body.innerText.includes('fixture-token')"), false)
    console.log('PASS simulated mobile folder picker, upload, download, relay and release')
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
