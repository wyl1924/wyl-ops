export interface Metrics {
  hostname: string
  os: string
  kernel: string
  arch: string
  cores: number | null
  uptime: number | null
  cpu: number | null
  temperatureC: number | null
  temperatureSource: string
  memoryUsed: number | null
  memoryTotal: number | null
  diskUsed: number | null
  diskTotal: number | null
  load: number[]
  rx: number | null
  tx: number | null
}

// One read-only SSH request. Counters are scoped to what Linux exposes via
// /proc and /sys, which can include host resources inside a container.
const probe = String.raw`
export LC_ALL=C
if [ "$(uname -s)" != Linux ]; then echo '实时监控仅支持 Linux 服务器' >&2; exit 1; fi
sample() {
  read -r t rest < /proc/uptime && printf 'time%s %s\n' "$1" "$t"
  read -r label ticks < /proc/stat && [ "$label" = cpu ] && printf 'cpu%s %s\n' "$1" "$ticks"
  awk -v n="$1" 'sub(/:/, " ") && $1 != "lo" {print "net" n "/" $1, $2, $10}' /proc/net/dev
}
printf '\nWYL_METRICS_BEGIN\n'
sample 0
sleep 1 && sample 1
printf 'hostname %s\nkernel %s\narch %s\n' "$(uname -n)" "$(uname -r)" "$(uname -m)"
sed -n 's/^PRETTY_NAME=/os /p' /etc/os-release
awk '/^cpu[0-9]+ / {n++} END {if (n) print "cores", n}' /proc/stat
awk '{print "load", $1, $2, $3}' /proc/loadavg
awk '/^Mem(Total|Available):/ && $3 == "kB" {print $1, $2}' /proc/meminfo
df -Pk / | awk 'NF >= 6 && $NF == "/" {print "disk", $(NF-4), $(NF-3)}'
awk '
function readfile(path, line) {
  if ((getline line < path) <= 0) line = ""
  close(path)
  return line
}
BEGIN {
  for (i = 1; i < ARGC; i++) {
    path = ARGV[i]
    value = readfile(path)
    if (value !~ /^-?[0-9]+$/) continue
    n = split(path, parts, "/")
    dir = substr(path, 1, length(path) - length(parts[n]))
    if (parts[n] == "temp") {
      printf "temp/%s %s\t%s\n", parts[n-1], value, readfile(dir "type")
    } else {
      channel = parts[n]
      sub(/_input$/, "", channel)
      prefix = dir channel "_"
      if (readfile(prefix "fault") == "1" || readfile(prefix "enable") == "0") continue
      printf "temp/%s/%s %s\t%s\t%s\n", parts[n-1], channel, value, readfile(dir "name"), readfile(prefix "label")
    }
  }
  exit
}' /sys/class/hwmon/hwmon*/temp[0-9]*_input /sys/class/thermal/thermal_zone*/temp 2>/dev/null
echo WYL_METRICS_END
`

// The user's login shell need not be POSIX. No server/profile data is interpolated.
export const MONITOR_COMMAND = `sh -c '${probe.replaceAll("'", "'\\''")}'`

function decimal(value?: string): number | null {
  return value && /^\d+(\.\d+)?$/.test(value) && Number.isFinite(+value) ? +value : null
}

function numbers(value: string | undefined, count: number): number[] {
  const fields = value?.split(/\s+/).slice(0, count)
  if (fields?.length !== count || fields.some(v => decimal(v) === null)) return []
  return fields.map(Number)
}

function cpuUsage(first?: string, second?: string): number | null {
  // Linux counts guest ticks in user/nice already. Only sum through steal.
  const start = numbers(first, 8)
  const end = numbers(second, 8)
  if (!start.length || !end.length) return null
  const deltas = end.map((value, i) => value - start[i])
  const total = deltas.reduce((sum, value) => sum + value, 0)
  if (!total || deltas.some(d => d < 0)) return null
  return ((total - deltas[3] - deltas[4]) / total) * 100
}

// Both sysfs interfaces report millidegrees. Prefer the hottest identified
// CPU sensor, otherwise keep the hottest reading under its actual source.
function temperature(fields: Map<string, string>) {
  let temperatureC: number | null = null
  let temperatureSource = ''
  let foundCpu = false
  const cpuSensor = /^(?:coretemp|k8temp|k10temp|zenpower|x86_pkg_temp|cpu\d*(?:[ _-]?(?:thermal|temp|therm|package))?|package id \d+|tdie|tctl|tccd\d+)$/i
  for (const [key, value] of fields) {
    if (!key.startsWith('temp/')) continue
    const [raw, ...parts] = value.split('\t', 3)
    if (!/^-?\d+$/.test(raw)) continue
    const degrees = Number(raw) / 1000
    // Exclude implausible readings and sentinel values from absent probes.
    if (degrees < -50 || degrees > 150) continue
    const labels = parts.map(s => s.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 64)).filter(Boolean)
    const cpu = labels.some(label => cpuSensor.test(label))
    if (foundCpu && !cpu) continue
    if (foundCpu === cpu && temperatureC !== null && degrees <= temperatureC) continue
    foundCpu = cpu
    temperatureC = degrees
    const source = labels.join(' · ') || key.slice('temp/'.length)
    temperatureSource = cpu && !/^cpu\b/i.test(source) ? 'CPU · ' + source : source
  }
  return { temperatureC, temperatureSource }
}

// All non-loopback interfaces, including virtual ones. Discard a sample if
// an interface appeared/disappeared or its counters rolled over.
function network(fields: Map<string, string>, seconds: number) {
  const missing = { rx: null, tx: null }
  const keys = [...fields.keys()]
  const initial = keys.filter(key => key.startsWith('net0/'))
  if (seconds <= 0 || !initial.length || initial.length !== keys.filter(key => key.startsWith('net1/')).length) {
    return missing
  }
  let rx = 0
  let tx = 0
  for (const key of initial) {
    const a = numbers(fields.get(key), 2)
    const b = numbers(fields.get(key.replace('net0/', 'net1/')), 2)
    if (!a.length || !b.length || b[0] < a[0] || b[1] < a[1]) return missing
    rx += b[0] - a[0]
    tx += b[1] - a[1]
  }
  return { rx: Math.round(rx / seconds), tx: Math.round(tx / seconds) }
}

export function parseMonitor(stdout: string): Metrics {
  // Ignore messages from remote login scripts before or after the probe.
  const body = stdout.replaceAll('\r', '').match(/^WYL_METRICS_BEGIN\n([\s\S]*?)^WYL_METRICS_END$/m)?.[1]
  if (!body) throw new Error('未收到完整监测数据，请检查远端 Linux 环境。')
  const fields = new Map<string, string>()
  for (const line of body.trim().split('\n')) {
    const i = line.indexOf(' ')
    if (i > 0) fields.set(line.slice(0, i), line.slice(i + 1).trim())
  }
  const start = decimal(fields.get('time0'))
  const uptime = decimal(fields.get('time1'))
  const load = numbers(fields.get('load'), 3)
  const total = decimal(fields.get('MemTotal:')) || null
  const available = decimal(fields.get('MemAvailable:'))
  const [disk, used] = numbers(fields.get('disk'), 2)
  const cpu = cpuUsage(fields.get('cpu0'), fields.get('cpu1'))
  const thermal = temperature(fields)
  if (uptime === null && !total && !load.length && cpu === null && !disk && thermal.temperatureC === null) {
    throw new Error('未识别到服务器指标，请检查 /proc 读取权限和 awk、df 命令。')
  }
  return {
    hostname: fields.get('hostname') ?? '',
    os: fields.get('os')?.replace(/^(["'])(.*)\1$/, '$2') || 'Linux',
    kernel: fields.get('kernel') ?? '',
    arch: fields.get('arch') ?? '',
    cores: decimal(fields.get('cores')) || null,
    uptime,
    cpu,
    ...thermal,
    memoryTotal: total ? total * 1024 : null,
    memoryUsed: total && available !== null && available <= total ? (total - available) * 1024 : null,
    diskTotal: disk ? disk * 1024 : null,
    diskUsed: disk && used <= disk ? used * 1024 : null,
    load,
    ...network(fields, start !== null && uptime !== null ? uptime - start : 0),
  }
}
