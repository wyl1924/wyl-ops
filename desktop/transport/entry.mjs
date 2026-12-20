// In a packaged application the main executable doubles as SSH_ASKPASS.
// Exit via the helper before normal Electron app initialization or locks.
if (process.env.WYL_SSH_SOCKET && process.env.WYL_SSH_TOKEN) {
  await import('./askpass-client.mjs')
} else {
  await import('../main.mjs')
}
