import { app, BrowserWindow, ipcMain } from 'electron'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkOpenSsh, probeResearchCapabilities } from '../desktop/diagnostics.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'docs', '实测截图')
const distIndex = path.join(rootDir, 'dist', 'index.html')
const preloadPath = path.join(rootDir, 'desktop', 'preload.cjs')

app.on('window-all-closed', e => e.preventDefault())

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

async function capture(win, filename) {
  await sleep(500)
  const img = await win.webContents.capturePage()
  await writeFile(path.join(outDir, filename), img.toPNG())
  console.log('captured:', filename)
}

async function createTestWindow(width, height, query = '') {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    backgroundColor: '#0e131b',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const url = `file://${distIndex}${query}`
  await win.loadURL(url)
  await sleep(750)
  return win
}

app.whenReady().then(async () => {
  const tempData = path.join(tmpdir(), `wyl-ui-verify-${Date.now()}`)
  const openssh = await checkOpenSsh()
  let savedStore = null

  ipcMain.handle('wyl:invoke', async (_ev, method, params) => {
    if (method === 'appInfo') {
      return {
        ok: true,
        result: {
          platform: process.platform,
          osName: process.platform === 'darwin' ? 'macOS' : 'Windows',
          version: '0.1.1',
          homeDir: '/Users/demo',
          downloadsDir: path.join('/Users/demo', 'Downloads'),
          dataDir: tempData,
          openssh,
        },
      }
    }
    if (method === 'storeLoad') return { ok: true, result: savedStore }
    if (method === 'storeSave') { savedStore = params?.state ?? null; return { ok: true, result: { saved: true } } }
    if (method === 'knownHostsList') return { ok: true, result: [] }
    if (method === 'secretStatus') return { ok: true, result: { backend: '本地 AES-256-GCM 加密保险库', count: 0, ids: [] } }
    if (method === 'probeResearch') return { ok: true, result: await probeResearchCapabilities() }
    if (method === 'sshfsList') return { ok: true, result: [] }
    if (method === 'devices') return { ok: true, result: [] }
    if (method === 'localList') return { ok: true, result: { path: '/Users/demo', entries: [{ name: 'Downloads', type: 'dir', size: 0, mode: '0755', mtime: 0 }, { name: 'platform-api-2.8.4.jar', type: 'file', size: 90596966, mode: '0644', mtime: 1766125200 }], separator: '/' } }
    return { ok: true, result: null }
  })

  await mkdir(outDir, { recursive: true })

  try {
    // 1. Clean normal startup (no example IPs, no auto-connections) + verify sandboxed preload bridge
    const cleanWin = await createTestWindow(1480, 920)
    const hasDesktopBridge = await cleanWin.webContents.executeJavaScript('typeof window.WylDesktop === "object" && typeof window.WylDesktop.invoke === "function"')
    assert.equal(hasDesktopBridge, true, 'Sandboxed Electron preload MUST expose window.WylDesktop')
    const cleanText = await cleanWin.webContents.executeJavaScript('document.body.innerText')
    assert.ok(cleanText.includes('添加第一台主机'), 'Normal startup should show empty onboarding UI-A02')
    assert.ok(!cleanText.includes('192.0.2.76'), 'Normal startup must NOT display example IPs')
    await capture(cleanWin, 'desktop-A02-empty.png')
    cleanWin.destroy()

    // 2. Desktop Wide (1480x920): Default Terminal + Compact Inspector (UI-B01)
    const b01 = await createTestWindow(1480, 920, '?demo=1')
    const hasInspector = await b01.webContents.executeJavaScript('!!document.querySelector(".compact-inspector")')
    assert.equal(hasInspector, true, 'Wide desktop should show compact right inspector by default')
    const b01Text = await b01.webContents.executeJavaScript('document.body.innerText')
    assert.ok(b01Text.includes('麒麟 V10'), 'Demo web-01 should display 麒麟 V10')
    await capture(b01, 'desktop-B01-terminal-inspector.png')

    // Open Project Deploy, enter 部署升级, select 2 target hosts via real checkboxes, then verify persistence across SSH tab switch!
    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.shortcut-row')].find(b => b.innerText.includes('项目部署'))?.click()
    `)
    await sleep(400)
    await capture(b01, 'desktop-C01-deploy.png')

    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.subtab-btn')].find(b => b.innerText.trim() === '部署升级')?.click()
    `)
    await sleep(300)
    await b01.webContents.executeJavaScript(`
      document.querySelectorAll('.table-wrap input[type="checkbox"]').forEach(cb => cb.click())
    `)
    await sleep(300)
    await capture(b01, 'desktop-C10-deploy-config.png')
    const beforeSwitch = await b01.webContents.executeJavaScript('document.body.innerText.includes("已选 2 台目标")')
    assert.equal(beforeSwitch, true, 'Deploy tab should show 2 selected targets after checking hosts')

    // Switch to api-01 SSH tab and verify api-01 does NOT hardcode 麒麟 V10
    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('[role="tab"]')].find(t => t.innerText.includes('api-01'))?.click()
    `)
    await sleep(350)
    const apiText = await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.terminal-split')].find(el => getComputedStyle(el).display !== 'none')?.querySelector('.compact-inspector')?.innerText || ''
    `)
    assert.ok(apiText.includes('api-01') && apiText.includes('未知') && !apiText.includes('麒麟'), 'api-01 must show 未知 instead of inheriting web-01 OS')

    // Return to Project Deploy tab and verify target count is STILL 2!
    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('[role="tab"]')].find(t => t.innerText.includes('项目部署'))?.click()
    `)
    await sleep(300)
    const afterSwitch = await b01.webContents.executeJavaScript('document.body.innerText.includes("已选 2 台目标")')
    assert.equal(afterSwitch, true, 'Switching SSH session tabs MUST NOT alter deploy target hosts')

    // Capture SFTP, Monitor, Commands, Settings, Network, Tunnels
    for (const [label, file] of [
      ['文件', 'desktop-D01-sftp.png'],
      ['监控', 'desktop-F01-monitor.png'],
      ['命令', 'desktop-E01-commands.png'],
      ['设置', 'desktop-M01-settings.png'],
    ]) {
      await b01.webContents.executeJavaScript(`
        [...document.querySelectorAll('.rail-btn')].find(b => b.innerText.includes(${JSON.stringify(label)}))?.click()
      `)
      await capture(b01, file)
      if (label === '文件') {
        await b01.webContents.executeJavaScript(`
          [...document.querySelectorAll('button')].find(b => b.innerText.includes('2×2 网格'))?.click()
        `)
        await sleep(300)
        const gridPanes = await b01.webContents.executeJavaScript('document.querySelectorAll(".sftp-pane").length')
        assert.equal(gridPanes, 4, 'SFTP 2x2 grid MUST render 4 independent panes')
        await capture(b01, 'desktop-D08-grid2x2.png')
      }
      if (label === '设置') {
        await b01.webContents.executeJavaScript(`
          [...document.querySelectorAll('.subtab-btn')].find(b => b.innerText.trim() === '快捷键')?.click()
        `)
        await capture(b01, 'desktop-M05-shortcuts.png')
      }
    }

    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.shortcut-row')].find(b => b.innerText.includes('网络诊断'))?.click()
    `)
    await capture(b01, 'desktop-J01-network.png')

    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.shortcut-row')].find(b => b.innerText.includes('SSH 隧道'))?.click()
    `)
    await capture(b01, 'desktop-K01-tunnels.png')

    // Capture Phase 2 views: Tools Hub, Detailed Monitor Disk, Split Terminal, Macros, Recordings, Benchmark, Import/Export, Workspaces, Research
    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.rail-btn')].find(b => b.innerText.includes('工具'))?.click()
    `)
    await capture(b01, 'desktop-N01-tools.png')

    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.rail-btn')].find(b => b.innerText.includes('监控'))?.click()
    `)
    await sleep(300)
    await b01.webContents.executeJavaScript(`
      [...document.querySelectorAll('.subtab-btn')].find(b => b.innerText.includes('磁盘与 I/O'))?.click()
    `)
    await capture(b01, 'desktop-F05-monitor-disk.png')
    b01.destroy()

    // Phase 2 dedicated view screenshots + live benchmark assertion
    const splitWin = await createTestWindow(1480, 920, '?demo=1&split=vertical')
    const splitPaneCount = await splitWin.webContents.executeJavaScript(`[...document.querySelectorAll('.terminal-split')].filter(el => getComputedStyle(el).display !== 'none').length`)
    assert.equal(splitPaneCount, 2, 'Vertical split mode MUST display 2 live terminal panes simultaneously')
    await capture(splitWin, 'desktop-B03-split.png')
    splitWin.destroy()

    for (const [tabName, fileName, extraJs] of [
      ['macros', 'desktop-B07-macros.png', ''],
      ['recordings', 'desktop-B09-recordings.png', ''],
      ['benchmark', 'desktop-B12-benchmark.png', `[...document.querySelectorAll('.work-scroll button.btn-primary')].find(b => b.innerText.includes('压测'))?.click()`],
      ['import_export', 'desktop-A17-import-export.png', ''],
      ['workspaces', 'desktop-A15-workspaces.png', ''],
      ['research', 'desktop-L01-research.png', ''],
    ]) {
      const w = await createTestWindow(1480, 920, `?demo=1&tab=${tabName}`)
      if (extraJs) {
        await w.webContents.executeJavaScript(extraJs)
        await sleep(1200)
      }
      if (tabName === 'benchmark') {
        const passed = await w.webContents.executeJavaScript('document.body.innerText.includes("通过（0 字节丢失）")')
        assert.equal(passed, true, 'Benchmark view MUST pass with 0 dropped bytes')
      }
      await capture(w, fileName)
      w.destroy()
    }

    // 3. Focus Mode (UI-B02)
    const b02 = await createTestWindow(1480, 920, '?demo=1&focus=1')
    const focusNoInspector = await b02.webContents.executeJavaScript('!document.querySelector(".compact-inspector") && !document.querySelector(".sidebar-explorer")')
    assert.equal(focusNoInspector, true, 'Focus mode should hide sidebar and right inspector')
    await capture(b02, 'desktop-B02-focus.png')
    b02.destroy()

    // 4. Light Theme (UI-B14)
    const b14 = await createTestWindow(1480, 920, '?demo=1&theme=light')
    const isLight = await b14.webContents.executeJavaScript('document.body.classList.contains("light")')
    assert.equal(isLight, true, 'Light theme class should be active')
    await capture(b14, 'desktop-B14-light.png')
    b14.destroy()

    // 5. Narrow Desktop Window Auto-Collapse (980x780)
    const narrow = await createTestWindow(980, 780, '?demo=1')
    const narrowCollapsed = await narrow.webContents.executeJavaScript('!document.querySelector(".compact-inspector")')
    assert.equal(narrowCollapsed, true, 'Narrow desktop (<1160px) must auto-collapse right inspector')
    await capture(narrow, 'desktop-narrow-collapse.png')
    narrow.destroy()

    // 6. Android / Mobile Viewport (412x892): UI-A01, UI-B13, UI-N08, UI-C01
    const mob = await createTestWindow(412, 892, '?demo=1')
    const isMob = await mob.webContents.executeJavaScript('document.querySelector(".app-window").classList.contains("is-mobile")')
    assert.equal(isMob, true, '412px viewport should activate mobile layout')
    const hasSoftkeys = await mob.webContents.executeJavaScript('!!document.querySelector(".mobile-softkeys")')
    assert.equal(hasSoftkeys, true, 'Mobile terminal should display soft-key toolbar above IME')
    await capture(mob, 'mobile-B13-terminal.png')

    await mob.webContents.executeJavaScript(`
      [...document.querySelectorAll('.mobile-nav-btn')].find(b => b.innerText.includes('连接'))?.click()
    `)
    await capture(mob, 'mobile-A01-sessions.png')

    await mob.webContents.executeJavaScript(`
      [...document.querySelectorAll('.mobile-nav-btn')].find(b => b.innerText.includes('工具'))?.click()
    `)
    await capture(mob, 'mobile-N08-tools.png')

    await mob.webContents.executeJavaScript(`
      [...document.querySelectorAll('.mobile-nav-btn')].find(b => b.innerText.includes('项目'))?.click()
    `)
    await capture(mob, 'mobile-C01-deploy.png')
    mob.destroy()

    console.log('ALL ELECTRON UI ASSERTIONS & 28 SCREENSHOTS SUCCEEDED')
    app.exit(0)
  } catch (err) {
    console.error('UI VERIFICATION FAILED:', err)
    app.exit(1)
  } finally {
    await rm(tempData, { recursive: true, force: true }).catch(() => {})
  }
})
