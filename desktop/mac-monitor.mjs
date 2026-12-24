import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
let productVersion
const temperatureHelper = fileURLToPath(new URL(
  import.meta.url.includes('/app.asar/') ? '../../mac-temperature' : '../build/mac-temperature',
  import.meta.url,
))

async function readCommand(path, args) {
  try {
    const { stdout } = await run(path, args, { timeout: 1500, env: { LC_ALL: 'C' } })
    return stdout.trim()
  } catch {
    // A missing system utility should only affect the fields it supplies.
    return ''
  }
}

export function parseMacTemperature(output) {
  const missing = { temperatureC: null, temperatureSource: '' }
  if (!output) return { ...missing, temperatureSource: '无法运行本机温度采集工具' }
  try {
    const { temperatureC, temperatureSource } = JSON.parse(output)
    if (!Number.isFinite(temperatureC) || temperatureC <= 0 || temperatureC > 150) return missing
    return { temperatureC, temperatureSource: typeof temperatureSource === 'string' ? temperatureSource.trim().slice(0, 128) : '' }
  } catch {
    return missing
  }
}

export function macCpuPercent(before, after) {
  if (!before.length || before.length !== after.length) return null
  let total = 0
  let idle = 0
  for (const [i, cpu] of after.entries()) {
    for (const key of ['user', 'nice', 'sys', 'idle', 'irq']) {
      const delta = cpu.times[key] - before[i].times[key]
      if (!Number.isFinite(delta) || delta < 0) return null
      total += delta
      if (key === 'idle') idle += delta
    }
  }
  return total > 0 ? (total - idle) / total * 100 : null
}

// Estimate resident use without counting file-backed cache. The compressor's
// occupied pages are physical memory, its stored page count is uncompressed.
export function macMemoryUsed(output, total) {
  const pageSize = Number(output.match(/page size of (\d+) bytes/)?.[1])
  const pages = new Map(Array.from(output.matchAll(/^([^:\n]+):\s*(\d+)\.?$/gm), m => [m[1], Number(m[2])]))
  const used = pageSize * (pages.get('Anonymous pages') + pages.get('Pages wired down') + pages.get('Pages occupied by compressor'))
  return pageSize > 0 && Number.isSafeInteger(used) && total > 0 && used <= total ? used : null
}

function linkCounters(output) {
  const [header, ...rows] = output.trim().split(/\r?\n/)
  const columns = header.split(/\s+/)
  const rx = columns.indexOf('Ibytes')
  const tx = columns.indexOf('Obytes')
  if (rx < 0 || tx < 0) return null
  const counters = new Map()
  for (const row of rows) {
    const fields = row.trim().split(/\s+/)
    const name = fields[0].replace(/\*$/, '')
    // Only Link rows carry interface totals. IP address rows would count them again.
    if (!/^<Link#\d+>$/.test(fields[2]) || /^lo\d*$/.test(name)) continue
    // Tunnels may have no Address column. Count back from the end in either case.
    if (fields.length < columns.length - 1) return null
    const bytes = [fields.at(rx - columns.length), fields.at(tx - columns.length)].map(Number)
    if (bytes.some(v => !Number.isSafeInteger(v) || v < 0)) return null
    counters.set(name + fields[2], bytes)
  }
  return counters
}

export function macNetworkRates(before, after, seconds) {
  const first = linkCounters(before)
  const last = linkCounters(after)
  const missing = { rx: null, tx: null }
  if (!first?.size || first.size !== last?.size || !Number.isFinite(seconds) || seconds <= 0) return missing
  let rx = 0
  let tx = 0
  for (const [name, [received, sent]] of last) {
    const start = first.get(name)
    if (!start || received < start[0] || sent < start[1]) return missing
    rx += received - start[0]
    tx += sent - start[1]
  }
  return { rx: Math.round(rx / seconds), tx: Math.round(tx / seconds) }
}

async function counters() {
  const network = await readCommand('/usr/sbin/netstat', ['-ibn'])
  return { network, at: performance.now(), cpus: os.cpus() }
}

/** @returns {Promise<import('../src/core/monitor.ts').Metrics>} */
export async function sampleMacMetrics() {
  if (process.platform !== 'darwin') throw new Error('本机监测仅支持 macOS。')
  productVersion ??= readCommand('/usr/bin/sw_vers', ['-productVersion'])
  const before = await counters()
  await delay(1000)
  const [after, disk, version, vm, temperature] = await Promise.all([
    counters(), statfs('/').catch(() => null), productVersion, readCommand('/usr/bin/vm_stat', []),
    readCommand(temperatureHelper, []),
  ])
  // APFS shares free space across volumes, including the writable Data volume.
  const diskTotal = disk && disk.blocks > 0 && disk.bsize > 0 ? disk.blocks * disk.bsize : null
  const diskUsed = diskTotal && disk.bavail >= 0 && disk.bavail <= disk.blocks
    ? diskTotal - disk.bavail * disk.bsize : null
  const memoryTotal = os.totalmem() || null
  const load = os.loadavg()
  const uptime = os.uptime()
  return {
    hostname: os.hostname(),
    os: version ? `macOS ${version}` : 'macOS',
    kernel: os.release(),
    arch: os.machine(),
    cores: after.cpus.length || null,
    uptime: uptime >= 0 ? uptime : null,
    cpu: macCpuPercent(before.cpus, after.cpus),
    ...parseMacTemperature(temperature),
    memoryUsed: macMemoryUsed(vm, memoryTotal),
    memoryTotal,
    diskUsed,
    diskTotal,
    load: load.length === 3 && load.every(v => Number.isFinite(v) && v >= 0) ? load : [],
    ...macNetworkRates(before.network, after.network, (after.at - before.at) / 1000),
  }
}
