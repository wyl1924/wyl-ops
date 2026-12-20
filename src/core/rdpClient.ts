import initIronRdp, {
  ClipboardData,
  DesktopSize,
  DeviceEvent,
  Extension,
  InputTransaction,
  IronError,
  IronErrorKind,
  RotationUnit,
  Session,
  SessionBuilder,
  setup as setupIronRdp,
} from 'ironrdp-wasm'
import { bridge } from '../platform/bridge.ts'

export {
  ClipboardData,
  DesktopSize,
  DeviceEvent,
  Extension,
  InputTransaction,
  IronError,
  IronErrorKind,
  RotationUnit,
  Session,
  SessionBuilder,
}

// ============================================================================
// Complete PS/2 Set 1 Scancode Map for IronRDP Keyboard Events
// Extended keys carry 0xE000 / 0xE100 prefix as expected by IronRDP WASM.
// ============================================================================

export const RDP_SCANCODE_MAP: Record<string, number> = {
  Escape: 0x01,
  Digit1: 0x02,
  Digit2: 0x03,
  Digit3: 0x04,
  Digit4: 0x05,
  Digit5: 0x06,
  Digit6: 0x07,
  Digit7: 0x08,
  Digit8: 0x09,
  Digit9: 0x0a,
  Digit0: 0x0b,
  Minus: 0x0c,
  Equal: 0x0d,
  Backspace: 0x0e,
  Tab: 0x0f,
  KeyQ: 0x10,
  KeyW: 0x11,
  KeyE: 0x12,
  KeyR: 0x13,
  KeyT: 0x14,
  KeyY: 0x15,
  KeyU: 0x16,
  KeyI: 0x17,
  KeyO: 0x18,
  KeyP: 0x19,
  BracketLeft: 0x1a,
  BracketRight: 0x1b,
  Enter: 0x1c,
  ControlLeft: 0x1d,
  KeyA: 0x1e,
  KeyS: 0x1f,
  KeyD: 0x20,
  KeyF: 0x21,
  KeyG: 0x22,
  KeyH: 0x23,
  KeyJ: 0x24,
  KeyK: 0x25,
  KeyL: 0x26,
  Semicolon: 0x27,
  Quote: 0x28,
  Backquote: 0x29,
  ShiftLeft: 0x2a,
  Backslash: 0x2b,
  KeyZ: 0x2c,
  KeyX: 0x2d,
  KeyC: 0x2e,
  KeyV: 0x2f,
  KeyB: 0x30,
  KeyN: 0x31,
  KeyM: 0x32,
  Comma: 0x33,
  Period: 0x34,
  Slash: 0x35,
  ShiftRight: 0x36,
  NumpadMultiply: 0x37,
  AltLeft: 0x38,
  Space: 0x39,
  CapsLock: 0x3a,
  F1: 0x3b,
  F2: 0x3c,
  F3: 0x3d,
  F4: 0x3e,
  F5: 0x3f,
  F6: 0x40,
  F7: 0x41,
  F8: 0x42,
  F9: 0x43,
  F10: 0x44,
  NumLock: 0x45,
  ScrollLock: 0x46,
  Numpad7: 0x47,
  Numpad8: 0x48,
  Numpad9: 0x49,
  NumpadSubtract: 0x4a,
  Numpad4: 0x4b,
  Numpad5: 0x4c,
  Numpad6: 0x4d,
  NumpadAdd: 0x4e,
  Numpad1: 0x4f,
  Numpad2: 0x50,
  Numpad3: 0x51,
  Numpad0: 0x52,
  NumpadDecimal: 0x53,
  IntlBackslash: 0x56,
  F11: 0x57,
  F12: 0x58,
  NumpadEnter: 0xe01c,
  ControlRight: 0xe01d,
  NumpadDivide: 0xe035,
  PrintScreen: 0xe037,
  AltRight: 0xe038,
  Home: 0xe047,
  ArrowUp: 0xe048,
  PageUp: 0xe049,
  ArrowLeft: 0xe04b,
  ArrowRight: 0xe04d,
  End: 0xe04f,
  ArrowDown: 0xe050,
  PageDown: 0xe051,
  Insert: 0xe052,
  Delete: 0xe053,
  MetaLeft: 0xe05b,
  MetaRight: 0xe05c,
  ContextMenu: 0xe05d,
  Pause: 0xe11d45,
}

let wasmInitPromise: Promise<void> | null = null

/**
 * Initialize the IronRDP WASM engine once across all RDP tabs.
 * On Electron file:// builds, loads the bundled .wasm bytes over IPC to bypass Chromium's file:// fetch restriction.
 * On Android WebView (https://appassets.androidplatform.net/app/) and Vite dev server, fetches the .wasm asset URL directly.
 */
export function ensureIronRdpReady(): Promise<void> {
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      if (bridge.isDesktop) {
        const bytes = await bridge.rdpLoadWasm()
        if (bytes && bytes.byteLength > 0) {
          await initIronRdp({ module_or_path: bytes })
        } else {
          await initIronRdp()
        }
      } else {
        await initIronRdp()
      }
      try {
        setupIronRdp('warn')
      } catch {
        // ignore if already initialized
      }
    })().catch(err => {
      wasmInitPromise = null
      throw err
    })
  }
  return wasmInitPromise
}

/**
 * Send a key chord (e.g., Ctrl+Alt+Del, Win+R, Ctrl+Shift+Esc) atomically in one InputTransaction.
 */
export function sendRdpKeyCombo(session: Session, scancodes: number[]) {
  const tx = new InputTransaction()
  for (const code of scancodes) {
    tx.addEvent(DeviceEvent.keyPressed(code))
  }
  for (let i = scancodes.length - 1; i >= 0; i--) {
    tx.addEvent(DeviceEvent.keyReleased(scancodes[i]))
  }
  session.applyInputs(tx)
}

/**
 * Send arbitrary Unicode / CJK text (Chinese IME output, Android soft keyboard, paste text)
 * via RDP Unicode keyboard events.
 */
export function sendRdpUnicodeText(session: Session, text: string) {
  if (!text) return
  const tx = new InputTransaction()
  for (const ch of text) {
    if (ch === '\r') continue
    if (ch === '\n') {
      tx.addEvent(DeviceEvent.keyPressed(RDP_SCANCODE_MAP.Enter))
      tx.addEvent(DeviceEvent.keyReleased(RDP_SCANCODE_MAP.Enter))
      continue
    }
    if (ch === '\t') {
      tx.addEvent(DeviceEvent.keyPressed(RDP_SCANCODE_MAP.Tab))
      tx.addEvent(DeviceEvent.keyReleased(RDP_SCANCODE_MAP.Tab))
      continue
    }
    tx.addEvent(DeviceEvent.unicodePressed(ch))
    tx.addEvent(DeviceEvent.unicodeReleased(ch))
  }
  session.applyInputs(tx)
}

export function clampRdpDimension(width: number, height: number): { width: number; height: number } {
  // Align to multiples of 4 for strict compatibility with Windows Server 2008 R2 / Win7 bitmap strides
  const w = Math.max(640, Math.min(3840, Math.floor(width / 4) * 4))
  const h = Math.max(480, Math.min(2160, Math.floor(height / 4) * 4))
  return { width: w, height: h }
}

export function parseResolutionPreset(
  preset: string | undefined,
  containerWidth: number,
  containerHeight: number,
): { width: number; height: number } {
  if (!preset || preset === 'auto') {
    return clampRdpDimension(containerWidth || 1280, containerHeight || 800)
  }
  const [rawW, rawH] = preset.split('x').map(Number)
  if (Number.isFinite(rawW) && Number.isFinite(rawH) && rawW >= 640 && rawH >= 480) {
    return clampRdpDimension(rawW, rawH)
  }
  return clampRdpDimension(1440, 900)
}

/**
 * Format IronRDP / RDCleanPath errors into clear Chinese diagnosis and next-step advice (R26 / L10).
 */
export function formatIronRdpError(err: unknown): {
  stage: 'auth' | 'fingerprint' | 'connect' | 'runtime'
  summary: string
  detail: string
  advice: string
} {
  if (err && typeof err === 'object' && typeof (err as IronError).kind === 'function') {
    const iron = err as IronError
    const kind = iron.kind()
    const trace = typeof iron.backtrace === 'function' ? iron.backtrace() : ''
    const details = typeof iron.rdcleanpathDetails === 'function' ? iron.rdcleanpathDetails() : undefined

    if (kind === IronErrorKind.WrongPassword || kind === IronErrorKind.LogonFailure) {
      return {
        stage: 'auth',
        summary: 'Windows 身份认证失败（用户名或密码错误）',
        detail: trace,
        advice: '请核对 Windows 用户名、密码及域（Domain）；若使用微软在线账号，建议确认本机已启用密码登录或改用本地管理员账号。',
      }
    }
    if (kind === IronErrorKind.AccessDenied) {
      return {
        stage: 'auth',
        summary: '服务器拒绝访问（当前账号无远程桌面登录权限）',
        detail: trace,
        advice: '请在目标 Windows 中将该用户加入「Remote Desktop Users」用户组，或确认策略允许远程登录。',
      }
    }
    if (kind === IronErrorKind.NegotiationFailure) {
      return {
        stage: 'connect',
        summary: 'RDP 安全协议协商失败',
        detail: trace,
        advice: '请确认目标 Windows 已启用远程桌面，并尝试切换「启用 CredSSP / NLA」设置后重试。注意 Windows 家庭版默认不支持作为原生 RDP 被控端。',
      }
    }
    if (kind === IronErrorKind.RDCleanPath) {
      if (details?.tlsAlertCode === 42) {
        return {
          stage: 'fingerprint',
          summary: 'RDP 服务器证书 SHA-256 指纹不匹配，连接已中止',
          detail: trace,
          advice: '目标服务器 TLS 证书在核验后发生变化，请重新核对服务器指纹以排除中间人风险。',
        }
      }
      if (details?.wsaErrorCode === 10061) {
        return {
          stage: 'connect',
          summary: '目标 RDP 端口连接被拒绝（ECONNREFUSED）',
          detail: trace,
          advice: '请检查目标 Windows 是否开启「系统 → 远程桌面」，以及目标端口（默认 3389）或 SSH 跳板隧道是否正常监听。',
        }
      }
      if (details?.wsaErrorCode === 10060) {
        return {
          stage: 'connect',
          summary: '连接目标 RDP 服务器超时（ETIMEDOUT）',
          detail: trace,
          advice: '请检查目标 IP、Windows 防火墙入站规则（TCP 3389），若目标位于内网请配置「经 SSH 跳板机连接」。',
        }
      }
      if (details?.httpStatusCode === 403) {
        return {
          stage: 'connect',
          summary: '本机 RDP 代理会话票据已过期或校验失败',
          detail: trace,
          advice: '请点击「重新连接」重新签发一次性代理凭据。',
        }
      }
      return {
        stage: 'connect',
        summary: 'RDP 代理握手失败（无法连通目标服务器）',
        detail: trace,
        advice: '请检查目标主机连通性、端口 3389、SSH 网关状态及 TLS 配置。',
      }
    }
    if (kind === IronErrorKind.ProxyConnect) {
      return {
        stage: 'connect',
        summary: '无法连接到本机回环 RDP 代理服务',
        detail: trace,
        advice: '请检查客户端运行环境（桌面端或 Android 客户端）是否正常运行并重试。',
      }
    }
    return {
      stage: 'runtime',
      summary: 'RDP 会话异常中止',
      detail: trace || '未知 IronRDP 错误',
      advice: '可能是网络抖动、远端用户注销或被其他远程会话抢占，可点击重新连接恢复。',
    }
  }

  const msg = err instanceof Error ? err.message : String(err || '未知错误')
  const isAuth = /密码|认证|Logon|AccessDenied|WrongPassword/i.test(msg)
  const isFp = /指纹|证书/i.test(msg) && !/TLS 握手失败/i.test(msg)
  const isTlsProto = /UNSUPPORTED_PROTOCOL|WRONG_VERSION_NUMBER|TLSV1|SSL routines|TLS 握手失败/i.test(msg)
  const isRefused = /ECONNREFUSED|连接被拒绝/i.test(msg)
  const isTimeout = /ETIMEDOUT|超时/i.test(msg)

  if (isTlsProto) {
    return {
      stage: 'connect',
      summary: 'RDP TLS 安全握手失败',
      detail: msg,
      advice: '目标 Windows 的 TLS 版本或加密套件协商失败（常见于旧版 Windows 7 / Server 2008 R2 / 2012 或非标准 RDP 加密设置）。可尝试切换主机配置中的「启用 CredSSP / NLA」或检查目标远程桌面安全层设置。',
    }
  }
  if (isRefused) {
    return {
      stage: 'connect',
      summary: '目标 RDP 端口连接被拒绝',
      detail: msg,
      advice: '请确认目标 Windows 已开启「系统 → 远程桌面」，且 3389 端口（或自定义端口 / SSH 隧道）处于监听状态。',
    }
  }
  if (isTimeout) {
    return {
      stage: 'connect',
      summary: '连接目标 RDP 服务器超时',
      detail: msg,
      advice: '请检查目标 IP、防火墙入站规则（TCP 3389）以及网络可达性；若目标在内网请配置「经 SSH 跳板主机自动转发」。',
    }
  }
  const cleanSummary = msg.length > 72 ? `${msg.slice(0, 72)}…` : msg
  return {
    stage: isFp ? 'fingerprint' : isAuth ? 'auth' : 'connect',
    summary: cleanSummary,
    detail: msg,
    advice: isAuth
      ? '请核对 Windows 账号、域与密码后重试。'
      : '请检查目标 Windows 远程桌面开关、3389 端口防火墙以及 SSH 网关连接状态。',
  }
}
