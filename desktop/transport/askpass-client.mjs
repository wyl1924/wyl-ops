// Invoked in a separate process by OpenSSH. The environment contains only a
// short-lived IPC capability. Never echo diagnostics on the password channel.
import net from 'node:net'
const { WYL_SSH_SOCKET, WYL_SSH_TOKEN } = process.env
const socket = net.connect(WYL_SSH_SOCKET)
socket.setTimeout(90_000, () => process.exit(1))
socket.on('error', () => process.exit(1))
socket.on('connect', () => {
  socket.write(JSON.stringify([WYL_SSH_TOKEN, process.argv.slice(1).join(' ')]) + '\n')
})
let answer = ''
socket.setEncoding('utf8')
socket.on('data', chunk => { answer += chunk })
socket.on('end', () => {
  if (!answer.endsWith('\n')) process.exit(1)
  process.stdout.write(answer, () => process.exit(0))
})

// During --import preload, hold main-module resolution until process.exit.
await new Promise(() => {})
