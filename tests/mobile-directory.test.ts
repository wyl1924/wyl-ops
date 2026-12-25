import test from 'node:test'
import assert from 'node:assert/strict'
import { MobileDirectories, type FolderRequest } from '../src/platform/mobileDirectory.ts'

const defaults: FolderRequest = {
  taskId: 'job', sourcePath: 'grant', targetPath: '/home/demo', targetSession: 'B', conflict: 'error',
}
const file = (name: string, size = 3) => ({ name, type: 'file', size, mtime: 1 })
const dir = (name: string) => ({ name, type: 'dir' })
type Params = Record<string, unknown>

function fixture() {
  const jobs = new MobileDirectories()
  const calls: [string, Params][] = []
  const progress: { phase: string; done: number; filesDone: number; skipped: number }[] = []
  const entries = new Map<string, object[]>([
    ['', [file('a'), dir('子目录'), dir('空目录'), { name: 'link', type: 'link' }]],
    ['子目录', [file('.hidden', 5)]], ['空目录', []], ['/home', []],
  ])
  const invoke = async <T>(method: string, params: Params): Promise<T> => {
    calls.push([method, params])
    if (method === 'list' || method === 'directoryList') {
      assert.ok(entries.has(String(params.path)), 'unexpected listing ' + params.path)
      return { entries: entries.get(String(params.path)) } as T
    }
    return null as T
  }
  const run = (overrides: Partial<FolderRequest> = {}, pause = false) =>
    jobs.run({ ...defaults, ...overrides }, invoke, p => {
      progress.push(p)
      if (pause && p.done === 3) jobs.stop('job', 'pause')
    })
  return { calls, entries, jobs, run, progress }
}

test('mobile upload resumes at file boundaries, carries hidden and empty entries, releases grant', async () => {
  const { run, calls, entries, progress } = fixture()
  await assert.rejects(run({}, true), /暂停/)
  assert.equal(calls.filter(([m]) => m === 'directoryRelease').length, 0)
  entries.set('/home', [dir('demo')])
  entries.set('/home/demo', [file('a'), dir('子目录'), dir('空目录')])
  entries.set('/home/demo/子目录', [])
  entries.set('/home/demo/空目录', [])
  const result = await run({ conflict: 'resume' })
  assert.equal(result.bytes, 8)
  assert.equal(result.skipped, 1)
  assert.equal(progress.at(-1)?.filesDone, 3)
  assert.deepEqual(calls.filter(([m]) => m === 'directoryUpload').map(([,p]) => p.remotePath),
    ['/home/demo/a', '/home/demo/子目录/.hidden'])
  assert.ok(calls.some(([m,p]) => m === 'mkdir' && p.path === '/home/demo/空目录'))
  assert.deepEqual(calls.at(-1), ['directoryRelease', { root: 'grant', completed: true }])
})

test('mobile conflicts apply to the whole tree and reject malicious entries before writing', async () => {
  for (const conflict of ['skip', 'overwrite', 'rename'] as const) {
    const { run, calls, entries } = fixture()
    entries.set('/home', [dir('demo')])
    entries.set('/home/demo', [file('a')])
    await assert.rejects(run(), /已存在/)
    const result = await run({ conflict })
    assert.equal(result.bytes, conflict === 'skip' ? 5 : 8)
    assert.equal(result.path, conflict === 'rename' ? '/home/demo (1)' : '/home/demo')
    if (conflict === 'overwrite') assert.ok(calls.some(([m,p]) => m === 'directoryUpload' && p.conflict === 'overwrite'))
  }
  const { run, calls, entries } = fixture()
  entries.set('', [dir('../escape')])
  await assert.rejects(run(), /无效/)
  assert.ok(calls.every(([m]) => ['directoryList', 'list'].includes(m)))
})

test('mobile download and relay keep local paths relative to the selected root', async () => {
  for (const relay of [true, false]) {
    const { run, calls, entries } = fixture()
    entries.set('/srv/demo', [file('one'), dir('sub')])
    entries.set('/srv/demo/sub', [file('two')])
    entries.set('', [])
    const result = await run({ sourceSession: 'A', sourcePath: '/srv/demo',
      targetSession: relay ? 'B' : undefined, targetPath: relay ? '/home/demo' : 'grant/demo' })
    assert.equal(result.filesDone, 2)
    assert.ok(relay
      ? calls.some(([m,p]) => m === 'directoryRelay' && p.sourcePath === '/srv/demo/sub/two' && p.targetPath === '/home/demo/sub/two')
      : calls.some(([m,p]) => m === 'directoryDownload' && p.root === 'grant' && p.path === 'demo/sub/two'))
  }
})
