import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { parseMacTasks, sampleMacTasks, stopMacTask } from '../desktop/mac-tasks.mjs'

const started = 'Fri Dec 4 07:21:58 2026'
const ps = `    1   0 root  Ss    0.1  0.0    112  14:16:07 Fri Dec  4 07:21:58 2026  launchd
 500001 501 wyl   R+  221.5 10.0  12000 2-03:04:05 Fri Dec  4 07:21:58 2026  Task Runner
 500002 502 other S      -    -      -     12:23 Fri Dec  4 07:21:58 2026  worker
 500003 501 wyl   S    0.0  0.0      0     00:11 Fri Dec  4 07:21:58 2026  agent
 500004 501 wyl   Ss+  0.0  0.0      0     00:11 Fri Dec  4 07:21:58 2026  zsh
 500005 501 wyl   Z    0.0  0.0      0     00:11 Fri Dec  4 07:21:58 2026  child
 500006 501 wyl   R    0.1  0.0    448     00:00 Fri Dec  4 07:21:58 2026  ps
 500007 501 wyl   S    0.0  0.0      0     00:01 bad timestamp
invalid data`
const jobs = `PID\tStatus\tLabel
-      0   com.example.idle
500001 -9  com.example.runner
500003  0  application.com.apple.SomeAgent.123
500005  0  com.example.zombie
500099  0  com.example.exited`

test('Mac task parser keeps short names, multicore CPU and running launchd jobs only', () => {
  const { processes, services } = parseMacTasks(ps, jobs, 501, new Set([500004]), 500006)
  assert.equal(processes.length, 6)
  assert.deepEqual(processes[1], {
    pid: 500001, user: 'wyl', state: 'R+', name: 'Task Runner', started,
    cpu: 221.5, memPct: 10, rssBytes: 12000 * 1024, elapsedSec: 183845,
  })
  assert.equal(processes[0].elapsedSec, 51367)
  assert.equal(processes[2].elapsedSec, 743)
  for (const metric of ['cpu', 'memPct', 'rssBytes']) {
    assert.equal(processes[2][metric], null)
    assert.equal(processes[3][metric], 0)
  }
  assert.equal(services.length, 2)
  assert.deepEqual(services[0], { name: 'com.example.runner', pid: 500001, started, description: 'Task Runner' })
  assert.ok(services[1].protectedReason)
  for (const index of [0, 2, 3, 4, 5]) assert.ok(processes[index].protectedReason)
})

test('A missing launchd listing is distinct from no active jobs', () => {
  const missing = parseMacTasks(ps, 'unavailable', 501, new Set())
  assert.equal(missing.services, null)
  assert.ok(missing.processes.length)
  assert.deepEqual(parseMacTasks(ps, 'PID Status Label\n-\t0\tidle', 501, new Set()).services, [])
})

test('Reject invalid stop targets before querying the host', async () => {
  for (const pid of [null, '-1', -2, 0, 1, '45', 1.2, 2 ** 32 + 2, Infinity, undefined]) {
    await assert.rejects(stopMacTask('process', { pid, started, name: 'node' }), /无效/)
  }
  await assert.rejects(stopMacTask('service', { pid: 123, name: 'job' }), /无效/)
  await assert.rejects(stopMacTask('unknown', { pid: 123, started, name: 'job' }), /无效/)
})

test('Mac task listing guards its own process and rejects other platforms', async () => {
  if (process.platform !== 'darwin') {
    await assert.rejects(sampleMacTasks(), /macOS/)
    return
  }
  const { processes } = await sampleMacTasks()
  const self = processes.find(p => p.pid === process.pid)
  assert.ok(self?.protectedReason)
  assert.ok(self.name)
  assert.ok(self.rssBytes > 0)
})

test('SIGTERM requires an unchanged identity and an active session, even for an owned process', {
  skip: process.platform !== 'darwin' || process.getuid?.() === 0, timeout: 15000,
}, async t => {
  const child = spawn('/bin/sleep', ['30'])
  t.after(() => { if (child.exitCode == null && child.signalCode == null) child.kill() })
  const exited = once(child, 'exit')
  await once(child, 'spawn')
  const { processes } = await sampleMacTasks()
  const target = processes.find(p => p.pid === child.pid)
  assert.equal(target?.name, 'sleep')
  assert.equal(target.protectedReason, undefined)
  await assert.rejects(stopMacTask('process', { ...target, started }), /PID/)
  await assert.rejects(stopMacTask('process', { ...target, name: 'other' }), /变更/)
  await assert.rejects(stopMacTask('service', { ...target, name: 'fake.job', description: 'sleep' }), /服务/)
  await assert.rejects(stopMacTask('process', target, () => new Set([child.pid])), /本机终端/)
  await assert.rejects(stopMacTask('process', target, () => { throw new Error('会话已关闭') }), /会话已关闭/)
  assert.equal(child.signalCode, null)
  await stopMacTask('process', target)
  assert.deepEqual(await exited, [null, 'SIGTERM'])
})
