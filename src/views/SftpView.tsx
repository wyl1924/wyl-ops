import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ArrowUp,
  Columns2,
  Copy,
  Download,
  Eye,
  File,
  FileCode2,
  Folder,
  FolderPlus,
  GitCompare,
  LayoutGrid,
  MoveRight,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import { computeEffectiveTransferMetrics } from '../core/advancedOps.ts'
import { computeLineDiff, detectLanguage, isTransientTransferError, tokenizeCodeLine, type DiffLine } from '../core/editorTools.ts'
import { formatBytes, formatRate, formatTimestamp, uid } from '../core/store.ts'
import type { HostProfile, SessionTab, TransferQueueItem } from '../core/types.ts'
import { CopyButton, Modal, Notice, ProgressBar, Tag } from '../components/UiPrimitives.tsx'
import { bridge, type FileEntry } from '../platform/bridge.ts'

interface Props {
  sessionTabs: SessionTab[]
  profiles: HostProfile[]
  initialSessionTabId?: string
  initialRemotePath?: string
  isMobile: boolean
  demoMode: boolean
  onRemotePathChange?: (session: SessionTab, remotePath: string) => void
  onAddNotification: (tone: 'green' | 'blue' | 'amber' | 'red', title: string, detail: string) => void
  onUpdateTask: (id: string, patch: { title: string; hostName: string; status: 'running' | 'done' | 'failed'; progress: number; detail: string }) => void
}

const ENCODING_OPTIONS = [
  { value: 'utf8', label: 'UTF-8' },
  { value: 'gb18030', label: 'GB18030 / GBK' },
  { value: 'big5', label: 'Big5' },
  { value: 'utf16le', label: 'UTF-16 LE' },
  { value: 'utf16be', label: 'UTF-16 BE' },
  { value: 'windows1252', label: 'Windows-1252' },
  { value: 'shift_jis', label: 'Shift-JIS' },
]

function joinPosix(base: string, name: string): string {
  if (base === '/') return `/${name}`
  return `${base.replace(/\/+$/, '')}/${name}`
}

function parentPosix(p: string): string {
  const clean = p.replace(/\/+$/, '')
  if (!clean || clean === '/') return '/'
  const idx = clean.lastIndexOf('/')
  return idx <= 0 ? '/' : clean.slice(0, idx)
}

function joinLocal(base: string, name: string, sep = '/'): string {
  return base.endsWith(sep) ? `${base}${name}` : `${base}${sep}${name}`
}

function parentLocal(p: string, sep = '/'): string {
  const clean = p.length > 1 && p.endsWith(sep) ? p.slice(0, -1) : p
  const idx = clean.lastIndexOf(sep)
  if (idx < 0) return p
  if (idx === 0) return sep
  return clean.slice(0, idx)
}

function classifyPreviewType(name: string): { kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'hex'; mime: string } {
  const ext = (name.split('.').pop() || '').toLowerCase()
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
    return { kind: 'image', mime }
  }
  if (['mp4', 'webm', 'mov'].includes(ext)) return { kind: 'video', mime: ext === 'webm' ? 'video/webm' : 'video/mp4' }
  if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) return { kind: 'audio', mime: ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg' }
  if (ext === 'pdf') return { kind: 'pdf', mime: 'application/pdf' }
  if ([
    'txt', 'log', 'json', 'yml', 'yaml', 'xml', 'conf', 'cfg', 'ini', 'sh', 'bash', 'zsh',
    'md', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'css', 'html', 'py', 'java', 'properties', 'service', 'env', 'csv', 'sql',
  ].includes(ext)) {
    return { kind: 'text', mime: 'text/plain' }
  }
  return { kind: 'hex', mime: 'application/octet-stream' }
}

function formatHexDump(base64: string): string {
  const raw = atob(base64)
  const lines: string[] = []
  const maxBytes = Math.min(raw.length, 4096)
  for (let offset = 0; offset < maxBytes; offset += 16) {
    const addr = offset.toString(16).padStart(8, '0')
    const hexParts: string[] = []
    let ascii = ''
    for (let i = 0; i < 16; i++) {
      if (offset + i < maxBytes) {
        const b = raw.charCodeAt(offset + i)
        hexParts.push(b.toString(16).padStart(2, '0'))
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'
      } else {
        hexParts.push('  ')
      }
    }
    lines.push(`${addr}  ${hexParts.slice(0, 8).join(' ')}  ${hexParts.slice(8).join(' ')}  |${ascii}|`)
  }
  if (raw.length > maxBytes) lines.push(`... （已截断，仅展示前 ${maxBytes} 字节）`)
  return lines.join('\n')
}

function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '计算中'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}m${s}s`
}

// Each pane owns its navigation. Only the newest request may publish a listing or an error.
function useRemoteDirectory(
  session: SessionTab | null,
  initialPath: string,
  setError: (message: string) => void,
  demoMode = false,
  onPathChange?: Props['onRemotePathChange'],
) {
  const runtimeId = session?.runtimeId
  const [path, setPath] = useState(initialPath)
  const [input, setInput] = useState(initialPath)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [selected, setSelected] = useState<FileEntry | null>(null)
  const [loading, setLoading] = useState(false)
  const request = useRef(0)
  const visible = useRef<{ runtimeId: string; path: string; navigating: boolean } | null>(null)

  async function load(target: string, refreshOnly = false) {
    if (!session || !runtimeId || demoMode) return
    // A transfer may finish after the user has navigated away or switched hosts.
    const current = visible.current
    if (refreshOnly && (!current || current.navigating || current.runtimeId !== runtimeId || current.path !== target)) return
    if (current && !refreshOnly) current.navigating = true
    const id = ++request.current
    setLoading(true)
    setError('')
    try {
      const res = await bridge.sftpList(runtimeId, target)
      if (request.current !== id) return
      const sorted = res.entries.slice().sort((a, b) =>
        (a.type === 'dir') === (b.type === 'dir')
          ? a.name.localeCompare(b.name, 'zh-CN')
          : a.type === 'dir' ? -1 : 1,
      )
      visible.current = { runtimeId, path: res.path, navigating: false }
      setPath(res.path)
      setEntries(sorted)
      setSelected(null)
      // Preserve any new text typed while the server was resolving the previous path.
      if (!refreshOnly) setInput(value => value === input || value === target ? res.path : value)
      onPathChange?.(session, res.path)
    } catch (err) {
      if (request.current !== id) return
      if (current) current.navigating = false
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (request.current === id) setLoading(false)
    }
  }

  // The parent records the last directory for tab restoration. Recording it is not a navigation.
  const openSession = useEffectEvent(() => {
    setPath(initialPath)
    setInput(initialPath)
    setEntries([])
    setSelected(null)
    setLoading(false)
    if (demoMode) {
      setEntries([
        { name: 'releases', type: 'dir', size: 4096, mode: '0755', mtime: 1766120000 },
        { name: 'backups', type: 'dir', size: 4096, mode: '0755', mtime: 1766120000 },
        { name: 'application.yml', type: 'file', size: 1842, mode: '0644', mtime: 1766125100 },
        { name: 'app.jar', type: 'file', size: 90072678, mode: '0644', mtime: 1766125200 },
      ])
    } else if (runtimeId) {
      void load(initialPath)
    }
  })
  useEffect(() => {
    openSession()
    return () => {
      request.current++
      visible.current = null
    }
  }, [runtimeId, demoMode])

  return { path, input, setInput, entries, selected, setSelected, loading, load, refresh: () => load(path, true) }
}

export function SftpView({
  sessionTabs,
  profiles,
  initialSessionTabId,
  initialRemotePath,
  isMobile,
  demoMode,
  onRemotePathChange,
  onAddNotification,
  onUpdateTask,
}: Props) {
  const sshSessions = sessionTabs.filter(t => t.kind === 'session' && t.protocol === 'ssh' && t.status === 'connected')
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialSessionTabId || sshSessions[0]?.tabId || '')
  const activeSession = sshSessions.find(s => s.tabId === selectedSessionId) || sshSessions[0] || null
  const activeProfile = profiles.find(p => p.id === activeSession?.profileId)

  // R08 / R09: Dual-pane OR 2x2 four-pane workspace + Local-to-Local drag
  const [layoutMode, setLayoutMode] = useState<'dual' | 'grid2x2'>('dual')
  const [leftPaneMode, setLeftPaneMode] = useState<'local' | 'peer'>('local')
  const [peerSessionId, setPeerSessionId] = useState<string>(() => sshSessions.find(s => s.tabId !== (initialSessionTabId || sshSessions[0]?.tabId))?.tabId || '')
  const peerSession = sshSessions.find(s => s.tabId === peerSessionId && s.tabId !== activeSession?.tabId)
    || sshSessions.find(s => s.tabId !== activeSession?.tabId)
    || null

  // R11: Transfer protocol SFTP vs SCP + R10 Concurrency Limit
  const [protocol, setProtocol] = useState<'sftp' | 'scp'>('sftp')
  const [maxConcurrent, setMaxConcurrent] = useState<number>(2)

  const [localPath, setLocalPath] = useState('')
  const [localSep, setLocalSep] = useState('/')
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([])
  const [localSelected, setLocalSelected] = useState<FileEntry | null>(null)

  // Second local pane (for 2x2 grid & R09 Local-to-Local drag-and-drop)
  const [localPathB, setLocalPathB] = useState('')
  const [localEntriesB, setLocalEntriesB] = useState<FileEntry[]>([])
  const [localSelectedB, setLocalSelectedB] = useState<FileEntry | null>(null)
  const [localTransferModal, setLocalTransferModal] = useState<{
    fileName: string
    fromPath: string
    toDir: string
  } | null>(null)

  const [error, setError] = useState('')
  const initialPath = !initialSessionTabId || initialSessionTabId === activeSession?.tabId ? initialRemotePath : undefined
  const {
    path: remotePath, input: remoteInput, setInput: setRemoteInput, entries: remoteEntries,
    selected: remoteSelected, setSelected: setRemoteSelected, load: loadRemote, refresh: refreshRemote, loading,
  } = useRemoteDirectory(activeSession, initialPath || (demoMode ? '/srv/platform-api' : '.'), setError, demoMode, onRemotePathChange)
  const showPeer = leftPaneMode === 'peer' || layoutMode === 'grid2x2'
  const {
    path: peerPath, input: peerInput, setInput: setPeerInput, entries: peerEntries,
    selected: peerSelected, setSelected: setPeerSelected, load: loadPeer, refresh: refreshPeer,
  } = useRemoteDirectory(showPeer && !demoMode ? peerSession : null, '.', setError)

  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | 'localB' | 'peerB' | null>(null)

  // R10/R37/R38/R39 Transfer Queue + Auto-Retry Timers
  const [queue, setQueue] = useState<TransferQueueItem[]>([])
  const queueRef = useRef(queue)
  queueRef.current = queue
  const startingIdsRef = useRef<Set<string>>(new Set())
  const retryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  // Modals
  const [mkdirModal, setMkdirModal] = useState<{ side: 'local' | 'remote'; name: string } | null>(null)
  const [renameModal, setRenameModal] = useState<{ side: 'local' | 'remote'; entry: FileEntry; toName: string } | null>(null)
  const [deleteModal, setDeleteModal] = useState<{ side: 'local' | 'remote'; entry: FileEntry; fullPath: string } | null>(null)
  const [conflictModal, setConflictModal] = useState<{
    direction: 'upload' | 'download' | 'relay'
    localFile: string
    remoteFile: string
    fileName: string
    sourceSessionId?: string
    targetSessionId?: string
  } | null>(null)

  // R09 Relay notice confirm modal
  const [relayConfirm, setRelayConfirm] = useState<{
    sourceSession: SessionTab
    targetSession: SessionTab
    sourcePath: string
    targetPath: string
    fileName: string
    size: number
  } | null>(null)

  // R13 Remote File Editor Modal (Syntax Highlight + Conflict Diff)
  const [editor, setEditor] = useState<{
    path: string
    name: string
    encoding: string
    text: string
    originalText: string
    revision: string
    saving: boolean
    conflictError: string
    diffLines: DiffLine[] | null
    syntaxOn: boolean
    findText: string
    replaceText: string
    saveAsName: string
  } | null>(null)
  const editorPreRef = useRef<HTMLPreElement | null>(null)

  // R14 Quick Preview Modal
  const [preview, setPreview] = useState<{
    side: 'local' | 'remote'
    path: string
    name: string
    size: number
    kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'hex'
    mime: string
    loading: boolean
    text?: string
    dataUrl?: string
    hexText?: string
    error?: string
  } | null>(null)

  // Subscribe to native transfer progress events (R38 true effective speed/ETA)
  useEffect(() => {
    return bridge.onEvent(ev => {
      if (ev.event !== 'transfer-progress' || !ev.taskId) return
      const now = Date.now()
      setQueue(prev =>
        prev.map(item => {
          if (item.id !== ev.taskId) return item
          const done = typeof ev.done === 'number' ? ev.done : item.doneBytes
          const total = typeof ev.total === 'number' && ev.total > 0 ? ev.total : item.totalBytes
          const metrics = computeEffectiveTransferMetrics({
            startedAtMs: item.startedAtMs,
            pausedTotalMs: item.pausedTotalMs,
            nowMs: now,
            baseBytes: item.baseBytes,
            currentBytes: done,
            totalBytes: total,
          })
          return {
            ...item,
            doneBytes: done,
            totalBytes: total,
            speedBps: metrics.speedBps,
            etaSec: metrics.etaSec,
          }
        }),
      )
    })
  }, [])

  const loadLocal = useCallback(async (dir?: string) => {
    if (isMobile || !bridge.isDesktop) return
    try {
      const res = await bridge.localList(dir || undefined)
      setLocalPath(res.path)
      setLocalSep(res.separator || '/')
      setLocalEntries(res.entries)
      setLocalSelected(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [isMobile])

  const loadLocalB = useCallback(async (dir?: string) => {
    if (isMobile || !bridge.isDesktop) return
    try {
      const res = await bridge.localList(dir || undefined)
      setLocalPathB(res.path)
      setLocalEntriesB(res.entries)
      setLocalSelectedB(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [isMobile])

  useEffect(() => {
    void loadLocal()
    void loadLocalB()
    return () => {
      for (const timer of retryTimersRef.current.values()) clearTimeout(timer)
      retryTimersRef.current.clear()
    }
  }, [loadLocal, loadLocalB])

  // Spacebar shortcut for R14 Quick Preview
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || editor || preview) return
      if (remoteSelected && remoteSelected.type === 'file') {
        e.preventDefault()
        void openQuickPreview('remote', remoteSelected)
      } else if (leftPaneMode === 'local' && localSelected && localSelected.type === 'file') {
        e.preventDefault()
        void openQuickPreview('local', localSelected)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  async function executeQueuedTransfer(
    item: TransferQueueItem,
    conflictOverride?: 'error' | 'overwrite' | 'rename' | 'resume' | 'discard',
    protocolOverride?: 'sftp' | 'scp',
  ) {
    const sess = sshSessions.find(s => s.tabId === item.sessionTabId)
    if (!sess?.runtimeId) return
    const useProto = protocolOverride || item.protocol
    const useConflict = conflictOverride || item.conflict
    const now = Date.now()
    const resumedBase = useConflict === 'resume' ? item.doneBytes : 0
    const addedPause = item.pausedAtMs ? now - item.pausedAtMs : 0

    setQueue(prev =>
      prev.map(q =>
        q.id === item.id
          ? {
              ...q,
              protocol: useProto,
              status: 'running',
              error: '',
              pausedAtMs: null,
              pausedTotalMs: q.pausedTotalMs + addedPause,
              baseBytes: resumedBase,
              startedAtMs: q.startedAtMs || now,
            }
          : q,
      ),
    )

    onUpdateTask(item.id, {
      title: `${item.direction === 'upload' ? '上传' : item.direction === 'download' ? '下载' : '中转'} ${item.fileName}`,
      hostName: item.hostName,
      status: 'running',
      progress: item.totalBytes > 0 ? Math.round((item.doneBytes / item.totalBytes) * 100) : 10,
      detail: `${useProto.toUpperCase()} · ${item.targetPath}`,
    })

    try {
      let res: { path?: string; bytes?: number; sha256?: string } | undefined
      if (item.direction === 'upload') {
        res = await bridge.sftpUpload(sess.runtimeId, item.sourcePath, item.targetPath, useConflict, item.id, useProto)
        await refreshRemote()
      } else if (item.direction === 'download') {
        res = await bridge.sftpDownload(sess.runtimeId, item.sourcePath, item.targetPath, useConflict, item.id, useProto)
        await loadLocal(localPath)
        if (layoutMode === 'grid2x2') await loadLocalB(localPathB)
      } else if (item.direction === 'relay') {
        const targetSess = sshSessions.find(s => s.tabId === item.targetSessionTabId)
        if (!targetSess?.runtimeId) throw new Error('目标远端会话已断开')
        res = await bridge.transferRelay({
          sourceSession: sess.runtimeId,
          sourceRemotePath: item.sourcePath,
          targetSession: targetSess.runtimeId,
          targetRemotePath: item.targetPath,
          conflict: useConflict === 'overwrite' || useConflict === 'rename' ? useConflict : 'error',
          taskId: item.id,
        })
        await refreshRemote()
        await refreshPeer()
      }
      startingIdsRef.current.delete(item.id)
      setQueue(prev =>
        prev.map(q =>
          q.id === item.id
            ? {
                ...q,
                status: 'done',
                doneBytes: res?.bytes ?? q.totalBytes,
                totalBytes: res?.bytes ?? q.totalBytes,
                sha256: res?.sha256 || '',
                etaSec: 0,
              }
            : q,
        ),
      )
      onUpdateTask(item.id, {
        title: `${item.direction === 'upload' ? '上传' : item.direction === 'download' ? '下载' : '中转'} ${item.fileName}`,
        hostName: item.hostName,
        status: 'done',
        progress: 100,
        detail: `${res?.path || item.targetPath}${res?.sha256 ? ` · SHA-256 ${res.sha256.slice(0, 12)}…` : ''}`,
      })
      onAddNotification('green', `${useProto.toUpperCase()} 传输完成`, `${item.fileName} 已完成校验并落盘`)
    } catch (err) {
      startingIdsRef.current.delete(item.id)
      const msg = err instanceof Error ? err.message : String(err)
      const latest = queueRef.current.find(q => q.id === item.id)
      if (latest?.status === 'paused' || latest?.status === 'cancelled') return

      if (/目标文件已存在|已存在/.test(msg) && useConflict === 'error') {
        setQueue(prev => prev.filter(q => q.id !== item.id))
        setConflictModal({
          direction: item.direction,
          localFile: item.direction === 'upload' ? item.sourcePath : item.targetPath,
          remoteFile: item.direction === 'upload' ? item.targetPath : item.sourcePath,
          fileName: item.fileName,
          sourceSessionId: item.sessionTabId,
          targetSessionId: item.targetSessionTabId,
        })
        return
      }
      const isIntegrity = /校验|SHA-256|mismatch|损坏/i.test(msg)
      const nextRetries = (latest?.retries ?? item.retries) + 1
      // R11: Bounded automatic retry (max 2 attempts) strictly for transient network errors;
      // never retry auth, permission, conflict, or integrity errors.
      if (!isIntegrity && isTransientTransferError(msg) && nextRetries <= 2) {
        const delayMs = nextRetries * 2000
        const retryMsg = `网络波动，将在 ${delayMs / 1000} 秒后自动尝试 SFTP 断点续传（第 ${nextRetries}/2 次）：${msg}`
        setQueue(prev =>
          prev.map(q => (q.id === item.id ? { ...q, status: 'paused', pausedAtMs: Date.now(), retries: nextRetries, error: retryMsg } : q)),
        )
        const timer = setTimeout(() => {
          retryTimersRef.current.delete(item.id)
          const cur = queueRef.current.find(q => q.id === item.id)
          if (cur && cur.status === 'paused') {
            void executeQueuedTransfer(cur, 'resume', 'sftp')
          }
        }, delayMs)
        retryTimersRef.current.set(item.id, timer)
        return
      }

      const displayErr = isIntegrity
        ? `完整性校验未通过，原目标文件保持未被覆盖：${msg}`
        : msg
      setQueue(prev =>
        prev.map(q => (q.id === item.id ? { ...q, status: 'failed', error: displayErr, retries: nextRetries } : q)),
      )
      onUpdateTask(item.id, {
        title: `${item.direction === 'upload' ? '上传' : '下载'} ${item.fileName}`,
        hostName: item.hostName,
        status: 'failed',
        progress: 0,
        detail: displayErr,
      })
      setError(displayErr)
    }
  }

  // R10 Concurrency Scheduler: dispatches queued transfers up to maxConcurrent automatically
  useEffect(() => {
    const runningCount = queue.filter(q => q.status === 'running').length
    if (runningCount >= maxConcurrent) return
    const pending = queue.filter(q => q.status === 'queued' && !startingIdsRef.current.has(q.id))
    const slots = Math.min(maxConcurrent - runningCount, pending.length)
    for (let i = 0; i < slots; i++) {
      const nextItem = pending[pending.length - 1 - i] // FIFO order
      if (!nextItem) continue
      startingIdsRef.current.add(nextItem.id)
      void executeQueuedTransfer(nextItem, nextItem.conflict)
    }
  })

  function enqueueTransfer(
    direction: 'upload' | 'download' | 'relay',
    sourcePath: string,
    targetPath: string,
    fileName: string,
    totalBytes: number,
    conflict: 'error' | 'overwrite' | 'rename' = 'error',
    sourceSess = activeSession,
    targetSess?: SessionTab,
  ) {
    if (!sourceSess) return
    const item: TransferQueueItem = {
      id: uid('tr'),
      direction,
      protocol: direction === 'relay' ? 'sftp' : protocol,
      sessionTabId: sourceSess.tabId,
      targetSessionTabId: targetSess?.tabId,
      hostName: direction === 'relay' ? `${sourceSess.title} → ${targetSess?.title || ''}` : sourceSess.title,
      fileName,
      sourcePath,
      targetPath,
      conflict,
      status: 'queued',
      totalBytes,
      doneBytes: 0,
      baseBytes: 0,
      startedAtMs: Date.now(),
      pausedAtMs: null,
      pausedTotalMs: 0,
      speedBps: 0,
      etaSec: null,
      sha256: '',
      error: '',
      retries: 0,
    }
    setQueue(prev => [item, ...prev.slice(0, 29)])
  }

  async function pauseQueueItem(item: TransferQueueItem) {
    const t = retryTimersRef.current.get(item.id)
    if (t) { clearTimeout(t); retryTimersRef.current.delete(item.id) }
    startingIdsRef.current.delete(item.id)
    setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'paused', pausedAtMs: Date.now() } : q)))
    await bridge.transferPause(item.id).catch(() => {})
  }

  async function cancelQueueItem(item: TransferQueueItem) {
    const t = retryTimersRef.current.get(item.id)
    if (t) { clearTimeout(t); retryTimersRef.current.delete(item.id) }
    startingIdsRef.current.delete(item.id)
    setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'cancelled' } : q)))
    await bridge.transferCancel(item.id).catch(() => {})
  }

  async function handleLocalDragAction(action: 'copy' | 'move') {
    if (!localTransferModal) return
    const dest = joinLocal(localTransferModal.toDir, localTransferModal.fileName, localSep)
    setError('')
    try {
      if (action === 'copy') await bridge.localCopy(localTransferModal.fromPath, dest, false)
      else await bridge.localMove(localTransferModal.fromPath, dest, false)
      setLocalTransferModal(null)
      await Promise.all([loadLocal(localPath), loadLocalB(localPathB)])
      onAddNotification('green', action === 'copy' ? '本机复制完成' : '本机移动完成', `${localTransferModal.fileName} → ${localTransferModal.toDir}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setLocalTransferModal(null)
    }
  }

  async function handlePickUpload() {
    if (!activeSession?.runtimeId) return
    try {
      const picked = await bridge.pickFile({ title: '选择要上传到远端的本机文件', inspect: true })
      if (!picked?.path) return
      const size = 'size' in picked ? picked.size : 0
      enqueueTransfer('upload', picked.path, joinPosix(remotePath, picked.name), picked.name, size, 'error')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleDownloadSelected() {
    if (!remoteSelected || remoteSelected.type === 'dir' || !activeSession?.runtimeId) return
    const rFile = joinPosix(remotePath, remoteSelected.name)
    if (bridge.isMobileNative) {
      enqueueTransfer('download', rFile, '', remoteSelected.name, remoteSelected.size, 'error')
      return
    }
    const targetLocal = localPath ? joinLocal(localPath, remoteSelected.name, localSep) : ''
    if (targetLocal) {
      enqueueTransfer('download', rFile, targetLocal, remoteSelected.name, remoteSelected.size, 'error')
    } else {
      const save = await bridge.pickSavePath(remoteSelected.name)
      if (save?.path) enqueueTransfer('download', rFile, save.path, remoteSelected.name, remoteSelected.size, 'overwrite')
    }
  }

  function handleUploadSelectedLocal() {
    if (!localSelected || localSelected.type === 'dir' || !activeSession?.runtimeId) return
    const lFile = joinLocal(localPath, localSelected.name, localSep)
    const rFile = joinPosix(remotePath, localSelected.name)
    enqueueTransfer('upload', lFile, rFile, localSelected.name, localSelected.size, 'error')
  }

  // R13: Remote File Editor (with Syntax Highlight & Conflict Diff)
  async function openRemoteEditor(entry: FileEntry, encoding = 'utf8') {
    if (!activeSession?.runtimeId && !demoMode) return
    if (entry.type !== 'file') return
    if (demoMode) {
      setEditor({
        path: joinPosix(remotePath, entry.name),
        name: entry.name,
        encoding: 'utf8',
        text: '# 演示配置文件（只读演示）\nserver:\n  port: 8080\nmanagement:\n  endpoints:\n    web:\n      exposure:\n        include: health\n',
        originalText: '# 演示配置文件（只读演示）\nserver:\n  port: 8080\nmanagement:\n  endpoints:\n    web:\n      exposure:\n        include: health\n',
        revision: 'demo-rev',
        saving: false,
        conflictError: '',
        diffLines: null,
        syntaxOn: true,
        findText: '',
        replaceText: '',
        saveAsName: `${entry.name}.bak`,
      })
      return
    }
    const fullPath = joinPosix(remotePath, entry.name)
    setError('')
    try {
      const doc = await bridge.sftpReadDocument(activeSession!.runtimeId!, fullPath, 'text', encoding)
      setEditor({
        path: fullPath,
        name: entry.name,
        encoding,
        text: doc.text || '',
        originalText: doc.text || '',
        revision: doc.revision || '',
        saving: false,
        conflictError: '',
        diffLines: null,
        syntaxOn: true,
        findText: '',
        replaceText: '',
        saveAsName: `${entry.name}.copy`,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function loadConflictDiff() {
    if (!editor || !activeSession?.runtimeId || demoMode) return
    try {
      const latest = await bridge.sftpReadDocument(activeSession.runtimeId, editor.path, 'text', editor.encoding)
      const diff = computeLineDiff(latest.text || '', editor.text)
      setEditor(prev => (prev ? { ...prev, diffLines: diff } : null))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function reloadEditorWithEncoding(newEncoding: string) {
    if (!editor || !activeSession?.runtimeId || demoMode) return
    try {
      const doc = await bridge.sftpReadDocument(activeSession.runtimeId, editor.path, 'text', newEncoding)
      setEditor(prev =>
        prev ? { ...prev, encoding: newEncoding, text: doc.text || '', originalText: doc.text || '', revision: doc.revision || '', conflictError: '', diffLines: null } : null,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function saveRemoteEditor(asNewFile = false) {
    if (!editor || !activeSession?.runtimeId) return
    if (demoMode) {
      onAddNotification('amber', '演示模式不可保存', '演示模式不会写入任何远端服务器。')
      return
    }
    setEditor(prev => (prev ? { ...prev, saving: true, conflictError: '' } : null))
    try {
      if (asNewFile) {
        const dir = parentPosix(editor.path)
        const target = joinPosix(dir, editor.saveAsName.trim() || `${editor.name}.copy`)
        const res = await bridge.sftpSaveDocument(activeSession.runtimeId, target, editor.text, '', editor.encoding)
        setEditor(prev => (prev ? { ...prev, path: target, name: editor.saveAsName.trim() || prev.name, originalText: prev.text, revision: res.revision, saving: false, conflictError: '' } : null))
        onAddNotification('green', '已另存为远端新文件', target)
        await refreshRemote()
        return
      }
      const res = await bridge.sftpSaveDocument(activeSession.runtimeId, editor.path, editor.text, editor.revision, editor.encoding)
      setEditor(prev => (prev ? { ...prev, originalText: prev.text, revision: res.revision, saving: false, conflictError: '' } : null))
      onAddNotification('green', '远端文件已原子保存', editor.path)
      await refreshRemote()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setEditor(prev => (prev ? { ...prev, saving: false, conflictError: msg } : null))
    }
  }

  // R14: Quick File Preview (Space / Button)
  async function openQuickPreview(side: 'local' | 'remote', entry: FileEntry) {
    if (entry.type !== 'file') return
    const fullPath = side === 'remote' ? joinPosix(remotePath, entry.name) : joinLocal(localPath, entry.name, localSep)
    const info = classifyPreviewType(entry.name)
    setPreview({
      side,
      path: fullPath,
      name: entry.name,
      size: entry.size,
      kind: info.kind,
      mime: info.mime,
      loading: true,
    })

    if (demoMode && side === 'remote') {
      setPreview(prev =>
        prev
          ? {
              ...prev,
              loading: false,
              text: info.kind === 'text' ? '# 演示模式预览\nstatus: UP\nversion: 2.8.3\n' : undefined,
              hexText: info.kind === 'hex' ? '00000000  50 4b 03 04 14 00 08 08  08 00 00 00 00 00 00 00  |PK..............|' : undefined,
            }
          : null,
      )
      return
    }

    try {
      const readKind: 'text' | 'media' | 'hex' = info.kind === 'text' ? 'text' : info.kind === 'hex' ? 'hex' : 'media'
      const doc = side === 'remote' && activeSession?.runtimeId
        ? await bridge.sftpReadDocument(activeSession.runtimeId, fullPath, readKind, 'utf8')
        : await bridge.localReadDocument(fullPath, readKind, 'utf8')

      if (info.kind === 'text') {
        setPreview(prev => (prev ? { ...prev, loading: false, text: doc.text || '' } : null))
      } else if (info.kind === 'hex') {
        setPreview(prev => (prev ? { ...prev, loading: false, hexText: doc.bytes ? formatHexDump(doc.bytes) : '（空文件）' } : null))
      } else {
        setPreview(prev => (prev ? { ...prev, loading: false, dataUrl: doc.bytes ? `data:${info.mime};base64,${doc.bytes}` : '' } : null))
      }
    } catch (err) {
      setPreview(prev => (prev ? { ...prev, loading: false, error: err instanceof Error ? err.message : String(err) } : null))
    }
  }

  async function confirmMkdir() {
    if (!mkdirModal || !mkdirModal.name.trim()) return
    setError('')
    try {
      if (mkdirModal.side === 'remote' && activeSession?.runtimeId) {
        await bridge.sftpMkdir(activeSession.runtimeId, joinPosix(remotePath, mkdirModal.name.trim()))
        await refreshRemote()
      } else if (mkdirModal.side === 'local') {
        await bridge.localMkdir(joinLocal(localPath, mkdirModal.name.trim(), localSep))
        await loadLocal(localPath)
      }
      setMkdirModal(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function confirmRename() {
    if (!renameModal || !renameModal.toName.trim()) return
    setError('')
    try {
      if (renameModal.side === 'remote' && activeSession?.runtimeId) {
        await bridge.sftpRename(
          activeSession.runtimeId,
          joinPosix(remotePath, renameModal.entry.name),
          joinPosix(remotePath, renameModal.toName.trim()),
        )
        await refreshRemote()
      } else if (renameModal.side === 'local') {
        await bridge.localRename(
          joinLocal(localPath, renameModal.entry.name, localSep),
          joinLocal(localPath, renameModal.toName.trim(), localSep),
        )
        await loadLocal(localPath)
      }
      setRenameModal(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function confirmDelete() {
    if (!deleteModal) return
    setError('')
    try {
      if (deleteModal.side === 'remote' && activeSession?.runtimeId) {
        await bridge.sftpRemove(activeSession.runtimeId, deleteModal.fullPath, deleteModal.entry.type === 'dir')
        await refreshRemote()
      } else if (deleteModal.side === 'local') {
        await bridge.localRemove(deleteModal.fullPath, deleteModal.entry.type === 'dir')
        await loadLocal(localPath)
      }
      setDeleteModal(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const activeQueueCount = useMemo(() => queue.filter(q => q.status === 'running' || q.status === 'paused').length, [queue])

  if (!activeSession && !demoMode) {
    return (
      <div className="work-scroll">
        <div className="page-head">
          <div>
            <h1 className="page-title">SFTP / SCP 文件管理</h1>
            <div className="page-hint">基于当前 SSH 会话的双窗格目录浏览、断点续传队列、远端编辑与快速预览</div>
          </div>
        </div>
        <Notice tone="blue">当前没有已连接的 SSH 会话。请先在终端或会话管理中连接目标 Linux 服务器，再打开文件管理。</Notice>
      </div>
    )
  }

  return (
    <div className="work-scroll">
      <div className="page-head">
        <div>
          <h1 className="page-title">SFTP / SCP 文件管理</h1>
          <div className="page-hint">
            目标主机：<b>{activeSession?.title || 'web-01'}</b>
            {activeProfile && <span className="mono"> ({activeProfile.username}@{activeProfile.host})</span>}
            · 拖拽传输、断点续传、多编码远端编辑（R13）与 Space 快速预览（R14）已启用
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {sshSessions.length > 0 && (
            <select
              className="select-control"
              style={{ width: 'auto', minHeight: 34 }}
              value={activeSession?.tabId || ''}
              onChange={e => setSelectedSessionId(e.target.value)}
            >
              {sshSessions.map(s => (
                <option key={s.tabId} value={s.tabId}>{s.title}</option>
              ))}
            </select>
          )}
          <div className="row" style={{ gap: 4 }}>
            <button type="button" className={`btn btn-sm ${protocol === 'sftp' ? 'btn-primary' : ''}`} onClick={() => setProtocol('sftp')}>SFTP</button>
            <button type="button" className={`btn btn-sm ${protocol === 'scp' ? 'btn-primary' : ''}`} onClick={() => setProtocol('scp')}>SCP</button>
          </div>
          {!isMobile && bridge.isDesktop && (
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className={`btn btn-sm ${layoutMode === 'dual' ? 'btn-primary' : ''}`} onClick={() => setLayoutMode('dual')}>
                <Columns2 size={13} /> 双栏
              </button>
              <button type="button" className={`btn btn-sm ${layoutMode === 'grid2x2' ? 'btn-primary' : ''}`} onClick={() => setLayoutMode('grid2x2')}>
                <LayoutGrid size={13} /> 2×2 网格
              </button>
            </div>
          )}
          <button type="button" className="btn btn-primary" disabled={demoMode} onClick={handlePickUpload}>
            <Upload size={14} /> 选择文件上传
          </button>
          <button type="button" className="btn" disabled={loading || demoMode} onClick={() => loadRemote(remotePath)}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </div>

      {error && <Notice tone="red">{error}</Notice>}

      <div className={isMobile || !bridge.isDesktop ? 'stack' : layoutMode === 'grid2x2' ? 'sftp-dual sftp-grid4' : 'sftp-dual'}>
        {/* Desktop Left Pane: Local OR Peer Remote (R08/R09) */}
        {!isMobile && bridge.isDesktop && (
          <div
            className={`sftp-pane ${dragOverSide === 'left' ? 'drop-highlight' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragOverSide('left') }}
            onDragLeave={() => setDragOverSide(null)}
            onDrop={e => {
              e.preventDefault()
              setDragOverSide(null)
              const payload = e.dataTransfer.getData('application/x-wyl-file')
              if (!payload) return
              const src = JSON.parse(payload) as { side: 'local' | 'localB' | 'remote' | 'peer'; name: string; fullPath: string; size: number }
              if (src.side === 'localB' && leftPaneMode === 'local' && localPath) {
                setLocalTransferModal({ fileName: src.name, fromPath: src.fullPath, toDir: localPath })
              } else if (src.side === 'remote' && leftPaneMode === 'local' && localPath) {
                enqueueTransfer('download', src.fullPath, joinLocal(localPath, src.name, localSep), src.name, src.size, 'error')
              } else if (src.side === 'remote' && leftPaneMode === 'peer' && activeSession && peerSession) {
                setRelayConfirm({
                  sourceSession: activeSession,
                  targetSession: peerSession,
                  sourcePath: src.fullPath,
                  targetPath: joinPosix(peerPath, src.name),
                  fileName: src.name,
                  size: src.size,
                })
              }
            }}
          >
            <div className="sftp-pane-head">
              <div className="between">
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${leftPaneMode === 'local' ? 'btn-primary' : ''}`}
                    onClick={() => setLeftPaneMode('local')}
                  >
                    本机目录
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${leftPaneMode === 'peer' ? 'btn-primary' : ''}`}
                    disabled={sshSessions.length < 2}
                    title={sshSessions.length < 2 ? '需同时连接至少 2 台 SSH 主机以启用跨主机中转' : '切换到另一台远端主机执行中转传输 (R09)'}
                    onClick={() => setLeftPaneMode('peer')}
                  >
                    <ArrowLeftRight size={13} /> 远端中转
                  </button>
                </div>

                {leftPaneMode === 'local' ? (
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!localSelected || localSelected.type === 'dir' || demoMode}
                      onClick={handleUploadSelectedLocal}
                    >
                      <Upload size={13} /> 上传
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!localSelected || localSelected.type !== 'file'}
                      title="快速预览 (Space)"
                      onClick={() => localSelected && void openQuickPreview('local', localSelected)}
                    >
                      <Eye size={13} />
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setMkdirModal({ side: 'local', name: '' })} title="新建本地目录">
                      <FolderPlus size={13} />
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => loadLocal(localPath)} title="刷新本地">
                      <RefreshCw size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="row" style={{ gap: 6 }}>
                    <select
                      className="select-control"
                      style={{ height: 28, fontSize: 12, width: 'auto' }}
                      value={peerSession?.tabId || ''}
                      onChange={e => setPeerSessionId(e.target.value)}
                    >
                      {sshSessions.filter(s => s.tabId !== activeSession?.tabId).map(s => (
                        <option key={s.tabId} value={s.tabId}>{s.title}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!peerSelected || peerSelected.type !== 'file' || !peerSession || !activeSession}
                      onClick={() => {
                        if (!peerSelected || !peerSession || !activeSession) return
                        setRelayConfirm({
                          sourceSession: peerSession,
                          targetSession: activeSession,
                          sourcePath: joinPosix(peerPath, peerSelected.name),
                          targetPath: joinPosix(remotePath, peerSelected.name),
                          fileName: peerSelected.name,
                          size: peerSelected.size,
                        })
                      }}
                    >
                      <ArrowLeftRight size={13} /> 中转到右侧
                    </button>
                  </div>
                )}
              </div>

              {leftPaneMode === 'local' ? (
                <div className="row-nowrap" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => loadLocal(parentLocal(localPath, localSep))} title="上级目录">
                    <ArrowUp size={13} />
                  </button>
                  <input
                    className="input-control mono"
                    style={{ minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                    value={localPath}
                    onChange={e => setLocalPath(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && loadLocal(localPath)}
                  />
                </div>
              ) : (
                <div className="row-nowrap" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => loadPeer(parentPosix(peerPath))} title="上级目录">
                    <ArrowUp size={13} />
                  </button>
                  <input
                    className="input-control mono"
                    style={{ minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                    value={peerInput}
                    onChange={e => setPeerInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && loadPeer(peerInput)}
                  />
                  <button type="button" className="btn btn-sm" onClick={() => loadPeer(peerInput)}>前往</button>
                </div>
              )}
            </div>

            <div className="sftp-list">
              {leftPaneMode === 'local' ? (
                <>
                  {localEntries.map(entry => (
                    <div
                      key={entry.name}
                      draggable={entry.type === 'file'}
                      onDragStart={e => {
                        if (entry.type !== 'file') return
                        e.dataTransfer.setData('application/x-wyl-file', JSON.stringify({
                          side: 'local',
                          name: entry.name,
                          fullPath: joinLocal(localPath, entry.name, localSep),
                          size: entry.size,
                        }))
                      }}
                      className={`sftp-entry ${localSelected?.name === entry.name ? 'selected' : ''}`}
                      onClick={() => setLocalSelected(entry)}
                      onDoubleClick={() => {
                        if (entry.type === 'dir') void loadLocal(joinLocal(localPath, entry.name, localSep))
                        else void openQuickPreview('local', entry)
                      }}
                    >
                      {entry.type === 'dir' ? <Folder size={16} className="amber" /> : <File size={16} className="blue" />}
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                      <span className="mono dim" style={{ fontSize: 12 }}>{entry.type === 'dir' ? '目录' : formatBytes(entry.size)}</span>
                    </div>
                  ))}
                  {localEntries.length === 0 && <div className="dim" style={{ padding: 18 }}>目录为空</div>}
                </>
              ) : (
                <>
                  {peerEntries.map(entry => (
                    <div
                      key={entry.name}
                      draggable={entry.type === 'file'}
                      onDragStart={e => {
                        if (entry.type !== 'file') return
                        e.dataTransfer.setData('application/x-wyl-file', JSON.stringify({
                          side: 'peer',
                          name: entry.name,
                          fullPath: joinPosix(peerPath, entry.name),
                          size: entry.size,
                        }))
                      }}
                      className={`sftp-entry ${peerSelected?.name === entry.name ? 'selected' : ''}`}
                      onClick={() => setPeerSelected(entry)}
                      onDoubleClick={() => {
                        if (entry.type === 'dir') void loadPeer(joinPosix(peerPath, entry.name))
                      }}
                    >
                      {entry.type === 'dir' ? <Folder size={16} className="green" /> : <File size={16} className="blue" />}
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                      <span className="mono dim" style={{ fontSize: 12 }}>{entry.type === 'dir' ? '目录' : formatBytes(entry.size)}</span>
                    </div>
                  ))}
                  {peerEntries.length === 0 && <div className="dim" style={{ padding: 18 }}>远端目录为空</div>}
                </>
              )}
            </div>
          </div>
        )}

        {/* Right / Main Pane: Remote SFTP Files */}
        <div
          className={`sftp-pane ${dragOverSide === 'right' ? 'drop-highlight' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOverSide('right') }}
          onDragLeave={() => setDragOverSide(null)}
          onDrop={e => {
            e.preventDefault()
            setDragOverSide(null)
            const payload = e.dataTransfer.getData('application/x-wyl-file')
            if (!payload) return
            const src = JSON.parse(payload) as { side: 'local' | 'localB' | 'remote' | 'peer'; name: string; fullPath: string; size: number }
            if ((src.side === 'local' || src.side === 'localB') && activeSession) {
              enqueueTransfer('upload', src.fullPath, joinPosix(remotePath, src.name), src.name, src.size, 'error')
            } else if (src.side === 'peer' && peerSession && activeSession) {
              setRelayConfirm({
                sourceSession: peerSession,
                targetSession: activeSession,
                sourcePath: src.fullPath,
                targetPath: joinPosix(remotePath, src.name),
                fileName: src.name,
                size: src.size,
              })
            }
          }}
        >
          <div className="sftp-pane-head">
            <div className="between">
              <div className="row" style={{ gap: 8 }}>
                <b>远端目录 · {activeSession?.title || 'web-01'}</b>
                <Tag tone="blue">{protocol.toUpperCase()}</Tag>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!remoteSelected || remoteSelected.type === 'dir' || demoMode}
                  onClick={handleDownloadSelected}
                >
                  <Download size={13} /> 下载
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!remoteSelected || remoteSelected.type !== 'file'}
                  title="远端文本编辑 (R13)"
                  onClick={() => remoteSelected && void openRemoteEditor(remoteSelected)}
                >
                  <FileCode2 size={13} /> 编辑
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!remoteSelected || remoteSelected.type !== 'file'}
                  title="快速预览 (Space, R14)"
                  onClick={() => remoteSelected && void openQuickPreview('remote', remoteSelected)}
                >
                  <Eye size={13} /> 预览
                </button>
                <button type="button" className="btn btn-sm" disabled={demoMode} onClick={() => setMkdirModal({ side: 'remote', name: '' })} title="新建目录">
                  <FolderPlus size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!remoteSelected || demoMode}
                  onClick={() => remoteSelected && setRenameModal({ side: 'remote', entry: remoteSelected, toName: remoteSelected.name })}
                  title="重命名"
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={!remoteSelected || demoMode}
                  onClick={() =>
                    remoteSelected && setDeleteModal({
                      side: 'remote',
                      entry: remoteSelected,
                      fullPath: joinPosix(remotePath, remoteSelected.name),
                    })
                  }
                  title="删除"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
            <div className="row-nowrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" disabled={demoMode} onClick={() => loadRemote(parentPosix(remotePath))} title="上级目录">
                <ArrowUp size={13} />
              </button>
              <input
                className="input-control mono"
                style={{ minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                value={remoteInput}
                onChange={e => setRemoteInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && loadRemote(remoteInput)}
              />
              <button type="button" className="btn btn-sm" disabled={demoMode} onClick={() => loadRemote(remoteInput)}>前往</button>
            </div>
          </div>
          <div className="sftp-list">
            {remoteEntries.map(entry => (
              <div
                key={entry.name}
                draggable={entry.type === 'file'}
                onDragStart={e => {
                  if (entry.type !== 'file') return
                  e.dataTransfer.setData('application/x-wyl-file', JSON.stringify({
                    side: 'remote',
                    name: entry.name,
                    fullPath: joinPosix(remotePath, entry.name),
                    size: entry.size,
                  }))
                }}
                className={`sftp-entry ${remoteSelected?.name === entry.name ? 'selected' : ''}`}
                onClick={() => setRemoteSelected(entry)}
                onDoubleClick={() => {
                  if (entry.type === 'dir' && !demoMode) void loadRemote(joinPosix(remotePath, entry.name))
                  else if (entry.type === 'file') void openQuickPreview('remote', entry)
                }}
              >
                {entry.type === 'dir' ? <Folder size={16} className="green" /> : <File size={16} className="blue" />}
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                <span className="mono dim" style={{ fontSize: 11.5 }}>{entry.mode}</span>
                <span className="mono dim" style={{ fontSize: 12, minWidth: 68, textAlign: 'right' }}>
                  {entry.type === 'dir' ? '目录' : formatBytes(entry.size)}
                </span>
                {entry.mtime > 0 && !isMobile && (
                  <span className="mono dim" style={{ fontSize: 11.5 }}>{formatTimestamp(new Date(entry.mtime * 1000)).slice(5, 16)}</span>
                )}
              </div>
            ))}
            {remoteEntries.length === 0 && <div className="dim" style={{ padding: 18 }}>{loading ? '正在加载目录…' : '目录为空'}</div>}
          </div>
        </div>

        {/* R08 2x2 Grid Bottom Row: Local Dir B (R09 Local->Local Drag) + Peer Remote Host B */}
        {!isMobile && bridge.isDesktop && layoutMode === 'grid2x2' && (
          <>
            <div
              className={`sftp-pane ${dragOverSide === 'localB' ? 'drop-highlight' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragOverSide('localB') }}
              onDragLeave={() => setDragOverSide(null)}
              onDrop={e => {
                e.preventDefault()
                setDragOverSide(null)
                const payload = e.dataTransfer.getData('application/x-wyl-file')
                if (!payload) return
                const src = JSON.parse(payload) as { side: 'local' | 'localB' | 'remote' | 'peer'; name: string; fullPath: string; size: number }
                if (src.side === 'local' && localPathB) {
                  setLocalTransferModal({ fileName: src.name, fromPath: src.fullPath, toDir: localPathB })
                } else if (src.side === 'remote' && localPathB) {
                  enqueueTransfer('download', src.fullPath, joinLocal(localPathB, src.name, localSep), src.name, src.size, 'error')
                } else if (src.side === 'peer' && peerSession && localPathB) {
                  enqueueTransfer('download', src.fullPath, joinLocal(localPathB, src.name, localSep), src.name, src.size, 'error', peerSession)
                }
              }}
            >
              <div className="sftp-pane-head">
                <div className="between">
                  <b>本机目录 B（支持与左上本机互拖）</b>
                  <button type="button" className="btn btn-sm" onClick={() => loadLocalB(localPathB)} title="刷新本机 B">
                    <RefreshCw size={13} />
                  </button>
                </div>
                <div className="row-nowrap" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => loadLocalB(parentLocal(localPathB, localSep))} title="上级目录">
                    <ArrowUp size={13} />
                  </button>
                  <input
                    className="input-control mono"
                    style={{ minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                    value={localPathB}
                    onChange={e => setLocalPathB(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && loadLocalB(localPathB)}
                  />
                </div>
              </div>
              <div className="sftp-list" style={{ maxHeight: 260 }}>
                {localEntriesB.map(entry => (
                  <div
                    key={entry.name}
                    draggable={entry.type === 'file'}
                    onDragStart={e => {
                      if (entry.type !== 'file') return
                      e.dataTransfer.setData('application/x-wyl-file', JSON.stringify({
                        side: 'localB',
                        name: entry.name,
                        fullPath: joinLocal(localPathB, entry.name, localSep),
                        size: entry.size,
                      }))
                    }}
                    className={`sftp-entry ${localSelectedB?.name === entry.name ? 'selected' : ''}`}
                    onClick={() => setLocalSelectedB(entry)}
                    onDoubleClick={() => {
                      if (entry.type === 'dir') void loadLocalB(joinLocal(localPathB, entry.name, localSep))
                    }}
                  >
                    {entry.type === 'dir' ? <Folder size={16} className="amber" /> : <File size={16} className="blue" />}
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                    <span className="mono dim" style={{ fontSize: 12 }}>{entry.type === 'dir' ? '目录' : formatBytes(entry.size)}</span>
                  </div>
                ))}
                {localEntriesB.length === 0 && <div className="dim" style={{ padding: 14 }}>目录为空</div>}
              </div>
            </div>

            <div
              className={`sftp-pane ${dragOverSide === 'peerB' ? 'drop-highlight' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragOverSide('peerB') }}
              onDragLeave={() => setDragOverSide(null)}
              onDrop={e => {
                e.preventDefault()
                setDragOverSide(null)
                const payload = e.dataTransfer.getData('application/x-wyl-file')
                if (!payload || !peerSession) return
                const src = JSON.parse(payload) as { side: 'local' | 'localB' | 'remote' | 'peer'; name: string; fullPath: string; size: number }
                if (src.side === 'local' || src.side === 'localB') {
                  enqueueTransfer('upload', src.fullPath, joinPosix(peerPath, src.name), src.name, src.size, 'error', peerSession)
                } else if (src.side === 'remote' && activeSession) {
                  setRelayConfirm({
                    sourceSession: activeSession,
                    targetSession: peerSession,
                    sourcePath: src.fullPath,
                    targetPath: joinPosix(peerPath, src.name),
                    fileName: src.name,
                    size: src.size,
                  })
                }
              }}
            >
              <div className="sftp-pane-head">
                <div className="between">
                  <b>远端目录 B（跨主机中转）</b>
                  {sshSessions.filter(s => s.tabId !== activeSession?.tabId).length > 0 ? (
                    <select
                      className="select-control"
                      style={{ height: 28, fontSize: 12, width: 'auto' }}
                      value={peerSession?.tabId || ''}
                      onChange={e => setPeerSessionId(e.target.value)}
                    >
                      {sshSessions.filter(s => s.tabId !== activeSession?.tabId).map(s => (
                        <option key={s.tabId} value={s.tabId}>{s.title}</option>
                      ))}
                    </select>
                  ) : (
                    <Tag tone="gray">需连接第 2 台 SSH</Tag>
                  )}
                </div>
                <div className="row-nowrap" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-sm" disabled={!peerSession} onClick={() => loadPeer(parentPosix(peerPath))} title="上级目录">
                    <ArrowUp size={13} />
                  </button>
                  <input
                    className="input-control mono"
                    style={{ minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                    value={peerInput}
                    onChange={e => setPeerInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && loadPeer(peerInput)}
                  />
                  <button type="button" className="btn btn-sm" disabled={!peerSession} onClick={() => loadPeer(peerInput)}>前往</button>
                </div>
              </div>
              <div className="sftp-list" style={{ maxHeight: 260 }}>
                {!peerSession ? (
                  <div className="dim" style={{ padding: 16, fontSize: 12.5 }}>连接第二台 SSH 主机后，可直接在此与右上远端窗格互相拖拽执行中转传输（R09）。</div>
                ) : (
                  peerEntries.map(entry => (
                    <div
                      key={entry.name}
                      draggable={entry.type === 'file'}
                      onDragStart={e => {
                        if (entry.type !== 'file') return
                        e.dataTransfer.setData('application/x-wyl-file', JSON.stringify({
                          side: 'peer',
                          name: entry.name,
                          fullPath: joinPosix(peerPath, entry.name),
                          size: entry.size,
                        }))
                      }}
                      className={`sftp-entry ${peerSelected?.name === entry.name ? 'selected' : ''}`}
                      onClick={() => setPeerSelected(entry)}
                      onDoubleClick={() => {
                        if (entry.type === 'dir') void loadPeer(joinPosix(peerPath, entry.name))
                      }}
                    >
                      {entry.type === 'dir' ? <Folder size={16} className="green" /> : <File size={16} className="blue" />}
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                      <span className="mono dim" style={{ fontSize: 12 }}>{entry.type === 'dir' ? '目录' : formatBytes(entry.size)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* R10/R37/R38/R39 Transfer Queue Panel */}
      <div className="card stack-sm">
        <div className="between">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <b>传输队列与断点续传（{queue.length}）</b>
            {activeQueueCount > 0 && <Tag tone="blue">{activeQueueCount} 个活动任务</Tag>}
            <span className="dim" style={{ fontSize: 12 }}>有效速率已剔除暂停与续传前缀（R38），网络波动支持最多 2 次自动续传（R11）</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <label className="row dim" style={{ gap: 5, fontSize: 12 }}>
              并发上限
              <select
                className="select-control"
                style={{ height: 28, width: 62, fontSize: 12 }}
                value={maxConcurrent}
                onChange={e => setMaxConcurrent(Number(e.target.value) || 2)}
              >
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {queue.some(q => q.status === 'done' || q.status === 'cancelled') && (
              <button type="button" className="btn btn-sm" onClick={() => setQueue(prev => prev.filter(q => q.status === 'queued' || q.status === 'running' || q.status === 'paused' || q.status === 'failed'))}>
                清理已完成
              </button>
            )}
          </div>
        </div>
        {queue.length === 0 ? (
          <div className="dim" style={{ fontSize: 12.5 }}>暂无传输记录。拖拽或点击上传/下载后，可在此暂停、断点续传、放弃断点或切换协议重试。</div>
        ) : (
          <div className="stack-sm">
            {queue.map(item => {
              const pct = item.totalBytes > 0 ? Math.min(100, Math.round((item.doneBytes / item.totalBytes) * 100)) : item.status === 'done' ? 100 : 0
              return (
                <div key={item.id} className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                  <div className="between">
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <Tag tone={item.direction === 'upload' ? 'blue' : item.direction === 'relay' ? 'purple' : 'green'}>
                        {item.direction === 'upload' ? '上传' : item.direction === 'relay' ? '中转' : '下载'} · {item.protocol.toUpperCase()}
                      </Tag>
                      <b>{item.fileName}</b>
                      <span className="dim" style={{ fontSize: 12 }}>{item.hostName}</span>
                      {item.status === 'queued' && <Tag tone="gray">排队等待中</Tag>}
                      {item.status === 'running' && <Tag tone="blue">{pct}% · {formatRate(item.speedBps)} · 剩余 {formatEta(item.etaSec)}</Tag>}
                      {item.status === 'paused' && <Tag tone="amber">已暂停 ({pct}%)</Tag>}
                      {item.status === 'done' && <Tag tone="green">已完成{item.sha256 ? ` · SHA-256 ${item.sha256.slice(0, 10)}…` : ''}</Tag>}
                      {item.status === 'failed' && <Tag tone="red">失败</Tag>}
                      {item.status === 'cancelled' && <Tag tone="gray">已取消</Tag>}
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      {item.status === 'running' && (
                        <>
                          <button type="button" className="btn btn-sm" onClick={() => void pauseQueueItem(item)}>
                            <Pause size={12} /> 暂停
                          </button>
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => void cancelQueueItem(item)}>
                            <XCircle size={12} /> 取消
                          </button>
                        </>
                      )}
                      {(item.status === 'paused' || item.status === 'failed') && (
                        <>
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => void executeQueuedTransfer(item, 'resume', 'sftp')}>
                            <Play size={12} /> {item.protocol === 'scp' ? '改用 SFTP 续传' : '断点续传'}
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => void executeQueuedTransfer(item, 'discard', item.protocol)}>
                            <RotateCw size={12} /> 放弃断点重传
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <ProgressBar value={pct} tone={item.status === 'failed' ? 'red' : item.status === 'done' ? 'green' : 'blue'} />
                  <div className="between" style={{ fontSize: 11.5 }}>
                    <span className="mono dim">{item.sourcePath} → {item.targetPath}</span>
                    <span className="mono dim">{formatBytes(item.doneBytes)} / {formatBytes(item.totalBytes)}</span>
                  </div>
                  {item.error && <div className="red" style={{ fontSize: 12 }}>{item.error}</div>}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* R09 Remote-to-Remote Relay Confirmation Modal */}
      {relayConfirm && (
        <Modal
          title="远端到远端文件传输（经本机中转）"
          subtitle="R09：数据将先从源主机下载到本机临时目录，再校验并上传至目标主机"
          onClose={() => setRelayConfirm(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRelayConfirm(null)}>取消</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const r = relayConfirm
                  setRelayConfirm(null)
                  enqueueTransfer('relay', r.sourcePath, r.targetPath, r.fileName, r.size, 'error', r.sourceSession, r.targetSession)
                }}
              >
                <ArrowLeftRight size={14} /> 确认开始中转传输
              </button>
            </>
          }
        >
          <Notice tone="amber">
            <div>该操作会消耗<b>本机网络带宽</b>及约 <b>{formatBytes(relayConfirm.size)}</b> 的本机临时磁盘空间，完成后自动清理临时文件。</div>
            <div className="mono" style={{ marginTop: 8, fontSize: 12 }}>
              源：{relayConfirm.sourceSession.title}:{relayConfirm.sourcePath}
              <br />
              目标：{relayConfirm.targetSession.title}:{relayConfirm.targetPath}
            </div>
          </Notice>
        </Modal>
      )}

      {/* R13 Remote Text Editor Modal (UI-D15 / D16) */}
      {editor && (
        <Modal
          title={`远端文件编辑 · ${editor.name}`}
          subtitle={`${activeSession?.title || 'web-01'}:${editor.path} · 共 ${editor.text.split('\n').length} 行${editor.text !== editor.originalText ? '（未保存修改）' : ''}`}
          wide
          onClose={() => setEditor(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditor(null)}>关闭</button>
              {editor.conflictError && (
                <button type="button" className="btn" onClick={() => void reloadEditorWithEncoding(editor.encoding)}>
                  重新加载远端版本
                </button>
              )}
              <button type="button" className="btn btn-primary" disabled={editor.saving} onClick={() => void saveRemoteEditor(false)}>
                <Save size={14} /> {editor.saving ? '正在原子保存…' : '保存（校验版本冲突）'}
              </button>
            </>
          }
        >
          <div className="stack">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select-control"
                style={{ width: 155 }}
                value={editor.encoding}
                onChange={e => void reloadEditorWithEncoding(e.target.value)}
                aria-label="文件编码"
              >
                {ENCODING_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <label className="row dim" style={{ gap: 5, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={editor.syntaxOn}
                  onChange={e => setEditor({ ...editor, syntaxOn: e.target.checked })}
                />
                语法高亮 ({detectLanguage(editor.name).toUpperCase()})
              </label>
              <div className="row" style={{ gap: 6, flex: 1 }}>
                <Search size={14} className="dim" />
                <input
                  className="input-control mono"
                  style={{ maxWidth: 150 }}
                  placeholder="查找内容"
                  value={editor.findText}
                  onChange={e => setEditor({ ...editor, findText: e.target.value })}
                />
                <input
                  className="input-control mono"
                  style={{ maxWidth: 150 }}
                  placeholder="替换为"
                  value={editor.replaceText}
                  onChange={e => setEditor({ ...editor, replaceText: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!editor.findText}
                  onClick={() => setEditor({ ...editor, text: editor.text.replaceAll(editor.findText, editor.replaceText) })}
                >
                  全部替换
                </button>
              </div>
            </div>

            {editor.conflictError && (
              <Notice tone="red">
                <div className="stack-sm">
                  <b>保存被拦截：{editor.conflictError}</b>
                  <div>你的本地修改已完整保留，未覆盖服务器上其他人的改动。可先对比远端最新差异，或另存为新文件。</div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => void loadConflictDiff()}>
                      <GitCompare size={13} /> 对比远端差异 (Diff)
                    </button>
                    <input
                      className="input-control mono"
                      style={{ maxWidth: 230 }}
                      value={editor.saveAsName}
                      onChange={e => setEditor({ ...editor, saveAsName: e.target.value })}
                      placeholder="输入另存为文件名"
                    />
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveRemoteEditor(true)}>
                      另存为新文件
                    </button>
                  </div>
                </div>
              </Notice>
            )}

            {editor.diffLines && (
              <div className="code-box" style={{ maxHeight: 210, overflow: 'auto' }}>
                <div className="code-box-head">
                  <span>差异对比（红色 = 远端最新，绿色 = 你的本地修改）</span>
                  <button type="button" className="btn btn-sm" onClick={() => setEditor({ ...editor, diffLines: null })}>收起 Diff</button>
                </div>
                <pre className="diff-pre">
                  {editor.diffLines.map((d, idx) => (
                    <div key={idx} className={`diff-row diff-${d.kind}`}>
                      <span className="diff-gutter">{d.remoteLineNo ?? ''}</span>
                      <span className="diff-gutter">{d.localLineNo ?? ''}</span>
                      <span className="diff-sign">{d.kind === 'added' ? '+' : d.kind === 'removed' ? '-' : ' '}</span>
                      <span>{d.text}</span>
                    </div>
                  ))}
                </pre>
              </div>
            )}

            {editor.syntaxOn ? (
              <div className="code-editor-wrap">
                <pre ref={editorPreRef} className="code-editor-highlight mono" aria-hidden="true">
                  {editor.text.split('\n').map((line, idx) => (
                    <div key={idx} className="code-editor-line">
                      <span className="code-editor-ln">{idx + 1}</span>
                      <span>
                        {tokenizeCodeLine(line, detectLanguage(editor.name)).map((tok, ti) => (
                          <span key={ti} className={`syn-${tok.kind}`}>{tok.text}</span>
                        ))}
                        {'\n'}
                      </span>
                    </div>
                  ))}
                </pre>
                <textarea
                  className="code-editor-input mono"
                  spellCheck={false}
                  value={editor.text}
                  onScroll={e => {
                    if (editorPreRef.current) {
                      editorPreRef.current.scrollTop = e.currentTarget.scrollTop
                      editorPreRef.current.scrollLeft = e.currentTarget.scrollLeft
                    }
                  }}
                  onChange={e => setEditor({ ...editor, text: e.target.value })}
                />
              </div>
            ) : (
              <textarea
                className="textarea-control mono"
                rows={18}
                style={{ fontSize: 12.5, lineHeight: 1.5 }}
                value={editor.text}
                onChange={e => setEditor({ ...editor, text: e.target.value })}
              />
            )}
          </div>
        </Modal>
      )}

      {/* R14 Quick Preview Modal (UI-D17..D21) */}
      {preview && (
        <Modal
          title={`快速预览 · ${preview.name}`}
          subtitle={`${preview.side === 'remote' ? `${activeSession?.title || 'web-01'}:` : ''}${preview.path} · ${formatBytes(preview.size)} · 模式：${preview.kind.toUpperCase()}`}
          wide
          onClose={() => setPreview(null)}
          footer={
            <>
              {preview.side === 'remote' && !demoMode && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const name = preview.name
                    const size = preview.size
                    const rPath = preview.path
                    setPreview(null)
                    if (localPath) enqueueTransfer('download', rPath, joinLocal(localPath, name, localSep), name, size, 'error')
                  }}
                >
                  <Download size={14} /> 下载到本地
                </button>
              )}
              <button type="button" className="btn btn-primary" onClick={() => setPreview(null)}>关闭</button>
            </>
          }
        >
          {preview.loading ? (
            <Notice tone="blue">正在安全读取预览片段…</Notice>
          ) : preview.error ? (
            <Notice tone="amber">
              <div>无法在线预览该文件：{preview.error}</div>
              <div style={{ marginTop: 4 }}>建议直接下载到本地使用系统默认程序打开。</div>
            </Notice>
          ) : preview.kind === 'image' && preview.dataUrl ? (
            <div style={{ textAlign: 'center', maxHeight: 480, overflow: 'auto' }}>
              <img src={preview.dataUrl} alt={preview.name} style={{ maxWidth: '100%', maxHeight: 460, borderRadius: 8 }} />
            </div>
          ) : preview.kind === 'video' && preview.dataUrl ? (
            <video controls src={preview.dataUrl} style={{ width: '100%', maxHeight: 460, borderRadius: 8 }} />
          ) : preview.kind === 'audio' && preview.dataUrl ? (
            <audio controls src={preview.dataUrl} style={{ width: '100%' }} />
          ) : preview.kind === 'pdf' && preview.dataUrl ? (
            <iframe title={preview.name} src={preview.dataUrl} style={{ width: '100%', height: 480, border: '1px solid var(--border)', borderRadius: 8 }} />
          ) : preview.kind === 'text' ? (
            <div className="code-box" style={{ maxHeight: 460, overflow: 'auto' }}>
              <div className="code-box-head"><span>文本预览</span><CopyButton text={preview.text || ''} /></div>
              <pre>{preview.text}</pre>
            </div>
          ) : (
            <div className="code-box" style={{ maxHeight: 460, overflow: 'auto' }}>
              <div className="code-box-head"><span>16 列十六进制预览 (Hex Dump)</span><CopyButton text={preview.hexText || ''} /></div>
              <pre>{preview.hexText}</pre>
            </div>
          )}
        </Modal>
      )}

      {/* R09 Local-to-Local Copy / Move Modal */}
      {localTransferModal && (
        <Modal
          title="本机文件拖拽操作（本地 → 本地）"
          subtitle={`文件：${localTransferModal.fileName}`}
          onClose={() => setLocalTransferModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setLocalTransferModal(null)}>取消</button>
              <button type="button" className="btn" onClick={() => void handleLocalDragAction('copy')}>
                <Copy size={14} /> 复制到目标目录
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void handleLocalDragAction('move')}>
                <MoveRight size={14} /> 移动到目标目录
              </button>
            </>
          }
        >
          <Notice tone="blue">
            <div className="mono" style={{ fontSize: 12 }}>
              源：{localTransferModal.fromPath}
              <br />
              目标目录：{localTransferModal.toDir}
            </div>
          </Notice>
        </Modal>
      )}

      {/* Mkdir / Rename / Delete / Conflict Modals */}
      {mkdirModal && (
        <Modal
          title={mkdirModal.side === 'remote' ? '新建远端目录' : '新建本机目录'}
          subtitle={mkdirModal.side === 'remote' ? `${activeSession?.title}:${remotePath}` : localPath}
          onClose={() => setMkdirModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMkdirModal(null)}>取消</button>
              <button type="button" className="btn btn-primary" disabled={!mkdirModal.name.trim()} onClick={confirmMkdir}>创建目录</button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">目录名称</label>
            <input
              className="input-control"
              autoFocus
              value={mkdirModal.name}
              onChange={e => setMkdirModal({ ...mkdirModal, name: e.target.value })}
              placeholder="例如 backup-2026"
            />
          </div>
        </Modal>
      )}

      {renameModal && (
        <Modal
          title="重命名"
          subtitle={`原名称：${renameModal.entry.name}`}
          onClose={() => setRenameModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRenameModal(null)}>取消</button>
              <button type="button" className="btn btn-primary" disabled={!renameModal.toName.trim()} onClick={confirmRename}>确认重命名</button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">新名称</label>
            <input
              className="input-control"
              autoFocus
              value={renameModal.toName}
              onChange={e => setRenameModal({ ...renameModal, toName: e.target.value })}
            />
          </div>
        </Modal>
      )}

      {deleteModal && (
        <Modal
          title="确认删除"
          subtitle="删除前请核对完整路径，此操作不可撤销"
          onClose={() => setDeleteModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDeleteModal(null)}>取消</button>
              <button type="button" className="btn btn-danger" onClick={confirmDelete}>
                <Trash2 size={14} /> 确认删除
              </button>
            </>
          }
        >
          <Notice tone="red">
            即将删除{deleteModal.side === 'remote' ? `远端主机 ${activeSession?.title} 上的` : '本机'}
            {deleteModal.entry.type === 'dir' ? '空目录' : '文件'}：
            <div className="mono" style={{ marginTop: 6, wordBreak: 'break-all' }}>{deleteModal.fullPath}</div>
          </Notice>
        </Modal>
      )}

      {conflictModal && (
        <Modal
          title="同名文件冲突"
          subtitle="检测到目标位置已存在同名文件，已阻止静默覆盖"
          onClose={() => setConflictModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConflictModal(null)}>跳过 / 取消</button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const c = conflictModal
                  setConflictModal(null)
                  const srcS = sshSessions.find(s => s.tabId === c.sourceSessionId) || activeSession
                  const dstS = sshSessions.find(s => s.tabId === c.targetSessionId)
                  if (c.direction === 'upload') enqueueTransfer('upload', c.localFile, c.remoteFile, c.fileName, 0, 'rename', srcS)
                  else if (c.direction === 'download') enqueueTransfer('download', c.remoteFile, c.localFile, c.fileName, 0, 'rename', srcS)
                  else enqueueTransfer('relay', c.remoteFile, c.localFile, c.fileName, 0, 'rename', srcS, dstS)
                }}
              >
                保留两者（另存为）
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  const c = conflictModal
                  setConflictModal(null)
                  const srcS = sshSessions.find(s => s.tabId === c.sourceSessionId) || activeSession
                  const dstS = sshSessions.find(s => s.tabId === c.targetSessionId)
                  if (c.direction === 'upload') enqueueTransfer('upload', c.localFile, c.remoteFile, c.fileName, 0, 'overwrite', srcS)
                  else if (c.direction === 'download') enqueueTransfer('download', c.remoteFile, c.localFile, c.fileName, 0, 'overwrite', srcS)
                  else enqueueTransfer('relay', c.remoteFile, c.localFile, c.fileName, 0, 'overwrite', srcS, dstS)
                }}
              >
                校验后替换原文件
              </button>
            </>
          }
        >
          <Notice tone="amber">
            <div>目标路径已存在同名文件：</div>
            <div className="mono" style={{ marginTop: 6, wordBreak: 'break-all' }}>
              {conflictModal.direction === 'upload'
                ? `${activeSession?.title}:${conflictModal.remoteFile}`
                : conflictModal.localFile}
            </div>
            <div style={{ marginTop: 6 }}>选择「校验后替换」会先上传到临时文件并完成 SHA-256 核对后再原子替换。</div>
          </Notice>
        </Modal>
      )}
    </div>
  )
}
