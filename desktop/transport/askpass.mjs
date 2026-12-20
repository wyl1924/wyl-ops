import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { once } from 'node:events'

// Each child has its own capability and receives at most one password. SSH
// config and keyboard-interactive are disabled, so prompts come from OpenSSH.
export async function createAskpass({ auth, secret, verify }) {
  const token = randomBytes(32).toString('hex')
  const id = randomBytes(16).toString('hex')
  const path = process.platform === 'win32' ? '\\\\.\\pipe\\wyl-' + id : '/tmp/wyl-' + id
  const clients = new Set()
  let confirmed = false
  let supplied = false
  let failure
  const server = createServer(socket => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setTimeout(90_000, () => socket.destroy())
    socket.setEncoding('utf8')
    let request = ''
    async function receive(chunk) {
      request += chunk
      if (request.length > 16_384) return socket.destroy()
      if (!request.endsWith('\n')) return
      socket.off('data', receive)
      let message
      try { message = JSON.parse(request) } catch { return socket.destroy() }
      if (!Array.isArray(message) || message[0] !== token) return socket.destroy()
      const prompt = message[1]
      try {
        const key = prompt.match(/([A-Za-z0-9_-]+) key fingerprint is (SHA256:[A-Za-z0-9+/]{43})/)
        if (key && !confirmed && /continue connecting/i.test(prompt)) {
          confirmed = true
          if (await verify(key[2], key[1])) return socket.end('yes\n')
          failure = new Error('未信任该服务器的主机指纹')
          return socket.end('no\n')
        }
        const expectsSecret = auth === 'password'
          ? /password:\s*$/i.test(prompt)
          : /Enter passphrase for key /i.test(prompt)
        if (!supplied && expectsSecret && secret) {
          supplied = true
          return socket.end(secret + '\n')
        }
      } catch (error) {
        failure = error
      }
      socket.end()
    }
    socket.on('data', receive)
  })
  server.listen(path)
  await once(server, 'listening')

  const env = {
    SSH_ASKPASS: process.execPath,
    SSH_ASKPASS_REQUIRE: 'force',
    DISPLAY: process.env.DISPLAY || ':0',
    WYL_SSH_SOCKET: path,
    WYL_SSH_TOKEN: token
  }
  // Node and development Electron have no bundled app entrypoint. Run the
  // helper before Node attempts to load the OpenSSH prompt as an entry file.
  if (!process.versions.electron || process.defaultApp) {
    env.ELECTRON_RUN_AS_NODE = '1'
    env.NODE_OPTIONS = '--import=' + new URL('./askpass-client.mjs', import.meta.url).href
  }

  function close() {
    clearTimeout(timer)
    server.close()
    for (const socket of clients) socket.destroy()
    secret = ''
  }
  const timer = setTimeout(close, 95_000)
  return { env, close, get failure() { return failure } }
}
