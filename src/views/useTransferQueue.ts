import { useEffect, useRef, useState } from 'react'
import { computeEffectiveTransferMetrics } from '../core/advancedOps.ts'
import { isTransientTransferError } from '../core/editorTools.ts'
import { uid } from '../core/store.ts'
import type { AppTask, SessionTab, TransferQueueItem } from '../core/types.ts'
import { bridge, type FileEntry } from '../platform/bridge.ts'

export interface TransferInput {
  sourceSession?: SessionTab
  targetSession?: SessionTab
  sourcePath: string
  targetPath: string
  entry: Pick<FileEntry, 'name' | 'type' | 'size'>
}

export const directionLabel = { upload: '上传', download: '下载', relay: '中转', copy: '复制' }

type Item = TransferQueueItem
type QueueProps = {
  sessions: SessionTab[]
  maxConcurrent: number
  protocol: Item['protocol']
  refreshTarget: (item: Item) => void
  setError: (message: string) => void
  onUpdateTask: (id: string, patch: Pick<AppTask, 'title' | 'hostName' | 'status' | 'progress' | 'detail'>) => void
  onAddNotification: (tone: 'green' | 'amber', title: string, detail: string) => void
}

export function progressPercent(item: Item) {
  if (item.status === 'done') return 100
  const ratio = item.totalBytes ? item.doneBytes / item.totalBytes : item.filesTotal ? item.filesDone / item.filesTotal : 0
  return Math.min(99, Math.floor(ratio * 100))
}

function report(item: Item, status: AppTask['status'], detail: string) {
  return {
    title: `${directionLabel[item.direction]} ${item.fileName}`,
    hostName: item.hostName,
    status,
    progress: status === 'done' ? 100 : progressPercent(item),
    detail,
  }
}

function destinationName(item: Item) {
  if (bridge.isMobileNative && item.isDirectory && !item.targetSessionTabId) return '所选目录/' + item.fileName
  return item.targetPath || item.fileName
}

export function useTransferQueue({
  sessions, maxConcurrent, protocol, refreshTarget, setError, onUpdateTask, onAddNotification,
}: QueueProps) {
  const [queue, setQueue] = useState<Item[]>([])
  const inFlight = useRef(new Set<string>())
  const stopping = useRef(new Map<string, 'pause' | 'cancel'>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  function patch(id: string, changes: Partial<Item>) {
    setQueue(prev => prev.map(q => q.id === id ? { ...q, ...changes } : q))
  }

  useEffect(() => {
    const unsubscribe = bridge.onEvent(ev => {
      if (ev.event !== 'transfer-progress' || !ev.taskId) return
      const now = Date.now()
      setQueue(prev => prev.map(item => {
        if (item.id !== ev.taskId || (item.status !== 'running' && item.status !== 'stopping')) return item
        const scanning = ev.phase === 'scan'
        // The first transfer event carries the verified resume prefix. Neither it
        // nor time spent queued, scanning or paused counts toward throughput.
        const beginning = !scanning && item.phase !== 'transfer'
        const done = scanning ? item.doneBytes : ev.done ?? item.doneBytes
        const total = scanning ? item.totalBytes : ev.total ?? item.totalBytes
        const startedAtMs = beginning ? now : item.startedAtMs
        const baseBytes = beginning ? done : item.baseBytes
        const { speedBps, etaSec } = computeEffectiveTransferMetrics({
          startedAtMs, pausedTotalMs: 0, nowMs: now, baseBytes, currentBytes: done, totalBytes: total,
        })
        return {
          ...item, startedAtMs, baseBytes, doneBytes: done, totalBytes: total, speedBps, etaSec,
          phase: ev.phase ?? 'transfer',
          filesDone: ev.filesDone ?? item.filesDone,
          filesTotal: ev.filesTotal ?? item.filesTotal,
          skipped: ev.skipped ?? item.skipped,
          currentFile: ev.currentFile,
        }
      }))
    })
    return () => {
      unsubscribe()
      for (const timer of timers.current.values()) clearTimeout(timer)
      timers.current.clear()
    }
  }, [])

  function enqueueTransfer({ sourceSession, targetSession, sourcePath, targetPath, entry }: TransferInput, conflict: Item['conflict'] = 'error') {
    if (entry.type === 'link') return
    const direction = sourceSession ? targetSession ? 'relay' : 'download' : targetSession ? 'upload' : 'copy'
    const isDirectory = entry.type === 'dir'
    const item: Item = {
      id: uid('tr'), direction, protocol: isDirectory || direction === 'relay' ? 'sftp' : protocol,
      sourceSessionTabId: sourceSession?.tabId, targetSessionTabId: targetSession?.tabId,
      hostName: [sourceSession?.title, targetSession?.title].filter(Boolean).join(' → ') || '本机',
      fileName: entry.name, sourcePath, targetPath, isDirectory, conflict, status: 'queued',
      totalBytes: isDirectory ? 0 : entry.size, doneBytes: 0, baseBytes: 0, startedAtMs: 0,
      filesDone: 0, filesTotal: 0, skipped: 0, speedBps: 0, etaSec: null, sha256: '', error: '', retries: 0,
    }
    setError('')
    setQueue(prev => [item, ...prev])
  }

  function sessionId(tabId?: string) {
    if (!tabId) return undefined
    const session = sessions.find(s => s.tabId === tabId)
    if (!session?.runtimeId) throw new Error('原 SSH 会话已断开，请重新连接后再试')
    return session.runtimeId
  }

  async function invoke(item: Item, conflict: Item['conflict'] | 'discard') {
    const { sourcePath, targetPath, id: taskId } = item
    const sourceSession = sessionId(item.sourceSessionTabId)
    const targetSession = sessionId(item.targetSessionTabId)
    if (item.isDirectory) {
      return bridge.transferDirectory({ sourceSession, targetSession, sourcePath, targetPath, taskId, conflict })
    }
    if (conflict === 'skip') throw new Error('仅合并文件夹时可跳过同名文件')
    if (sourceSession && targetSession) {
      // The single-file relay uses a fresh temporary file on each attempt.
      if (conflict === 'discard') return
      return bridge.transferRelay({
        sourceSession, targetSession, sourceRemotePath: sourcePath, targetRemotePath: targetPath, taskId,
        conflict: conflict === 'resume' ? 'error' : conflict,
      })
    }
    if (targetSession) return bridge.sftpUpload(targetSession, sourcePath, targetPath, conflict, taskId, item.protocol)
    if (sourceSession) return bridge.sftpDownload(sourceSession, sourcePath, targetPath, conflict, taskId, item.protocol)
    throw new Error('没有可用的 SSH 会话')
  }

  function markCancelled(item: Item, wasRunning = false) {
    if (!wasRunning && bridge.isMobileNative && item.isDirectory && item.direction !== 'relay') {
      void bridge.releaseTransferDirectory(item.sourceSessionTabId ? item.targetPath.split('/')[0] : item.sourcePath)
    }
    patch(item.id, { status: 'cancelled', error: '' })
    onUpdateTask(item.id, report(item, 'cancelled', '已取消'))
  }

  async function start(item: Item) {
    const { id } = item
    inFlight.current.add(id)
    patch(id, {
      status: 'running', error: '', phase: item.isDirectory ? 'scan' : undefined, currentFile: undefined,
      startedAtMs: Date.now(), speedBps: 0, etaSec: null,
    })
    onUpdateTask(id, report(item, 'running', destinationName(item)))
    try {
      const result = await invoke(item, item.conflict)
      const path = result?.path || destinationName(item)
      const sha256 = result && 'sha256' in result ? result.sha256 || '' : ''
      const directory = result && 'filesDone' in result ? result : null
      const summary = directory
        ? `已处理 ${directory.filesDone} 项，跳过 ${directory.skipped} 项`
        : `传输完成${sha256 ? ' · SHA-256 ' + sha256.slice(0, 12) + '…' : ''}`
      patch(id, {
        status: 'done', targetPath: path, currentFile: undefined,
        doneBytes: result?.bytes ?? item.totalBytes, totalBytes: result?.bytes ?? item.totalBytes, sha256, etaSec: 0,
        filesTotal: directory?.filesTotal ?? 0, filesDone: directory?.filesDone ?? 0, skipped: directory?.skipped ?? 0,
      })
      onUpdateTask(id, report(item, 'done', `${path} · ${summary}`))
      onAddNotification(directory?.skipped ? 'amber' : 'green', `${directionLabel[item.direction]}完成`, `${path} · ${summary}`)
      refreshTarget(item)
    } catch (err) {
      const action = stopping.current.get(id)
      if (action === 'cancel') {
        markCancelled(item, true)
        if (item.isDirectory) refreshTarget(item)
        return
      }
      if (action === 'pause') {
        patch(id, { status: 'paused' })
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      if (/已存在/.test(message) && (item.conflict === 'error' || item.conflict === 'resume')) {
        patch(id, { status: 'conflict' })
        return
      }
      const retries = item.retries + 1
      if ((!bridge.isMobileNative || item.isDirectory) && retries <= 2 && isTransientTransferError(message.replace('连接已断开', '连接断开'))) {
        const error = `网络中断，${retries * 2} 秒后自动续传（${retries}/2）· ${message}`
        patch(id, { status: 'paused', retries, error })
        timers.current.set(id, setTimeout(() => {
          timers.current.delete(id)
          setQueue(prev => prev.map(q => q.id === id && q.status === 'paused'
            ? { ...q, status: 'queued', protocol: 'sftp', conflict: 'resume' } : q))
        }, retries * 2000))
        return
      }
      patch(id, { status: 'failed', error: message })
      onUpdateTask(id, report(item, 'failed', message))
      setError(message)
    } finally {
      stopping.current.delete(id)
      inFlight.current.delete(id)
    }
  }

  // Fresh tasks, conflict resolutions and retries share the same concurrency limit.
  useEffect(() => {
    for (let i = queue.length - 1; i >= 0 && inFlight.current.size < maxConcurrent; i--) {
      const item = queue[i]
      if (item.status === 'queued' && !inFlight.current.has(item.id)) void start(item)
    }
  }, [queue, maxConcurrent])

  function clearRetry(id: string) {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
  }

  function requeue(item: Item, conflict: Item['conflict']) {
    clearRetry(item.id)
    setError('')
    patch(item.id, {
      status: 'queued', conflict, protocol: conflict === 'resume' ? 'sftp' : item.protocol, retries: 0, error: '',
    })
  }

  async function stop(item: Item, action: 'cancel' | 'pause' | 'restart') {
    const { id } = item
    clearRetry(id)
    if (stopping.current.has(id)) return
    try {
      if (item.status === 'running' && action !== 'restart') {
        // Don't let a resume race the backend while handles are still closing.
        stopping.current.set(id, action)
        patch(id, { status: 'stopping' })
        if (action === 'pause') await bridge.transferPause(id)
        else await bridge.transferCancel(id)
        return
      }
      if (item.status === 'paused' || item.status === 'failed' || (item.status === 'queued' && item.conflict === 'resume')) {
        patch(id, { status: 'stopping' })
        await invoke(item, 'discard')
      }
      if (action === 'restart') {
        patch(id, { doneBytes: 0, filesDone: 0, skipped: 0 })
        requeue(item, 'error')
      } else {
        markCancelled(item)
        if (item.isDirectory && item.status !== 'conflict') refreshTarget(item)
      }
    } catch (err) {
      stopping.current.delete(id)
      const error = err instanceof Error ? err.message : String(err)
      patch(id, { status: item.status, error })
      setError(error)
    }
  }

  return {
    queue, enqueueTransfer, requeue, stop,
    conflictModal: queue.findLast(q => q.status === 'conflict'),
    clearFinished: () => setQueue(prev => prev.filter(q => q.status !== 'done' && q.status !== 'cancelled')),
  }
}
