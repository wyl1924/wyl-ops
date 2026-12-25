import path from 'node:path'
import { checkName } from '../files.mjs'
import { transferDirectory } from './directory.mjs'
import { localFiles } from './transfer.mjs'

function remoteClient(sessions, id) {
  if (id === undefined) return null
  const entry = sessions.get(id)
  if (entry?.kind !== 'ssh') throw new Error('请先连接文件夹传输所需的 SSH 会话')
  return entry.client
}

function checkRoot(value, names) {
  if (typeof value !== 'string' || !names.isAbsolute(value) || value.includes('\0') ||
      Buffer.byteLength(value) > 16384 || value.split(names.sep).includes('..') || !names.basename(value)) {
    throw new Error('请选择有效的文件夹绝对路径')
  }
}

// Keep both SFTP subsystems open throughout the job, including resume verification.
// The endpoint identity survives a reconnect, while runtime session IDs do not.
export async function runDirectoryTask(sessions, params, metadataDir, signal, report) {
  const { sourcePath, targetPath, conflict = 'error' } = params
  const src = remoteClient(sessions, params.sourceSession)
  const dst = remoteClient(sessions, params.targetSession)
  const from = src ? path.posix : path
  const to = dst ? path.posix : path
  checkRoot(sourcePath, from)
  checkRoot(targetPath, to)
  if (!dst) checkName(from.basename(sourcePath), true)
  const withFiles = (client, operation) => client ? client.files(operation) : operation(localFiles)
  let last = -Infinity, phase
  return withFiles(src, source => withFiles(dst, destination =>
    transferDirectory(source, destination, sourcePath, targetPath, {
      metadataDir, signal, conflict,
      sameHost: src?.endpoint === dst?.endpoint,
      endpoint: JSON.stringify([src?.endpoint, dst?.endpoint]),
      onProgress(done, total, detail) {
        const now = performance.now()
        if (detail.phase === phase && now - last < 100 &&
          !(phase === 'transfer' && detail.filesDone === detail.filesTotal)) return
        last = now
        phase = detail.phase
        report({ done, total, ...detail })
      },
    })))
}
