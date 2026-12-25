import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { buildStopProcessCommand, buildStopServiceCommand, parseTasks, TASKS_COMMAND } from '../src/core/linuxTasks.ts'

const noShell = process.platform === 'win32'
const procLine = 'P\t42\t1000\tR\t0\t0\t0\t0\tops\t0\tserver'
const packet = (body: string) => `WYL_TASKS_BEGIN\n${body}\nWYL_TASKS_END`

// Linux /proc fields after comm include state, PPID, flags, utime, stime and starttime.
function stat(pid: number, name: string, ppid = 1, ticks = 5, start = 1000, flags = 0) {
  return `${pid} (${name}) S ${ppid} 0 0 0 0 ${flags} 0 0 0 0 ${ticks} 5 0 0 0 0 1 0 ${start} 0 0`
}

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'wyl-tasks-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const put = (file: string, data: string) => {
    const path = join(cwd, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data + '\n', { mode: 0o700 })
  }
  put('uname', '#!/bin/sh\necho Linux')
  put('getconf', '#!/bin/sh\necho 100')
  put('passwd', 'ops:x:1001:1001::/:/bin/sh')
  put('proc/uptime', '99.00 0')
  put('proc/meminfo', 'MemTotal: 8192 kB')
  put('proc/1/stat', stat(1, 'init', 0))
  put('proc/42/stat', stat(42, 'my ) app'))
  put('proc/42/status', 'Uid: 1001 1001 1001 1001\nVmRSS: 2048 kB')
  put('proc/43/stat', stat(43, 'sshd-session'))
  put('proc/44/stat', stat(44, 'bash', 43))
  put('proc/45/stat', stat(45, 'kworker', 2, 0, 0, 2097152))
  put('proc/46/stat', stat(46, 'recycled'))
  put('proc/47/stat', stat(47, 'sh'))
  put('proc/48/stat', stat(48, 'awk', 47))
  put('sleep', `#!/bin/sh
echo '100.00 0' > proc/uptime
echo '${stat(42, 'my ) app', 1, 155)}' > proc/42/stat
echo '${stat(46, 'recycled', 1, 9, 9990)}' > proc/46/stat`)
  put('systemctl', `#!/bin/sh
case "$1" in
  list-units)
    echo '  example@1.service loaded active running Example worker'
    echo '  stopped.service loaded inactive dead Stopped'
    echo '  ssh.service loaded active running OpenSSH Server'
    ;;
  show) echo 'Id=example@1.service'; echo 'SubState=running' ;;
  --no-ask-password) [ "$*" = '--no-ask-password stop -- example@1.service' ] ;;
  *) exit 1 ;;
esac`)
  // Never call a real signal or service manager during fixture tests.
  put('record-signal', '#!/bin/sh\necho "signal $*"')
  const run = (command: string) => {
    const script = command.replaceAll('/proc/', './proc/').replace('/etc/passwd', './passwd').replace('probe="$$"', 'probe=47')
      .replaceAll('kill -TERM', './record-signal -TERM').replaceAll('systemctl ', './systemctl ')
    return spawnSync('sh', ['-c', script], { cwd, encoding: 'utf8', env: { PATH: `${cwd}:/bin:/usr/bin` } })
  }
  return { put, run }
}

test('Linux task sampling reports recent multicore CPU, RSS, elapsed time and running services', { skip: noShell }, t => {
  const { run, put } = fixture(t)
  const response = run(TASKS_COMMAND)
  assert.equal(response.status, 0, response.stderr)
  const tasks = parseTasks(`banner\n${response.stdout}logout\n`.replaceAll('\n', '\r\n'))
  assert.deepEqual(tasks.processes.find(row => row.pid === 42), {
    pid: 42, name: 'my ) app', user: 'ops', state: 'S', cpu: 150, memPct: 25, rssBytes: 2048 * 1024,
    elapsedSec: 90, started: '1000', protectedReason: undefined,
  })
  assert.equal(tasks.processes.some(row => [46, 47, 48].includes(row.pid)), false)
  for (const pid of [1, 43, 44, 45]) assert.ok(tasks.processes.find(row => row.pid === pid)?.protectedReason)
  assert.deepEqual(tasks.services?.map(row => row.name), ['example@1.service', 'ssh.service'])
  assert.equal(tasks.services?.[0].description, 'Example worker')
  assert.ok(tasks.services?.[1].protectedReason)
  put('systemctl', '#!/bin/sh\nexit 1')
  put('getconf', '#!/bin/sh\nexit 1')
  const minimal = parseTasks(run(TASKS_COMMAND).stdout)
  assert.equal(minimal.services, null)
  assert.equal(minimal.processes[0].cpu, null)
  assert.equal(minimal.processes[0].elapsedSec, null)
})

test('process stop rechecks PID identity, SSH ancestry and critical processes before SIGTERM', { skip: noShell }, t => {
  const { run, put } = fixture(t)
  const row = parseTasks(packet(procLine)).processes[0]
  const name = "foo'$(echo bad)"
  const command = buildStopProcessCommand({ ...row, name })
  put('proc/42/stat', stat(42, name))
  const result = run(command)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'signal -TERM 42\nWYL_TASK_STOP_OK')
  for (const [comm, ppid, start] of [[name, 1, 1234], ['other', 1, 1000], ['sshd', 1, 1000], [name, 43, 1000]] as const) {
    put('proc/42/stat', stat(42, comm, ppid, 0, start))
    const rejected = run(buildStopProcessCommand({ ...row, name: comm === 'other' ? name : comm }))
    assert.notEqual(rejected.status, 0)
    assert.equal(rejected.stdout, '')
  }
})

test('service stop requires a matching running unit, noninteractive permissions and confirmed success', { skip: noShell }, t => {
  const { run, put } = fixture(t)
  const command = buildStopServiceCommand({ name: 'example@1.service', description: '' })
  const result = run(command)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'WYL_TASK_STOP_OK')
  for (const info of ['Id=other.service\nSubState=running', 'Id=example@1.service\nSubState=dead']) {
    put('systemctl', `#!/bin/sh\necho '${info}'`)
    assert.notEqual(run(command).status, 0)
  }
  put('systemctl', '#!/bin/sh\necho "Access denied" >&2\nexit 1')
  const denied = run(command)
  assert.notEqual(denied.status, 0)
  assert.match(denied.stderr, /Access denied/)
  assert.equal(denied.stdout, '')
})

test('malformed snapshots and unsafe process or unit identifiers fail closed', () => {
  for (const raw of ['', packet('SYSTEMD'), procLine, packet(procLine).slice(0, -2)]) assert.throws(() => parseTasks(raw))
  const tasks = parseTasks(packet(`${procLine}\nSYSTEMD\nTRUNCATED`))
  assert.deepEqual(tasks.services, [])
  assert.ok(tasks.truncated)
  const row = tasks.processes[0]
  assert.equal(row.cpu, 0)
  assert.equal(row.rssBytes, 0)
  for (const pid of [1, 0, -1, 2.4, Infinity, NaN, 4194305]) assert.throws(() => buildStopProcessCommand({ ...row, pid }))
  for (const started of ['', '1;id', '2\n3', '7.5']) assert.throws(() => buildStopProcessCommand({ ...row, started }))
  for (const name of ['ssh.service', 'sshd@01.service', 'systemd-logind.service', 'dbus.service', 'a*', '-h.service', 'x;id.service', 'nginx.socket']) {
    assert.throws(() => buildStopServiceCommand({ name, description: '' }))
  }
})
