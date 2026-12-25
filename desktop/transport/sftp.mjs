import { transfer } from './transfer.mjs'

// SFTP v3, draft-ietf-secsh-filexfer-02. OpenSSH handles authentication and
// transport. Paths remain length-prefixed byte strings, never shell commands.
const FX = {
  INIT: 1, VERSION: 2, OPEN: 3, CLOSE: 4, READ: 5, WRITE: 6,
  OPENDIR: 11, READDIR: 12, REMOVE: 13, MKDIR: 14, RMDIR: 15,
  LSTAT: 7, SETSTAT: 9, REALPATH: 16, RENAME: 18, EXTENDED: 200, ATTRS: 105, STATUS: 101, HANDLE: 102, DATA: 103, NAME: 104,
}
const CHUNK = 32 * 1024
const MAX_PACKET = 1024 * 1024

function uint(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function uint64(n) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64BE(BigInt(n))
  return b
}
function string(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data)
  return Buffer.concat([uint(b.length), b])
}

class Packet {
  constructor(bytes) {
    this.bytes = bytes
    this.offset = 0
    this.type = this.take(1)[0]
    this.id = this.uint()
  }
  take(length) {
    const start = this.offset
    this.offset += length
    if (this.offset > this.bytes.length) throw new Error('SFTP 数据包不完整')
    return this.bytes.subarray(start, this.offset)
  }
  uint() { return this.take(4).readUInt32BE() }
  string() { return this.take(this.uint()) }
  name() {
    const name = new TextDecoder('utf-8', { fatal: true }).decode(this.string())
    this.string() // longname is presentation only, never parse it
    return { name, ...this.attrs() }
  }
  attrs() {
    const flags = this.uint()
    const size = flags & 1 ? Number(this.take(8).readBigUInt64BE()) : 0
    if (flags & 2) this.take(8)
    const mode = flags & 4 ? this.uint() : 0
    const mtime = flags & 8 ? this.take(8).readUInt32BE(4) : 0
    if (flags & 0x80000000) {
      for (let n = this.uint(); n; n--) { this.string(); this.string() }
    }
    const type = (mode & 0o170000) === 0o040000 ? 'dir'
      : (mode & 0o170000) === 0o120000 ? 'link' : 'file'
    const regular = (mode & 0o170000) === 0o100000
    return { regular, size, mode: (mode & 0o7777).toString(8).padStart(4, '0'), mtime, type }
  }
}

async function* packets(stream) {
  let buffer = Buffer.alloc(0)
  for await (const chunk of stream) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    while (buffer.length >= 4) {
      const length = buffer.readUInt32BE()
      if (length < 5 || length > MAX_PACKET) throw new Error('无效的 SFTP 数据包长度')
      if (buffer.length < length + 4) break
      yield new Packet(buffer.subarray(4, 4 + length))
      buffer = buffer.subarray(length + 4)
    }
  }
}

// One operation and one outstanding request per SSH subsystem. Transfers use
// bounded chunks, with private staging files until CLOSE and rename succeed.
export class Sftp {
  constructor(child, waiting = () => {}) {
    this.waiting = waiting
    this.output = child.stdin
    this.incoming = packets(child.stdout)
    this.nextId = 0
  }

  async request(type, expected, ...parts) {
    const id = type === FX.INIT ? 3 : ++this.nextId
    const payload = Buffer.concat([Buffer.from([type]), uint(id), ...parts])
    this.output.write(Buffer.concat([uint(payload.length), payload]))
    this.waiting(true)
    const { value: response } = await this.incoming.next().finally(() => this.waiting(false))
    if (!response) throw new Error('SFTP 连接已断开')
    if (response.id !== id) throw new Error('SFTP 版本或响应序号不匹配')
    if (response.type === FX.STATUS) {
      const code = response.uint()
      if (code === 1 && (type === FX.READDIR || type === FX.READ)) return null
      if (code !== 0) {
        const detail = response.string().toString('utf8').slice(0, 256)
        const message = { 2: '文件或目录不存在', 3: '权限不足', 4: '操作失败', 8: '服务器不支持该操作' }
        throw Object.assign(new Error('SFTP ' + (message[code] ?? code) + ' ' + detail), { code })
      }
    }
    if (response.type !== expected) throw new Error('SFTP 响应类型不匹配')
    return response
  }
  async init() {
    const version = await this.request(FX.INIT, FX.VERSION)
    while (version.offset < version.bytes.length) {
      const extension = version.string().toString()
      const value = version.string().toString()
      if (extension === 'posix-rename@openssh.com' && value === '1') this.atomicRename = true
    }
  }
  mkdir(path) { return this.request(FX.MKDIR, FX.STATUS, string(path), uint(0)) }
  rename(path, to) { return this.request(FX.RENAME, FX.STATUS, string(path), string(to)) }
  remove(path, dir) { return this.request(dir ? FX.RMDIR : FX.REMOVE, FX.STATUS, string(path)) }
  async chmod(path, mode) {
    if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) throw new Error('权限无效')
    await this.request(FX.SETSTAT, FX.STATUS, string(path), uint(4), uint(mode))
  }

  async list(path, signal) {
    const real = await this.request(FX.REALPATH, FX.NAME, string(path))
    if (real.uint() !== 1) throw new Error('SFTP 无法解析路径')
    const resolved = real.name().name
    const handle = string((await this.request(FX.OPENDIR, FX.HANDLE, string(resolved))).string())
    const entries = []
    try {
      while (true) {
        signal?.throwIfAborted()
        const response = await this.request(FX.READDIR, FX.NAME, handle)
        if (!response) break
        const count = response.uint()
        if (!count || entries.length + count > 50_000) throw new Error('目录过大或目录数据异常')
        for (let i = 0; i < count; i++) {
          const entry = response.name()
          if (!entry.name || /[\/\0]/.test(entry.name)) throw new Error('无效的远程文件名')
          if (entry.name !== '.' && entry.name !== '..') entries.push(entry)
        }
      }
    } finally {
      await this.request(FX.CLOSE, FX.STATUS, handle)
    }
    return { path: resolved, entries }
  }

  async stat(path) {
    try {
      const result = await this.request(FX.LSTAT, FX.ATTRS, string(path))
      return result.attrs()
    } catch (error) {
      if (error.code === 2) return null
      throw error
    }
  }

  async file(path, mode) {
    // OPEN flags: READ=1 WRITE=2 CREAT=8 EXCL=32, permission mask=4.
    const flags = mode === 'create' ? 1 | 2 | 8 | 32 : mode === 'resume' ? 1 | 2 : 1
    const attr = mode === 'create' ? [uint(4), uint(0o600)] : [uint(0)]
    const handle = string((await this.request(FX.OPEN, FX.HANDLE, string(path), uint(flags), ...attr)).string())
    return {
      read: async (offset, length = CHUNK) => {
        const packet = await this.request(FX.READ, FX.DATA, handle, uint64(offset), uint(length))
        if (!packet) return Buffer.alloc(0)
        const data = packet.string()
        if (!data.length || data.length > length) throw new Error('SFTP 返回了无效的文件数据')
        return data
      },
      write: (data, offset) => this.request(FX.WRITE, FX.STATUS, handle, uint64(offset), string(data)),
      close: () => this.request(FX.CLOSE, FX.STATUS, handle)
    }
  }

  async commit(path, target, overwrite) {
    if (!overwrite) return this.rename(path, target)
    if (!this.atomicRename) throw new Error('服务器不支持原子替换，请选择另存为')
    await this.request(FX.EXTENDED, FX.STATUS, string('posix-rename@openssh.com'), string(path), string(target))
  }

  upload(local, remote, options) { return transfer(this, true, local, remote, options) }
  download(remote, local, options) { return transfer(this, false, local, remote, options) }
}
