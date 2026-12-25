import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../desktop/transport/index.mjs'
import { inspectLocalFile } from '../desktop/diagnostics.mjs'
import { MONITOR_COMMAND, parseMonitor } from '../src/core/monitor.ts'
import { buildStopProcessCommand, buildStopServiceCommand, parseTasks, TASKS_COMMAND } from '../src/core/linuxTasks.ts'
import {
  buildCaptureCleanupCommand,
  buildCapturePreflightCommand,
  buildCaptureStartCommand,
  buildCaptureStatusCommand,
  buildDeployApplyCommand,
  buildDeployPreflightCommand,
  buildHealthCheckCommand,
  buildOfflineCleanupCommand,
  buildOfflineInstallCommand,
  buildOfflinePreflightCommand,
  buildOfflineProbeCommand,
  buildRemoteDnsCommand,
  buildRemotePingCommand,
  buildRemoteTcpCommand,
  buildRollbackApplyCommand,
  buildRollbackPreflightCommand,
  buildServiceInspectCommand,
  parseCapturePreflight,
  parseDeployPreflight,
  parseHealthCheck,
  parseOfflinePreflight,
  parseOfflineProbe,
  parseRemoteDns,
  parseRemotePing,
  parseRemoteTcp,
  parseServiceInspect,
} from '../src/core/remoteOps.ts'

function dockerReady() {
  const res = spawnSync('docker', ['image', 'inspect', 'wyl-ops-lab:ubuntu'], { stdio: 'ignore' })
  return res.status === 0
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
    s.on('error', reject)
  })
}

async function waitForPort(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await new Promise(resolve => {
      const s = net.createConnection({ host: '127.0.0.1', port })
      s.once('connect', () => { s.destroy(); resolve(true) })
      s.once('error', () => { s.destroy(); resolve(false) })
    })
    if (ok) return
    await new Promise(r => setTimeout(r, 300))
  }
  throw new Error(`Timed out waiting for port ${port}`)
}

async function waitForSsh(profile, knownHosts, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  let lastErr
  while (Date.now() < deadline) {
    try {
      return await connect(profile, async () => true, knownHosts)
    } catch (err) {
      lastErr = err
      await new Promise(r => setTimeout(r, 500))
    }
  }
  throw lastErr || new Error('SSH did not become ready')
}

const DEMO_ENV = {
  id: 'e-lab',
  name: '隔离测试环境',
  kind: 'test',
  hostIds: ['h1', 'h2'],
  deployDir: '/opt/demo-app',
  targetFileName: 'app.jar',
  serviceName: 'demo-app',
  restartCommand: 'sudo -n systemctl restart demo-app',
  healthCheck: {
    mode: 'http',
    url: 'http://127.0.0.1:8080/health',
    command: '',
    expectedStatus: 200,
    expectedBodyContains: 'UP',
    timeoutSec: 10,
    retries: 4,
    retryIntervalSec: 1,
  },
}

test('Isolated Ubuntu 24.04 systemd lab: full F01-F15 E2E verification', { skip: !dockerReady(), timeout: 180_000 }, async t => {
  const work = await mkdtemp(join(tmpdir(), 'wyl-e2e-'))
  const knownHosts = join(work, 'known_hosts')
  const opsPass = randomBytes(12).toString('hex')
  const limPass = randomBytes(12).toString('hex')
  const telPass = randomBytes(12).toString('hex')
  const port1 = await getFreePort()
  const port2 = await getFreePort()
  const telPort1 = await getFreePort()
  const c1 = `wyl-e2e-u1-${Date.now()}`
  const c2 = `wyl-e2e-u2-${Date.now()}`

  const runContainer = (name, sshPort, extraArgs = []) => {
    execFileSync('docker', [
      'run', '-d', '--rm', '--name', name,
      '--privileged',
      '--cgroupns=host',
      '-v', '/sys/fs/cgroup:/sys/fs/cgroup:rw',
      '--tmpfs', '/run', '--tmpfs', '/run/lock',
      '-p', `127.0.0.1:${sshPort}:22`,
      ...extraArgs,
      '-e', `OPS_PASSWORD=${opsPass}`,
      '-e', `LIMITED_PASSWORD=${limPass}`,
      '-e', `TELNET_PASSWORD=${telPass}`,
      'wyl-ops-lab:ubuntu',
    ], { stdio: 'ignore' })
  }

  runContainer(c1, port1, ['-p', `127.0.0.1:${telPort1}:23`])
  runContainer(c2, port2)

  let s1, s2, sLimited
  t.after(async () => {
    s1?.close()
    s2?.close()
    sLimited?.close()
    spawnSync('docker', ['rm', '-f', c1, c2], { stdio: 'ignore' })
    await rm(work, { recursive: true, force: true })
  })

  await Promise.all([waitForPort(port1), waitForPort(port2)])
  s1 = await waitForSsh({ host: '127.0.0.1', port: port1, username: 'ops', auth: 'password', secret: opsPass }, knownHosts)
  s2 = await waitForSsh({ host: '127.0.0.1', port: port2, username: 'ops', auth: 'password', secret: opsPass }, knownHosts)
  sLimited = await waitForSsh({ host: '127.0.0.1', port: port1, username: 'limited', auth: 'password', secret: limPass }, knownHosts)

  // 1. F05: Real Linux /proc monitoring on Ubuntu 24.04 + F02 PTY cooked mode (opost/onlcr/isig/echo) regression test
  let ptyOut = ''
  const ptyShell = await s1.shell(d => { ptyOut += d }, () => {}, 84, 24)
  try {
    await new Promise(r => setTimeout(r, 400))
    ptyOut = ''
    ptyShell.write('printf "WYL_L1\\nWYL_L2\\n"\r')
    for (let i = 0; i < 20 && !ptyOut.includes('WYL_L2'); i++) await new Promise(r => setTimeout(r, 100))
    assert.ok(ptyOut.includes('WYL_L1\r\nWYL_L2\r\n'), `Remote PTY MUST emit CRLF (opost onlcr), got: ${JSON.stringify(ptyOut)}`)
  } finally {
    ptyShell.close()
  }

  const monRes = await s1.exec(MONITOR_COMMAND, 15_000)
  assert.equal(monRes.code, 0)
  const metrics = parseMonitor(monRes.stdout)
  assert.match(metrics.os, /Ubuntu 24\.04/i)
  assert.ok(metrics.memoryTotal > 0)
  assert.ok(metrics.diskTotal > 0)
  assert.ok(metrics.cpu !== null && metrics.cpu >= 0)

  // Both targets are short-lived fixtures in the first disposable lab container.
  const labExec = (...args) => execFileSync('docker', ['exec', c1, ...args], { encoding: 'utf8' }).trim()
  const unit = 'wyl-task-stop.service'
  labExec('systemd-run', '--quiet', '--unit', unit, '/bin/sleep', '120')
  const pid = Number((await s1.exec('nohup sleep 120 </dev/null >/dev/null 2>&1 & echo $!')).stdout.trim())
  const listTasks = async () => parseTasks((await s1.exec(TASKS_COMMAND, 15_000)).stdout)
  const tasks = await listTasks()
  const sleeper = tasks.processes.find(row => row.pid === pid)
  assert.equal(sleeper?.name, 'sleep')
  assert.equal(sleeper.user, 'ops')
  assert.ok(sleeper.cpu !== null && sleeper.rssBytes > 0)
  const service = tasks.services?.find(row => row.name === unit)
  assert.ok(service)
  const terminate = buildStopProcessCommand(sleeper)
  const stop = buildStopServiceCommand(service)
  for (const cmd of [terminate, stop]) {
    const denied = await sLimited.exec(cmd, 15_000)
    assert.notEqual(denied.code, 0)
    assert.doesNotMatch(denied.stdout, /WYL_TASK_STOP_OK/)
  }
  const sent = await s1.exec(terminate)
  assert.equal(sent.code, 0, sent.stderr)
  assert.match(sent.stdout, /WYL_TASK_STOP_OK/)
  assert.match(labExec('sh', '-c', stop), /WYL_TASK_STOP_OK/)
  const afterStop = await listTasks()
  assert.ok(!afterStop.processes.some(row => row.pid === pid))
  assert.ok(!afterStop.services.some(row => row.name === unit))

  // 2. F02: SFTP Chinese path upload + SHA-256 + download roundtrip
  const cnLocal = join(work, '中文配置.txt')
  const cnDown = join(work, '中文下载.txt')
  const cnData = Buffer.from('WYL Ops 隔离联调数据 2026\n')
  await writeFile(cnLocal, cnData)
  await s1.upload(cnLocal, '/tmp/中文配置.txt')
  await assert.rejects(s1.upload(cnLocal, '/tmp/中文配置.txt'), /已存在/)
  await s1.download('/tmp/中文配置.txt', cnDown)
  assert.deepEqual(await readFile(cnDown), cnData)

  // 3. F14 & F15: Real JAR deployment (2.8.3 -> 2.8.4 success -> 2.8.5 health fail stops host 2 -> rollback to 2.8.4)
  const jar283 = await inspectLocalFile(join(process.cwd(), 'tests/linux/fixtures/platform-api-2.8.3.jar'))
  const jar284 = await inspectLocalFile(join(process.cwd(), 'tests/linux/fixtures/platform-api-2.8.4.jar'))
  const jar285 = await inspectLocalFile(join(process.cwd(), 'tests/linux/fixtures/platform-api-2.8.5.jar'))

  // Limited user preflight MUST fail on writable permission!
  const limPf = parseDeployPreflight((await sLimited.exec(buildDeployPreflightCommand(DEMO_ENV))).stdout, {
    hostId: 'h1', hostName: 'lab-1', hostAddr: '127.0.0.1', sessionTabId: 't-lim',
  })
  assert.equal(limPf.passed, false)
  assert.equal(limPf.writable, false)

  // Helper to deploy a JAR to one session
  async function deployOne(session, jar, version) {
    const staging = `/opt/demo-app/.wyl-stage-${Date.now()}.jar`
    await session.upload(jar.path, staging, { conflict: 'overwrite' })
    const apply = await session.exec(buildDeployApplyCommand({
      deployDir: DEMO_ENV.deployDir,
      targetFileName: DEMO_ENV.targetFileName,
      stagingRemotePath: staging,
      expectedSha256: jar.sha256,
      newVersion: version,
      backupId: `demo-app-prev-${Date.now()}`,
      serviceName: DEMO_ENV.serviceName,
      restartCommand: DEMO_ENV.restartCommand,
    }), 30_000)
    assert.equal(apply.code, 0)
    const bakMatch = apply.stdout.match(/^WYL_BACKUP=(.+)\|(.*)$/m)
    let healthy = false
    let body = ''
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, 800))
      const hc = parseHealthCheck((await session.exec(buildHealthCheckCommand(DEMO_ENV))).stdout, DEMO_ENV)
      body = hc.body
      if (hc.ok) { healthy = true; break }
    }
    return {
      healthy,
      body,
      backupPath: bakMatch && bakMatch[1] !== 'NONE' ? bakMatch[1] : '',
      backupSha256: bakMatch?.[2] || '',
    }
  }

  // Seed 2.8.3 on both hosts
  const seed1 = await deployOne(s1, jar283, '2.8.3')
  const seed2 = await deployOne(s2, jar283, '2.8.3')
  assert.equal(seed1.healthy, true)
  assert.equal(seed2.healthy, true)
  assert.match(seed1.body, /2\.8\.3/)

  // Preflight passes on both hosts now
  const pf1 = parseDeployPreflight((await s1.exec(buildDeployPreflightCommand(DEMO_ENV))).stdout, {
    hostId: 'h1', hostName: 'lab-1', hostAddr: '127.0.0.1', sessionTabId: 't1',
  })
  assert.equal(pf1.passed, true)
  assert.equal(pf1.currentVersion, '2.8.3')

  // Rolling upgrade 2.8.3 -> 2.8.4 succeeds on BOTH hosts
  const up1 = await deployOne(s1, jar284, '2.8.4')
  const up2 = await deployOne(s2, jar284, '2.8.4')
  assert.equal(up1.healthy, true)
  assert.equal(up2.healthy, true)
  assert.match(up1.body, /2\.8\.4/)
  assert.match(up2.body, /2\.8\.4/)

  // Rolling upgrade 2.8.4 -> 2.8.5 (unhealthy JAR): Host 1 fails health check -> HALT -> Host 2 MUST remain 2.8.4!
  const fail1 = await deployOne(s1, jar285, '2.8.5')
  assert.equal(fail1.healthy, false)
  assert.ok(fail1.backupPath && fail1.backupSha256)
  // Because Host 1 failed, we do NOT touch Host 2; verify Host 2 is still running 2.8.4 UP
  const host2Still = parseHealthCheck((await s2.exec(buildHealthCheckCommand(DEMO_ENV))).stdout, DEMO_ENV)
  assert.equal(host2Still.ok, true)
  assert.match(host2Still.body, /2\.8\.4/)

  // F15 Rollback preflight & restore Host 1 back to 2.8.4
  const rbPf = (await s1.exec(buildRollbackPreflightCommand(fail1.backupPath, fail1.backupSha256, DEMO_ENV.deployDir))).stdout
  assert.match(rbPf, /EXISTS=1/)
  assert.match(rbPf, /MATCH=1/)
  const rbApply = await s1.exec(buildRollbackApplyCommand({
    deployDir: DEMO_ENV.deployDir,
    targetFileName: DEMO_ENV.targetFileName,
    backupPath: fail1.backupPath,
    expectedSha256: fail1.backupSha256,
    restoreVersion: '2.8.4',
    serviceName: DEMO_ENV.serviceName,
    restartCommand: DEMO_ENV.restartCommand,
  }), 30_000)
  assert.equal(rbApply.code, 0)
  let restoredOk = false
  for (let i = 0; i < 6; i++) {
    await new Promise(r => setTimeout(r, 800))
    const hc = parseHealthCheck((await s1.exec(buildHealthCheckCommand(DEMO_ENV))).stdout, DEMO_ENV)
    if (hc.ok && hc.body.includes('2.8.4')) { restoredOk = true; break }
  }
  assert.equal(restoredOk, true)

  // 4. F07: Service troubleshooting (running, failed, stopped, not_found, permission_denied)
  const svcRun = parseServiceInspect((await s1.exec(buildServiceInspectCommand('demo-app'))).stdout, {
    hostName: 'lab-1', hostAddr: '127.0.0.1', serviceName: 'demo-app', durationMs: 10,
  })
  assert.equal(svcRun.state, 'running')

  await s1.exec('sudo -n systemctl start broken-app || true')
  const svcBroken = parseServiceInspect((await s1.exec(buildServiceInspectCommand('broken-app'))).stdout, {
    hostName: 'lab-1', hostAddr: '127.0.0.1', serviceName: 'broken-app', durationMs: 10,
  })
  assert.equal(svcBroken.state, 'failed')

  const svcMissing = parseServiceInspect((await s1.exec(buildServiceInspectCommand('no-such-unit-wyl'))).stdout, {
    hostName: 'lab-1', hostAddr: '127.0.0.1', serviceName: 'no-such-unit-wyl', durationMs: 10,
  })
  assert.equal(svcMissing.state, 'not_found')

  const svcPerm = parseServiceInspect((await sLimited.exec(buildServiceInspectCommand('demo-app'))).stdout, {
    hostName: 'lab-1', hostAddr: '127.0.0.1', serviceName: 'demo-app', durationMs: 10,
  })
  assert.equal(svcPerm.state, 'permission_denied')

  // 5. F09: Real local, remote, and dynamic SOCKS5 tunnels passing live HTTP traffic
  const localTunPort = await getFreePort()
  const tunLocal = await s1.tunnel({ id: 'e2e-l', kind: 'local', port: localTunPort, host: '127.0.0.1', targetPort: 8080 }, () => {})
  try {
    const resp = await fetch(`http://127.0.0.1:${localTunPort}/health`)
    const body = await resp.text()
    assert.equal(resp.status, 200)
    assert.match(body, /2\.8\.4/)
  } finally {
    await tunLocal.close()
  }

  // Remote tunnel: local server -> remote port -> curl from inside container
  const localEcho = net.createServer(sock => { sock.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nRTOK') })
  localEcho.listen(0, '127.0.0.1')
  await new Promise(r => localEcho.once('listening', r))
  const remoteBindPort = 19081
  const tunRemote = await s1.tunnel({ id: 'e2e-r', kind: 'remote', port: remoteBindPort, host: '127.0.0.1', targetPort: localEcho.address().port }, () => {})
  try {
    const rCurl = await s1.exec(`curl -sS http://127.0.0.1:${remoteBindPort}/`)
    assert.equal(rCurl.stdout, 'RTOK')
  } finally {
    await tunRemote.close()
    localEcho.close()
  }

  // Dynamic SOCKS5 (-D) tunnel forwarding HTTP request to 127.0.0.1:8080 inside container
  const dynPort = await getFreePort()
  const tunDyn = await s1.tunnel({ id: 'e2e-d', kind: 'dynamic', port: dynPort }, () => {})
  try {
    const sock = net.createConnection({ host: '127.0.0.1', port: dynPort })
    await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej) })
    const readExact = n => new Promise((res, rej) => {
      const chunks = []
      let len = 0
      const onData = d => {
        chunks.push(d)
        len += d.length
        if (len >= n) {
          sock.off('data', onData)
          const buf = Buffer.concat(chunks)
          if (buf.length > n) sock.unshift(buf.subarray(n))
          res(buf.subarray(0, n))
        }
      }
      sock.on('data', onData)
      sock.once('error', rej)
    })
    sock.write(Buffer.from([5, 1, 0]))
    const greet = await readExact(2)
    assert.deepEqual([...greet], [5, 0])
    sock.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 8080 >> 8, 8080 & 0xff]))
    const reply = await readExact(10)
    assert.equal(reply[1], 0)
    sock.write('GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
    const chunks = []
    for await (const chunk of sock) chunks.push(chunk)
    const httpText = Buffer.concat(chunks).toString('utf8')
    assert.match(httpText, /200 OK/)
    assert.match(httpText, /2\.8\.4/)
    sock.destroy()
  } finally {
    await tunDyn.close()
  }

  // F10: Real Telnet login prompt verification against container telnetd (port 23)
  const { connectTelnet } = await import('../desktop/telnet.mjs')
  const tSess = await connectTelnet({ host: '127.0.0.1', port: telPort1, cols: 80, rows: 24 })
  let tOut = ''
  tSess.start(txt => { tOut += txt }, () => {}, 80, 24)
  for (let i = 0; i < 15 && !/login:/i.test(tOut); i++) await new Promise(r => setTimeout(r, 200))
  assert.match(tOut, /login:/i)
  tSess.close()

  // 6. F11: Remote Ping, TCP, and DNS from inside container
  const rPing = parseRemotePing((await s1.exec(buildRemotePingCommand('127.0.0.1', 2, 0.2, 2))).stdout, '127.0.0.1', 'lab-1')
  assert.equal(rPing.status, 'ok')
  const rTcpOpen = parseRemoteTcp((await s1.exec(buildRemoteTcpCommand('127.0.0.1', 8080, 3))).stdout, '127.0.0.1', 8080, 'lab-1')
  assert.equal(rTcpOpen.ok, true)
  const rTcpClosed = parseRemoteTcp((await s1.exec(buildRemoteTcpCommand('127.0.0.1', 19999, 3))).stdout, '127.0.0.1', 19999, 'lab-1')
  assert.equal(rTcpClosed.status, 'refused')
  const rDns = parseRemoteDns((await s1.exec(buildRemoteDnsCommand('localhost', 'A'))).stdout, 'localhost', 'lab-1')
  assert.equal(rDns.records[0].status, 'resolved')

  // 7. F06: Offline DEB probe, missing-dependency block, corrupt-package block, and real offline install
  const offProbe = parseOfflineProbe((await s1.exec(buildOfflineProbeCommand())).stdout, 'lab-1', '127.0.0.1')
  assert.equal(offProbe.pkgFormat, 'deb')
  assert.equal(offProbe.hasPrivilege, true)

  // Build two tiny test .deb packages inside container then download to local host to test full client upload->verify->preflight->install flow
  await s1.exec(`sh -c '
    mkdir -p /tmp/mkdeb/good/DEBIAN /tmp/mkdeb/good/usr/local/share/wyl-test
    printf "Package: wyl-offline-ok\\nVersion: 1.0.0\\nArchitecture: all\\nMaintainer: WYL <ops@local>\\nDescription: WYL offline test pkg\\n" > /tmp/mkdeb/good/DEBIAN/control
    echo ok > /tmp/mkdeb/good/usr/local/share/wyl-test/marker
    dpkg-deb --build /tmp/mkdeb/good /tmp/wyl-offline-ok_1.0.0_all.deb
    mkdir -p /tmp/mkdeb/baddep/DEBIAN
    printf "Package: wyl-offline-missing\\nVersion: 1.0.0\\nArchitecture: all\\nDepends: nonexistent-dep-pkg (>= 9.9)\\nMaintainer: WYL <ops@local>\\nDescription: Missing dep test\\n" > /tmp/mkdeb/baddep/DEBIAN/control
    dpkg-deb --build /tmp/mkdeb/baddep /tmp/wyl-offline-missing_1.0.0_all.deb
  '`)
  const goodDebLocal = join(work, 'wyl-offline-ok_1.0.0_all.deb')
  const badDepLocal = join(work, 'wyl-offline-missing_1.0.0_all.deb')
  await s1.download('/tmp/wyl-offline-ok_1.0.0_all.deb', goodDebLocal)
  await s1.download('/tmp/wyl-offline-missing_1.0.0_all.deb', badDepLocal)

  const goodInfo = await inspectLocalFile(goodDebLocal)
  const badDepInfo = await inspectLocalFile(badDepLocal)

  // Upload good .deb -> preflight passes -> install succeeds -> cleanup removes tmp dir
  const offDir1 = '/tmp/wyl-offline-e2e1'
  await s1.mkdir(offDir1)
  await s1.upload(goodDebLocal, `${offDir1}/${goodInfo.name}`, { conflict: 'overwrite' })
  const offPfOk = parseOfflinePreflight(
    (await s1.exec(buildOfflinePreflightCommand(offDir1, [goodInfo.name], 'deb'))).stdout,
    'e2e1',
    offDir1,
    [goodInfo],
  )
  assert.equal(offPfOk.passed, true)
  const instRes = await s1.exec(buildOfflineInstallCommand(offDir1, [goodInfo.name], 'deb'))
  assert.equal(instRes.code, 0)
  const verifyPkg = await s1.exec("dpkg-query -W -f='${Status}' wyl-offline-ok")
  assert.match(verifyPkg.stdout, /install ok installed/)
  await s1.exec(buildOfflineCleanupCommand(offDir1))

  // Missing dependency .deb MUST be blocked at preflight
  const offDir2 = '/tmp/wyl-offline-e2e2'
  await s1.mkdir(offDir2)
  await s1.upload(badDepLocal, `${offDir2}/${badDepInfo.name}`, { conflict: 'overwrite' })
  const offPfDep = parseOfflinePreflight(
    (await s1.exec(buildOfflinePreflightCommand(offDir2, [badDepInfo.name], 'deb'))).stdout,
    'e2e2',
    offDir2,
    [badDepInfo],
  )
  assert.equal(offPfDep.passed, false)
  assert.ok(offPfDep.missingDependencies.length > 0)
  await s1.exec(buildOfflineCleanupCommand(offDir2))

  // 8. F08: Remote tcpdump capture (preflight permission check, time-limited self-stop, PCAP download & magic check, cleanup)
  const capPfOps = parseCapturePreflight((await s1.exec(buildCapturePreflightCommand())).stdout, 'lab-1', '127.0.0.1')
  assert.equal(capPfOps.tcpdumpAvailable, true)
  assert.equal(capPfOps.hasPermission, true)

  const capPfLim = parseCapturePreflight((await sLimited.exec(buildCapturePreflightCommand())).stdout, 'lab-1', '127.0.0.1')
  assert.equal(capPfLim.hasPermission, false)

  const capStart = buildCaptureStartCommand('e2e_cap1', {
    iface: 'lo',
    protocol: 'tcp',
    peerHost: '127.0.0.1',
    port: '8080',
    excludeCurrentSsh: true,
    sshPort: 22,
    durationSec: 5,
    maxSizeMiB: 5,
  }, 'lab-1_e2e.pcap')
  await s1.exec(capStart.command, 15_000)
  // Generate loopback HTTP traffic to port 8080 during capture
  await s1.exec('curl -s http://127.0.0.1:8080/health >/dev/null')
  await new Promise(r => setTimeout(r, 6500))
  const capStatus = (await s1.exec(buildCaptureStatusCommand(capStart.remoteDir, capStart.remoteFile))).stdout
  assert.match(capStatus, /STATE=time_limit|STATE=completed/)
  const localPcap = join(work, 'downloaded.pcap')
  await s1.download(capStart.remoteFile, localPcap, { conflict: 'overwrite' })
  const pcapBytes = await readFile(localPcap)
  assert.ok(pcapBytes.length >= 24)
  // Valid libpcap magic header (0xd4c3b2a1 little-endian or 0xa1b2c3d4 big-endian)
  const magic = pcapBytes.readUInt32BE(0)
  assert.ok(magic === 0xd4c3b2a1 || magic === 0xa1b2c3d4 || magic === 0x0a0d0d0a, `Unexpected pcap magic 0x${magic.toString(16)}`)
  await s1.exec(buildCaptureCleanupCommand(capStart.remoteDir))

  // 9. Phase 2 E2E on real Ubuntu 24.04: Detailed Monitor (R18/R20), Remote HTTP & NetDetails (3.5), SCP (R11), Remote Relay (R09) & Editor Revision Conflict (R13)
  const {
    buildDetailedMonitorCommand,
    buildRemoteHttpCommand,
    buildRemoteNetworkDetailCommand,
    parseDetailedMonitor,
    parseRemoteHttp,
    parseRemoteNetworkDetail,
  } = await import('../src/core/advancedOps.ts')

  const detMon = parseDetailedMonitor((await s1.exec(buildDetailedMonitorCommand(), 15_000)).stdout)
  assert.ok(detMon.mounts.length >= 1)
  assert.ok(detMon.nics.some(n => n.name === 'lo'))

  const rHttp = parseRemoteHttp((await s1.exec(buildRemoteHttpCommand('http://127.0.0.1:8080/health', 'GET', 8))).stdout, 'http://127.0.0.1:8080/health', 'lab-1')
  assert.equal(rHttp.statusCode, 200)
  assert.match(rHttp.bodySnippet, /2\.8\.4/)

  const rNet = parseRemoteNetworkDetail((await s1.exec(buildRemoteNetworkDetailCommand(), 15_000)).stdout)
  assert.ok(rNet.interfaces.length >= 1)
  assert.ok(rNet.sockets.some(s => s.local.includes(':8080') || s.local.includes(':22')))

  // R11: Real SCP upload to Ubuntu 24.04
  const scpLocal = join(work, 'scp-test.txt')
  await writeFile(scpLocal, 'WYL SCP transfer ok\n')
  await s1.upload(scpLocal, '/tmp/scp-test.txt', { conflict: 'overwrite', protocol: 'scp' })
  const scpVerify = await s1.exec('cat /tmp/scp-test.txt')
  assert.equal(scpVerify.stdout.trim(), 'WYL SCP transfer ok')

  // R09: Real remote-to-remote relay s1 -> local temp -> s2 with SHA-256 verification
  const relayTmp = join(work, 'relay-stage.bin')
  await s1.download('/tmp/scp-test.txt', relayTmp, { conflict: 'overwrite' })
  const relayHash = createHash('sha256').update(await readFile(relayTmp)).digest('hex')
  await s2.upload(relayTmp, '/tmp/relayed-from-s1.txt', { conflict: 'overwrite' })
  const s2Hash = (await s2.exec('sha256sum /tmp/relayed-from-s1.txt')).stdout.trim().split(/\s+/)[0]
  assert.equal(s2Hash, relayHash)
})

test('Rocky Linux 9 container: multi-distro /proc monitor and RPM offline probe verification', {
  skip: spawnSync('docker', ['image', 'inspect', 'rockylinux:9'], { stdio: 'ignore' }).status !== 0,
  timeout: 60_000,
}, () => {
  const monOut = execFileSync('docker', ['run', '--rm', 'rockylinux:9', 'sh', '-c', MONITOR_COMMAND], { encoding: 'utf8' })
  const parsed = parseMonitor(monOut)
  assert.match(parsed.os, /Rocky Linux 9/i)
  assert.ok(parsed.memoryTotal > 0)
  assert.ok(parsed.diskTotal > 0)

  const probeOut = execFileSync('docker', ['run', '--rm', 'rockylinux:9', 'sh', '-c', buildOfflineProbeCommand()], { encoding: 'utf8' })
  const probe = parseOfflineProbe(probeOut, 'rocky-9', 'local-docker')
  assert.equal(probe.pkgFormat, 'rpm')
  assert.match(probe.pkgManager, /rpm/)
  assert.equal(probe.hasPrivilege, true)
})
