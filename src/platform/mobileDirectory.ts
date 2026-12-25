// Mobile document providers grant a directory handle, never an unrestricted
// filesystem path. Keep the handle and the verified file boundary in memory.
export interface FolderRequest {
  sourceSession?: string
  targetSession?: string
  sourcePath: string
  targetPath: string
  taskId: string
  conflict: 'error' | 'skip' | 'overwrite' | 'rename' | 'resume' | 'discard'
}
type Entry = { name: string; type: 'dir' | 'file' | 'link'; size: number; mtime: number }
type Invoke = <T>(method: string, params: Record<string, unknown>) => Promise<T>
type Progress = {
  phase: 'scan' | 'transfer'
  currentFile: string
  done: number
  total: number
  filesDone: number
  filesTotal: number
  skipped: number
}
type State = {
  policy: FolderRequest['conflict']
  destination?: string
  completed: Map<string, { size: number; mtime: number }>
  stop?: 'pause' | 'cancel'
  running: boolean
}

function childName(name: string) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name === '.' || name === '..' || /[\/\0]/.test(name)) throw new Error('文件夹包含无效的名称')
  return name
}
const join = (base: string, next: string) => base ? base.replace(/\/+$/, '') + '/' + next : next
function split(path: string) {
  const index = path.lastIndexOf('/')
  return { parent: index === 0 ? '/' : index < 0 ? '' : path.slice(0, index), name: childName(path.slice(index + 1)) }
}

export class MobileDirectories {
  private jobs = new Map<string, State>()

  stop(id: string, action: 'cancel' | 'pause') {
    const job = this.jobs.get(id)
    if (!job?.running) return false
    job.stop = action
    return true
  }

  async run(request: FolderRequest, invoke: Invoke, progress: (event: Progress) => void) {
    const { taskId, sourceSession, targetSession, sourcePath, targetPath, conflict } = request
    if (!sourceSession && !targetSession) throw new Error('请先连接 SSH 主机')
    const root = !sourceSession ? sourcePath : !targetSession ? targetPath.split('/')[0] : ''
    const previous = this.jobs.get(taskId)
    if (previous?.running) throw new Error('文件夹正在传输')
    if (conflict === 'discard') {
      this.jobs.delete(taskId)
      return { path: targetPath, bytes: 0, filesDone: 0, filesTotal: 0, skipped: 0 }
    }
    const state: State = conflict === 'resume' && previous ? previous : {
      policy: conflict === 'resume' ? 'error' : conflict, completed: new Map(), running: false,
    }
    state.running = true
    state.stop = undefined
    this.jobs.set(taskId, state)
    const check = () => {
      if (state.stop) throw new Error(state.stop === 'pause' ? '已暂停传输' : '已取消传输')
    }
    async function list(session: string | undefined, path: string) {
      check()
      const { entries } = await invoke<{ entries: Entry[] }>(session ? 'list' : 'directoryList',
        session ? { session, path: path || '.' } : { root, path })
      check()
      const children = new Map<string, Entry>()
      for (const entry of entries) {
        const name = childName(entry.name)
        if (children.has(name)) throw new Error('目录包含重复的文件名 ' + name)
        children.set(name, entry)
      }
      return children
    }

    let finished = false
    try {
      const { parent, name } = split(targetSession ? targetPath : targetPath.slice(root.length + 1))
      const siblings = await list(targetSession, parent)
      let dest = name
      if (state.destination) {
        dest = state.destination
      } else if (siblings.has(dest)) {
        if (state.policy === 'error') throw new Error('目标目录已存在，请选择处理方式')
        if (state.policy === 'rename') {
          let n = 0
          do { dest = name + ' (' + (++n) + ')' } while (siblings.has(dest))
        }
      }
      state.destination = dest
      const destination = join(parent, dest)
      // Snapshot before creating any destination directories, including for a relay.
      const dirs = ['']
      const files: Array<{ path: string; entry: Entry; skip?: boolean }> = []
      let skipped = 0, bytes = 0, total = 0, done = 0
      const emit = (phase: Progress['phase'], currentFile: string) =>
        progress({ phase, currentFile, done: bytes, total, filesDone: done, filesTotal: files.length, skipped })
      for (const dir of dirs) {
        emit('scan', dir)
        const source = sourceSession ? (dir ? join(sourcePath, dir) : sourcePath) : dir
        const entries = await list(sourceSession, source)
        const localNames = new Set<string>()
        for (const entry of entries.values()) {
          if (!targetSession) {
            const folded = entry.name.normalize('NFC').toLowerCase()
            if (localNames.has(folded)) throw new Error('本机可能无法区分同名文件 ' + entry.name)
            localNames.add(folded)
          }
          const path = join(dir, entry.name)
          if (path.length > 16384 || dirs.length + files.length > 500000) throw new Error('目录过大，请分批选择子目录')
          if (entry.type === 'dir') dirs.push(path)
          else files.push({ path, entry, skip: entry.type !== 'file' })
        }
      }

      const remaining = new Set(state.completed.keys())
      for (const file of files) remaining.delete(file.path)
      if (remaining.size) throw new Error('续传时发现源文件已移除，请放弃断点后重传')
      const targets = new Map<string, Map<string, Entry>>()
      for (const dir of dirs) {
        check()
        const path = dir ? join(destination, dir) : destination
        const parts = dir ? split(dir) : { parent: '', name: dest }
        const existing = (dir ? targets.get(parts.parent) : siblings)?.get(parts.name)
        if (existing && existing.type !== 'dir') throw new Error('目标不是普通目录 ' + path)
        if (existing) {
          targets.set(dir, await list(targetSession, path))
        } else {
          await invoke(targetSession ? 'mkdir' : 'directoryMkdir', targetSession ? { session: targetSession, path } : { root, path })
          targets.set(dir, new Map())
        }
      }
      for (const file of files) {
        const { path, entry } = file
        const old = state.completed.get(path)
        const { parent, name } = split(path)
        const current = targets.get(parent)?.get(name)
        if (old && (old.size !== entry.size || old.mtime !== entry.mtime || entry.type !== 'file' ||
          !current || current.type !== 'file' || current.size !== old.size)) {
          throw new Error('续传时发现文件已改变，请放弃断点后重传 ' + path)
        }
        if (!old && current && !file.skip && state.policy !== 'skip') {
          if (current.type !== 'file' || state.policy !== 'overwrite') throw new Error('目标文件冲突 ' + path)
        }
        file.skip = file.skip || (!old && !!current && state.policy === 'skip')
        if (file.skip) skipped++
        else {
          if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error('文件大小无效 ' + path)
          total += entry.size
          if (old) bytes += entry.size
        }
        if (old || file.skip) done++
      }
      emit('transfer', '')
      for (const { path, entry, skip } of files) {
        check()
        if (skip || state.completed.has(path)) continue
        emit('transfer', path)
        const from = join(sourcePath, path)
        const to = join(destination, path)
        const policy = state.policy === 'overwrite' ? 'overwrite' : 'error'
        if (sourceSession && targetSession) {
          await invoke('directoryRelay', { sourceSession, targetSession, sourcePath: from, targetPath: to, conflict: policy })
        } else if (targetSession) {
          await invoke('directoryUpload', { session: targetSession, root, path, remotePath: to, conflict: policy })
        } else {
          await invoke('directoryDownload', { session: sourceSession, root, path: to, remotePath: from, conflict: policy })
        }
        state.completed.set(path, { size: entry.size, mtime: entry.mtime })
        done++
        bytes += entry.size
        emit('transfer', path)
      }
      check()
      if (root) await invoke('directoryRelease', { root, completed: true })
      finished = true
      return { path: targetSession ? destination : '所选目录/' + dest, bytes, filesDone: done, filesTotal: files.length, skipped }
    } finally {
      state.running = false
      if (finished || state.stop === 'cancel') {
        this.jobs.delete(taskId)
        if (root && !finished) await invoke('directoryRelease', { root, completed: false }).catch(() => {})
      } else if (!state.destination && !state.stop) {
        this.jobs.delete(taskId)
      }
    }
  }
}
