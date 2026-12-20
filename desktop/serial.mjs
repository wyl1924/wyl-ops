import { execFile } from 'node:child_process'
import { closeSync, constants as fsConstants, openSync, write as fsWrite } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import tty from 'node:tty'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const VALID_BAUDS = new Set([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600])

function validDevicePath(p) {
  if (typeof p !== 'string') return false
  const s = p.trim()
  if (!s || s.length > 256) return false
  if (process.platform === 'win32') return /^(\\\\\.\\)?COM\d{1,3}$/i.test(s)
  return /^\/dev\/[A-Za-z0-9._/-]+$/.test(s) && !s.includes('..')
}

/**
 * Enumerate real serial / Bluetooth SPP device nodes on macOS, Linux, or Windows.
 */
export async function listLocalSerialDevices(protocol = 'serial') {
  const devices = []
  if (process.platform === 'darwin') {
    const entries = await readdir('/dev').catch(() => [])
    for (const name of entries.sort()) {
      if (!name.startsWith('cu.')) continue
      const isBt = /bluetooth/i.test(name)
      if (protocol === 'bluetooth' && !isBt) continue
      if (protocol === 'serial' && isBt) continue
      const fullPath = `/dev/${name}`
      devices.push({
        name: name.replace(/^cu\./, ''),
        path: fullPath,
        kind: isBt ? 'bluetooth' : 'serial',
      })
    }
    return devices
  }
  if (process.platform === 'linux') {
    const entries = await readdir('/dev').catch(() => [])
    const rx = protocol === 'bluetooth' ? /^rfcomm\d+$/ : /^(ttyUSB|ttyACM|ttyAMA|ttyS)\d+$/
    for (const name of entries.sort()) {
      if (!rx.test(name)) continue
      devices.push({ name, path: `/dev/${name}`, kind: protocol })
    }
    return devices
  }
  if (process.platform === 'win32' && protocol === 'serial') {
    try {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile', '-Command',
        '[System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object',
      ], { timeout: 4000 })
      for (const line of String(stdout || '').split(/\r?\n/)) {
        const port = line.trim()
        if (/^COM\d+$/i.test(port)) devices.push({ name: port, path: port, kind: 'serial' })
      }
    } catch {
      // Ignore if PowerShell / .NET serial enumeration is unavailable
    }
  }
  return devices
}

/**
 * Configure POSIX TTY parameters using system `stty` (no native C++ addon needed).
 */
async function configurePosixTty(devicePath, { baud = 115200, dataBits = 8, stopBits = 1, parity = 'none' }) {
  const rate = VALID_BAUDS.has(Number(baud)) ? Number(baud) : 115200
  const cs = Number(dataBits) === 7 ? 'cs7' : 'cs8'
  const stop = Number(stopBits) === 2 ? 'cstopb' : '-cstopb'
  const parArgs = parity === 'even'
    ? ['parenb', '-parodd']
    : parity === 'odd'
      ? ['parenb', 'parodd']
      : ['-parenb']

  const flag = process.platform === 'darwin' ? '-f' : '-F'
  const args = [
    flag,
    devicePath,
    String(rate),
    'raw',
    '-echo',
    '-echoe',
    '-echok',
    '-icanon',
    '-isig',
    '-ixon',
    '-ixoff',
    'clocal',
    'cread',
    cs,
    stop,
    ...parArgs,
  ]
  try {
    await execFileAsync('stty', args, { timeout: 4000 })
  } catch (err) {
    // Some virtual PTYs ignore hardware speed/clocal flags; retry minimal raw settings
    try {
      await execFileAsync('stty', [flag, devicePath, 'raw', '-echo', cs], { timeout: 4000 })
    } catch (err2) {
      throw new Error(`配置串口参数失败 (${devicePath})：${err2.stderr?.trim() || err.message}`)
    }
  }
}

/**
 * Open a real bidirectional serial / Bluetooth SPP console session.
 * Works with USB-TTL adapters (/dev/cu.usbserial-*), Bluetooth SPP (/dev/cu.*Bluetooth*),
 * and kernel PTY pairs (/dev/ttys*) for automated testing.
 */
export async function connectSerial({
  path,
  baud = 115200,
  dataBits = 8,
  stopBits = 1,
  parity = 'none',
}) {
  const devPath = String(path || '').trim()
  if (!validDevicePath(devPath)) throw new Error('无效的串口设备路径（示例：/dev/cu.usbserial-0001）')

  if (process.platform === 'win32') {
    throw new Error('Windows 桌面端串口写入需先实机适配 Win32 DCB API；当前请在 macOS/Linux 或 Android 使用串口终端。')
  }

  const st = await stat(devPath).catch(() => null)
  if (!st || !st.isCharacterDevice()) {
    throw new Error(`串口设备不存在或不是字符设备：${devPath}`)
  }

  await configurePosixTty(devPath, { baud, dataBits, stopBits, parity })

  // Open single R/W TTY fd with O_NOCTTY; owned exclusively by libuv tty.ReadStream (zero double-close)
  const flags = fsConstants.O_RDWR | (fsConstants.O_NOCTTY || 0)
  const fd = openSync(devPath, flags)
  let stream = null
  try {
    stream = new tty.ReadStream(fd)
    stream.pause()
  } catch (err) {
    try { closeSync(fd) } catch {}
    throw new Error(`无法初始化串口 TTY 句柄 (${devPath})：${err.message}`)
  }

  let closed = false
  let onDataCb = null
  let onExitCb = null
  let started = false

  function finish(reason) {
    if (closed) return
    closed = true
    try { stream?.destroy() } catch {}
    stream = null
    if (onExitCb) {
      const cb = onExitCb
      onExitCb = null
      cb(reason)
    }
  }

  return {
    protocol: 'serial',
    devicePath: devPath,
    config: { baud: Number(baud) || 115200, dataBits: Number(dataBits) === 7 ? 7 : 8, stopBits: Number(stopBits) === 2 ? 2 : 1, parity },
    start(onData, onExit) {
      if (closed || !stream) throw new Error('串口会话已关闭')
      onDataCb = onData
      onExitCb = onExit
      if (started) return
      started = true
      stream.on('data', chunk => {
        if (!closed && onDataCb) onDataCb(chunk.toString('utf8'))
      })
      stream.on('end', () => finish('串口设备已断开（EOF）'))
      stream.on('close', () => finish('串口连接已关闭'))
      stream.on('error', err => {
        if (closed) return
        const msg = err?.code === 'EIO' || err?.code === 'ENXIO'
          ? '串口设备已拔出或链路中断'
          : `串口读取失败：${err?.message || '未知错误'}`
        finish(msg)
      })
      stream.resume()
    },
    write(data) {
      if (closed || !stream) throw new Error('串口尚未打开或已断开')
      const payload = Buffer.from(String(data), 'utf8')
      fsWrite(fd, payload, 0, payload.length, null, err => {
        if (err && !closed) {
          const msg = err?.code === 'EIO' || err?.code === 'ENXIO'
            ? '串口设备已拔出，写入失败'
            : `串口写入失败：${err?.message || '未知错误'}`
          finish(msg)
        }
      })
    },
    resize() {
      // Hardware serial ports have no in-band NAWS resize protocol
    },
    close() {
      finish('已断开串口连接')
    },
  }
}
