import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const options = { env: { LC_ALL: 'C' }, timeout: 3000, maxBuffer: 4 * 1024 * 1024 }
// ucomm is the kernel's short executable name. comm and command can contain
// user-supplied arguments, including credentials.
const columns = 'pid=,uid=,user=,state=,pcpu=,pmem=,rss=,etime=,lstart=,ucomm='
const systemNames = /^(launchd|kernel_task|loginwindow|WindowServer|Finder|Dock|SystemUIServer|securityd|sshd|ssh-agent)$/
const protectedJobs = /^(?:application\.)?(?:com\.apple|cn\.wyl\.ops)(?:\.|$)/i
const startedPattern = /^[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d\d:\d\d:\d\d \d{4}$/

function seconds(value) {
  const match = value.match(/^(?:(\d+)-)?(?:(\d+):)?([0-5]?\d):([0-5]\d)$/)
  if (!match) return null
  const [, days = 0, hours = 0, minutes, sec] = match
  const elapsed = days * 86400 + hours * 3600 + minutes * 60 + Number(sec)
  return Number.isSafeInteger(elapsed) ? elapsed : null
}

function percent(value) {
  return /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(+value) ? +value : null
}

export function parseMacTasks(ps, jobs, uid, appPids, samplerPid) {
  const byPid = new Map()
  for (const line of ps.split('\n')) {
    const fields = line.trim().split(/\s+/)
    const [id, owner, user, state, cpu, mem, rss, elapsed] = fields
    const started = fields.slice(8, 13).join(' ')
    const name = fields.slice(13).join(' ')
    if (!name || !startedPattern.test(started) || !/^\d+$/.test(owner) || !/^\d+$/.test(id)) continue
    const pid = Number(id)
    if (pid === samplerPid || pid < 1 || pid > 0x7fffffff) continue
    const task = {
      pid, user, state, name, started,
      cpu: percent(cpu), memPct: percent(mem),
      rssBytes: /^\d+$/.test(rss) && Number.isSafeInteger(rss * 1024) ? rss * 1024 : null,
      elapsedSec: seconds(elapsed),
    }
    if (pid === 1 || +owner === 0 || systemNames.test(name)) task.protectedReason = '系统进程'
    else if (+owner !== uid) task.protectedReason = '属于其他用户'
    else if (pid === process.pid || appPids.has(pid)) task.protectedReason = 'WYL Ops 或本机终端'
    else if (state.startsWith('Z')) task.protectedReason = '进程已退出'
    byPid.set(pid, task)
  }

  const processes = [...byPid.values()]
  if (!/^PID\s+Status\s+Label\s*$/m.test(jobs)) return { processes, services: null }
  const services = []
  for (const line of jobs.split('\n')) {
    // An unloaded or idle launchd job has '-' instead of a PID.
    const match = line.trim().match(/^(\d+)\s+-?\d+\s+(.+)$/)
    if (!match) continue
    const proc = byPid.get(Number(match[1]))
    if (!proc || proc.state.startsWith('Z')) continue
    const name = match[2]
    if (protectedJobs.test(name)) proc.protectedReason ??= '系统或客户端服务'
    const service = { name, pid: proc.pid, description: proc.name, started: proc.started }
    if (proc.protectedReason) service.protectedReason = proc.protectedReason
    services.push(service)
  }
  return { processes, services }
}

async function readMacTasks(getAppPids, pid) {
  if (process.platform !== 'darwin') throw new Error('本机进程监控仅支持 macOS')
  // Only query launchd's current login domain. Read ps last so that a stop
  // rechecks the actual process owner and start time just before SIGTERM.
  const jobs = await run('/bin/launchctl', ['list'], options).then(r => r.stdout, () => '')
  const query = run('/bin/ps', [...(pid ? ['-p', String(pid)] : ['-A']), '-ww', '-o', columns], options)
  const { stdout } = await query.catch(() => {
    throw new Error(pid ? '进程已退出或无法读取，请刷新后重试' : '无法读取本机进程列表')
  })
  const snapshot = parseMacTasks(stdout, jobs, process.getuid(), getAppPids(), query.child.pid)
  if (!pid && !snapshot.processes.length) throw new Error('未能识别本机进程列表')
  return snapshot
}

export function sampleMacTasks(getAppPids = () => new Set()) {
  return readMacTasks(getAppPids)
}

export async function stopMacTask(kind, target, getAppPids = () => new Set()) {
  const { pid, name, started, user } = target ?? {}
  if (!['service', 'process'].includes(kind) || !Number.isInteger(pid) || pid <= 1 || pid > 0x7fffffff ||
      typeof name !== 'string' || !name || typeof started !== 'string' || !startedPattern.test(started)) {
    throw new Error('进程或服务标识无效')
  }
  const { processes, services } = await readMacTasks(getAppPids, pid)
  const current = processes.find(p => p.pid === pid)
  if (!current || current.started !== started) throw new Error('进程已退出或 PID 已被复用，请刷新后重试')
  if (current.protectedReason) throw new Error('无法关闭该进程：' + current.protectedReason)
  if (kind === 'service') {
    if (!services?.some(s => s.name === name && s.pid === pid && s.description === target.description)) {
      throw new Error('服务已变更或无法核对，请刷新后重试')
    }
  } else if (current.name !== name || current.user !== user) {
    throw new Error('进程信息已变更，请刷新后重试')
  }
  // Stop this instance only. launchd may start a replacement on demand.
  try {
    process.kill(pid, 'SIGTERM')
  } catch (err) {
    if (err.code === 'EPERM') throw new Error('当前用户没有权限关闭该进程')
    if (err.code === 'ESRCH') throw new Error('进程已退出，请刷新列表')
    throw err
  }
}
