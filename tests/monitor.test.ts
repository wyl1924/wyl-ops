import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { MONITOR_COMMAND, parseMonitor } from '../src/core/monitor.ts'
import { notes } from '../src/core/notes.ts'

const noShell = process.platform === 'win32'
const packet = (lines: string) => `WYL_METRICS_BEGIN\n${lines}\nWYL_METRICS_END`

test('Linux probe and parser handle a complete two-sample fixture', { skip: noShell }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'wyl-metrics-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'net'))
  const put = (file: string, data: string) => writeFileSync(join(dir, file), data + '\n', { mode: 0o700 })
  put('uname', `#!/bin/sh
case "$1" in
  -s) echo Linux ;;
  -r) echo 6.1.0 ;;
  -n) echo app-01 ;;
  -m) echo aarch64 ;;
esac`)
  put('os-release', 'NAME="Debian"\nPRETTY_NAME="Debian GNU/Linux 12"')
  put('loadavg', '0.25 0.30 0.00 1/99 100')
  put('meminfo', 'MemTotal:  8192 kB\nMemFree: 128 kB\nMemAvailable:  2048 kB')
  put('df', '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "/dev/my disk 1000 250 700 27% /"')
  put('uptime', '100.50 1.23')
  put('stat', 'cpu  100 0 25 1000 20 0 0 0 2 0')
  put('net/dev', 'lo: 50 0 0 0 0 0 0 0 80\neth0:1000 0 0 0 0 0 0 0 2000\neth1: 100 0 0 0 0 0 0 0 200')
  // Simulate delayed wakeup, CPU guest accounting, and reordered network interfaces.
  put('sleep', `#!/bin/sh
echo "101.75 2.34" > uptime
echo "cpu  120 0 35 1060 30 0 0 0 9 0
cpu0 100 0 20 530
cpu1 20 0 15 530" > stat
echo "eth1: 125 0 0 0 0 0 0 0 250
lo: 900 0 0 0 0 0 0 0 1000
eth0:1100 0 0 0 0 0 0 0 2200" > net/dev`)
  const command = MONITOR_COMMAND.replaceAll('/proc/', './').replace('/etc/os-release', './os-release')
  const stdout = execFileSync('sh', ['-c', command], {
    cwd: dir, encoding: 'utf8', env: { PATH: `${dir}:/bin:/usr/bin` },
  })
  const remote = `Login banner\n${stdout}Logout\n`.replaceAll('\n', '\r\n')
  assert.deepEqual(parseMonitor(remote), {
    hostname: 'app-01', os: 'Debian GNU/Linux 12', kernel: '6.1.0', arch: 'aarch64',
    uptime: 101.75, cores: 2, cpu: 30, load: [0.25, 0.3, 0],
    memoryTotal: 8192 * 1024, memoryUsed: 6144 * 1024,
    diskTotal: 1000 * 1024, diskUsed: 250 * 1024,
    rx: 100, tx: 200,
  })
})

test('missing, malformed and inconsistent counters stay unknown', () => {
  const result = parseMonitor(packet('time1 500\ncores -1\nMemTotal: 1024\ndisk 500 600\nload 0 N/A 3'))
  assert.equal(result.uptime, 500)
  assert.equal(result.cores, null)
  assert.equal(result.cpu, null)
  assert.equal(result.memoryTotal, 1024 * 1024)
  assert.equal(result.memoryUsed, null)
  assert.equal(result.diskUsed, null)
  assert.equal(result.rx, null)
  assert.deepEqual(result.load, [])
})

test('valid zeros are distinct from unavailable measurements', () => {
  const result = parseMonitor(packet(`time0 101
time1 102
cpu0 10 0 1 0 0 0 0 0
cpu1 10 0 1 100 0 0 0 0
MemTotal: 1024
MemAvailable: 1024
disk 100 0
net0/eth0 55 111
net1/eth0 55 111`))
  assert.deepEqual([result.cpu, result.memoryUsed, result.diskUsed, result.rx, result.tx], [0, 0, 0, 0, 0])
})

test('discard wrapped counters and network interface changes', () => {
  const base = 'time0 1\ntime1 2\ncpu0 2 0 0 0 0 0 0 0\ncpu1 1 0 0 99 0 0 0 0\nnet0/a 500 500\n'
  for (const current of ['net1/a 250 750', 'net1/b 600 600', 'net1/a 600 600\nnet1/b 100 200']) {
    const result = parseMonitor(packet(base + current))
    assert.deepEqual([result.cpu, result.rx, result.tx], [null, null, null])
  }
})

test('unrelated or truncated data produces an actionable error', () => {
  for (const stdout of ['', 'Last login: ...', packet('hello'), 'WYL_METRICS_BEGIN\ntime1 123']) {
    assert.throws(() => parseMonitor(stdout), /监测数据|服务器指标/)
  }
})

test('command notes have stable, unique keys and non-interactive shell syntax', () => {
  assert.equal(notes.length, new Set(notes.map(note => note.id)).size)
  assert.equal(notes.length, new Set(notes.map(note => note.command)).size)
  for (const note of notes) {
    for (const field of Object.values(note)) assert.ok(field.trim())
    if (!noShell) execFileSync('sh', ['-n', '-c', note.command])
  }
})
