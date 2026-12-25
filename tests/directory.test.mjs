import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { transferDirectory } from '../desktop/transport/directory.mjs'
import { Sftp } from '../desktop/transport/sftp.mjs'
import { localFiles } from '../desktop/transport/transfer.mjs'

const server = ['/usr/libexec/sftp-server', '/usr/lib/openssh/sftp-server'].find(existsSync)

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'wyl-folders-'))
  const source = join(root, 'src')
  const target = join(root, 'dst')
  const metadataDir = join(root, 'checkpoints')
  const children = []
  t.after(async () => {
    for (const child of children) child.kill()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(source)
  async function remote() {
    const child = spawn(server, [], { cwd: root })
    children.push(child)
    const sftp = new Sftp(child)
    await sftp.init()
    return sftp
  }
  const copy = options => transferDirectory(localFiles, localFiles, source, target, { metadataDir, ...options })
  return { root, source, target, metadataDir, copy, remote }
}

test('OpenSSH: directory upload, streaming relay and download preserve empty and hidden entries',
  { skip: !server, timeout: 15_000 }, async t => {
    const { root, source, target, metadataDir, remote } = await setup(t)
    const a = await remote()
    const b = await remote()
    const file = '中文 目录/子目录/.hidden $&;.txt'
    const bytes = randomBytes(85_000)
    await mkdir(join(source, '中文 目录/子目录/空'), { recursive: true })
    await writeFile(join(source, file), bytes)
    await writeFile(join(source, '零字节'), '')
    await symlink(source, join(source, 'loop'))
    const upload = await transferDirectory(localFiles, a, source, 'uploaded', { metadataDir })
    assert.equal(upload.bytes, bytes.length)
    assert.equal(upload.filesDone, 3)
    assert.equal(upload.skipped, 1)
    assert.equal(existsSync(join(root, 'uploaded/loop')), false)
    await symlink(source, join(root, 'uploaded/loop'))
    const transfer = opts => transferDirectory(a, b, 'uploaded', 'relayed', { metadataDir, ...opts })
    const controller = new AbortController()
    await assert.rejects(transfer({
      signal: controller.signal, onProgress(done) { if (done > 0) controller.abort('pause') },
    }), /暂停/)
    const progress = []
    const relay = await transfer({
      conflict: 'resume', onProgress(done, total, info) {
        if (info.phase === 'transfer') progress.push({ done, total, ...info })
      },
    })
    assert.equal(progress[0].done, 32768)
    assert.equal(progress[0].total, bytes.length)
    assert.equal(progress.at(-1).filesDone, 3)
    assert.equal(progress.at(-1).skipped, 1)
    assert.equal(relay.bytes, bytes.length)
    const downloaded = await transferDirectory(b, localFiles, 'relayed', target, { metadataDir })
    assert.equal(downloaded.filesDone, 2)
    assert.deepEqual(await readFile(join(target, file)), bytes)
    assert.deepEqual(await readdir(join(target, '中文 目录/子目录/空')), [])
    assert.equal((await readFile(join(target, '零字节'))).length, 0)
    assert.deepEqual(await readdir(metadataDir), [])
  })

test('directory conflicts are decided before writes, merge never deletes unrelated files', async t => {
  const { source, target, copy, metadataDir } = await setup(t)
  await mkdir(target)
  await writeFile(join(source, 'a'), 'new')
  await writeFile(join(source, 'b'), 'second')
  await writeFile(join(target, 'a'), 'old')
  await writeFile(join(target, 'c'), 'keep')
  await assert.rejects(copy(), /已存在/)
  assert.equal(existsSync(metadataDir), false)
  assert.equal(existsSync(join(target, 'b')), false)
  const skipped = await copy({ conflict: 'skip' })
  assert.deepEqual(skipped, { path: target, filesTotal: 2, filesDone: 2, bytes: 6, skipped: 1 })
  assert.equal(await readFile(join(target, 'a'), 'utf8'), 'old')
  assert.equal(await readFile(join(target, 'b'), 'utf8'), 'second')
  const replaced = await copy({ conflict: 'overwrite' })
  assert.equal(replaced.bytes, 9)
  assert.equal(await readFile(join(target, 'a'), 'utf8'), 'new')
  assert.equal(await readFile(join(target, 'c'), 'utf8'), 'keep')
  const renamed = await copy({ conflict: 'rename' })
  assert.equal(renamed.path, target + ' (1)')
  assert.deepEqual((await readdir(renamed.path)).sort(), ['a', 'b'])
  assert.deepEqual(await readdir(metadataDir), [])
})

test('pause between files or mid-file resumes the same renamed directory without duplicate transfers', async t => {
  const { source, target, copy, metadataDir } = await setup(t)
  await mkdir(target)
  const data = randomBytes(141_000)
  await writeFile(join(source, 'a'), 'first')
  await writeFile(join(source, 'b'), data)
  const first = new AbortController()
  await assert.rejects(copy({
    conflict: 'rename', signal: first.signal,
    onProgress(_done, _total, info) { if (info.filesDone === 1) first.abort('pause') },
  }), /暂停/)
  await assert.rejects(copy(), /续传/)
  const second = new AbortController()
  await assert.rejects(copy({
    conflict: 'resume', signal: second.signal,
    onProgress(done) { if (done > 5) second.abort('pause') },
  }), /暂停/)
  const seen = []
  const result = await copy({
    conflict: 'resume',
    onProgress(done, total, info) { if (info.phase === 'transfer') seen.push({ done, total, ...info }) },
  })
  assert.equal(result.path, target + ' (1)')
  assert.equal(existsSync(target + ' (2)'), false)
  assert.equal(seen[0].done, 5 + 32768)
  assert.equal(seen[0].filesDone, 1)
  assert.equal(seen[0].currentFile, 'b')
  assert.equal(seen.at(-1).done, data.length + 5)
  assert.deepEqual(await readFile(join(result.path, 'b')), data)
  assert.deepEqual(await readdir(metadataDir), [])
})

test('changed tree refuses resume, discard and active cancellation clean only pending work', async t => {
  const { source, target, copy, metadataDir } = await setup(t)
  await writeFile(join(source, 'a'), 'first')
  await writeFile(join(source, 'b'), randomBytes(90_000))
  const stop = async reason => {
    const ctrl = new AbortController()
    await assert.rejects(copy({
      conflict: 'overwrite', signal: ctrl.signal,
      onProgress(done) { if (done > 5) ctrl.abort(reason) },
    }), reason === 'cancel' ? /取消/ : /暂停/)
  }
  await stop('pause')
  await writeFile(join(source, 'c'), 'added')
  await assert.rejects(copy({ conflict: 'resume' }), /目录已改变/)
  await copy({ conflict: 'discard' })
  assert.deepEqual(await readdir(target), ['a'])
  assert.deepEqual(await readdir(metadataDir), [])
  await stop('cancel')
  assert.deepEqual(await readdir(target), ['a'])
  assert.deepEqual(await readdir(metadataDir), [])
})

test('empty directories transfer and embedded checkpoint storage is never copied', async t => {
  const { source, target, copy } = await setup(t)
  await mkdir(join(source, 'empty'))
  const metadataDir = join(source, 'private')
  const result = await copy({ metadataDir })
  assert.equal(result.skipped, 1)
  assert.equal(result.bytes, 0)
  assert.deepEqual(await readdir(target), ['empty'])
  assert.deepEqual(await readdir(join(target, 'empty')), [])
})

test('rejects overlapping directories, unsafe source entries and target symlink traversal', async t => {
  const { root, source, target, metadataDir, copy } = await setup(t)
  for (const path of [root, source, join(source, 'child')]) {
    await assert.rejects(transferDirectory(localFiles, localFiles, source, path, { metadataDir }), /嵌套/)
  }
  const fake = {
    stat: async () => ({ type: 'dir' }),
    list: async () => ({ entries: [{ name: '../escape', type: 'file', size: 0 }] }),
  }
  await assert.rejects(transferDirectory(fake, localFiles, '/src', target, { metadataDir }), /文件名/)
  assert.equal(existsSync(target), false)
  if (process.platform === 'win32') return
  await mkdir(target)
  await mkdir(join(source, 'folder'))
  await writeFile(join(source, 'folder/item'), 'test')
  await symlink(root, join(target, 'folder'))
  await assert.rejects(copy({ conflict: 'overwrite' }), /符号链接/)
  assert.equal(existsSync(join(root, 'item')), false)
})

test('directory task binds both live SSH endpoints, refuses closed sessions and relays scoped progress',
  { skip: !server }, async t => {
    const { runDirectoryTask } = await import('../desktop/transport/directory-task.mjs')
    const { source, target, metadataDir, remote } = await setup(t)
    const client = endpoint => ({ kind: 'ssh', client: { endpoint, files: async fn => fn(await remote()) } })
    const sessions = new Map([['left', client('A')], ['right', client('B')], ['alsoA', client('A')]])
    const events = []
    const job = params => runDirectoryTask(sessions, {
      sourceSession: 'left', targetSession: 'right', sourcePath: source, targetPath: target, ...params,
    }, metadataDir, new AbortController().signal, p => events.push(p))
    await assert.rejects(job({ sourceSession: 'gone' }), /SSH/)
    await assert.rejects(job({ targetPath: '../invalid' }), /绝对路径/)
    await assert.rejects(job({ targetSession: 'alsoA', targetPath: join(source, 'child') }), /嵌套/)
    await writeFile(join(source, 'doc'), 'checked')
    assert.equal((await job({})).bytes, 7)
    assert.equal(events[0].phase, 'scan')
    assert.equal(events.at(-1).filesDone, 1)
    assert.equal(events.at(-1).done, 7)
    assert.equal(await readFile(join(target, 'doc'), 'utf8'), 'checked')
  })
