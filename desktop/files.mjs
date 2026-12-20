import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import path, { posix } from 'node:path'
import { localFiles, transferBetween } from './transport/transfer.mjs'

const KiB = 1024
const textLimit = 2 * 1024 * KiB
const mediaLimit = 48 * 1024 * KiB
const hexLimit = 4096
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const finished = new Set(['done', 'skipped', 'cancelled'])
const encodings = ['utf8', 'gb18030', 'big5', 'utf16le', 'utf16be', 'windows1252', 'shift_jis']
const windows = process.platform === 'win32'

function checkPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.length > 16384) throw new Error('路径无效')
  return value
}

function checkName(name, local) {
  checkPath(name)
  if (name === '.' || name === '..' || name.includes('/') || (local && windows &&
      (/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)))) {
    throw new Error('文件名不适用于此设备')
  }
  return name
}

function inside(root, dir) {
  const rel = path.relative(root, dir)
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

async function localList(dir) {
  const names = await readdir(dir)
  if (names.length > 50000) throw new Error('目录过大，请选择更具体的子目录')
  const entries = []
  for (let i = 0; i < names.length; i += 32) {
    await Promise.all(names.slice(i, i + 32).map(async name => {
      let info
      try { info = await lstat(path.join(dir, name)) } catch (e) {
        if (e.code === 'ENOENT') return // removed during enumeration
        throw e
      }
      entries.push({
        name, type: info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'link',
        size: info.size, mode: (info.mode & 0o7777).toString(8).padStart(4, '0'),
        mtime: Math.floor(info.mtimeMs / 1000),
      })
    }))
  }
  return { path: dir, entries, separator: path.sep }
}

async function readBytes(files, file, limit, slice = false) {
  const stat = await files.stat(file)
  if (!stat?.regular || !Number.isSafeInteger(stat.size) || stat.size < 0) throw new Error('仅支持普通文件')
  if (!slice && stat.size > limit) throw new Error('文件超过 ' + limit / 1024 / KiB + ' MiB，请下载或查看十六进制摘要')
  const length = Math.min(stat.size, limit)
  const input = await files.file(file, 'read')
  const parts = []
  try {
    for (let offset = 0; offset < length;) {
      const bytes = await input.read(offset, Math.min(32 * KiB, length - offset))
      if (!bytes.length) throw new Error('读取期间文件发生变化')
      parts.push(bytes)
      offset += bytes.length
    }
  } finally { await input.close() }
  return { data: Buffer.concat(parts, length), stat }
}

async function codec(name) {
  if (!encodings.includes(name)) throw new Error('编码无效')
  const { default: iconv } = await import('iconv-lite')
  return iconv
}

async function readDocument(files, file, { kind, encoding = 'utf8' }) {
  if (kind === 'media' || kind === 'hex') {
    const { data, stat } = await readBytes(files, file, kind === 'media' ? mediaLimit : hexLimit, kind === 'hex')
    return { bytes: data.toString('base64'), size: stat.size }
  }
  const { data } = await readBytes(files, file, textLimit)
  const iconv = await codec(encoding)
  const text = iconv.decode(data, encoding, { stripBOM: false })
  if (text.includes('\0') || !iconv.encode(text, encoding).equals(data)) {
    throw new Error('无法以所选编码无损读取文件，请切换编码或查看十六进制')
  }
  return { text, revision: hash(data) }
}

// Keep the original file intact until a complete read-back and compare.
// If posix-rename is missing, do not fall back to delete + rename.
async function saveDocument(files, file, { text, revision, encoding = 'utf8' }) {
  if (typeof text !== 'string' || text.length > textLimit) throw new Error('文本过大')
  const iconv = await codec(encoding)
  const data = iconv.encode(text, encoding)
  if (data.length > textLimit || iconv.decode(data, encoding, { stripBOM: false }) !== text) {
    throw new Error('保存内容超过 2 MiB 或所选编码无法完整表示这些字符')
  }
  const isLocal = files === localFiles
  const tmp = isLocal
    ? path.join(path.dirname(file), '.wyl-' + randomUUID() + '.part')
    : posix.join(posix.dirname(file), '.wyl-' + randomUUID() + '.part')
  let opened = false
  try {
    const output = await files.file(tmp, 'create')
    opened = true
    try {
      for (let offset = 0; offset < data.length; offset += 32 * KiB) {
        await output.write(data.subarray(offset, offset + 32 * KiB), offset)
      }
    } finally { await output.close() }
    if (!(await readBytes(files, tmp, textLimit)).data.equals(data)) throw new Error('临时文件校验失败')
    if (revision) {
      const original = await readBytes(files, file, textLimit)
      if (hash(original.data) !== revision) throw new Error('远端文件已被其他操作修改，未覆盖原文件')
      if (original.stat.mode !== undefined && typeof files.chmod === 'function') {
        const mode = typeof original.stat.mode === 'number'
          ? (original.stat.mode & 0o7777)
          : Number.parseInt(original.stat.mode, 8)
        if (!Number.isInteger(mode) || mode & 0o7000) throw new Error('文件具有特殊权限，已取消保存')
        await files.chmod(tmp, mode & 0o777)
      }
      await files.commit(tmp, file, true)
    } else {
      await files.commit(tmp, file, false)
    }
    opened = false
    return { revision: hash(data) }
  } finally {
    if (opened) await files.remove(tmp, false).catch(() => {})
  }
}

async function readLocalDocument(file, opts = {}) {
  return readDocument(localFiles, path.resolve(file), { kind: opts.kind || 'text', encoding: opts.encoding || 'utf8' })
}

async function saveLocalDocument(file, opts) {
  return saveDocument(localFiles, path.resolve(file), opts)
}

export {
  checkName,
  checkPath,
  encodings as supportedEncodings,
  inside,
  localList,
  readBytes,
  readDocument,
  readLocalDocument,
  saveDocument,
  saveLocalDocument,
}
