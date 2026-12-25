import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, rm } from 'node:fs/promises'
import paths, { posix } from 'node:path'
import { checkName, checkPath, inside, localList } from '../files.mjs'
import { localFiles, saveCheckpoint, transferBetween } from './transfer.mjs'

const active = new Set()
const policies = ['error', 'skip', 'overwrite', 'rename']
const namesFor = files => files === localFiles ? paths : posix

function requireDirectory(info, path) {
  if (info?.type !== 'dir') throw new Error('不是目录或是符号链接，无法传输：' + path)
}

// Recheck parents when a paused job is reopened, including on discard. Never
// follow a symlink that has replaced a directory containing a partial file.
async function checkParents(files, root, relative, discard = false) {
  const names = namesFor(files)
  let path = root
  for (const part of ['', ...relative.split('/').slice(0, -1)]) {
    if (part) path = names.join(path, checkName(part, files === localFiles))
    const info = await files.stat(path)
    if (discard && info?.type !== 'dir') return false
    requireDirectory(info, path)
  }
  return true
}

async function scan(source, destination, from, metadataDir, signal, onProgress) {
  const local = source === localFiles
  const names = namesFor(source)
  const localTarget = destination === localFiles
  const foldCase = localTarget && ['darwin', 'win32'].includes(process.platform)
  const directories = ['']
  const files = []
  let ignored = 0
  const hash = createHash('sha256')
  const resolved = local && await realpath(from)
  if (local && inside(metadataDir, resolved)) throw new Error('不能上传传输断点目录')
  // Deterministic order lets a small checkpoint represent the completed prefix.
  for (const dir of directories) {
    signal?.throwIfAborted()
    const path = names.join(from, dir)
    onProgress?.(0, 0, {
      phase: 'scan', currentFile: dir, filesDone: 0, filesTotal: files.length + ignored, skipped: ignored,
    })
    requireDirectory(await source.stat(path), path)
    const { entries } = local ? await localList(path) : await source.list(path, signal)
    const seen = new Set()
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      signal?.throwIfAborted()
      const name = checkName(entry.name, local || localTarget)
      const key = foldCase ? name.normalize('NFC').toLowerCase() : name
      if (seen.has(key)) throw new Error('目标设备无法区分重复文件名：' + name)
      seen.add(key)
      const relative = posix.join(dir, name)
      if (local && names.join(resolved, relative) === metadataDir) { ignored++; continue }
      const { type, size, mtime } = entry
      if (type === 'dir') {
        directories.push(relative)
        hash.update(JSON.stringify([relative, 'dir']))
      } else if (type === 'file' && entry.regular !== false) {
        if (!Number.isSafeInteger(size) || size < 0) throw new Error('文件大小无效：' + relative)
        hash.update(JSON.stringify([relative, size, mtime]))
        files.push({ relative, size, mtime })
      } else {
        ignored++
      }
    }
  }
  return { files, directories, ignored, fingerprint: hash.digest('hex') }
}

async function initialState(destination, requested, policy, signal) {
  const existing = await destination.stat(requested)
  let suffix = 0
  if (existing && policy === 'rename') {
    do {
      signal?.throwIfAborted()
      if (++suffix > 1000) throw new Error('无法为目标目录自动改名')
    } while (await destination.stat(requested + ' (' + suffix + ')'))
  } else if (existing) {
    if (policy === 'error') throw new Error('目标目录已存在，请选择跳过、覆盖或自动改名')
    requireDirectory(existing, requested)
  }
  return { policy, suffix, next: 0, bytes: 0, skipped: 0, current: '' }
}

async function readState(path) {
  const info = await localFiles.stat(path)
  if (!info) return null
  if (!info.regular || info.size > 128 * 1024) throw new Error('无效的目录断点文件')
  const state = JSON.parse(await readFile(path, 'utf8'))
  if (!policies.includes(state?.policy) || !Number.isInteger(state.suffix) || state.suffix < 0 || state.suffix > 1000 ||
      !Number.isSafeInteger(state.next) || state.next < 0 || !Number.isSafeInteger(state.skipped) ||
      state.skipped < 0 || state.skipped > state.next || !Number.isSafeInteger(state.bytes) || state.bytes < 0 ||
      typeof state.current !== 'string') throw new Error('无效的目录传输断点')
  return state
}

export async function transferDirectory(source, destination, from, requested, options) {
  const { metadataDir, endpoint, signal, conflict = 'error', onProgress } = options
  const src = namesFor(source)
  const dst = namesFor(destination)
  const local = source === localFiles || destination === localFiles
  checkName(src.basename(checkPath(from)), local)
  checkName(dst.basename(checkPath(requested)), local)
  from = src.join(from, '.')
  requested = dst.join(requested, '.')
  if (conflict !== 'discard' && (source === destination || options.sameHost)) {
    const original = local ? await realpath(src.dirname(from)).then(dir => src.join(dir, src.basename(from))) : from
    const desired = local ? await realpath(dst.dirname(requested)).then(dir => dst.join(dir, dst.basename(requested))) : requested
    for (const relative of [dst.relative(original, desired), dst.relative(desired, original)]) {
      if (relative !== '..' && !relative.startsWith('..' + dst.sep) && !dst.isAbsolute(relative)) {
        throw new Error('不能传输相同或互相嵌套的目录')
      }
    }
  }
  if (![...policies, 'resume', 'discard'].includes(conflict)) throw new Error('无效的目录冲突策略')
  const key = createHash('sha256').update(JSON.stringify([endpoint, from, requested])).digest('hex')
  if (active.has(key)) throw new Error('该目录正在传输')
  const checkpoint = paths.join(metadataDir, '.wyl-' + key + '.directory.json')
  const fileOptions = { endpoint: 'directory-' + key, metadataDir }
  let state, target
  const discard = async () => {
    if (state?.current) {
      const relative = state.current
      for (const name of relative.split('/')) checkName(name, local)
      const safeToRemove = await checkParents(destination, target, relative, true)
      await transferBetween(source, destination, src.join(from, relative), dst.join(target, relative), dst,
        { ...fileOptions, conflict: 'discard', metadataOnly: !safeToRemove })
    }
    await rm(checkpoint, { force: true })
  }
  active.add(key)
  try {
    state = await readState(checkpoint)
    if (state && conflict !== 'resume' && conflict !== 'discard') throw new Error('有未完成的目录传输，请选择续传')
    if (!state && conflict === 'discard') return
    if (!state) {
      signal?.throwIfAborted()
      requireDirectory(await source.stat(from), from)
      state = await initialState(destination, requested, conflict === 'resume' ? 'error' : conflict, signal)
      await mkdir(metadataDir, { recursive: true, mode: 0o700 })
      await saveCheckpoint(checkpoint, state)
    }
    target = state.suffix ? requested + ' (' + state.suffix + ')' : requested
    if (conflict === 'discard') return await discard()

    const { files, directories, ignored, fingerprint } = await scan(
      source, destination, from, await realpath(metadataDir), signal, onProgress,
    )
    if ((state.fingerprint && state.fingerprint !== fingerprint) || state.next > files.length ||
        (state.current && files[state.next]?.relative !== state.current)) {
      throw new Error('源目录已改变，无法续传，请放弃断点后重新传输')
    }
    state.fingerprint = fingerprint
    for (const dir of directories) {
      signal?.throwIfAborted()
      const path = dst.join(target, dir)
      const existing = await destination.stat(path)
      if (existing) requireDirectory(existing, path)
      else await destination.mkdir(path)
    }
    // Count only bytes to be copied. Skipped items still advance the file count.
    let total = state.bytes
    for (const [i, file] of files.entries()) {
      signal?.throwIfAborted()
      const path = dst.join(target, file.relative)
      if (i < state.next) {
        const info = await destination.stat(path)
        if (!info || (state.policy !== 'skip' && (!info.regular || info.size !== file.size))) {
          throw new Error('已完成的目标文件已改变，无法续传：' + file.relative)
        }
        continue
      }
      if (state.policy === 'skip' && await destination.stat(path)) {
        if (state.current === file.relative) throw new Error('续传目标已改变，请放弃断点：' + file.relative)
        file.skip = true
      } else total += file.size
    }
    if (!Number.isSafeInteger(total)) throw new Error('目录总大小超出支持范围')
    const progress = (currentFile, offset = 0) => onProgress?.(state.bytes + offset, total, {
      phase: 'transfer', filesDone: state.next + ignored, filesTotal: files.length + ignored,
      skipped: state.skipped + ignored, currentFile,
    })
    let parent
    while (state.next < files.length) {
      signal?.throwIfAborted()
      const file = files[state.next]
      const relative = file.relative
      if (file.skip) {
        state.skipped++
      } else {
        if (parent !== posix.dirname(relative)) {
          await checkParents(source, from, relative)
          await checkParents(destination, target, relative)
          parent = posix.dirname(relative)
        }
        if (state.current !== relative) {
          state.current = relative
          await saveCheckpoint(checkpoint, state)
        }
        await transferBetween(source, destination, src.join(from, relative), dst.join(target, relative), dst, {
          ...fileOptions, expected: file, signal, autoResume: true, verify: true,
          conflict: state.policy === 'overwrite' ? 'overwrite' : 'error',
          onProgress: offset => progress(relative, offset),
        })
        state.bytes += file.size
      }
      state.next++
      if (!file.skip) {
        const next = files[state.next]
        state.current = next && !next.skip ? next.relative : ''
        await saveCheckpoint(checkpoint, state)
      }
      progress(relative)
    }
    signal?.throwIfAborted()
    await rm(checkpoint, { force: true })
    progress('')
    return {
      path: target, bytes: state.bytes, filesDone: files.length + ignored,
      filesTotal: files.length + ignored, skipped: state.skipped + ignored,
    }
  } catch (error) {
    if (signal?.aborted) {
      if (signal.reason === 'cancel' && state && target) await discard()
      throw new Error(signal.reason === 'cancel' ? '传输已取消' : '传输已暂停')
    }
    throw error
  } finally {
    active.delete(key)
  }
}
