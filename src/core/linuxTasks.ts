import { shQuote } from './remoteOps.ts'
import type { ProcessInfo, ServiceInfo, TaskSnapshot } from './tasks.ts'

// /proc/PID/stat fields after the final ") " start at field 3 (state).
// Process names may contain spaces and parentheses. Ignore multiline names
// and processes that disappear during the scan. Never read cmdline or environ.
const readStat = String.raw`
function readStat(pid, file,line,extra,ok) {
  file="/proc/" pid "/stat"
  ok=((getline line < file) == 1 && (getline extra < file) == 0)
  close(file)
  if (!ok || !match(line, /^[0-9]+ \(.*\) /)) return 0
  name=substr(line, 1, RLENGTH-2)
  $0=substr(line, RLENGTH+1)
  sub(/^[0-9]+ \(/, "", name)
  return NF >= 22 && $20 ~ /^[0-9]+$/ && name !~ /[[:cntrl:]]/
}
function isSsh(comm) {
  return comm ~ /^(sshd|sshd-session|sshd-auth|dropbear)$/
}
function reserved(pid) {
  # PF_KTHREAD, zombies, init, SSH and system management processes
  return pid <= 1 || int($7 / 2097152) % 2 || $1 ~ /^[ZXx]$/ || isSsh(name) ||
    name ~ /^(init|systemd|systemd-.+|dbus-daemon|dbus-broker|NetworkManager)$/
}
`

// A pair of CPU counter samples, not the lifetime average reported by ps.
// Use one awk process for all PIDs and bound the packet sent over SSH.
const probe = String.raw`
export LC_ALL=C
if [ "$(uname -s)" != Linux ]; then echo '进程监控仅支持 Linux 服务器' >&2; exit 1; fi
printf '\nWYL_TASKS_BEGIN\n'
printf '%s\n' /proc/[0-9]*/stat | awk -v probe="$$" -v hz="$(getconf CLK_TCK 2>/dev/null)" '
${readStat}
function uptime(   t) {
  getline t < "/proc/uptime"
  close("/proc/uptime")
  return t+0
}
function ownerAndMemory(pid, file,line,a) {
  file="/proc/" pid "/status"
  user=rss="-"
  while ((getline line < file) > 0) {
    split(line, a)
    if (a[1] == "Uid:") user=(a[3] in users ? users[a[3]] : a[3])
    if (a[1] == "VmRSS:") { rss=a[2]; break }
  }
  close(file)
}
BEGIN {
  hz=hz+0
  while ((getline line < "/etc/passwd") > 0) {
    split(line, a, ":")
    users[a[3]]=substr(a[1], 1, 64)
  }
  close("/etc/passwd")
  if ((getline < "/proc/meminfo") > 0 && $1 == "MemTotal:") total=$2
  close("/proc/meminfo")
  before=uptime()
}
{
  pid=$0
  sub(/\/stat$/, "", pid)
  sub(/^.*\//, "", pid)
  if (pid !~ /^[0-9]+$/ || !readStat(pid)) next
  # Hide the transient probe shell and its helpers.
  if (probe > 1 && (pid == probe || $2 == probe)) next
  if (++count > 8192) { print "TRUNCATED"; exit }
  start[pid]=$20
  ticks[pid]=$12+$13
  if (isSsh(name)) ssh[pid]=1
}
END {
  if (system("sleep 1") != 0) exit 1
  now=uptime()
  for (pid in start) {
    if (!readStat(pid) || start[pid] != $20) continue
    ownerAndMemory(pid)
    delta=$12+$13-ticks[pid]
    cpu=mem=elapsed="-"
    if (hz>0 && before>0 && now>before && delta>=0) cpu=sprintf("%.2f", 100*delta/hz/(now-before))
    if (total>0 && rss!="-") mem=sprintf("%.2f", 100*rss/total)
    if (hz>0 && now>0) elapsed=sprintf("%.0f", now-$20/hz)
    printf "P\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%d\t%s\n", pid, $20, $1, cpu, mem, rss, elapsed, user, (reserved(pid) || ($2 in ssh)), name
  }
}' || exit 1
if units=$(systemctl list-units --type=service --state=running --no-legend --plain --no-pager --full 2>/dev/null); then
  echo SYSTEMD
  printf '%s\n' "$units" | awk '
    $1 ~ /\.service$/ && $3 == "active" && $4 == "running" {
      if (++count > 2048) { print "TRUNCATED"; exit }
      unit=$1
      $1=$2=$3=$4=""
      sub(/^ +/, "")
      printf "S\t%s\t%s\n", unit, substr($0, 1, 256)
    }'
fi
echo WYL_TASKS_END
`

export const TASKS_COMMAND = `exec sh -c ${shQuote(probe)}`

function metric(value: string) {
  return /^\d+(\.\d+)?$/.test(value) && Number.isFinite(+value) ? +value : null
}

function serviceProtection(name: string) {
  if (name.length > 255 || !/^[a-zA-Z0-9_.:][a-zA-Z0-9_.:@-]*\.service$/.test(name)) return '服务名不支持直接停止'
  if (/^(?:ssh|sshd|dropbear|systemd|dbus|NetworkManager|networking|network)(?:[-@.].*)?\.service$/i.test(name)) {
    return '系统或远程连接服务，禁止停止'
  }
}

export function parseTasks(stdout: string): TaskSnapshot {
  const body = stdout.replaceAll('\r', '').match(/^WYL_TASKS_BEGIN\n([\s\S]*?)^WYL_TASKS_END$/m)?.[1]
  if (!body) throw new Error('未收到完整进程数据，请检查远端 Linux 环境。')
  const result: TaskSnapshot = { processes: [], services: null }
  for (const line of body.split('\n')) {
    if (line === 'TRUNCATED') result.truncated = true
    if (line === 'SYSTEMD') result.services = []
    const fields = line.split('\t')
    if (fields[0] === 'S' && fields.length === 3 && fields[1].endsWith('.service')) {
      const [, name, description] = fields
      result.services?.push({ name, description, protectedReason: serviceProtection(name) })
    }
    if (fields[0] !== 'P' || fields.length !== 11) continue
    const [, id, started, state, cpu, mem, rss, elapsed, user, reserved, name] = fields
    if (!/^[1-9]\d{0,6}$/.test(id) || !/^\d+$/.test(started) || !state || !name) continue
    const kb = metric(rss)
    result.processes.push({
      pid: Number(id), name, user, state, started, cpu: metric(cpu), memPct: metric(mem),
      rssBytes: kb === null ? null : kb * 1024, elapsedSec: metric(elapsed),
      protectedReason: id === '1' || reserved !== '0' ? '系统、远程连接或已退出的进程，禁止结束' : undefined,
    })
  }
  if (!result.processes.length) throw new Error('未读取到进程，请检查远端 /proc 读取权限和 awk 命令。')
  return result
}

export function buildStopProcessCommand(process: ProcessInfo): string {
  const { pid, started, name, protectedReason } = process
  if (protectedReason) throw new Error(protectedReason)
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 4194304 || typeof started !== 'string' || !/^\d{1,20}$/.test(started)
    || !name || /[\x00-\x1f\x7f]/.test(name)) throw new Error('无效的进程标识')
  // Re-read both the start tick and comm before sending a signal. A PID
  // alone can point at a different process by the time a user confirms.
  const script = String.raw`
export LC_ALL=C
export TARGET_NAME=${shQuote(name)}
if ! awk -v pid=${pid} -v started=${started} '
${readStat}
BEGIN {
  if (!readStat(pid) || reserved(pid) || $20 != started || "x" name != "x" ENVIRON["TARGET_NAME"]) exit 1
  if (readStat($2) && isSsh(name)) exit 1
}' </dev/null; then
  echo '进程已退出、已变更或受保护，请重新查询。' >&2
  exit 1
fi
kill -TERM ${pid} || exit 1
echo WYL_TASK_STOP_OK
`
  return `sh -c ${shQuote(script)}`
}

export function buildStopServiceCommand(service: ServiceInfo): string {
  const reason = service.protectedReason || serviceProtection(service.name)
  if (reason) throw new Error(reason)
  const script = String.raw`
export LC_ALL=C
unit=${shQuote(service.name)}
info=$(systemctl show --no-pager -p Id -p SubState -- "$unit") || exit 1
if ! printf '%s\n' "$info" | grep -Fxq "Id=$unit" || ! printf '%s\n' "$info" | grep -Fxq 'SubState=running'; then
  echo '服务已变更或未在运行，请重新查询。' >&2
  exit 1
fi
systemctl --no-ask-password stop -- "$unit" || exit 1
echo WYL_TASK_STOP_OK
`
  return `sh -c ${shQuote(script)}`
}
