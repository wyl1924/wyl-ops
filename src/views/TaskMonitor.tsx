import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, LockKeyhole, Search } from 'lucide-react'
import { EmptyState, Notice, Tag } from '../components/UiPrimitives.tsx'
import { buildStopProcessCommand, buildStopServiceCommand, parseTasks, TASKS_COMMAND } from '../core/linuxTasks.ts'
import { formatBytes, formatClock, formatUptime } from '../core/store.ts'
import { queryProcesses, type ProcessInfo, type ProcessSort, type ServiceInfo, type TaskSnapshot } from '../core/tasks.ts'
import { bridge } from '../platform/bridge.ts'
import '../styles/tasks.css'

interface Props {
  session?: string
  local: boolean
  device: string
  demoMode: boolean
  paused: boolean
  intervalSec: number
  refreshRequest: number
}

type Target = ProcessInfo | ServiceInfo
const PAGE_SIZE = 40
const columns: Record<ProcessSort, string> = {
  name: '进程名', pid: 'PID', cpu: 'CPU', rssBytes: '常驻内存', elapsedSec: '运行时长',
}
const states: Record<string, string> = {
  R: '运行', S: '休眠', D: '等待 I/O', T: '暂停', t: '跟踪', I: '空闲', Z: '僵尸', U: '等待 I/O',
}
const demo: TaskSnapshot = {
  processes: [
    { name: 'java', pid: 2137, user: 'app', cpu: 37.2, memPct: 9.4, rssBytes: 1536 * 1024 ** 2, state: 'R', elapsedSec: 8432, started: '1' },
    { name: 'nginx', pid: 1083, user: 'www-data', cpu: 6.4, memPct: 0.4, rssBytes: 64 * 1024 ** 2, state: 'S', elapsedSec: 39507, started: '2' },
    { name: 'redis-server', pid: 851, user: 'redis', cpu: 1.1, memPct: 2.2, rssBytes: 360 * 1024 ** 2, state: 'S', elapsedSec: 42081, started: '3' },
    { name: 'systemd', pid: 1, user: 'root', cpu: 0, memPct: 0.1, rssBytes: 15 * 1024 ** 2, state: 'S', elapsedSec: 1047600, started: '4', protectedReason: '系统进程' },
  ],
  services: [
    { name: 'demo-app.service', description: 'Demo application' },
    { name: 'nginx.service', description: 'NGINX web server' },
    { name: 'redis-server.service', description: 'Redis server' },
    { name: 'ssh.service', description: 'OpenSSH server', protectedReason: '远程连接服务' },
  ],
}

// Mobile SSH implementations don't all enforce timeoutMs. Limit the wait in
// the UI as well. A timeout cannot cancel a stop already sent to the host.
async function execTaskCommand(session: string, command: string, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      bridge.exec(session, command, timeoutMs),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待主机响应超时，请刷新核对实际状态。')), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function readTasks(session: string, local: boolean) {
  if (local) return bridge.localTasks(session)
  const result = await execTaskCommand(session, TASKS_COMMAND, 15_000)
  if (result.code !== 0) throw new Error(result.stderr.trim() || '无法读取 Linux 进程列表')
  return parseTasks(result.stdout)
}

async function stopTask(session: string, local: boolean, target: Target) {
  if (target.protectedReason) throw new Error(target.protectedReason)
  if (local) {
    return 'user' in target ? bridge.stopLocalProcess(session, target) : bridge.stopLocalService(session, target)
  }
  const command = 'user' in target ? buildStopProcessCommand(target) : buildStopServiceCommand(target)
  const result = await execTaskCommand(session, command, 30_000)
  // Some SSH bridges cannot report the remote exit status.
  if (result.code !== 0 || !/^WYL_TASK_STOP_OK\r?$/m.test(result.stdout)) {
    throw new Error(result.stderr.trim() || '未收到成功回执，请刷新列表并检查当前账户的权限。')
  }
}

function StopDialog({ target, local, device, busy, onCancel, onConfirm }: {
  target: Target
  local: boolean
  device: string
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const isProcess = 'user' in target
  const action = isProcess ? '结束进程' : '停止服务'
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  return (
    <dialog ref={dialog} className="task-dialog" aria-label={action}
      onKeyDown={e => e.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}>
      <div className="modal-header"><b>确认{action}？</b></div>
      <div className="modal-body">
        <div className="stack-sm">
          <span className="dim">{device}</span>
          <b className="mono">{target.name}</b>
          {target.pid && <span>PID {target.pid} · {isProcess ? target.user : target.description}</span>}
        </div>
        <Notice tone="amber">
          {isProcess
            ? '将发送 SIGTERM 请求进程退出。未保存的数据可能丢失，受管理的进程可能自动重启。'
            : local
              ? '将向当前服务进程发送 SIGTERM，服务可能中断。launchd 可能再次启动它。'
              : '将通过 systemctl 停止此服务。相关业务和依赖服务可能中断，开机启动设置保持不变。'}
        </Notice>
      </div>
      <div className="modal-footer">
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={onConfirm}>
          {busy ? '正在执行…' : '确认' + action}
        </button>
      </div>
    </dialog>
  )
}

export function TaskMonitor({ session, local, device, demoMode, paused, intervalSec, refreshRequest }: Props) {
  const [data, setData] = useState<TaskSnapshot | null>(demoMode ? demo : null)
  const [sampleTime, setSampleTime] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [stopping, setStopping] = useState(false)
  const [services, setServices] = useState(false)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<ProcessSort>('cpu')
  const [ascending, setAscending] = useState(false)
  const [page, setPage] = useState(0)
  const inFlight = useRef<Promise<TaskSnapshot> | null>(null)
  const lastRequest = useRef<number | null>(refreshRequest)

  // Mounted only for the active connected runtime. Freeze while confirming,
  // drop late results on pause/unmount, and share overlapping manual reads.
  useEffect(() => {
    const manual = lastRequest.current !== refreshRequest
    if (!session || demoMode || target || (paused && !manual)) {
      setRefreshing(false)
      return
    }
    lastRequest.current = refreshRequest
    setRefreshing(manual)
    let active = true
    const refresh = async () => {
      const request = inFlight.current ??= readTasks(session, local)
      try {
        const snapshot = await request
        if (!active) return
        setData(snapshot)
        setSampleTime(formatClock())
        setError('')
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (active) setRefreshing(false)
        if (inFlight.current === request) inFlight.current = null
      }
    }
    void refresh()
    const timer = paused ? undefined : setInterval(() => {
      if (!inFlight.current) void refresh()
    }, intervalSec * 1000)
    return () => { active = false; clearInterval(timer) }
  }, [demoMode, session, local, intervalSec, paused, refreshRequest, target])

  async function confirmStop() {
    if (stopping || !target || !session || demoMode || error) return
    setStopping(true)
    try {
      await stopTask(session, local, target)
      setResult({ ok: true, text: local || 'user' in target
        ? `已向 ${target.name}（PID ${target.pid}）发送 SIGTERM，请查看刷新后的状态。`
        : `已执行停止服务操作 · ${target.name}` })
    } catch (err) {
      setResult({ ok: false, text: `${target.name} · ${err instanceof Error ? err.message : String(err)}` })
    } finally {
      // Always get a fresh snapshot, including after an uncertain outcome or when paused.
      inFlight.current = null
      lastRequest.current = null
      setStopping(false)
      setTarget(null)
    }
  }

  const rows = useMemo(() => {
    if (!data) return []
    if (!services) return queryProcesses(data.processes, search, sort, ascending)
    const term = search.trim().toLowerCase()
    return (data.services ?? []).filter(s => !term || s.name.toLowerCase().includes(term)
      || s.description.toLowerCase().includes(term) || s.pid?.toString().includes(term))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [data, services, search, sort, ascending])
  const pages = Math.ceil(rows.length / PAGE_SIZE)
  const currentPage = Math.max(0, Math.min(page, pages - 1))
  const start = currentPage * PAGE_SIZE
  const manager = local ? 'launchd' : 'systemd'
  const Arrow = ascending ? ArrowUp : ArrowDown

  function changeSort(field: ProcessSort) {
    setAscending(sort === field ? !ascending : field === 'pid' || field === 'name')
    setSort(field)
    setPage(0)
  }

  function header(field: ProcessSort) {
    const selected = sort === field
    return (
      <th scope="col" aria-sort={selected ? (ascending ? 'ascending' : 'descending') : undefined}>
        <button type="button" onClick={() => changeSort(field)}>
          {columns[field]}{selected && <Arrow size={13} />}
        </button>
      </th>
    )
  }

  function stopButton(item: Target) {
    const label = 'user' in item ? '结束进程' : '停止服务'
    return item.protectedReason ? (
      <span className="task-protected" title={item.protectedReason} aria-label={item.protectedReason}>
        <LockKeyhole size={13} /> 受保护
      </span>
    ) : (
      <button type="button" className="btn btn-sm btn-danger" aria-label={`${label} ${item.name} ${item.pid ?? ''}`.trim()}
        disabled={demoMode || !session || !!error || !!target || refreshing} onClick={() => { setResult(null); setTarget(item) }}>
        {label}
      </button>
    )
  }

  return (
    <section className="task-panel stack" aria-label="进程与服务">
      <div className="between">
        <div className="task-switch" role="group" aria-label="列表类型">
          {[false, true].map(isService => (
            <button type="button" key={String(isService)} aria-pressed={services === isService}
              onClick={() => { if (services !== isService) { setServices(isService); setSearch(''); setPage(0) } }}>
              {isService ? '运行中的服务' : '进程'}
              <span>{(isService ? data?.services : data?.processes)?.length ?? '—'}</span>
            </button>
          ))}
        </div>
        <label className="search-box task-search">
          <Search size={16} />
          <input type="search" aria-label={services ? '搜索服务' : '搜索进程'} value={search}
            placeholder={services ? '搜索服务名或描述' : '搜索进程名、PID 或用户'}
            onChange={e => { setSearch(e.target.value); setPage(0) }} />
        </label>
      </div>

      {result && <Notice tone={result.ok ? 'green' : 'red'}>{result.text}</Notice>}
      {error && <Notice tone="red">列表更新失败，{data ? '已保留上次结果。' : '请重试。'}{error}</Notice>}
      {data?.truncated && <Notice tone="amber">主机返回的条目过多，列表和搜索仅涵盖本次采集的部分数据。</Notice>}
      {!data ? (
        !error && <Notice>{paused && !refreshing ? '采集已暂停，点击「手动刷新」可查询一次。' : '正在查询进程与服务…'}</Notice>
      ) : services && data.services === null ? (
        <Notice tone="amber">无法读取 {manager} 服务列表，请检查设备是否支持 {manager} 及当前账户的访问权限。仍可查询进程。</Notice>
      ) : (
        <>
          <div className="between task-meta">
            <div className="row">
              {demoMode ? <Tag tone="amber">离线演示 · 只读</Tag> : <span>{refreshing ? '正在刷新列表…' : '列表更新于 ' + sampleTime}</span>}
              <span>{services ? (local ? '当前用户的 launchd 服务' : 'systemd 系统服务') : 'CPU 按单核 100% 计'}</span>
            </div>
            {!services && (
              <div className="task-sort">
                <select aria-label="进程排序" className="select-control" value={sort} onChange={e => changeSort(e.target.value as ProcessSort)}>
                  {Object.entries(columns).map(([key, label]) => <option key={key} value={key}>按{label}</option>)}
                </select>
                <button type="button" className="btn" aria-label="切换排序方向" onClick={() => changeSort(sort)}>
                  <Arrow size={14} />{ascending ? '升序' : '降序'}
                </button>
              </div>
            )}
            {(pages > 1 || search.trim()) && (
              <div className="row">
                <span>{pages > 1 && `${start + 1}–${Math.min(start + PAGE_SIZE, rows.length)} / `}共 {rows.length} 项</span>
                {pages > 1 && <>
                  <button type="button" className="btn btn-sm" aria-label="上一页" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={15} /></button>
                  <button type="button" className="btn btn-sm" aria-label="下一页" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={15} /></button>
                </>}
              </div>
            )}
          </div>
          {!rows.length ? (
            <EmptyState title={search.trim() ? '没有匹配的结果' : services ? '没有正在运行的服务' : '未发现进程'}
              description={search.trim() ? '换个关键词，或清空搜索查看全部。' : '可稍后手动刷新。'} />
          ) : (
            <div className="table-wrap task-table" key={`${services}-${currentPage}-${sort}-${ascending}`}>
              <table className={services ? 'task-service-list' : 'task-process-list'} aria-label={services ? '运行中的服务' : '进程列表'}>
                <thead>
                  {services
                    ? <tr><th>服务名</th><th>描述</th><th>状态</th><th>操作</th></tr>
                    : <tr>{header('name')}{header('pid')}<th>用户</th><th>状态</th>{header('cpu')}{header('rssBytes')}{header('elapsedSec')}<th>操作</th></tr>}
                </thead>
                <tbody>
                  {rows.slice(start, start + PAGE_SIZE).map(item => 'user' in item ? (
                    <tr key={`${item.pid}-${item.started}`} className="task-process">
                      <td className="task-name mono"><b>{item.name}</b></td>
                      <td className="mono"><span className="task-label">PID </span>{item.pid}</td>
                      <td className="task-user">{item.user}</td>
                      <td title={item.state}>{states[item.state[0]] ?? item.state}</td>
                      <td><span className="task-label">CPU </span><b className="green">{item.cpu === null ? '—' : item.cpu.toFixed(1) + '%'}</b></td>
                      <td><span className="task-label">内存 </span>{item.rssBytes === null ? '—' : formatBytes(item.rssBytes)}
                        {item.memPct !== null && <span className="dim"> · {item.memPct.toFixed(1)}%</span>}</td>
                      <td className="task-time">{item.elapsedSec !== null && item.elapsedSec < 60 ? `${item.elapsedSec} 秒` : formatUptime(item.elapsedSec)}</td>
                      <td className="task-action">{stopButton(item)}</td>
                    </tr>
                  ) : (
                    <tr key={item.name} className="task-service">
                      <td className="task-name mono"><b>{item.name}</b></td>
                      <td className="task-description">{item.description}{item.pid && ` · PID ${item.pid}`}</td>
                      <td><Tag>运行中</Tag></td>
                      <td className="task-action">{stopButton(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {target && <StopDialog target={target} local={local} device={device} busy={stopping}
        onCancel={() => setTarget(null)} onConfirm={confirmStop} />}
    </section>
  )
}
