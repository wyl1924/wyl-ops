import { chmodSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// node-pty 1.1.0 ships Darwin's spawn-helper without the executable bit.
// Fix both architectures before running Electron or signing a universal app.
if (process.platform === 'darwin') {
  for (const arch of ['arm64', 'x64']) {
    const helper = new URL(`../node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`, import.meta.url)
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
  // The same signed bundle may be built for either CPU on the same machine.
  execFileSync('/usr/bin/xcrun', [
    'clang', '-std=c11', '-O2', '-Wall', '-Wextra', '-mmacosx-version-min=13.0',
    '-arch', 'arm64', '-arch', 'x86_64', '-framework', 'IOKit', '-framework', 'CoreFoundation',
    'desktop/mac-temperature.c', '-o', 'build/mac-temperature',
  ], { cwd: new URL('..', import.meta.url), stdio: 'inherit' })
}
