import { chmodSync, existsSync } from 'node:fs'

// node-pty 1.1.0 ships Darwin's spawn-helper without the executable bit.
// Fix both architectures before running Electron or signing a universal app.
if (process.platform === 'darwin') {
  for (const arch of ['arm64', 'x64']) {
    const helper = new URL(`../node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`, import.meta.url)
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
