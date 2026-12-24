import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { createSocket } from 'node:dgram'
import dns from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkLocalPortAvailable,
  checkOpenSsh,
  inspectLocalFile,
  listKnownHosts,
  localDnsQuery,
  localHttpCheck,
  localPing,
  localTcpTest,
  localTlsCheck,
  probeResearchCapabilities,
  removeKnownHost,
} from '../desktop/diagnostics.mjs'
import { readLocalDocument, saveLocalDocument } from '../desktop/files.mjs'
import { connectTelnet } from '../desktop/telnet.mjs'
import http from 'node:http'
import tls from 'node:tls'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'

test('F10: desktop Telnet negotiates RFC 854 IAC options, exchanges I/O, and detects peer close', async t => {
  const receivedFromClient = []
  let serverSocket
  const server = net.createServer(sock => {
    serverSocket = sock
    // Send WILL ECHO (255, 251, 1) and DO NAWS (255, 253, 31)
    sock.write(Buffer.from([255, 251, 1, 255, 253, 31]))
    sock.write('Welcome Telnet\r\n')
    sock.on('data', chunk => {
      receivedFromClient.push(chunk)
      if (chunk.toString('utf8').includes('ping')) {
        sock.write('pong\r\n')
        sock.end()
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { serverSocket?.destroy(); server.close() })

  const port = server.address().port
  const session = await connectTelnet({ host: '127.0.0.1', port, cols: 100, rows: 32 })
  let output = ''
  const exited = Promise.withResolvers()
  session.start(text => { output += text }, exited.resolve, 100, 32)
  session.write('ping\r\n')

  const exitReason = await exited.promise
  assert.match(exitReason, /对端已关闭/)
  assert.ok(output.includes('Welcome Telnet'))
  assert.ok(output.includes('pong'))
  const allClientBytes = Buffer.concat(receivedFromClient)
  // Client replied DO ECHO (255, 253, 1) and sent NAWS subnegotiation (255, 250, 31, ...)
  assert.ok(allClientBytes.includes(Buffer.from([255, 253, 1])))
  assert.ok(allClientBytes.includes(Buffer.from([255, 250, 31])))
  assert.equal(session.negotiated().remoteEcho, true)
  assert.equal(session.negotiated().nawsAgreed, true)
  session.close()
})

test('F10: Telnet clearly reports refused connection', async () => {
  const tmp = net.createServer()
  tmp.listen(0, '127.0.0.1')
  await once(tmp, 'listening')
  const unusedPort = tmp.address().port
  tmp.close()
  await assert.rejects(connectTelnet({ host: '127.0.0.1', port: unusedPort }), /连接被拒绝/)
})

test('F11: local TCP, DNS, and loopback Ping diagnostics work accurately', async t => {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const openPort = server.address().port
  t.after(() => server.close())

  const tcpOk = await localTcpTest({ host: '127.0.0.1', port: openPort, timeoutMs: 2000 })
  assert.equal(tcpOk.ok, true)
  assert.equal(tcpOk.status, 'connected')
  assert.equal(tcpOk.source, '本机')

  const tmp = net.createServer()
  tmp.listen(0, '127.0.0.1')
  await once(tmp, 'listening')
  const closedPort = tmp.address().port
  tmp.close()

  const tcpRefused = await localTcpTest({ host: '127.0.0.1', port: closedPort, timeoutMs: 2000 })
  assert.equal(tcpRefused.ok, false)
  assert.equal(tcpRefused.status, 'refused')

  // A VPN or a wildcard resolver can return a synthetic A record even for .invalid.
  // Exercise the real DNS client against a controlled loopback NXDOMAIN response.
  const nameserver = createSocket('udp4')
  nameserver.bind(0, '127.0.0.1')
  await once(nameserver, 'listening')
  t.after(() => nameserver.close())
  nameserver.on('message', (question, peer) => {
    const reply = Buffer.from(question)
    reply.writeUInt16BE(0x8183, 2) // standard response, recursion available, NXDOMAIN
    nameserver.send(reply, peer.port, peer.address)
  })
  const resolve4 = dns.Resolver.prototype.resolve4
  t.mock.method(dns.Resolver.prototype, 'resolve4', function (host, opts) {
    this.setServers([`127.0.0.1:${nameserver.address().port}`])
    return resolve4.call(this, host, opts)
  })
  const dnsBad = await localDnsQuery({ domain: 'nonexistent.invalid', recordType: 'A', timeoutMs: 2500 })
  assert.equal(dnsBad.records[0].status, 'nxdomain')

  const pingLoop = await localPing({ host: '127.0.0.1', count: 2, intervalSec: 0.2, timeoutSec: 2 })
  assert.equal(pingLoop.source, '本机')
  assert.ok(pingLoop.status === 'ok' || pingLoop.status === 'icmp_unavailable')
  if (pingLoop.status === 'ok') {
    assert.equal(pingLoop.received, 2)
    assert.equal(pingLoop.lossPercent, 0)
  }
})

test('F09, F13 & M08: local port check, local file SHA-256 inspection, known_hosts CRUD, and OpenSSH probe', async t => {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const occupiedPort = server.address().port
  t.after(() => server.close())

  const busyCheck = await checkLocalPortAvailable(occupiedPort)
  assert.equal(busyCheck.available, false)

  const jarPath = join(process.cwd(), 'tests/linux/fixtures/platform-api-2.8.3.jar')
  const info = await inspectLocalFile(jarPath)
  const raw = await readFile(jarPath)
  assert.equal(info.size, raw.length)
  assert.equal(info.sha256, createHash('sha256').update(raw).digest('hex'))

  const dir = await mkdtemp(join(tmpdir(), 'wyl-kh-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const kh = join(dir, 'known_hosts')
  await writeFile(kh, '[127.0.0.1]:2222 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyDataForTesting1234567890abcd\n')
  const entries = await listKnownHosts(kh)
  assert.equal(entries.length, 1)
  assert.match(entries[0].fingerprint, /^SHA256:/)
  const afterRemove = await removeKnownHost(kh, entries[0].id)
  assert.equal(afterRemove.length, 0)

  const sshInfo = await checkOpenSsh()
  assert.equal(sshInfo.available, true)
})

test('Phase 2: local HTTP/TLS checks, multi-encoding file editor conflict guard, and research probe', async t => {
  // 1. Local HTTP check against loopback server
  const httpSrv = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"status":"UP","source":"loopback"}')
  })
  httpSrv.listen(0, '127.0.0.1')
  await once(httpSrv, 'listening')
  t.after(() => httpSrv.close())
  const httpRes = await localHttpCheck({ url: `http://127.0.0.1:${httpSrv.address().port}/health` })
  assert.equal(httpRes.statusCode, 200)
  assert.match(httpRes.bodySnippet, /"UP"/)

  // 2. Local TLS check against self-signed loopback TLS server (verifies untrusted detection + SHA-256 fingerprint)
  const dir = await mkdtemp(join(tmpdir(), 'wyl-p2-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'key.pem')
  const certFile = join(dir, 'cert.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyFile, '-out', certFile,
    '-days', '30', '-nodes', '-subj', '/CN=localhost',
  ], { stdio: 'ignore' })
  const tlsSrv = tls.createServer({ key: await readFile(keyFile), cert: await readFile(certFile) }, sock => sock.end())
  tlsSrv.listen(0, '127.0.0.1')
  await once(tlsSrv, 'listening')
  t.after(() => tlsSrv.close())
  const tlsRes = await localTlsCheck({ host: '127.0.0.1', port: tlsSrv.address().port, timeoutMs: 4000 })
  assert.equal(tlsRes.ok, true)
  assert.equal(tlsRes.authorized, false)
  assert.match(tlsRes.subject, /localhost/)
  assert.ok(tlsRes.fingerprint256.length > 20)
  assert.ok(tlsRes.daysRemaining !== null && tlsRes.daysRemaining >= 25)

  // 3. R13 multi-encoding GB18030 read/save + revision conflict guard
  const docFile = join(dir, 'config.txt')
  await writeFile(docFile, '初版配置\n', 'utf8')
  const firstRead = await readLocalDocument(docFile, { kind: 'text', encoding: 'utf8' })
  await saveLocalDocument(docFile, { text: '中文GB18030内容\n', revision: firstRead.revision, encoding: 'gb18030' })
  const gbRead = await readLocalDocument(docFile, { kind: 'text', encoding: 'gb18030' })
  assert.equal(gbRead.text, '中文GB18030内容\n')
  // Stale revision MUST be rejected to prevent overwriting concurrent edits!
  await assert.rejects(
    saveLocalDocument(docFile, { text: '覆盖尝试', revision: firstRead.revision, encoding: 'utf8' }),
    /已被其他操作修改|冲突/,
  )

  // 4. Research capability probe (honest detection; R23 USB redirection stays false)
  const probe = await probeResearchCapabilities()
  assert.equal(probe.platform, process.platform)
  assert.equal(probe.remoteDesktop.usbRedirectionCommitted, false)
  assert.ok(Array.isArray(probe.serialDevices))

  // 5. Encrypted secret vault (AES-256-GCM on disk: zero plaintext leakage, round-trip, remove & clearAll)
  const { createSecretVault } = await import('../desktop/vault.mjs')
  const vault = createSecretVault(join(dir, 'vault-test'))
  await vault.save('host-prod-1', 'P@ssw0rd!中文#2026')
  const diskVaultRaw = await readFile(join(dir, 'vault-test', 'vault.enc.json'), 'utf8')
  assert.ok(!diskVaultRaw.includes('P@ssw0rd'), 'Vault file on disk MUST NOT contain plaintext password')
  assert.equal(await vault.get('host-prod-1'), 'P@ssw0rd!中文#2026')
  assert.equal((await vault.status()).count, 1)
  await vault.remove('host-prod-1')
  assert.equal(await vault.get('host-prod-1'), null)
  await vault.save('host-prod-2', 'second-secret')
  await vault.clearAll()
  assert.equal((await vault.status()).count, 0)
})

test('R34: SSH argsFor applies dynamic ConnectTimeout and ServerAlive keepalive with safe clamping', async () => {
  const { argsFor } = await import('../desktop/transport/index.mjs')
  const base = { host: '192.168.1.50', port: 22, username: 'ops', auth: 'password' }

  const defArgs = argsFor(base, '/tmp/kh', '/tmp/ctl')
  assert.ok(defArgs.includes('ConnectTimeout=15'))
  assert.ok(defArgs.includes('ServerAliveInterval=30'))
  assert.ok(defArgs.includes('ServerAliveCountMax=3'))

  const customArgs = argsFor({
    ...base,
    connectTimeoutSec: 25,
    heartbeatIntervalSec: 45,
    heartbeatMaxMisses: 5,
  }, '/tmp/kh', '/tmp/ctl')
  assert.ok(customArgs.includes('ConnectTimeout=25'))
  assert.ok(customArgs.includes('ServerAliveInterval=45'))
  assert.ok(customArgs.includes('ServerAliveCountMax=5'))

  const clampedArgs = argsFor({
    ...base,
    connectTimeoutSec: 1,
    heartbeatIntervalSec: 999,
    heartbeatMaxMisses: 99,
  }, '/tmp/kh', '/tmp/ctl')
  assert.ok(clampedArgs.includes('ConnectTimeout=5'))
  assert.ok(clampedArgs.includes('ServerAliveInterval=300'))
  assert.ok(clampedArgs.includes('ServerAliveCountMax=10'))
})

test('R01: real POSIX PTY serial console streams bidirectional I/O and detects unplug/close', async t => {
  if (process.platform === 'win32') return
  const { spawn } = await import('node:child_process')
  const { connectSerial } = await import('../desktop/serial.mjs')

  // Spawn a tiny Python helper that allocates a real kernel PTY pair and echoes written lines
  const py = spawn('python3', ['-u', '-c', `
import os, pty, select, sys, time
master, slave = pty.openpty()
print(os.ttyname(slave), flush=True)
while True:
    r, _, _ = select.select([master], [], [], 5.0)
    if not r:
        break
    data = os.read(master, 1024)
    if not data:
        break
    os.write(master, b'ECHO:' + data)
    if b'QUIT' in data:
        time.sleep(0.15)
        break
os.close(master)
os.close(slave)
`])
  t.after(() => { try { py.kill('SIGKILL') } catch {} })

  const slavePath = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PTY helper timeout')), 5000)
    py.stdout.once('data', chunk => {
      clearTimeout(timer)
      resolve(chunk.toString('utf8').trim())
    })
    py.once('error', err => { clearTimeout(timer); reject(err) })
  })
  assert.match(slavePath, /^\/dev\//)

  const session = await connectSerial({ path: slavePath, baud: 115200, dataBits: 8, stopBits: 1, parity: 'none' })
  t.after(() => session.close())

  let received = ''
  const gotEcho = Promise.withResolvers()
  const gotExit = Promise.withResolvers()
  session.start(
    chunk => {
      received += chunk
      if (received.includes('ECHO:') && received.includes('QUIT')) gotEcho.resolve()
    },
    reason => gotExit.resolve(reason),
  )

  session.write('HELLO-SERIAL-QUIT\n')
  await gotEcho.promise
  assert.ok(received.includes('ECHO:') && received.includes('HELLO-SERIAL-QUIT'))
  session.close()
  const exitReason = await gotExit.promise
  assert.ok(typeof exitReason === 'string')
})

test('R21/R22/R25/R26 & R27: RFB 3.8 VNC DES auth + pixel frame, RDP X.224 TLS cert probe, SSHFS safety guards & DNS IP validation', async t => {
  const { connectVnc, encryptVncChallenge, probeRdpCertificate } = await import('../desktop/vnc.mjs')
  const { unmountSshfs, validateMountPoint } = await import('../desktop/sshfs.mjs')

  // 1. Real RFB 3.8 loopback server with VNC DES password authentication
  const vncPass = 'wyl2026'
  const receivedEvents = []
  const vncServer = net.createServer(sock => {
    const challenge = Buffer.from('0123456789abcdef', 'ascii')
    const expected = encryptVncChallenge(vncPass, challenge)
    let stage = 'ver'
    let buf = Buffer.alloc(0)
    sock.write(Buffer.from('RFB 003.008\n', 'ascii'))
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk])
      while (true) {
        if (stage === 'ver' && buf.length >= 12) {
          buf = buf.subarray(12)
          sock.write(Buffer.from([1, 2])) // 1 security type: VNC Auth (2)
          stage = 'sec'
        } else if (stage === 'sec' && buf.length >= 1) {
          buf = buf.subarray(1)
          sock.write(challenge)
          stage = 'auth'
        } else if (stage === 'auth' && buf.length >= 16) {
          const resp = buf.subarray(0, 16)
          buf = buf.subarray(16)
          if (resp.equals(expected)) {
            sock.write(Buffer.from([0, 0, 0, 0]))
            stage = 'init'
          } else {
            const msg = Buffer.from('Bad password')
            const hdr = Buffer.alloc(8)
            hdr.writeUInt32BE(1, 0)
            hdr.writeUInt32BE(msg.length, 4)
            sock.write(Buffer.concat([hdr, msg]))
            sock.end()
            return
          }
        } else if (stage === 'init' && buf.length >= 1) {
          buf = buf.subarray(1)
          const name = Buffer.from('WYL-VNC-Lab')
          const init = Buffer.alloc(24 + name.length)
          init.writeUInt16BE(4, 0) // width 4
          init.writeUInt16BE(4, 2) // height 4
          init[4] = 32; init[5] = 24; init[7] = 1
          init.writeUInt32BE(name.length, 20)
          name.copy(init, 24)
          sock.write(init)
          stage = 'loop'
        } else if (stage === 'loop' && buf.length >= 1) {
          const type = buf[0]
          if (type === 0 && buf.length >= 20) {
            buf = buf.subarray(20)
          } else if (type === 2 && buf.length >= 4) {
            const count = buf.readUInt16BE(2)
            if (buf.length < 4 + count * 4) return
            buf = buf.subarray(4 + count * 4)
          } else if (type === 3 && buf.length >= 10) {
            const inc = buf[1]
            buf = buf.subarray(10)
            if (inc === 0) {
              // Send FramebufferUpdate with 1 Raw 4x4 RGBA rect + 1 DesktopSize (320x240)
              const pixels = Buffer.alloc(4 * 4 * 4, 0x7f)
              const fbu = Buffer.alloc(4 + 12 + pixels.length + 12)
              fbu[0] = 0
              fbu.writeUInt16BE(2, 2) // 2 rects
              fbu.writeUInt16BE(0, 4); fbu.writeUInt16BE(0, 6); fbu.writeUInt16BE(4, 8); fbu.writeUInt16BE(4, 10)
              fbu.writeInt32BE(0, 12) // Raw
              pixels.copy(fbu, 16)
              const off = 16 + pixels.length
              fbu.writeUInt16BE(0, off); fbu.writeUInt16BE(0, off + 2); fbu.writeUInt16BE(320, off + 4); fbu.writeUInt16BE(240, off + 6)
              fbu.writeInt32BE(-223, off + 8) // DesktopSize
              sock.write(fbu)
            }
          } else if (type === 4 && buf.length >= 8) {
            receivedEvents.push({ type: 'key', down: buf[1], keysym: buf.readUInt32BE(4) })
            buf = buf.subarray(8)
          } else if (type === 5 && buf.length >= 6) {
            receivedEvents.push({ type: 'ptr', mask: buf[1], x: buf.readUInt16BE(2), y: buf.readUInt16BE(4) })
            buf = buf.subarray(6)
          } else {
            return
          }
        } else {
          return
        }
      }
    })
  })
  vncServer.listen(0, '127.0.0.1')
  await once(vncServer, 'listening')
  t.after(() => vncServer.close())
  const vncPort = vncServer.address().port

  // Wrong password MUST fail cleanly
  await assert.rejects(connectVnc({ host: '127.0.0.1', port: vncPort, password: 'wrong' }), /认证失败|Bad password/)

  // Correct password connects, receives pixel frame + resize, and transmits key/pointer events
  const gotFrame = Promise.withResolvers()
  const gotResize = Promise.withResolvers()
  const vncClient = await connectVnc({
    host: '127.0.0.1',
    port: vncPort,
    password: vncPass,
    onFrame: f => gotFrame.resolve(f),
    onResize: sz => gotResize.resolve(sz),
  })
  t.after(() => vncClient.close())
  assert.equal(vncClient.desktopName, 'WYL-VNC-Lab')
  const frame = await gotFrame.promise
  assert.equal(frame.rects.length, 1)
  assert.equal(frame.rects[0].w, 4)
  const resized = await gotResize.promise
  assert.deepEqual(resized, { width: 320, height: 240 })

  vncClient.sendKey(0x61, true)
  vncClient.sendPointer(100, 120, 1)
  await new Promise(r => setTimeout(r, 60))
  assert.ok(receivedEvents.some(e => e.type === 'key' && e.keysym === 0x61))
  assert.ok(receivedEvents.some(e => e.type === 'ptr' && e.x === 100 && e.y === 120))
  vncClient.close()

  // 2. Real RDP X.224 + TLS certificate SHA-256 probe (R22)
  const dir = await mkdtemp(join(tmpdir(), 'wyl-rdp-sshfs-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'rdp-key.pem')
  const certFile = join(dir, 'rdp-cert.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyFile, '-out', certFile,
    '-days', '30', '-nodes', '-subj', '/CN=rdp-lab.local',
  ], { stdio: 'ignore' })
  const [rdpKey, rdpCert] = await Promise.all([readFile(keyFile), readFile(certFile)])

  const rdpServer = net.createServer(sock => {
    sock.once('data', req => {
      if (req[0] === 0x03) {
        // Reply X.224 Connection Confirm (PROTOCOL_SSL selected)
        sock.write(Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x01, 0x00, 0x00, 0x00]))
        const tlsSrvSock = new tls.TLSSocket(sock, { isServer: true, key: rdpKey, cert: rdpCert })
        tlsSrvSock.on('error', () => {})
      }
    })
  })
  rdpServer.listen(0, '127.0.0.1')
  await once(rdpServer, 'listening')
  t.after(() => rdpServer.close())

  const certInfo = await probeRdpCertificate({ host: '127.0.0.1', port: rdpServer.address().port, timeoutMs: 5000 })
  assert.equal(certInfo.subject, 'rdp-lab.local')
  assert.match(certInfo.fingerprint256, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/)

  // 3. R27 SSHFS pre-mount validation & untracked unmount safety guard
  const nonEmptyCheck = await validateMountPoint(dir)
  assert.equal(nonEmptyCheck.ok, false)
  assert.match(nonEmptyCheck.reason, /非空/)
  const missingCheck = await validateMountPoint(join(dir, 'no-such-dir'))
  assert.equal(missingCheck.ok, false)
  const emptyDir = join(dir, 'empty-mnt')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(emptyDir)
  const emptyCheck = await validateMountPoint(emptyDir)
  assert.equal(emptyCheck.ok, true)
  await assert.rejects(unmountSshfs('untracked-system-volume'), /拒绝卸载/)

  // 4. F11 custom DNS server IP validation
  await assert.rejects(localDnsQuery({ domain: 'example.com', dnsServer: 'not-an-ip' }), /有效的 IPv4 或 IPv6/)
})

test('In-tab RDP: RDCleanPath WebSocket proxy handshake, cert pin, authToken guard, and TLS relay', async t => {
  const {
    RDCLEANPATH_VERSION,
    buildRDCleanPathError,
    buildRDCleanPathResponse,
    createLocalRdpProxyServer,
    parseRDCleanPathRequest,
    probeRdpCertificate: probeRdpCertProxy,
  } = await import('../desktop/rdp-proxy.mjs')

  // Helper to build a valid ASN.1 DER RDCleanPath Request PDU
  const derLen = n => (n < 0x80 ? Buffer.from([n]) : Buffer.from([0x81, n]))
  const derWrap = (tag, body) => Buffer.concat([Buffer.from([tag]), derLen(body.length), body])
  const buildReqPdu = ({ destination, proxyAuth, x224 }) => {
    const verInt = derWrap(0x02, Buffer.from([0x0d, 0x3e])) // 3390
    const parts = [
      derWrap(0xa0, verInt),
      derWrap(0xa2, derWrap(0x0c, Buffer.from(destination, 'utf8'))),
      derWrap(0xa3, derWrap(0x0c, Buffer.from(proxyAuth, 'utf8'))),
      derWrap(0xa6, derWrap(0x04, x224)),
    ]
    return derWrap(0x30, Buffer.concat(parts))
  }

  // Minimal RFC 6455 masked WebSocket client helper using pure Node net
  function connectWs(wsUrl) {
    const u = new URL(wsUrl)
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: u.hostname, port: Number(u.port) })
      const key = Buffer.from('0123456789abcdef').toString('base64')
      let upgraded = false
      let buf = Buffer.alloc(0)
      const queue = []
      const waiters = []
      const pushMsg = m => {
        if (waiters.length) waiters.shift().resolve(m)
        else queue.push(m)
      }
      sock.once('connect', () => {
        sock.write(
          `GET / HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        )
      })
      sock.on('error', err => {
        if (!upgraded) reject(err)
      })
      sock.on('data', chunk => {
        buf = Buffer.concat([buf, chunk])
        if (!upgraded) {
          const idx = buf.indexOf('\r\n\r\n')
          if (idx < 0) return
          const hdr = buf.subarray(0, idx).toString('ascii')
          buf = buf.subarray(idx + 4)
          if (!hdr.includes('101 Switching Protocols')) {
            reject(new Error(`WebSocket upgrade failed: ${hdr}`))
            return
          }
          upgraded = true
          resolve({
            sendBinary(payload) {
              const mask = Buffer.from([0x12, 0x34, 0x56, 0x78])
              const masked = Buffer.alloc(payload.length)
              for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3]
              const hdrBuf = payload.length < 126
                ? Buffer.from([0x82, 0x80 | payload.length])
                : Buffer.from([0x82, 0x80 | 126, (payload.length >> 8) & 0xff, payload.length & 0xff])
              sock.write(Buffer.concat([hdrBuf, mask, masked]))
            },
            nextMessage(timeoutMs = 5000) {
              if (queue.length) return Promise.resolve(queue.shift())
              return new Promise((res, rej) => {
                const timer = setTimeout(() => rej(new Error('WS message timeout')), timeoutMs)
                waiters.push({ resolve: v => { clearTimeout(timer); res(v) } })
              })
            },
            close() { sock.destroy() },
          })
        }
        while (upgraded && buf.length >= 2) {
          const op = buf[0] & 0x0f
          let len = buf[1] & 0x7f
          let off = 2
          if (len === 126) {
            if (buf.length < 4) return
            len = buf.readUInt16BE(2)
            off = 4
          }
          if (buf.length < off + len) return
          const payload = Buffer.from(buf.subarray(off, off + len))
          buf = buf.subarray(off + len)
          if (op === 0x2 || op === 0x1) pushMsg(payload)
        }
      })
    })
  }

  // 1. DER roundtrip test
  const sampleX224 = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00])
  const parsed = parseRDCleanPathRequest(buildReqPdu({ destination: '10.0.0.5:3389', proxyAuth: 'tok-123', x224: sampleX224 }))
  assert.equal(parsed.version, RDCLEANPATH_VERSION)
  assert.equal(parsed.destination, '10.0.0.5:3389')
  assert.equal(parsed.proxyAuth, 'tok-123')
  assert.deepEqual(parsed.x224ConnectionRequest, sampleX224)
  assert.equal(buildRDCleanPathResponse('10.0.0.5:3389', sampleX224, [Buffer.from([1, 2, 3])])[0], 0x30)
  assert.equal(buildRDCleanPathError(1, { httpStatusCode: 403 })[0], 0x30)

  // 2. Spin up real loopback X.224 + TLS echo mock RDP server
  const dir = await mkdtemp(join(tmpdir(), 'wyl-rdp-proxy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keyFile = join(dir, 'key.pem')
  const certFile = join(dir, 'cert.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyFile, '-out', certFile,
    '-days', '30', '-nodes', '-subj', '/CN=win-rdp-test.local',
  ], { stdio: 'ignore' })
  const [rdpKey, rdpCert] = await Promise.all([readFile(keyFile), readFile(certFile)])

  const mockRdp = net.createServer(sock => {
    sock.once('data', req => {
      assert.equal(req[0], 0x03)
      // Reply X.224 Connection Confirm selecting PROTOCOL_HYBRID (0x02)
      sock.write(Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00]))
      const tlsSrv = new tls.TLSSocket(sock, { isServer: true, key: rdpKey, cert: rdpCert })
      tlsSrv.on('data', d => {
        // Echo back prefixed payload over TLS to prove bidirectional streaming
        tlsSrv.write(Buffer.concat([Buffer.from('RDP-ECHO:'), d]))
      })
      tlsSrv.on('error', () => {})
    })
  })
  mockRdp.listen(0, '127.0.0.1')
  await once(mockRdp, 'listening')
  t.after(() => mockRdp.close())
  const rdpPort = mockRdp.address().port

  // 3. Probe cert with NLA/HYBRID support (0x03)
  const probed = await probeRdpCertProxy({ host: '127.0.0.1', port: rdpPort, timeoutMs: 5000 })
  assert.equal(probed.subject, 'win-rdp-test.local')
  assert.equal(probed.selectedProtocol, 2)
  assert.match(probed.fingerprint256, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/)

  // 4. Local authenticated WebSocket RDCleanPath proxy full relay + cleanup verification
  const proxy = createLocalRdpProxyServer()
  t.after(() => proxy.closeAll())

  let cleanedUp = false
  const ticket = await proxy.issueTicket({
    host: '127.0.0.1',
    port: rdpPort,
    trustedFingerprint: probed.fingerprint256,
    onCleanup: () => { cleanedUp = true },
  })
  const ws = await connectWs(ticket.proxyUrl)
  ws.sendBinary(buildReqPdu({ destination: ticket.destination, proxyAuth: ticket.authToken, x224: sampleX224 }))
  const respPdu = await ws.nextMessage()
  assert.equal(respPdu[0], 0x30)
  // Must contain resolved server_addr tag [9] and cert chain tag [7], NOT error tag [1]
  assert.ok(respPdu.includes(Buffer.from(`127.0.0.1:${rdpPort}`)))

  // Bidirectional TLS relay check
  ws.sendBinary(Buffer.from('HELLO-CREDSSP'))
  const echoed = await ws.nextMessage()
  assert.equal(echoed.toString('utf8'), 'RDP-ECHO:HELLO-CREDSSP')
  ws.close()
  await new Promise(r => setTimeout(r, 80))
  assert.equal(cleanedUp, true, 'ephemeral gateway cleanup must fire on disconnect')

  // 5. Security: replaying consumed authToken MUST fail with RDCleanPath error (HTTP 403)
  const wsBadTok = await connectWs(ticket.proxyUrl)
  wsBadTok.sendBinary(buildReqPdu({ destination: ticket.destination, proxyAuth: ticket.authToken, x224: sampleX224 }))
  const errTokPdu = await wsBadTok.nextMessage()
  // Error PDU contains context tag [1] (0xa1) and 403 (0x0193)
  assert.ok(errTokPdu.includes(Buffer.from([0x01, 0x93])))
  wsBadTok.close()

  // 6. Security: mismatched trustedFingerprint MUST abort with TLS alert 42 (0x2a)
  const badPinTicket = await proxy.issueTicket({
    host: '127.0.0.1',
    port: rdpPort,
    trustedFingerprint: '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  })
  const wsBadPin = await connectWs(badPinTicket.proxyUrl)
  wsBadPin.sendBinary(buildReqPdu({ destination: badPinTicket.destination, proxyAuth: badPinTicket.authToken, x224: sampleX224 }))
  const errPinPdu = await wsBadPin.nextMessage()
  // Contains [3] tls_alert_code = 42 (0xa3 0x03 0x02 0x01 0x2a)
  assert.ok(errPinPdu.includes(Buffer.from([0xa3, 0x03, 0x02, 0x01, 0x2a])))
  wsBadPin.close()

  // 7. Legacy Windows 7 / Server 2008 R2 / 2012 TLS 1.0 RDP compatibility
  const legacySrv = net.createServer(sock => {
    sock.once('data', () => {
      sock.write(Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x01, 0x00, 0x00, 0x00]))
      const tlsSrv = new tls.TLSSocket(sock, {
        isServer: true,
        key: rdpKey,
        cert: rdpCert,
        minVersion: 'TLSv1',
        maxVersion: 'TLSv1',
        ciphers: 'ALL:@SECLEVEL=0',
      })
      tlsSrv.on('error', () => {})
    })
  })
  legacySrv.listen(0, '127.0.0.1')
  await once(legacySrv, 'listening')
  t.after(() => legacySrv.close())
  const legacyProbed = await probeRdpCertProxy({ host: '127.0.0.1', port: legacySrv.address().port, timeoutMs: 5000 })
  assert.equal(legacyProbed.subject, 'win-rdp-test.local')
  assert.equal(legacyProbed.tlsProtocol, 'TLSv1')
})

test('Electron RDP: match Server 2019 certificate Key Usage and pin both TLS attempts', async t => {
  // Electron's BoringSSL enforces leaf Key Usage even during fingerprint probing.
  // Avoid asking the Electron package to download its binary during an offline test.
  const pkg = join(import.meta.dirname, '../node_modules/electron')
  const binary = await readFile(join(pkg, 'path.txt'), 'utf8').catch(() => '')
  const electron = join(process.env.ELECTRON_OVERRIDE_DIST_PATH || join(pkg, 'dist'), binary.trim())
  if (!binary.trim() || !existsSync(electron)) return t.skip('Electron binary unavailable')

  const dir = await mkdtemp(join(tmpdir(), 'wyl-rdp-ku-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  async function serve(usage, ciphers, { retryServer, retryProtocol = 2 } = {}) {
    const config = join(dir, 'openssl.cnf')
    const keyFile = join(dir, 'key.pem')
    await writeFile(config, [
      '[req]', 'distinguished_name=dn', 'x509_extensions=ext', '[dn]', '[ext]',
      `keyUsage=critical,${usage}`, 'extendedKeyUsage=serverAuth', '',
    ].join('\n'))
    const cert = execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', keyFile,
      '-config', config, '-subj', '/CN=win-rdp-test.local',
    ], { stdio: ['ignore', 'pipe', 'ignore'] })
    const secure = tls.createServer({
      key: await readFile(keyFile), cert, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
      ciphers, honorCipherOrder: true,
    })
    let attempts = 0
    const server = net.createServer(sock => {
      sock.once('data', request => {
        attempts++
        assert.equal(request.toString('hex'), '030000130ee000000000000100080003000000')
        const confirm = Buffer.from('030000130ed000001234000200080002000000', 'hex')
        if (attempts > 1) confirm.writeUInt32LE(retryProtocol, 15)
        sock.write(confirm)
        const target = attempts > 1 && retryServer ? retryServer : secure
        target.emit('connection', sock)
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return { port: server.address().port, pin: new X509Certificate(cert).fingerprint256, attempts: () => attempts, secure }
  }

  const server2019 = 'ECDHE-RSA-AES256-GCM-SHA384:AES256-GCM-SHA384'
  const enc = await serve('keyEncipherment', server2019)
  const sig = await serve('digitalSignature', 'AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256')
  const changedCert = await serve('keyEncipherment', server2019, { retryServer: enc.secure })
  const changedProtocol = await serve('keyEncipherment', server2019, { retryProtocol: 1 })
  const noMatch = await serve('keyEncipherment', 'ECDHE-RSA-AES256-GCM-SHA384')
  const unusable = await serve('dataEncipherment', server2019)
  const modern = await serve('digitalSignature,keyEncipherment', server2019)
  const rsaFirst = await serve('digitalSignature,keyEncipherment', 'AES256-GCM-SHA384')
  await promisify(execFile)(electron, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { probeRdpCertificate, performRdpUpstreamHandshake } from ${JSON.stringify(import.meta.resolve('../desktop/rdp-proxy.mjs'))}
    assert.ok(process.versions.electron)
    const opts = { host: '127.0.0.1', timeoutMs: 3000, x224Request: Buffer.from('030000130ee000000000000100080003000000', 'hex') }
    const enc = { ...opts, port: ${enc.port}, trustedFingerprint: '${enc.pin}' }
    const sig = { ...opts, port: ${sig.port}, trustedFingerprint: '${sig.pin}' }
    // Server 2019 can select ECDHE even though the leaf only permits encryption.
    await assert.rejects(performRdpUpstreamHandshake(enc), {
      code: 'ERR_SSL_KEY_USAGE_BIT_INCORRECT', cipher: 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384',
    })
    const info = await probeRdpCertificate(enc)
    assert.equal(info.fingerprint256, enc.trustedFingerprint)
    assert.equal(info.selectedProtocol, 2)
    assert.equal(info.tlsProtocol, 'TLSv1.2')
    assert.equal(info.rsaKeyExchange, true)
    const approved = { ...enc, allowRsaRetry: info.rsaKeyExchange }
    const session = await performRdpUpstreamHandshake(approved)
    assert.equal(session.tlsSocket.getCipher().standardName, 'TLS_RSA_WITH_AES_256_GCM_SHA384')
    assert.equal(session.tlsSocket.getPeerCertificate().fingerprint256, info.fingerprint256)
    assert.equal(session.x224Response.readUInt32LE(15), 2)
    session.tlsSocket.destroy()
    await assert.rejects(performRdpUpstreamHandshake({ ...approved, trustedFingerprint: sig.trustedFingerprint }), { tlsAlertCode: 42 })
    await assert.rejects(performRdpUpstreamHandshake({ ...approved, trustedFingerprint: '' }), { code: 'ERR_SSL_KEY_USAGE_BIT_INCORRECT' })
    await assert.rejects(probeRdpCertificate({ ...opts, port: ${changedCert.port} }), { tlsAlertCode: 42 })
    await assert.rejects(probeRdpCertificate({ ...opts, port: ${changedProtocol.port} }), /安全协议发生变化/)
    await assert.rejects(probeRdpCertificate({ ...opts, port: ${noMatch.port} }), {
      code: 'ERR_SSL_KEY_USAGE_BIT_INCORRECT', message: /TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384.*RSA.*失败/,
    })
    await assert.rejects(probeRdpCertificate({ ...opts, port: ${unusable.port} }), {
      code: 'ERR_SSL_KEY_USAGE_BIT_INCORRECT', message: /digitalSignature.*keyEncipherment/,
    })
    assert.equal((await probeRdpCertificate({ ...opts, port: ${modern.port} })).rsaKeyExchange, false)
    const direct = { ...opts, port: ${rsaFirst.port}, trustedFingerprint: '${rsaFirst.pin}' }
    await assert.rejects(performRdpUpstreamHandshake(direct), { rdpErrorCode: 0x4002 })
    const rsaInfo = await probeRdpCertificate(direct)
    assert.equal(rsaInfo.rsaKeyExchange, true)
    const confirmed = await performRdpUpstreamHandshake({ ...direct, allowRsaRetry: rsaInfo.rsaKeyExchange })
    confirmed.tlsSocket.destroy()
    const probed = await probeRdpCertificate(sig)
    assert.equal(probed.fingerprint256, sig.trustedFingerprint)
    assert.equal(probed.selectedProtocol, 2)
    const { tlsSocket } = await performRdpUpstreamHandshake(sig)
    assert.equal(tlsSocket.getCipher().standardName, 'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256')
    tlsSocket.destroy()
    await assert.rejects(performRdpUpstreamHandshake({ ...sig, trustedFingerprint: enc.trustedFingerprint }), { tlsAlertCode: 42 })
  `], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 15_000 })
  assert.equal(enc.attempts(), 7, 'one retry each for the probe and confirmed session, none without approval or a valid pin')
  assert.equal(changedCert.attempts(), 2)
  assert.equal(changedProtocol.attempts(), 2)
  assert.equal(noMatch.attempts(), 2)
  assert.equal(unusable.attempts(), 2, 'Key Usage must also be enforced on the second handshake')
  assert.equal(modern.attempts(), 1)
  assert.equal(rsaFirst.attempts(), 3)
  assert.equal(sig.attempts(), 5, 'one ECDHE retry per compatible probe and handshake, none for a bad pin')
})
