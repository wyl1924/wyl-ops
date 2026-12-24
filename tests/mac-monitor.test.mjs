import assert from 'node:assert/strict'
import os from 'node:os'
import test from 'node:test'
import { macCpuPercent, macMemoryUsed, macNetworkRates, parseMacTemperature, sampleMacMetrics } from '../desktop/mac-monitor.mjs'

const core = (user, idle, sys = 0) => ({ times: { user, idle, sys, nice: 0, irq: 0 } })

test('Mac sensor data keeps its source and unavailable readings stay null', () => {
  const sample = { temperatureC: 51.25, temperatureSource: 'CPU · AppleSMC' }
  assert.deepEqual(parseMacTemperature(JSON.stringify(sample)), sample)
  for (const reading of [null, '51', 0, -1, 255]) {
    assert.equal(parseMacTemperature(JSON.stringify({ temperatureC: reading })).temperatureC, null)
  }
  assert.equal(parseMacTemperature('malformed').temperatureC, null)
  assert.equal(parseMacTemperature('').temperatureC, null)
})

test('Mac memory excludes file cache and counts only the physical size of compressed pages', () => {
  const vm = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down: 2.
File-backed pages: 30.
Anonymous pages: 15.
Pages stored in compressor: 10.
Pages occupied by compressor: 3.`
  assert.equal(macMemoryUsed(vm, 64 * 16384), 20 * 16384)
  assert.equal(macMemoryUsed(vm.replace('16384', '4096'), 64 * 4096), 20 * 4096)
  assert.equal(macMemoryUsed(vm.replace('Anonymous', 'Missing'), 64 * 16384), null)
  assert.equal(macMemoryUsed(vm, 16384), null)
  assert.equal(macMemoryUsed('', 16384), null)
})

test('Mac CPU uses elapsed ticks across all logical cores', () => {
  const first = [core(10, 15), core(20, 20)]
  assert.equal(macCpuPercent(first, [core(20, 55), core(30, 40, 20)]), 40)
  assert.equal(macCpuPercent(first, [core(10, 45), core(20, 30)]), 0)
  assert.equal(macCpuPercent(first, [core(9, 60), core(30, 40)]), null)
  assert.equal(macCpuPercent(first, [core(15, 20)]), null)
  assert.equal(macCpuPercent(first, first), null)
  assert.equal(macCpuPercent([], []), null)
})

const header = 'Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll'
const wifi = 'en0 1500 <Link#11> 00:01:02:03:04:05 33 0 250 44 0 350 0'
const tunnel = 'utun0 1380 <Link#13> 1 0 100 2 0 50 0'
const first = [header, wifi, tunnel].join('\n')

test('Mac network rates use elapsed time and a single Link row per non-loopback interface', () => {
  const last = [
    header,
    'utun0 1380 <Link#13> 2 0 125 3 0 100 0',
    'lo0 16384 <Link#1> 42 0 70000 63 0 81000 0',
    'en0 1500 <Link#11> 00:01:02:03:04:05 35 0 350 46 0 550 0',
    'en0 1500 192.0.2 192.0.2.1 35 - 350 46 - 550 -',
  ].join('\r\n')
  assert.deepEqual(macNetworkRates(first, last, 1.25), { rx: 100, tx: 200 })
  assert.deepEqual(macNetworkRates(first, first, 1), { rx: 0, tx: 0 })
})

test('Missing data, changed interfaces and counter resets never appear as zero traffic', () => {
  for (const last of [
    '', header, [header, wifi].join('\n'), first.replace('utun0', 'utun1'),
    first.replace('250', '25'), first.replace('350', '-'), first.replace('Ibytes', 'Bytes'),
  ]) {
    assert.deepEqual(macNetworkRates(first, last, 1), { rx: null, tx: null })
  }
  assert.deepEqual(macNetworkRates(first, first, 0), { rx: null, tx: null })
})

test('Local monitor returns a real Metrics snapshot on macOS and rejects other platforms', async () => {
  if (process.platform !== 'darwin') {
    await assert.rejects(sampleMacMetrics(), /macOS/)
    return
  }
  const sample = await sampleMacMetrics()
  assert.deepEqual(Object.keys(sample).sort(), [
    'arch', 'cores', 'cpu', 'diskTotal', 'diskUsed', 'hostname', 'kernel', 'load',
    'memoryTotal', 'memoryUsed', 'os', 'rx', 'temperatureC', 'temperatureSource', 'tx', 'uptime',
  ])
  assert.match(sample.os, /^macOS/)
  assert.ok(sample.temperatureC === null || (sample.temperatureC > 0 && sample.temperatureC <= 150))
  assert.equal(typeof sample.temperatureSource, 'string')
  assert.equal(sample.hostname, os.hostname())
  assert.equal(sample.arch, os.machine())
  assert.equal(sample.kernel, os.release())
  assert.equal(sample.cores, os.cpus().length)
  assert.equal(sample.load.length, 3)
  assert.ok(Number.isFinite(sample.uptime) && sample.uptime >= 0)
  assert.ok(Number.isFinite(sample.cpu) && sample.cpu >= 0 && sample.cpu <= 100)
  assert.equal(sample.memoryTotal, os.totalmem())
  for (const metric of ['memory', 'disk']) {
    const used = sample[metric + 'Used']
    const total = sample[metric + 'Total']
    assert.ok(total > 0 && Number.isFinite(used) && used >= 0 && used <= total)
  }
  for (const rate of [sample.rx, sample.tx]) {
    assert.ok(rate === null || (Number.isInteger(rate) && rate >= 0))
  }
})
