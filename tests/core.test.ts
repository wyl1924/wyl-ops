import assert from 'node:assert/strict'
import test from 'node:test'
import { OutputBatcher } from '../src/core/batcher.ts'
import { DockerTableLayout } from '../src/core/dockerTable.ts'
import { formatIronRdpError, IronErrorKind, nextRdpRetry } from '../src/core/rdpClient.ts'
import { canUseRdpPassword } from '../src/core/rdpLogin.ts'
import {
  buildCaptureFilterExpr,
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
import {
  checkPackageImportConflict,
  DEFAULT_HEALTH_CHECK,
  expandCommandTemplate,
  extractTemplateParams,
  normalizeStore,
  redactLogText,
} from '../src/core/store.ts'
import type { AppPackage, EnvironmentConfig, HostProfile } from '../src/core/types.ts'

function rdpProxyFailure(details: Record<string, number>) {
  return formatIronRdpError({
    kind: () => IronErrorKind.RDCleanPath,
    rdcleanpathDetails: () => ({ errorCode: 1, httpStatusCode: 502, ...details }),
  })
}

test('RDP reports certificate Key Usage separately from password or protocol errors', () => {
  const raw = 'RDP TLS 握手失败：error:1000012e:SSL routines:OPENSSL_internal:KEY_USAGE_BIT_INCORRECT'
  for (const diag of [formatIronRdpError(new Error(raw)), rdpProxyFailure({ errorCode: 0x4001, tlsAlertCode: 40 })]) {
    assert.equal(diag.stage, 'fingerprint')
    assert.match(diag.summary, /密钥用途/)
    assert.doesNotMatch(diag.advice, /Windows 7|切换/)
    assert.equal(nextRdpRetry(diag, null, 1, 3), null)
  }
  assert.match(formatIronRdpError(raw + ' TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256').advice, /Digital Signature/)
  assert.match(formatIronRdpError(raw + ' TLS_RSA_WITH_AES_128_GCM_SHA256').advice, /Key Encipherment/)
  const exhausted = formatIronRdpError(raw + ' TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384 使用 TLS 1.2 RSA AES-GCM 重试失败：TLS_RSA_WITH_AES_256_GCM_SHA384')
  assert.match(exhausted.advice, /Digital Signature.*RSA 兼容连接也失败/)
  assert.equal(nextRdpRetry(exhausted, null, 1, 3), null)
  const unconfirmed = rdpProxyFailure({ errorCode: 0x4002 })
  assert.equal(unconfirmed.stage, 'fingerprint')
  assert.match(unconfirmed.summary, /RSA/)
  assert.equal(nextRdpRetry(unconfirmed, null, 1, 3), null)
  assert.equal(rdpProxyFailure({ tlsAlertCode: 42 }).stage, 'fingerprint')
})

test('RDP only reuses a saved password for the original login and destination before a rejection', () => {
  const host: HostProfile = {
    id: 'rdp', protocol: 'rdp', name: 'Fixture', host: 'server.example', port: 3389,
    username: 'local-user', auth: 'password', hasSavedSecret: true,
    keyPath: '', groupId: '', tags: [], favorite: false, lastUsedAt: null,
  }
  assert.equal(canUseRdpPassword(host, { ...host, rdpDomain: '', rdpGatewayMode: 'direct' }), true)
  assert.equal(canUseRdpPassword(undefined, host), false)
  assert.equal(canUseRdpPassword({ ...host, rdpRequirePassword: true }, host), false)
  assert.equal(canUseRdpPassword({ ...host, hasSavedSecret: false }, host), false)
  for (const change of [{ username: 'other' }, { host: 'other.example' }, { port: 3390 },
    { rdpDomain: 'DOMAIN' }, { rdpGatewayMode: 'ssh' as const }]) {
    assert.equal(canUseRdpPassword(host, { ...host, ...change }), false)
  }
  const tunneled = { ...host, rdpGatewayMode: 'tunnel' as const, rdpGatewayTunnelId: 't1' }
  assert.equal(canUseRdpPassword(tunneled, { ...tunneled, rdpGatewayTunnelId: 't2' }), false)
})

test('RDP treats CredSSP logon rejection as non-retryable without assuming a bad password', () => {
  const trace = '[CredSSP] CredSSP: InvalidToken: CredSSP server returned an error status; status is STATUS_LOGON_FAILURE [0xc000006d]'
  for (const err of [
    { kind: () => IronErrorKind.LogonFailure },
    { kind: () => IronErrorKind.WrongPassword, backtrace: () => trace },
    { kind: () => IronErrorKind.General, backtrace: () => '0xC000006D WebSocket Closed' },
    new Error('CredSSP: STATUS_LOGON_FAILURE'),
    '0xc000006d ECONNREFUSED',
  ]) {
    const diag = formatIronRdpError(err)
    assert.equal(diag.stage, 'auth')
    assert.doesNotMatch(diag.summary, /密码错误/)
    assert.match(diag.advice, /本机账号.*域可留空.*登录方式.*4625.*子状态/)
    assert.equal(nextRdpRetry(diag, 60_000, 1, 3), null)
  }
  assert.equal(formatIronRdpError(trace).detail, trace)
  assert.match(formatIronRdpError({ kind: () => IronErrorKind.WrongPassword }).summary, /密码错误/)
  assert.match(formatIronRdpError({ kind: () => IronErrorKind.AccessDenied, backtrace: () => trace }).summary, /权限/)
  assert.equal(formatIronRdpError('KEY_USAGE_BIT_INCORRECT ' + trace).stage, 'fingerprint')
})

test('RDP retries only known transport failures after login, with a bounded backoff across flapping sessions', () => {
  const dropped = formatIronRdpError({ kind: () => IronErrorKind.General, backtrace: () => 'read frame: not enough bytes' })
  const timeout = rdpProxyFailure({ wsaErrorCode: 10060 })
  assert.equal(nextRdpRetry(timeout, null, 0, 3), null, 'no retry on initial connect')
  assert.equal(nextRdpRetry(dropped, 2500, 0, 0), null, 'manual-only setting')
  assert.deepEqual(nextRdpRetry(dropped, 2500, 0, 3), { attempt: 1, seconds: 2 })
  assert.deepEqual(nextRdpRetry(timeout, null, 1, 3), { attempt: 2, seconds: 4 })
  assert.deepEqual(nextRdpRetry(dropped, 200, 2, 3), { attempt: 3, seconds: 8 })
  assert.equal(nextRdpRetry(timeout, null, 3, 3), null)
  assert.deepEqual(nextRdpRetry(dropped, 30_000, 3, 3), { attempt: 1, seconds: 2 })
  assert.deepEqual(nextRdpRetry(timeout, null, 4, 5), { attempt: 5, seconds: 30 })

  for (const diag of [
    formatIronRdpError('read frame: WebSocket Closed: code: 1006'),
    formatIronRdpError('read RDCleanPath request: not enough bytes'),
    rdpProxyFailure({ wsaErrorCode: 10054 }), rdpProxyFailure({ wsaErrorCode: 10065 }),
    rdpProxyFailure({}), // Android upstream I/O failure
  ]) assert.equal(nextRdpRetry(diag, null, 1, 3)?.attempt, 2)

  for (const diag of [
    formatIronRdpError('decode PDU: not enough bytes'),
    formatIronRdpError({ kind: () => IronErrorKind.WrongPassword, backtrace: () => 'WebSocket Closed' }),
    formatIronRdpError({ kind: () => IronErrorKind.AccessDenied }),
    rdpProxyFailure({ tlsAlertCode: 40 }), rdpProxyFailure({ tlsAlertCode: 42 }),
    rdpProxyFailure({ httpStatusCode: 403 }), rdpProxyFailure({ errorCode: 2 }),
  ]) assert.equal(nextRdpRetry(diag, null, 1, 3), null)
})

test('F13: blocks same-version different-content silent replacement', () => {
  const existing: AppPackage[] = [
    {
      id: 'p1',
      projectId: 'proj-1',
      version: '2.8.4',
      fileName: 'app-2.8.4.jar',
      localPath: '/tmp/a.jar',
      size: 100,
      sha256: 'a'.repeat(64),
      importedAt: '2026-12-20 00:00:00',
      notes: '',
      expectedSha256: '',
      digestStatus: 'computed',
    },
  ]
  assert.equal(checkPackageImportConflict(existing, 'proj-1', '2.8.4', 'b'.repeat(64)).status, 'conflict_different')
  assert.equal(checkPackageImportConflict(existing, 'proj-1', '2.8.4', 'a'.repeat(64)).status, 'duplicate_same')
  assert.equal(checkPackageImportConflict(existing, 'proj-1', '2.8.5', 'b'.repeat(64)).status, 'ok')
})

test('F04 & security: expands template params and redacts secrets', () => {
  const tpl = 'journalctl -u {{服务}} -n {{行数}} --no-pager'
  assert.deepEqual(extractTemplateParams(tpl), ['服务', '行数'])
  assert.equal(expandCommandTemplate(tpl, { 服务: 'demo-app', 行数: '50' }), 'journalctl -u demo-app -n 50 --no-pager')

  const raw = 'password=mySecret123 token:abc999 -----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n-----END OPENSSH PRIVATE KEY-----'
  const clean = redactLogText(raw)
  assert.ok(!clean.includes('mySecret123'))
  assert.ok(!clean.includes('abc999'))
  assert.ok(!clean.includes('SECRET'))
})

test('R32: OutputBatcher delivers 3 x 864 KB countable sequential output with zero drops', async () => {
  const received: string[] = []
  const batcher = new OutputBatcher(chunk => received.push(chunk), 4)
  const chunkSize = 1024
  const chunksPerRound = 864 // 864 KB per round

  let expected = ''
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < chunksPerRound; i++) {
      const tag = `R${round}C${String(i).padStart(4, '0')}:`
      const piece = tag + 'X'.repeat(chunkSize - tag.length)
      expected += piece
      batcher.push(piece)
    }
    await new Promise(r => setTimeout(r, 15))
  }
  batcher.flushNow()
  const merged = received.join('')
  assert.equal(merged.length, 3 * 864 * 1024)
  assert.equal(merged, expected)
  assert.equal(batcher.stats().dropped, 0)
  batcher.dispose()
})

test('F07: parses running, stopped, failed (port conflict), permission_denied, and not_found services', () => {
  const base = { hostName: 'lab-1', hostAddr: '127.0.0.1', serviceName: 'demo-app', durationMs: 42 }

  const failedOut = `WYL_SVC_BEGIN
---SHOW---
Id=demo-app.service
LoadState=loaded
ActiveState=failed
SubState=failed
MainPID=0
Result=exit-code
---STATUS---
Active: failed (Result: exit-code)
---LOGS---
java.net.BindException: Address already in use
---PROCS---
---PORTS---
tcp LISTEN 0 50 127.0.0.1:8080 0.0.0.0:* users:(("java",pid=902,fd=5))
---DISK---
Filesystem Size Used Avail Use% Mounted on
/dev/vda1 100G 36G 64G 36% /
WYL_SVC_END`
  const failed = parseServiceInspect(failedOut, base)
  assert.equal(failed.state, 'failed')
  assert.ok(failed.clues.some(c => c.title.includes('端口冲突')))
  assert.equal(failed.ports.length, 1)

  const notFound = parseServiceInspect('WYL_SVC_BEGIN\n---SHOW---\nLoadState=not-found\nActiveState=inactive\n---STATUS---\nUnit foo.service could not be found.\n---LOGS---\n---PROCS---\n---PORTS---\n---DISK---\nWYL_SVC_END', base)
  assert.equal(notFound.state, 'not_found')

  const permDenied = parseServiceInspect('WYL_SVC_BEGIN\n---SHOW---\nLoadState=loaded\nActiveState=active\nSubState=running\nMainPID=120\n---STATUS---\nactive\n---LOGS---\nNo journal files were opened due to insufficient permissions.\n---PROCS---\n---PORTS---\n---DISK---\nWYL_SVC_END', base)
  assert.equal(permDenied.state, 'permission_denied')
  assert.equal(permDenied.logsPermissionDenied, true)
})

test('F11: parses remote Ping, TCP, and DNS results accurately', () => {
  const pingOk = parseRemotePing(
    '64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.05 ms\n1 packets transmitted, 1 received, 0% packet loss\nrtt min/avg/max/mdev = 0.05/0.05/0.05/0.00 ms',
    '127.0.0.1',
    'lab-1',
  )
  assert.equal(pingOk.status, 'ok')
  assert.equal(pingOk.received, 1)
  assert.equal(pingOk.avgMs, 0.05)

  const pingNoReply = parseRemotePing('4 packets transmitted, 0 received, 100% packet loss', '192.0.2.1', 'lab-1')
  assert.equal(pingNoReply.status, 'no_reply')

  const tcpRef = parseRemoteTcp('STATUS=refused\nIP=127.0.0.1\nMS=1.4\nERR=ECONNREFUSED', '127.0.0.1', 9999, 'lab-1')
  assert.equal(tcpRef.ok, false)
  assert.equal(tcpRef.status, 'refused')

  const dnsRes = parseRemoteDns('RESOLVER=127.0.0.53\nREC=A|NOERROR|127.0.0.1|60|2\nREC=AAAA|NOERROR||0|3', 'localhost', 'lab-1')
  assert.equal(dnsRes.records[0].status, 'resolved')
  assert.equal(dnsRes.records[1].status, 'nodata')
})

test('F06, F08 & F14: offline probe/preflight, capture filter, and deploy preflight/health parsers', () => {
  const probe = parseOfflineProbe(
    'WYL_OFFLINE_PROBE_BEGIN\nOS=Ubuntu 24.04.5 LTS\nID=ubuntu\nARCH=aarch64\nKERNEL=6.8.0\nFMT=deb\nMGR=apt-get · dpkg\nFREE_KB=1048576\nPRIV=1\nPRIV_DETAIL=sudo 免密授权\nWYL_OFFLINE_PROBE_END',
    'lab',
    '127.0.0.1',
  )
  assert.equal(probe.pkgFormat, 'deb')
  assert.equal(probe.hasPrivilege, true)

  const offFail = parseOfflinePreflight(
    'WYL_OFF_PRE_BEGIN\n---SHA---\n' + 'a'.repeat(64) + '  /tmp/wyl-offline-1/pkg.deb\n---DRYRUN---\ndpkg: dependency problems prevent configuration of pkg:\n pkg depends on libmissing (>= 1.0).\nDRYRUN_RC=1\nWYL_OFF_PRE_END',
    '1',
    '/tmp/wyl-offline-1',
    [{ name: 'pkg.deb', sha256: 'a'.repeat(64) }],
  )
  assert.equal(offFail.passed, false)
  assert.ok(offFail.missingDependencies.length > 0)

  const expr = buildCaptureFilterExpr({
    iface: 'eth0',
    protocol: 'tcp',
    peerHost: '127.0.0.1',
    port: '8080',
    excludeCurrentSsh: true,
    sshPort: 2222,
    durationSec: 30,
    maxSizeMiB: 20,
  })
  assert.equal(expr, 'tcp and host 127.0.0.1 and port 8080 and not (tcp port 2222)')

  const capPf = parseCapturePreflight(
    'WYL_CAP_PRE_BEGIN\nOS=Ubuntu 24.04\nTCPDUMP=1\nVER=tcpdump 4.99\nTIMEOUT=1\nPERM=1\nPERM_NOTE=sudo\n---IFACES---\nlo\neth0\nWYL_CAP_PRE_END',
    'lab',
    '127.0.0.1',
  )
  assert.equal(capPf.tcpdumpAvailable, true)
  assert.ok(capPf.interfaces.includes('eth0'))

  const depPf = parseDeployPreflight(
    'WYL_DEP_PRE_BEGIN\nOS=Ubuntu 24.04\nDIR_EXISTS=1\nWRITABLE=0\nFREE_KB=500000\nCURRENT_VER=2.8.3\nSVC_STATUS=active\nWYL_DEP_PRE_END',
    { hostId: 'h1', hostName: 'lab', hostAddr: '127.0.0.1', sessionTabId: 't1' },
  )
  assert.equal(depPf.passed, false)
  assert.match(depPf.error, /无写入权限/)

  const env: EnvironmentConfig = {
    id: 'e1',
    name: 'prod',
    kind: 'prod',
    hostIds: [],
    deployDir: '/opt/demo-app',
    targetFileName: 'app.jar',
    serviceName: 'demo-app',
    restartCommand: '',
    healthCheck: { ...DEFAULT_HEALTH_CHECK },
  }
  assert.equal(parseHealthCheck('{"status":"UP","version":"2.8.4"}\nWYL_HTTP_CODE=200', env).ok, true)
  assert.equal(parseHealthCheck('{"status":"DOWN","version":"2.8.5"}\nWYL_HTTP_CODE=503', env).ok, false)
})

test('Phase 2: R04 semantic log, R36 asciinema v2 & RTF, R38 effective transfer speed', async () => {
  const {
    classifyLogLine,
    computeEffectiveTransferMetrics,
    exportRecordingToRtf,
    parseAsciicastV2,
    serializeAsciicastV2,
  } = await import('../src/core/advancedOps.ts')

  assert.equal(classifyLogLine('2026 ERROR BindException: Address already in use'), 'error')
  assert.equal(classifyLogLine('WARN connection timed out, retrying'), 'warn')
  assert.equal(classifyLogLine('Active: active (running) 200 OK'), 'ok')
  assert.equal(classifyLogLine('# comment line'), 'dim')
  assert.equal(classifyLogLine('plain output text'), 'normal')

  const rec = {
    id: 'rec-1',
    title: 'web-01 巡检',
    hostName: 'web-01',
    width: 100,
    height: 30,
    startedAt: '2026-12-20 00:10:00',
    durationSec: 2.5,
    events: [
      { time: 0.1, type: 'o' as const, data: '\x1b[32mops@web-01\x1b[0m$ uptime\r\n' },
      { time: 2.5, type: 'o' as const, data: 'load average: 0.10\r\n' },
    ],
  }
  const cast = serializeAsciicastV2(rec)
  const parsed = parseAsciicastV2(cast)
  assert.equal(parsed.title, 'web-01 巡检')
  assert.equal(parsed.events.length, 2)
  assert.equal(parsed.durationSec, 2.5)
  const rtf = exportRecordingToRtf(rec)
  assert.ok(rtf.startsWith('{\\rtf1\\ansi'))
  assert.ok(rtf.includes('\\cf2 ') && rtf.includes('uptime'))

  // R38: 100MB total, resumed from 50MB base, paused for 10s out of 15s elapsed => 5s active for 25MB newly transferred = 5 MB/s, ETA = 5s
  const m = computeEffectiveTransferMetrics({
    startedAtMs: 0,
    pausedTotalMs: 10_000,
    nowMs: 15_000,
    baseBytes: 50_000_000,
    currentBytes: 75_000_000,
    totalBytes: 100_000_000,
  })
  assert.equal(m.effectiveBytes, 25_000_000)
  assert.equal(m.activeSeconds, 5)
  assert.equal(m.speedBps, 5_000_000)
  assert.equal(m.etaSec, 5)
})

test('Phase 2: R40 batch import/export sanitization, R30 XTerminal parse, R19 alert rules & Section 3.5 parsers', async () => {
  const {
    evaluateAlertRules,
    exportSessionsSanitizedJson,
    parseDetailedMonitor,
    parseRemoteHttp,
    parseRemoteMtr,
    parseRemoteNetworkDetail,
    parseRemoteTls,
    parseRemoteTraceroute,
    parseXTerminalClipboard,
    previewBatchSessionImport,
  } = await import('../src/core/advancedOps.ts')

  const existing = [{
    id: 'h1', name: 'app-1', host: '192.168.1.10', port: 22, protocol: 'ssh' as const,
    username: 'ops', auth: 'password' as const, keyPath: '', groupId: 'g1', tags: ['web'], favorite: false, lastUsedAt: null,
  }]
  const exported = exportSessionsSanitizedJson(existing, [{ id: 'g1', name: '生产', envKind: 'prod', description: '' }])
  assert.ok(!exported.includes('password":'))
  const preview = previewBatchSessionImport(JSON.stringify({
    sessions: [
      { name: 'app-1', protocol: 'ssh', host: '192.168.1.10', port: 22, username: 'ops', tags: ['web'] },
      { name: 'app-1-newtag', protocol: 'ssh', host: '192.168.1.10', port: 22, username: 'ops', tags: ['api'] },
      { name: 'app-2', protocol: 'ssh', host: '192.168.1.11', port: 22, username: 'ops', tags: ['db'] },
      { name: 'bad', protocol: 'ssh', host: '', port: 99999, username: '' },
    ],
  }), existing)
  assert.equal(preview[0].status, 'duplicate')
  assert.equal(preview[1].status, 'tag_conflict')
  assert.equal(preview[2].status, 'valid')
  assert.equal(preview[3].status, 'invalid')

  const xt = parseXTerminalClipboard('name: edge-1\nhost: 192.168.9.9\nport: 2222\nuser: ops\npassword: NEVER_STORE\ncustomFlag: yes')
  assert.equal(xt.items.length, 1)
  assert.equal(xt.items[0].port, 2222)
  assert.deepEqual(xt.unrecognizedFields, ['customFlag'])
  assert.ok(!JSON.stringify(xt).includes('NEVER_STORE'))

  // R19 alert trigger after continuous duration, deduplicated while firing, recovers below recoveryThreshold
  const rules = [{ id: 'r1', hostId: '', metric: 'cpu' as const, threshold: 80, recoveryThreshold: 70, durationSec: 10, enabled: true, silenced: false }]
  const trackers = new Map()
  assert.equal(evaluateAlertRules(rules, 'h1', 'app-1', { cpu: 85, memPct: 40, diskPct: 30, rxMbps: 1 }, trackers, 1000).length, 0)
  const fire = evaluateAlertRules(rules, 'h1', 'app-1', { cpu: 88, memPct: 40, diskPct: 30, rxMbps: 1 }, trackers, 12_000)
  assert.equal(fire.length, 1)
  assert.equal(fire[0].state, 'firing')
  assert.equal(evaluateAlertRules(rules, 'h1', 'app-1', { cpu: 90, memPct: 40, diskPct: 30, rxMbps: 1 }, trackers, 18_000).length, 0)
  assert.equal(evaluateAlertRules(rules, 'h1', 'app-1', { cpu: 75, memPct: 40, diskPct: 30, rxMbps: 1 }, trackers, 20_000).length, 0)
  const rec = evaluateAlertRules(rules, 'h1', 'app-1', { cpu: 65, memPct: 40, diskPct: 30, rxMbps: 1 }, trackers, 25_000)
  assert.equal(rec.length, 1)
  assert.equal(rec[0].state, 'recovered')

  // Section 3.5 & R18/R20 parsers
  const tr = parseRemoteTraceroute(' 1  10.0.0.1  1.12 ms  1.25 ms\n 2  * * *', '1.1.1.1', 'lab')
  assert.equal(tr.hops.length, 2)
  assert.equal(tr.hops[0].status, 'ok')
  assert.equal(tr.hops[1].status, 'timeout')

  const mtr = parseRemoteMtr('  1.|-- 10.0.0.1  0.0%  5  1.1  1.2  0.9  1.8', '1.1.1.1', 'lab')
  assert.equal(mtr.hops.length, 1)
  assert.equal(mtr.hops[0].avgMs, 1.2)

  const http = parseRemoteHttp('{"status":"UP"}\nWYL_HTTP_META=200|0|1.1|0.002|0.005|0.000|0.012|0.015', 'http://127.0.0.1:8080/health', 'lab')
  assert.equal(http.statusCode, 200)
  assert.equal(http.timings.totalMs, 15)

  const tls = parseRemoteTls('Protocol : TLSv1.3\nCipher : TLS_AES_256_GCM_SHA384\nVerify return code: 0 (ok)\nsubject=CN = example.com\nissuer=CN = Test CA\nnotBefore=Jan  1 00:00:00 2026 GMT\nnotAfter=Dec 31 23:59:59 2027 GMT\nSHA256 Fingerprint=AA:BB:CC', 'example.com', 443, 'lab')
  assert.equal(tls.authorized, true)
  assert.equal(tls.protocol, 'TLSv1.3')

  const netDet = parseRemoteNetworkDetail('WYL_NETDET_BEGIN\n---ADDR---\nlo UNKNOWN 127.0.0.1/8\neth0 UP 172.17.0.2/16\n---ROUTE---\ndefault via 172.17.0.1 dev eth0\n---SOCK---\ntcp LISTEN 0 50 127.0.0.1:8080 0.0.0.0:* users:(("java",pid=1))\nWYL_NETDET_END')
  assert.equal(netDet.interfaces.length, 2)
  assert.equal(netDet.interfaces[0].isVirtual, true)
  assert.equal(netDet.routes[0].via, '172.17.0.1')
  assert.equal(netDet.sockets[0].local, '127.0.0.1:8080')

  const detMon = parseDetailedMonitor('WYL_DETMON_BEGIN\n---MOUNTS---\n/dev/vda1 ext4 1048576 262144 786432 25% /\n---DISK0---\nvda 100 200\n---NIC0---\neth0 1000 500\nlo 10 10\n---DISK1---\nvda 110 220\n---NIC1---\neth0 2024 1012\nlo 10 10\n---ADDR---\neth0 UP 10.0.0.2/24\nWYL_DETMON_END')
  assert.equal(detMon.mounts[0].usePct, 25)
  assert.equal(detMon.blockIo[0].readBps, 5120)
  assert.equal(detMon.blockIo[0].writeBps, 10240)
  assert.equal(detMon.nics.find(n => n.name === 'eth0')?.rxBps, 1024)
})

test('R04 live terminal highlighter: colors Java/MyBatis/syslog content losslessly and bypasses vim/alt-screen & server colors', async () => {
  const { TerminalHighlighter } = await import('../src/core/termHighlight.ts')
  const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  const hl = new TerminalHighlighter(true)

  const sample =
    '12月 20 10:20:00 testhost nohup[12001]: 2026-12-20 10:20:00.005 [][] [quartzScheduler_Worker-5] DEBUG org.example.dao.ConfigDao.selectOne\r\n'
    + '12月 20 10:20:00 testhost nohup[12001]: - ==> Preparing: SELECT `key` FROM demo_config WHERE enabled=1\r\n'
    + '12月 20 10:20:00 testhost nohup[12001]: - ==> Parameters: Demo_Threshold(String) ERROR 192.0.2.76\r\n'
  const colored = hl.process(sample)
  assert.equal(strip(colored), sample, 'Stripping ANSI must yield exact original text byte-for-byte')
  assert.ok(colored.includes('\x1b[90m12月 20 10:20:00'), 'Timestamp should be dim gray')
  assert.ok(colored.includes('\x1b[35mnohup[12001]'), 'Process[PID] should be magenta')
  assert.ok(colored.includes('\x1b[35m[quartzScheduler_Worker-5]'), 'Thread bracket should be magenta')
  assert.ok(colored.includes('\x1b[36mDEBUG'), 'DEBUG should be cyan')
  assert.ok(colored.includes('\x1b[33morg.example.dao.ConfigDao.selectOne'), 'Class path should be yellow')
  assert.ok(colored.includes('\x1b[96m==> Preparing:'), 'MyBatis Preparing should be bright cyan')
  assert.ok(colored.includes('\x1b[34mSELECT'), 'SQL SELECT should be blue')
  assert.ok(colored.includes('\x1b[92m`key`'), 'Backtick identifier should be bright green')
  assert.ok(colored.includes('\x1b[92mDemo_Threshold(String)'), 'Typed param should be bright green')
  assert.ok(colored.includes('\x1b[1;31mERROR'), 'ERROR should be bold red')
  assert.ok(colored.includes('\x1b[94m192.0.2.76'), 'IP should be bright blue')

  // Must NOT re-color text inside server-colored ANSI span
  const serverColored = '\x1b[32mERROR inside green\x1b[0m'
  assert.equal(hl.process(serverColored), serverColored)

  // Must NOT touch content inside alternate screen (vim/top/htop)
  assert.equal(hl.process('\x1b[?1049hERROR in vim\x1b[?1049l'), '\x1b[?1049hERROR in vim\x1b[?1049l')
  // And resumes after exiting alternate screen!
  assert.ok(hl.process('ERROR after vim').includes('\x1b[1;31mERROR'))

  // Short interactive keystrokes pass untouched with zero delay
  assert.equal(hl.process('ls'), 'ls')
  // A final prompt is often a short string immediately following a control sequence.
  assert.equal(hl.process('\x1b[?2004h$ '), '\x1b[?2004h$ ')
  assert.equal(hl.process('\x1b[?20'), '')
  assert.equal(hl.process('04h# '), '\x1b[?2004h# ')
  assert.equal(hl.process('\x1b[32mops\x1b[0m$ '), '\x1b[32mops\x1b[0m$ ')
  assert.ok(hl.process('[::]:8010->8010/tcp').includes('\x1b[94m[::]:8010'))
  const metrics = hl.process('load=12.5 elapsed:300ms 192.0.2.1:22 image-99')
  assert.ok(metrics.includes('load=\x1b[93m12.5'))
  assert.ok(metrics.includes('elapsed:\x1b[93m300ms'))
  assert.ok(metrics.includes('\x1b[94m192.0.2.1:22'))
  assert.ok(metrics.endsWith('image-99'))
})

test('Terminal defaults migrate the former fixed spacing and preserve other customizations', () => {
  const prefs = normalizeStore({ preferences: { terminalLineHeight: 1.55, terminalFontSize: 16 } }).preferences
  assert.equal(prefs.terminalLineHeight, 1.2)
  assert.equal(prefs.terminalFontSize, 16)
  assert.equal(prefs.terminalCompactDocker, true)
  const custom = normalizeStore({ preferences: { terminalLineHeight: 1.35, terminalCompactDocker: false } }).preferences
  assert.equal(custom.terminalLineHeight, 1.35)
  assert.equal(custom.terminalCompactDocker, false)
})

test('Wide Docker rows keep IDs with names and wrap only between port mappings across PTY chunks', () => {
  const ports = ['0.0.0.0:554->554/tcp', '[::]:554->554/tcp', '127.0.0.1:8088-8089->8088-8089/tcp', '53/udp']
  const format = (values: string[]) => values.map((v, i) => v.padEnd([15, 16, 24, 16, 25, 110, 0][i])).join('')
  const original = [
    '$ docker ps',
    '\x1b[?2004l\r' + format(['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES']),
    format(['0123456789ab', 'media:latest', '"server  --run …"', '6 hours ago', 'Up 3 minutes (healthy)', ports.join(', '), 'gateway']),
    format(['abcdef000123', 'redis:alpine', '"redis-server"', '6 months ago', 'Up 3 minutes', '', 'cache']),
    '\x1b[?2004h$ ',
  ].join('\r\n')
  function display(chunks: string[], cols = 80, enabled = true) {
    let output = ''
    const layout = new DockerTableLayout(text => { output += text })
    for (const chunk of chunks) layout.push(chunk, cols, enabled)
    layout.reset()
    return output
  }
  const compact = display([original])
  for (const cols of [50, 80, 132]) {
    const text = display([original], cols)
    const rows = text.split('\r\n')
    assert.ok(rows.every(line => line.length <= cols && line.trim()))
    assert.match(rows[1], /^\x1b\[\?2004l\rCONTAINER ID.*NAMES$/)
    assert.match(rows[2], /^0123456789ab.*gateway$/)
    assert.ok(rows.some(line => /^abcdef000123.*cache$/.test(line)))
    for (const value of [...ports, '"server  --run …"', '6 hours ago', 'Up 3 minutes (healthy)', 'media:latest', 'redis:alpine']) {
      assert.ok(text.includes(value), value)
    }
    assert.equal(rows.at(-1), '\x1b[?2004h$ ')
  }
  assert.equal(display([...original]), compact)
  assert.equal(display([original], 250), original)
  assert.equal(display([original], 80, false), original)
  const alt = '\x1b[?1049h' + original + '\x1b[?1049l'
  assert.equal(display([alt]), alt)
  const log = 'CONTAINER ID   IMAGE   PORTS   NAMES\r\n' + 'x'.padEnd(500) + 'tail\r\n'
  assert.equal(display([log]), log)
  let interactive = ''
  const layout = new DockerTableLayout(text => { interactive += text })
  layout.push('$ ', 80, true)
  layout.push('C', 80, true)
  assert.equal(interactive, '$ C')
})

test('R13 & R11: code editor syntax tokenization, line diff, and transient transfer error classification', async () => {
  const {
    computeLineDiff,
    detectLanguage,
    isTransientTransferError,
    tokenizeCodeLine,
  } = await import('../src/core/editorTools.ts')

  assert.equal(detectLanguage('application.yml'), 'yaml')
  assert.equal(detectLanguage('package.json'), 'json')
  assert.equal(detectLanguage('nginx.conf'), 'ini')
  assert.equal(detectLanguage('deploy.sh'), 'shell')
  assert.equal(detectLanguage('init.sql'), 'code')
  assert.equal(detectLanguage('README.txt'), 'plain')

  const yamlLine = '  port: 8080 # service port'
  const yamlToks = tokenizeCodeLine(yamlLine, 'yaml')
  assert.equal(yamlToks.map(t => t.text).join(''), yamlLine)
  assert.ok(yamlToks.some(t => t.kind === 'key' && t.text === 'port'))
  assert.ok(yamlToks.some(t => t.kind === 'number' && t.text === '8080'))
  assert.ok(yamlToks.some(t => t.kind === 'comment' && t.text.includes('# service port')))

  const jsonLine = '  "enabled": true,'
  const jsonToks = tokenizeCodeLine(jsonLine, 'json')
  assert.equal(jsonToks.map(t => t.text).join(''), jsonLine)
  assert.ok(jsonToks.some(t => t.kind === 'key' && t.text === '"enabled"'))
  assert.ok(jsonToks.some(t => t.kind === 'keyword' && t.text === 'true'))

  const sqlLine = 'SELECT `id` FROM users WHERE active = 1'
  const sqlToks = tokenizeCodeLine(sqlLine, 'code')
  assert.equal(sqlToks.map(t => t.text).join(''), sqlLine)
  assert.ok(sqlToks.some(t => t.kind === 'keyword' && t.text === 'SELECT'))

  const diff = computeLineDiff('line1\noldLine\nline3', 'line1\nnewLine\nline3\nline4')
  assert.ok(diff.some(d => d.kind === 'equal' && d.text === 'line1'))
  assert.ok(diff.some(d => d.kind === 'removed' && d.text === 'oldLine'))
  assert.ok(diff.some(d => d.kind === 'added' && d.text === 'newLine'))
  assert.ok(diff.some(d => d.kind === 'added' && d.text === 'line4'))

  // R11: only transient network errors may auto-retry; auth/permission/conflict/integrity MUST NOT retry
  assert.equal(isTransientTransferError('ECONNRESET: socket hang up'), true)
  assert.equal(isTransientTransferError('ETIMEDOUT while writing chunk'), true)
  assert.equal(isTransientTransferError('连接已断开 (Broken pipe)'), true)
  assert.equal(isTransientTransferError('Permission denied'), false)
  assert.equal(isTransientTransferError('身份认证失败'), false)
  assert.equal(isTransientTransferError('SHA-256 校验失败，文件可能已损坏'), false)
  assert.equal(isTransientTransferError('目标文件已存在（冲突）'), false)
  assert.equal(isTransientTransferError('用户已取消传输'), false)
})

test('R35, M05/M06 & F11: WCAG contrast audit across all 5x2 terminal themes, shortcut conflict detection, and extended DNS', async () => {
  const { TERMINAL_COLOR_SCHEMES } = await import('../src/core/termHighlight.ts')
  const { DEFAULT_SHORTCUTS, detectShortcutConflicts } = await import('../src/core/store.ts')
  const { buildRemoteDnsCommand, parseRemoteDns } = await import('../src/core/remoteOps.ts')

  // Helper: WCAG 2.1 relative luminance & contrast ratio
  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '')
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ]
  }
  const relLum = (hex: string) => {
    const [r, g, b] = hexToRgb(hex).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (c1: string, c2: string) => {
    const l1 = relLum(c1)
    const l2 = relLum(c2)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }

  for (const scheme of TERMINAL_COLOR_SCHEMES) {
    for (const mode of ['dark', 'light'] as const) {
      const pal = scheme[mode]
      const fgRatio = contrast(pal.foreground, pal.background)
      assert.ok(fgRatio >= 7.0, `${scheme.id}/${mode} foreground contrast ${fgRatio.toFixed(2)} < 7.0`)
      const dimRatio = contrast(pal.brightBlack, pal.background)
      assert.ok(dimRatio >= 3.0, `${scheme.id}/${mode} brightBlack (dim) contrast ${dimRatio.toFixed(2)} < 3.0`)
      for (const hue of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan']) {
        const ratio = contrast(pal[hue], pal.background)
        assert.ok(ratio >= 3.0, `${scheme.id}/${mode} ANSI ${hue} contrast ${ratio.toFixed(2)} < 3.0`)
      }
    }
  }

  // M05 / M06 shortcut conflict detection
  assert.equal(detectShortcutConflicts(DEFAULT_SHORTCUTS).length, 0)
  const dupConflicts = detectShortcutConflicts({ ...DEFAULT_SHORTCUTS, newConnection: 'Mod+K' })
  assert.ok(dupConflicts.some(c => c.kind === 'duplicate'))
  const termConflicts = detectShortcutConflicts({ ...DEFAULT_SHORTCUTS, focusMode: 'Ctrl+C' })
  assert.ok(termConflicts.some(c => c.kind === 'terminal_reserved' && c.actionId === 'focusMode'))

  // F11 extended DNS command + parser (CNAME / MX / TXT / NS + custom server)
  const cmd = buildRemoteDnsCommand('example.com', 'MX', '223.5.5.5')
  assert.ok(cmd.includes('223.5.5.5') && cmd.includes('query_one MX'))
  const parsed = parseRemoteDns('RESOLVER=223.5.5.5\nREC=MX|NOERROR|10 mail.example.com.|300|12\nREC=TXT|NOERROR|"v=spf1 -all"|600|8\n', 'example.com', 'lab')
  assert.equal(parsed.resolver, '223.5.5.5')
  assert.equal(parsed.records.length, 2)
  assert.equal(parsed.records[0].type, 'MX')
  assert.equal(parsed.records[0].values[0], '10 mail.example.com.')
  assert.equal(parsed.records[1].type, 'TXT')
})

test('iOS WKWebView and HarmonyOS ArkWeb bridge JSON-RPC invoke & event dispatch', async () => {
  const { bridge } = await import('../src/platform/bridge.ts')
  const origWindow = (globalThis as { window?: unknown }).window
  try {
    // 1. Test iOS webkit.messageHandlers.wylIos + __wylIosReceive
    const mockWinIos: Record<string, unknown> = {
      webkit: {
        messageHandlers: {
          wylIos: {
            postMessage: (raw: string) => {
              const req = JSON.parse(raw)
              queueMicrotask(() => {
                const recv = mockWinIos.__wylIosReceive as ((s: string) => void) | undefined
                recv?.(JSON.stringify({ id: req.id, result: { platform: 'ios', method: req.method } }))
              })
            },
          },
        },
      },
    }
    ;(globalThis as { window?: unknown }).window = mockWinIos
    // Re-attach inbound receiver hooks on fresh mock window
    ;(bridge as unknown as { initialized: boolean }).initialized = false
    assert.equal(bridge.kind, 'ios')
    assert.equal(bridge.isIos, true)
    assert.equal(bridge.isMobileNative, true)
    const iosRes = await bridge.invoke<{ platform: string; method: string }>('secretStatus')
    assert.equal(iosRes.platform, 'ios')
    assert.equal(iosRes.method, 'secretStatus')

    // 2. Test HarmonyOS WylHarmony.postMessage + __wylHarmonyReceive + push event
    const receivedEvents: unknown[] = []
    const mockWinHm: Record<string, unknown> = {
      WylHarmony: {
        postMessage: (raw: string) => {
          const req = JSON.parse(raw)
          queueMicrotask(() => {
            const recv = mockWinHm.__wylHarmonyReceive as ((s: string) => void) | undefined
            recv?.(JSON.stringify({ id: req.id, result: { platform: 'harmonyos', ok: true } }))
            recv?.(JSON.stringify({ event: 'data', session: 'hm-1', data: 'hello-hm' }))
          })
        },
      },
    }
    ;(globalThis as { window?: unknown }).window = mockWinHm
    ;(bridge as unknown as { initialized: boolean }).initialized = false
    const unsub = bridge.onEvent(ev => receivedEvents.push(ev))
    assert.equal(bridge.kind, 'harmonyos')
    assert.equal(bridge.isHarmony, true)
    assert.equal(bridge.isMobileNative, true)
    const hmRes = await bridge.invoke<{ platform: string; ok: boolean }>('knownHostsList')
    assert.equal(hmRes.platform, 'harmonyos')
    assert.equal(hmRes.ok, true)
    await new Promise(r => setTimeout(r, 10))
    assert.ok(receivedEvents.some(e => (e as { event?: string; data?: string }).event === 'data' && (e as { data?: string }).data === 'hello-hm'))
    unsub()
  } finally {
    ;(globalThis as { window?: unknown }).window = origWindow
    ;(bridge as unknown as { initialized: boolean }).initialized = false
  }
})

test('Env Deploy: catalog, inventory/preflight/verify parsers, bash -n syntax across all 11 components, validation & secret redaction', async () => {
  const { execFileSync } = await import('node:child_process')
  const {
    buildComponentInstallScript,
    buildEnvCleanupCommand,
    buildEnvComponentVerifyCommand,
    buildEnvDeployPreflightCommand,
    createDefaultEnvComponent,
    ENV_COMPONENT_CATALOG,
    ENV_STACK_PRESETS,
    parseEnvComponentVerify,
    parseEnvDeployPreflight,
    parseHostEnvInventory,
    sanitizeEnvDeployLog,
    wrapInstallScriptForExec,
  } = await import('../src/core/envDeploy.ts')
  const { normalizeStore } = await import('../src/core/store.ts')

  // 1. Catalog coverage: OSS + Xinchuang + Custom
  const kinds = new Set(ENV_COMPONENT_CATALOG.map(c => c.kind))
  for (const required of ['openjdk', 'nginx', 'redis', 'mysql', 'postgresql', 'tongrds', 'kingbase', 'dameng', 'xugu', 'tongweb', 'custom'] as const) {
    assert.ok(kinds.has(required), `Catalog missing ${required}`)
  }
  for (const xc of ['tongrds', 'kingbase', 'dameng', 'xugu', 'tongweb'] as const) {
    const tpl = ENV_COMPONENT_CATALOG.find(c => c.kind === xc)!
    assert.equal(tpl.xinchuang, true)
    assert.equal(tpl.supportsLicense, true)
    assert.equal(tpl.supportedSources.includes('online_repo'), false, `${xc} must not offer public online_repo`)
  }
  assert.ok(ENV_STACK_PRESETS.every(p => p.kinds.every(k => kinds.has(k))))

  // 2. Host inventory parser (Kylin V10 aarch64 fixture)
  const inv = parseHostEnvInventory(
    [
      'WYL_ENV_INV_BEGIN',
      'OS=Kylin Linux Advanced Server V10 (Lance)',
      'ID=kylin',
      'ARCH=aarch64',
      'KERNEL=4.19.90-52.22.v2207.ky10.aarch64',
      'MGR=dnf',
      'PRIV=1',
      'PRIV_DETAIL=root 直接执行',
      'PORTS=22,80,5236,6379',
      'COMP=openjdk|1|openjdk version "17.0.10"|n/a',
      'COMP=nginx|1|nginx version: nginx/1.24.0|active',
      'COMP=redis|0||',
      'COMP=mysql|0||',
      'COMP=postgresql|0||',
      'COMP=tongrds|1|已检测到 TongRDS 目录/进程|active',
      'COMP=kingbase|0||',
      'COMP=dameng|1|/opt/dmdbms/bin/dmserver|active',
      'COMP=xugu|0||',
      'COMP=tongweb|0||',
      'WYL_ENV_INV_END',
    ].join('\n'),
    { hostId: 'h-ky10', hostName: 'kylin-01', hostAddr: '192.0.2.76' },
  )
  assert.equal(inv.arch, 'aarch64')
  assert.equal(inv.pkgManager, 'dnf')
  assert.equal(inv.hasPrivilege, true)
  assert.equal(inv.items.find(i => i.kind === 'dameng')?.installed, true)
  assert.deepEqual(inv.items.find(i => i.kind === 'dameng')?.listeningPorts, [5236])
  assert.equal(inv.items.find(i => i.kind === 'tongrds')?.serviceStatus, 'active')
  assert.equal(inv.items.find(i => i.kind === 'kingbase')?.installed, false)

  // 3. Preflight command & parser: warnings vs blockers
  const dm8 = createDefaultEnvComponent('dameng', {
    id: 'c-dm8',
    installSource: 'remote_path',
    remotePackagePath: '/opt/soft/dm8.iso',
    licenseSource: 'remote',
    remoteLicensePath: '/opt/soft/dm.key',
  })
  const tongrds = createDefaultEnvComponent('tongrds', {
    id: 'c-rds',
    installSource: 'offline_package',
    localPackagePath: '/tmp/TongRDS.tar.gz',
    localPackageName: 'TongRDS.tar.gz',
    localPackageSize: 1024 * 1024,
    localPackageSha256: 'a'.repeat(64),
  })
  const preCmd = buildEnvDeployPreflightCommand([dm8, tongrds])
  assert.ok(preCmd.includes('WYL_ENV_PRE_BEGIN'))

  const preWarnOnly = parseEnvDeployPreflight(
    [
      'WYL_ENV_PRE_BEGIN',
      'OS=openEuler 22.03 LTS',
      'ARCH=x86_64',
      'MGR=dnf',
      'PRIV=1',
      'PRIV_DETAIL=root 直接执行',
      'TMP_KB=2048000',
      'OPT_KB=10485760',
      'CHK=c-dm8|1|tcp LISTEN 0 128 *:5236|1|0|1|1',
      'CHK=c-rds|0||0|0|-1|-1',
      'WYL_ENV_PRE_END',
    ].join('\n'),
    { hostId: 'h1', hostName: 'oe-1', hostAddr: '192.0.2.91', sessionTabId: 't1', components: [dm8, tongrds] },
  )
  assert.equal(preWarnOnly.passed, true)
  assert.match(preWarnOnly.checks[0].warning, /端口 5236/)
  assert.match(preWarnOnly.checks[0].warning, /非空/)

  const preBlocked = parseEnvDeployPreflight(
    [
      'WYL_ENV_PRE_BEGIN',
      'OS=openEuler 22.03 LTS',
      'ARCH=x86_64',
      'MGR=dnf',
      'PRIV=0',
      'PRIV_DETAIL=需要 root 或免密 sudo 权限',
      'TMP_KB=2048000',
      'OPT_KB=10485760',
      'CHK=c-dm8|0||0|0|0|0',
      'CHK=c-rds|0||0|0|-1|-1',
      'WYL_ENV_PRE_END',
    ].join('\n'),
    { hostId: 'h1', hostName: 'oe-1', hostAddr: '192.0.2.91', sessionTabId: 't1', components: [dm8, tongrds] },
  )
  assert.equal(preBlocked.passed, false)
  assert.match(preBlocked.checks[0].blockingError, /远端安装包不存在/)
  assert.match(preBlocked.checks[0].blockingError, /远端授权文件不存在/)

  // 4. Generated scripts pass `bash -n` syntax validation across ALL 11 component kinds & avoid plaintext secret baking
  const secretValue = "Dm8!Pass'Word$99"
  for (const tpl of ENV_COMPONENT_CATALOG) {
    const comp = createDefaultEnvComponent(tpl.kind, {
      installSource: tpl.defaultSource,
      localPackagePath: tpl.defaultSource === 'offline_package' ? '/tmp/pkg.tar.gz' : '',
      localPackageName: tpl.defaultSource === 'offline_package' ? 'pkg.tar.gz' : '',
      localPackageSha256: tpl.defaultSource === 'offline_package' ? 'b'.repeat(64) : '',
      remotePackagePath: tpl.defaultSource === 'remote_path' ? '/opt/soft/pkg.iso' : '',
      licenseSource: tpl.supportsLicense ? 'remote' : 'none',
      remoteLicensePath: tpl.supportsLicense ? '/opt/soft/license.dat' : '',
    })
    const script = buildComponentInstallScript(comp, {
      stagingDir: '/tmp/wyl-env-test1',
      uploadedPackageRemotePath: '/tmp/wyl-env-test1/pkg.tar.gz',
      uploadedLicenseRemotePath: '/tmp/wyl-env-test1/license.dat',
      expectedPackageSha256: comp.localPackageSha256,
      runtimeSecret: secretValue,
    })
    // Generated script body MUST NEVER bake plaintext password directly
    assert.ok(!script.includes(secretValue), `${tpl.kind} script must reference $WYL_SECRET instead of literal secret`)
    // Validate syntax with real bash -n
    execFileSync('bash', ['-n'], { input: script, stdio: ['pipe', 'pipe', 'pipe'] })
    const wrapped = wrapInstallScriptForExec(script, secretValue)
    assert.ok(wrapped.includes('WYL_SECRET='))
  }

  // Specific assertions for Xinchuang components
  const dmScript = buildComponentInstallScript(dm8, {
    stagingDir: '/tmp/wyl-env-dm',
    uploadedPackageRemotePath: '',
    uploadedLicenseRemotePath: '',
    expectedPackageSha256: '',
  })
  assert.ok(dmScript.includes('DMInstall.bin') && dmScript.includes('dminit') && dmScript.includes('dm_service_installer.sh'))

  const kb = createDefaultEnvComponent('kingbase', {
    installSource: 'remote_path',
    remotePackagePath: '/opt/soft/KingbaseES_V8R6.iso',
    licenseSource: 'remote',
    remoteLicensePath: '/opt/soft/license.dat',
    extraOptions: { dbMode: 'ORACLE', dbUser: 'system', encoding: 'UTF8', caseInsensitive: 'YES' },
  })
  const kbScript = buildComponentInstallScript(kb, {
    stagingDir: '/tmp/wyl-env-kb',
    uploadedPackageRemotePath: '',
    uploadedLicenseRemotePath: '',
    expectedPackageSha256: '',
  })
  assert.ok(kbScript.includes('setup.sh') && kbScript.includes('DB_MODE=ORACLE') && kbScript.includes('KB_LICENSE_PATH='))

  const xugu = createDefaultEnvComponent('xugu', {
    installSource: 'offline_package',
    localPackagePath: '/tmp/XuguServer.tar.gz',
    localPackageName: 'XuguServer.tar.gz',
    localPackageSha256: 'c'.repeat(64),
  })
  const xuguScript = buildComponentInstallScript(xugu, {
    stagingDir: '/tmp/wyl-env-xg',
    uploadedPackageRemotePath: '/tmp/wyl-env-xg/XuguServer.tar.gz',
    uploadedLicenseRemotePath: '',
    expectedPackageSha256: 'c'.repeat(64),
  })
  assert.ok(xuguScript.includes('WYL_SHA_MISMATCH') && xuguScript.includes('xugu.ini'))

  // 5. Validation guards against injection & unsafe cleanup paths
  assert.throws(() => buildEnvCleanupCommand('/opt/dmdbms'))
  assert.ok(buildEnvCleanupCommand('/tmp/wyl-env-abc123').includes('/tmp/wyl-env-abc123'))
  assert.throws(() =>
    buildComponentInstallScript(
      createDefaultEnvComponent('redis', { extraOptions: { bindAddr: '0.0.0.0; rm -rf /', maxMemory: '1024mb', appendonly: 'yes' } }),
      { stagingDir: '/tmp/wyl-env-1', uploadedPackageRemotePath: '', uploadedLicenseRemotePath: '', expectedPackageSha256: '' },
    ),
  )

  // 6. Verify command & parser
  const verCmd = buildEnvComponentVerifyCommand(dm8)
  assert.ok(verCmd.includes('WYL_ENV_VER_BEGIN'))
  assert.equal(parseEnvComponentVerify('WYL_ENV_VER_BEGIN\nOK=1\nDETAIL=服务 active 运行中，端口 5236 已监听\nWYL_ENV_VER_END', 0, dm8).ok, true)
  assert.equal(parseEnvComponentVerify('WYL_ENV_VER_BEGIN\nOK=0\nDETAIL=服务状态 inactive，端口 5236 未监听\nWYL_ENV_VER_END', 0, dm8).ok, false)

  // 7. Secret sanitization & store backward compatibility
  const dirtyLog = `SYSDBA_PWD=SuperSecret99 DB_PASS=KbPass88 requirepass RedisPwd77 custom=${secretValue}`
  const cleanLog = sanitizeEnvDeployLog(dirtyLog, [secretValue])
  assert.ok(!cleanLog.includes('SuperSecret99'))
  assert.ok(!cleanLog.includes('KbPass88'))
  assert.ok(!cleanLog.includes('RedisPwd77'))
  assert.ok(!cleanLog.includes(secretValue))

  const normalized = normalizeStore({ version: 1, projects: [] })
  assert.deepEqual(normalized.envDeployRecords, [])
})
