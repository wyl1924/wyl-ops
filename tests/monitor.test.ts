import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { MONITOR_COMMAND, parseMonitor } from '../src/core/monitor.ts'
import { notes } from '../src/core/notes.ts'
import { queryProcesses, type ProcessInfo } from '../src/core/tasks.ts'

test('top filters the whole list before sorting, preserving unknown values and the raw sample', () => {
  const base: ProcessInfo = {
    pid: 120, user: 'ops', name: 'Worker', state: 'S', started: '1', cpu: 0, rssBytes: 1024, memPct: 1, elapsedSec: 60,
  }
  const rows = [
    base,
    { ...base, pid: 20, user: 'www-data', name: 'nginx', cpu: 127, rssBytes: 512 },
    { ...base, pid: 5, cpu: null, rssBytes: null },
    { ...base, pid: 80, name: 'api' },
  ]
  const pids = (tasks: ProcessInfo[]) => tasks.map(t => t.pid)
  assert.deepEqual(pids(queryProcesses(rows, '', 'cpu', false)), [20, 80, 120, 5])
  assert.deepEqual(pids(queryProcesses(rows, '', 'cpu', true)), [80, 120, 20, 5])
  assert.deepEqual(pids(queryProcesses(rows, '  worker ', 'rssBytes', false)), [120, 5])
  assert.deepEqual(pids(queryProcesses(rows, 'OPS', 'pid', true)), [5, 80, 120])
  assert.deepEqual(pids(queryProcesses(rows, '20', 'rssBytes', true)), [20, 120])
  assert.deepEqual(pids(queryProcesses(rows, 'missing', 'name', true)), [])
  assert.deepEqual(pids(rows), [120, 20, 5, 80])
})

const noShell = process.platform === 'win32'
const packet = (lines: string) => `WYL_METRICS_BEGIN\n${lines}\nWYL_METRICS_END`

function linuxFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'wyl-metrics-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (file: string, data: string) => {
    const path = join(dir, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data + '\n', { mode: 0o700 })
  }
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
  const command = MONITOR_COMMAND.replaceAll('/proc/', './').replace('/etc/os-release', './os-release').replaceAll('/sys/', './sys/')
  const run = () => execFileSync('sh', ['-c', command], {
    cwd: dir, encoding: 'utf8', env: { PATH: `${dir}:/bin:/usr/bin` },
  })
  return { put, run }
}

test('Linux probe and parser handle a complete two-sample fixture without sensors', { skip: noShell }, t => {
  const { run } = linuxFixture(t)
  const remote = `Login banner\n${run()}Logout\n`.replaceAll('\n', '\r\n')
  assert.deepEqual(parseMonitor(remote), {
    hostname: 'app-01', os: 'Debian GNU/Linux 12', kernel: '6.1.0', arch: 'aarch64',
    uptime: 101.75, cores: 2, cpu: 30, load: [0.25, 0.3, 0],
    temperatureC: null, temperatureSource: '',
    memoryTotal: 8192 * 1024, memoryUsed: 6144 * 1024,
    diskTotal: 1000 * 1024, diskUsed: 250 * 1024,
    rx: 100, tx: 200,
  })
})

test('Linux sysfs probe prefers the hottest valid CPU sensor across hwmon and thermal zones', { skip: noShell }, t => {
  const { put, run } = linuxFixture(t)
  const hw = 'sys/class/hwmon/hwmon2/'
  const zone = 'sys/class/thermal/thermal_zone0/'
  put(hw + 'name', 'coretemp')
  put(hw + 'temp1_label', 'Package id 0')
  put(hw + 'temp1_input', '53000')
  put(hw + 'temp2_label', 'Core 1')
  put(hw + 'temp2_input', '58625')
  put(hw + 'temp2_fault', '0')
  put(hw + 'temp2_enable', '1')
  put(hw + 'temp3_input', '93000')
  put(hw + 'temp3_fault', '1')
  put(hw + 'temp4_input', '96000')
  put(hw + 'temp4_enable', '0')
  put(hw + 'temp5_input', 'error')
  put(hw + 'temp6_crit', '99000')
  put(zone + 'temp', '78000')
  put(zone + 'type', 'acpitz')
  const cores = parseMonitor(run())
  assert.equal(cores.temperatureC, 58.625)
  assert.equal(cores.temperatureSource, 'CPU · coretemp · Core 1')
  put(zone + 'type', 'x86_pkg_temp')
  const pkg = parseMonitor(run())
  assert.equal(pkg.temperatureC, 78)
  assert.equal(pkg.temperatureSource, 'CPU · x86_pkg_temp')
})

test('Thermal fallback preserves device names and channel IDs without fabricating CPU readings', { skip: noShell }, t => {
  const { put, run } = linuxFixture(t)
  const hw = 'sys/class/hwmon/hwmon3/'
  put(hw + 'name', 'nvme')
  put(hw + 'temp1_input', '44200')
  put(hw + 'temp1_label', 'Composite')
  put('sys/class/thermal/thermal_zone8/temp', '39000')
  const drive = parseMonitor(run())
  assert.equal(drive.temperatureC, 44.2)
  assert.equal(drive.temperatureSource, 'nvme · Composite')
  put(hw + 'temp1_input', '255000')
  const anonymous = parseMonitor(run())
  assert.equal(anonymous.temperatureC, 39)
  assert.equal(anonymous.temperatureSource, 'thermal_zone8')
})

test('Temperature parsing tolerates absent, out-of-range or malformed sensors and preserves a real zero', () => {
  for (const value of ['bad', 'NaN', '1e4', '42.5', '-273150', '255000', '']) {
    const m = parseMonitor(packet(`time1 42\ntemp/hwmon0/temp1 ${value}\tcoretemp`))
    assert.equal(m.temperatureC, null)
    assert.equal(m.temperatureSource, '')
    assert.equal(m.uptime, 42)
  }
  for (const name of ['k10temp', 'cpu-thermal', 'cpu_thermal']) {
    const m = parseMonitor(packet(`time1 42\ntemp/thermal_zone0 0\t${name}\ntemp/hwmon4/temp1 70000\tamdgpu`))
    assert.equal(m.temperatureC, 0)
    assert.ok(m.temperatureSource.includes(name))
  }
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
