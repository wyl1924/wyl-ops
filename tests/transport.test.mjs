import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import paths, { join } from 'node:path'
import { connect } from '../desktop/transport/index.mjs'
import { Sftp } from '../desktop/transport/sftp.mjs'
import { localFiles, transferBetween } from '../desktop/transport/transfer.mjs'

const { Server, utils } = createRequire(import.meta.url)('ssh2')
const sftpServer = ['/usr/libexec/sftp-server', '/usr/lib/openssh/sftp-server'].find(existsSync)
const host = '127.0.0.1'
const local = { host, port: 22, username: 'test', auth: 'password', secret: randomBytes(24).toString('hex') }

test('invalid profile fails before starting OpenSSH', async () => {
  for (const override of [{ host: '-oProxyCommand=x' }, { host: 'a b' }, { port: 0 },
    { username: '-F' }, { secret: '\n' }, { auth: 'key', keyPath: 'relative' },
    { jump: 'host;echo bad' }, { jump: 'host,other@-unsafe' }, { jump: 'host:65536' }]) {
    await assert.rejects(connect({ ...local, ...override }, () => true))
  }
})

test('system OpenSSH: host key trust, password, encrypted key, command, PTY and SFTP', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'wyl test-'))
  const known = join(root, 'known hosts')
  const keyPath = join(root, 'private key')
  const key = utils.generateKeyPairSync('ed25519', { passphrase: local.secret, cipher: 'aes256-ctr' })
  const publicKey = utils.parseKey(key.public)
  await writeFile(keyPath, key.private, { mode: 0o600 })
  let logins = 0
  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.password === local.secret) return ctx.accept()
      if (ctx.method === 'publickey' && ctx.key.data.equals(publicKey.getPublicSSH()) &&
        (!ctx.signature || publicKey.verify(ctx.blob, ctx.signature) === true)) return ctx.accept()
      ctx.reject(['password', 'publickey'])
    })
    client.on('ready', () => {
      logins++
      client.on('session', accept => {
        const session = accept()
        session.on('pty', allow => allow?.())
        session.on('exec', (allow, _reject, { command }) => {
          const channel = allow()
          if (command.startsWith('sh -c ')) {
            channel.write('\x1b]wyl-pid=1234\x07')
            channel.once('data', chunk => { channel.write(chunk); channel.exit(0); channel.end() })
          } else {
            if (command !== 'true') channel.write(command)
            channel.exit(command === 'status' ? 3 : 0)
            channel.end()
          }
        })
        session.on('sftp', allow => {
          const sftp = allow()
          sftp.on('REALPATH', id => sftp.name(id, [{ filename: '/home', longname: '', attrs: {} }]))
          sftp.on('OPENDIR', id => sftp.handle(id, Buffer.alloc(4)))
          sftp.on('READDIR', id => sftp.status(id, 1))
          sftp.on('CLOSE', id => sftp.status(id, 0))
        })
      })
    })
  })
  server.listen(0, host)
  await once(server, 'listening')
  const profile = { ...local, port: server.address().port }
  const sessions = []
  t.after(async () => {
    for (const session of sessions) session.close()
    server.close()
    await rm(root, { recursive: true, force: true })
  })
  await assert.rejects(connect(profile, async () => false, known), /未信任/)
  assert.equal(logins, 0)
  let fingerprint
  const session = await connect(profile, async value => { fingerprint = value; return true }, known)
  sessions.push(session)
  assert.match(fingerprint, /^SHA256:[a-zA-Z\d+/]{43}$/)
  assert.deepEqual(await session.exec('status'), { stdout: 'status', stderr: '', code: 3 })
  assert.equal((await session.exec('echo "hello" && whoami')).stdout, 'echo "hello" && whoami')
  assert.deepEqual(await session.list('.'), { path: '/home', entries: [] })
  let output = ''
  const exited = Promise.withResolvers()
  const shell = await session.shell(text => { output += text }, exited.resolve, 80, 24)
  shell.write('test input')
  assert.equal(await exited.promise, '')
  assert.equal(output, 'test input')
  if (process.platform !== 'win32') {
    const listener = createServer()
    listener.listen(0, host)
    await once(listener, 'listening')
    const spec = { id: 'test', port: listener.address().port, kind: 'local', host, targetPort: profile.port }
    try {
      await assert.rejects(session.tunnel(spec, () => {}), /端口占用/)
    } finally {
      listener.close()
    }
    let exitMessage
    const tunnel = await session.tunnel(spec, text => { exitMessage = text })
    await tunnel.close()
    assert.equal(exitMessage, '')
    assert.equal(logins, 1)
  }
  session.close()
  await assert.rejects(session.exec('status'), /关闭/)
  const never = () => assert.fail('unexpected host trust dialog')
  await assert.rejects(connect({ ...profile, secret: 'bad' }, never, known), /认证失败/)
  const second = await connect({ ...profile, auth: 'key', keyPath }, never, known)
  sessions.push(second)
  assert.equal((await second.exec('test')).stdout, 'test')
  second.close()
  const changed = utils.generateKeyPairSync('ed25519').public
  await writeFile(known, '[' + host + ']:' + profile.port + ' ' + changed + '\n')
  await assert.rejects(connect(profile, never, known), /指纹校验失败/)
})

test('SFTP v3 against a local OpenSSH subprocess in a temporary directory', { skip: !sftpServer, timeout: 10_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'wyl-sftp-'))
  const child = spawn(sftpServer, [], { cwd: root })
  t.after(async () => { child.kill(); await rm(root, { recursive: true, force: true }) })
  const sftp = new Sftp(child, () => {})
  await sftp.init()
  const bytes = randomBytes(100_000)
  const source = join(root, 'source')
  const target = join(root, 'target')
  const name = '中文 [file] $&;\n.txt'
  await writeFile(source, bytes)
  await sftp.mkdir('remote')
  await sftp.upload(source, 'remote/' + name)
  const { entries } = await sftp.list('remote')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].name, name)
  assert.equal(entries[0].size, bytes.length)
  assert.equal(entries[0].mode, '0600')
  await sftp.rename('remote/' + name, 'remote/new')
  await writeFile(source, 'new content')
  await assert.rejects(sftp.upload(source, 'remote/new'))
  await sftp.download('remote/new', target)
  assert.deepEqual(await readFile(target), bytes)
  await sftp.upload(source, 'remote/new', { conflict: 'overwrite' })
  assert.equal(await readFile(join(root, 'remote/new'), 'utf8'), 'new content')
  await sftp.chmod('remote/new', 0o640)
  assert.equal((await sftp.stat('remote/new')).mode, '0640')
  const controller = new AbortController()
  const options = { signal: controller.signal, onProgress: n => { if (n) controller.abort('pause') } }
  await assert.rejects(sftp.upload(target, 'remote/paused', options), /暂停/)
  const progress = []
  const transfer = await sftp.upload(target, 'remote/paused', {
    conflict: 'resume', onProgress: n => progress.push(n),
  })
  assert.equal(progress[0], 32768)
  assert.equal(transfer.sha256, createHash('sha256').update(bytes).digest('hex'))
  await sftp.remove('remote/paused', false)
  await sftp.remove('remote/new', false)
  await sftp.remove('remote', true)
})

test('atomic transfers: resume validates existing bytes, discard, conflict and rollback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wyl-transfer-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source')
  const target = join(root, 'target')
  const data = randomBytes(120000)
  await writeFile(source, data)
  await writeFile(target, 'previous')
  const copy = opts => transferBetween(localFiles, localFiles, source, target, paths, { metadataDir: root, ...opts })
  await assert.rejects(copy({}), /已存在/)
  const controller = new AbortController()
  await assert.rejects(copy({
    conflict: 'overwrite', signal: controller.signal,
    onProgress(done) { if (done) controller.abort('pause') },
  }), /暂停/)
  const files = await readdir(root)
  const part = files.find(name => name.endsWith('.part'))
  const checkpoint = files.find(name => name.endsWith('.resume.json'))
  assert.ok(part && checkpoint)
  assert.equal(JSON.parse(await readFile(join(root, checkpoint), 'utf8')).total, data.length)
  await writeFile(join(root, part), 'tampered')
  await assert.rejects(copy({ autoResume: true }), /内容不一致/)
  assert.equal(await readFile(target, 'utf8'), 'previous')
  await copy({ conflict: 'discard' })
  assert.deepEqual((await readdir(root)).sort(), ['source', 'target'])
  const other = await copy({ conflict: 'rename' })
  assert.notEqual(other.path, target)
  assert.deepEqual(await readFile(other.path), data)
  if (process.platform !== 'win32') {
    await rm(target)
    await symlink(source, target)
    await assert.rejects(copy({ conflict: 'overwrite' }), /符号链接/)
  }
})
