import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import paths, { posix } from 'node:path'

const active = new Set()
export const localFiles = {
  async stat(path) {
    try {
      const st = await lstat(path)
      return {
        regular: st.isFile(), size: st.size, mtime: st.mtimeMs,
        type: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'link',
      }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  },
  mkdir: path => mkdir(path, { mode: 0o700 }),
  async file(path, mode) {
    const rw = mode === 'read' ? constants.O_RDONLY : constants.O_RDWR
    const create = mode === 'create' ? constants.O_CREAT | constants.O_EXCL : 0
    const file = await open(path, rw | create | (constants.O_NOFOLLOW ?? 0), 0o600)
    return {
      async read(offset, length) {
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await file.read(buffer, 0, length, offset)
        return buffer.subarray(0, bytesRead)
      },
      async write(data, offset) {
        const { bytesWritten } = await file.write(data, 0, data.length, offset)
        if (bytesWritten !== data.length) throw new Error('无法完整写入文件')
      },
      close: () => file.close()
    }
  },
  async commit(tmp, target, overwrite) {
    if (overwrite) return rename(tmp, target)
    // Do not overwrite a file created after the initial conflict check.
    try { await link(tmp, target) } catch (error) {
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error
      await copyFile(tmp, target, constants.COPYFILE_EXCL)
    }
    await rm(tmp)
  },
  remove: path => rm(path, { force: true }),
}

function regular(info) {
  if (!info?.regular || !Number.isSafeInteger(info.size)) throw new Error('仅允许传输普通文件，请检查路径或符号链接')
  return info
}

export async function saveCheckpoint(path, data) {
  const tmp = path + '.' + randomUUID()
  try {
    await writeFile(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

async function loadCheckpoint(path) {
  const info = await localFiles.stat(path)
  if (!info) return null
  if (!info.regular || info.size > 16_384) throw new Error('无效的断点文件')
  const record = JSON.parse(await readFile(path, 'utf8'))
  if (!/^\.wyl-[a-f0-9-]{36}\.part$/.test(record.part)) throw new Error('无效的断点路径')
  return record
}

async function resolveTarget(files, names, path, conflict) {
  const current = await files.stat(path)
  if (!current) return path
  if (conflict === 'overwrite') {
    regular(current)
    return path
  }
  if (conflict === 'rename') {
    const { dir, name, ext } = names.parse(path)
    for (let i = 1; i <= 1000; i++) {
      const candidate = names.join(dir, name + ' (' + i + ')' + ext)
      if (!await files.stat(candidate)) return candidate
    }
  }
  throw new Error('目标文件已存在，请选择覆盖或另存为')
}

// A new read handle after CLOSE catches partial writes and server-side errors.
async function digest(files, path, length, signal) {
  const file = await files.file(path, 'read')
  const hash = createHash('sha256')
  try {
    for (let offset = 0; offset < length;) {
      signal?.throwIfAborted()
      const data = await file.read(offset, Math.min(32768, length - offset))
      if (!data.length) throw new Error('校验时文件被截断')
      hash.update(data)
      offset += data.length
    }
    return hash.digest('hex')
  } finally {
    await file.close()
  }
}

export async function transfer(sftp, upload, local, remote, options = {}) {
  const [source, destination, from, requested, names] = upload
    ? [localFiles, sftp, local, remote, posix] : [sftp, localFiles, remote, local, paths]
  const scp = options.scp && ((tmp, signal, report) =>
    options.scp(upload ? local : tmp, upload ? tmp : remote, upload, signal, report))
  return transferBetween(source, destination, from, requested, names, {
    metadataDir: paths.dirname(local), ...options, scp,
  })
}

export async function transferBetween(source, destination, from, requested, names, options = {}) {
  const { conflict = 'error', signal, onProgress, metadataDir, endpoint = '', scp } = options
  const id = createHash('sha256').update(JSON.stringify([endpoint, from, requested])).digest('hex')
  const metadata = paths.join(metadataDir, '.wyl-' + id + '.resume.json')
  if (active.has(id)) throw new Error('该文件正在传输')
  signal?.throwIfAborted()
  active.add(id)
  let tmp, created = false, retained = false, input, output
  let offset = 0
  try {
    await mkdir(metadataDir, { recursive: true, mode: 0o700 })
    const previous = await loadCheckpoint(metadata)
    if (conflict === 'discard') {
      if (previous) {
        const staging = names.join(names.dirname(requested), previous.part)
        if (!options.metadataOnly && await destination.stat(staging)) await destination.remove(staging, false)
        await rm(metadata, { force: true })
      }
      return
    }
    const initial = regular(await source.stat(from))
    const total = initial.size
    const expected = options.expected
    if (expected && (total !== expected.size ||
      (source === localFiles ? Math.floor(initial.mtime / 1000) : initial.mtime) !== expected.mtime)) {
      throw new Error('扫描后源文件已改变，请重新传输')
    }
    if (previous && !options.autoResume && conflict !== 'resume') throw new Error('有未完成的传输，请选择续传')
    if (previous && (previous.total !== total || previous.mtime !== initial.mtime)) {
      throw new Error('源文件已改变，无法续传')
    }
    const policy = previous?.conflict ?? conflict
    const verify = options.verify !== false || policy === 'overwrite' || !!previous || conflict === 'resume'
    const target = await resolveTarget(destination, names, requested, policy)
    const part = previous?.part ?? '.wyl-' + randomUUID() + '.part'
    tmp = names.join(names.dirname(target), part)
    const old = previous && await destination.stat(tmp)
    if (old) {
      offset = regular(old).size
      if (offset > total) throw new Error('断点超出源文件长度')
    }
    const record = { total, mtime: initial.mtime, part, conflict: policy }
    const checkpoint = () => saveCheckpoint(metadata, { ...record, offset })
    const partial = previous && old
    output = await destination.file(tmp, partial ? 'resume' : 'create')
    created = true
    await checkpoint()
    retained = true
    onProgress?.(offset, total)
    let sha256
    if (scp && !offset) {
      await output.close()
      output = null
      await scp(tmp, signal, async () => {
        offset = regular(await destination.stat(tmp)).size
        onProgress?.(offset, total)
      })
      offset = total
      if (verify) sha256 = await digest(source, from, total, signal)
    } else {
      const hash = createHash('sha256')
      input = await source.file(from, 'read')
      let lastCheckpoint = Date.now()
      // A checkpoint records intent. Trust only the prefix re-read from both
      // files, even if the process died between WRITE and metadata rename.
      for (let cursor = 0; cursor < total;) {
        signal?.throwIfAborted()
        const existing = cursor < offset
        const data = await input.read(cursor, Math.min(32768, (existing ? offset : total) - cursor))
        if (!data.length) throw new Error('源文件被截断')
        if (verify) hash.update(data)
        if (existing) {
          if (!data.equals(await output.read(cursor, data.length))) throw new Error('续传内容不一致，已停止')
        } else {
          await output.write(data, cursor)
          offset += data.length
          onProgress?.(offset, total)
          if (Date.now() - lastCheckpoint >= 2000) {
            await checkpoint()
            lastCheckpoint = Date.now()
          }
        }
        cursor += data.length
      }
      await input.close()
      input = null
      await output.close()
      output = null
      if (verify) sha256 = hash.digest('hex')
    }
    signal?.throwIfAborted()
    const final = regular(await source.stat(from))
    if (final.size !== total || final.mtime !== initial.mtime ||
      regular(await destination.stat(tmp)).size !== total) throw new Error('传输期间文件发生改变')
    if (verify && sha256 !== await digest(destination, tmp, total, signal)) {
      retained = false
      throw new Error('SHA-256 校验失败，原文件未被替换')
    }
    signal?.throwIfAborted()
    const current = await destination.stat(target)
    if (current) {
      regular(current)
      if (policy !== 'overwrite') throw new Error('目标文件已存在')
    }
    await destination.commit(tmp, target, !!current)
    await rm(metadata, { force: true }).catch(() => {})
    onProgress?.(total, total)
    return { path: target, bytes: total, sha256 }
  } catch (error) {
    await input?.close().catch(() => {})
    await output?.close().catch(() => {})
    if (created && (!retained || signal?.reason === 'cancel')) {
      await destination.remove(tmp, false).catch(() => {})
      await rm(metadata, { force: true }).catch(() => {})
    }
    if (signal?.aborted) throw new Error(signal.reason === 'cancel' ? '传输已取消' : '传输已暂停')
    throw error
  } finally {
    active.delete(id)
  }
}
