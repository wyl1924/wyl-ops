/**
 * Stateful, zero-latency ANSI semantic highlighter for live xterm.js streams (R04).
 *
 * Safety invariants:
 * - Stripping injected ANSI SGR codes always produces the EXACT original text.
 * - Automatically suspends inside alternate screen buffer (vim, top, htop, less, tmux).
 * - Never overwrites text that the remote server already colored with ANSI SGR codes.
 * - Passes short interactive keystrokes (< 4 chars) straight through without buffering delay.
 * - Preserves split escape sequences across chunk boundaries.
 */

export type TerminalColorSchemeId = 'default' | 'vivid' | 'matrix' | 'amber' | 'dracula'

export interface TerminalSchemeDef {
  id: TerminalColorSchemeId
  name: string
  description: string
  dark: Record<string, string>
  light: Record<string, string>
}

export const TERMINAL_COLOR_SCHEMES: TerminalSchemeDef[] = [
  {
    id: 'default',
    name: '极简墨绿（默认）',
    description: '石墨深底 + 柔和护眼文字 + 薄荷绿 / 天蓝 / 琥珀语义色',
    dark: {
      background: '#0b0f16',
      foreground: '#e6edf6',
      cursor: '#59dfb8',
      cursorAccent: '#08251f',
      selectionBackground: 'rgba(89, 223, 184, 0.28)',
      black: '#1a2431',
      red: '#ff7b86',
      green: '#59dfb8',
      yellow: '#f5c06d',
      blue: '#6cb2ff',
      magenta: '#c5a5ff',
      cyan: '#56d8ec',
      white: '#dce4ef',
      brightBlack: '#7688a1',
      brightRed: '#ff99a2',
      brightGreen: '#7ef0ce',
      brightYellow: '#ffd48a',
      brightBlue: '#8ec5ff',
      brightMagenta: '#d8c2ff',
      brightCyan: '#7ee8f7',
      brightWhite: '#ffffff',
    },
    light: {
      background: '#edf1f6',
      foreground: '#182437',
      cursor: '#087b62',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(25, 93, 176, 0.22)',
      black: '#182437',
      red: '#c2293e',
      green: '#0a7d60',
      yellow: '#a15b02',
      blue: '#1660b8',
      magenta: '#7448c7',
      cyan: '#0a748a',
      white: '#495e76',
      brightBlack: '#667b94',
      brightRed: '#d63a4f',
      brightGreen: '#0f9473',
      brightYellow: '#b86c08',
      brightBlue: '#2170cf',
      brightMagenta: '#865cd9',
      brightCyan: '#0e87a1',
      brightWhite: '#182437',
    },
  },
  {
    id: 'vivid',
    name: '鲜明日志（高辨识）',
    description: '更高饱和度的青/绿/蓝/紫/橙/红配色，适合长时间盯屏看日志',
    dark: {
      background: '#0a0e14',
      foreground: '#eef4fc',
      cursor: '#3df2b8',
      cursorAccent: '#071f19',
      selectionBackground: 'rgba(61, 242, 184, 0.30)',
      black: '#1b2432',
      red: '#ff5c72',
      green: '#3ce89e',
      yellow: '#ffbe4f',
      blue: '#4da6ff',
      magenta: '#d18cff',
      cyan: '#32e0f5',
      white: '#e6eef8',
      brightBlack: '#788ca8',
      brightRed: '#ff8091',
      brightGreen: '#6ff5b9',
      brightYellow: '#ffd178',
      brightBlue: '#78bdff',
      brightMagenta: '#e2b3ff',
      brightCyan: '#6eeeff',
      brightWhite: '#ffffff',
    },
    light: {
      background: '#f2f5f9',
      foreground: '#142030',
      cursor: '#008060',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(0, 128, 96, 0.22)',
      black: '#142030',
      red: '#cc1d38',
      green: '#00875a',
      yellow: '#b35c00',
      blue: '#0057cc',
      magenta: '#7a33cc',
      cyan: '#007a99',
      white: '#495e76',
      brightBlack: '#60748c',
      brightRed: '#e02d48',
      brightGreen: '#009e6a',
      brightYellow: '#cc6b00',
      brightBlue: '#1971e6',
      brightMagenta: '#8e4ae0',
      brightCyan: '#0091b5',
      brightWhite: '#142030',
    },
  },
  {
    id: 'dracula',
    name: 'Dracula 紫魅',
    description: '深紫灰背景配薄荷绿、亮青与柔粉，经典研发终端风格',
    dark: {
      background: '#191a24',
      foreground: '#f2f3f7',
      cursor: '#50fa7b',
      cursorAccent: '#191a24',
      selectionBackground: 'rgba(189, 147, 249, 0.30)',
      black: '#21222c',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#8be9fd',
      magenta: '#bd93f9',
      cyan: '#8be9fd',
      white: '#f8f8f2',
      brightBlack: '#727ea6',
      brightRed: '#ff6e6e',
      brightGreen: '#69ff94',
      brightYellow: '#ffffa5',
      brightBlue: '#a4ffff',
      brightMagenta: '#d6acff',
      brightCyan: '#a4ffff',
      brightWhite: '#ffffff',
    },
    light: {
      background: '#f6f4fb',
      foreground: '#252136',
      cursor: '#6d39c9',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(109, 57, 201, 0.20)',
      black: '#252136',
      red: '#cc2944',
      green: '#0e8544',
      yellow: '#9c6400',
      blue: '#1f64c7',
      magenta: '#7c3aed',
      cyan: '#0c7c99',
      white: '#554d70',
      brightBlack: '#766e94',
      brightRed: '#e03a56',
      brightGreen: '#139c52',
      brightYellow: '#b57600',
      brightBlue: '#2c76e0',
      brightMagenta: '#9054f7',
      brightCyan: '#1294b5',
      brightWhite: '#252136',
    },
  },
  {
    id: 'matrix',
    name: '翡翠护眼绿',
    description: '深底柔和翡翠绿主字体，降低长时间值班眼部疲劳',
    dark: {
      background: '#07110d',
      foreground: '#a9f5d0',
      cursor: '#4ef2a1',
      cursorAccent: '#07110d',
      selectionBackground: 'rgba(78, 242, 161, 0.28)',
      black: '#0f241b',
      red: '#ff7a84',
      green: '#4ef2a1',
      yellow: '#f5cf6e',
      blue: '#62d1ff',
      magenta: '#c9a6ff',
      cyan: '#4ce6d8',
      white: '#c9fae2',
      brightBlack: '#578772',
      brightRed: '#ff9ca3',
      brightGreen: '#7ff7bc',
      brightYellow: '#ffe08f',
      brightBlue: '#8ce0ff',
      brightMagenta: '#dcc2ff',
      brightCyan: '#7ef2e7',
      brightWhite: '#ecfff5',
    },
    light: {
      background: '#edf5f0',
      foreground: '#123325',
      cursor: '#0a7a4c',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(10, 122, 76, 0.22)',
      black: '#123325',
      red: '#c2293e',
      green: '#0b7d4e',
      yellow: '#995c00',
      blue: '#1560b0',
      magenta: '#7448c7',
      cyan: '#0b7585',
      white: '#3d6352',
      brightBlack: '#5c8270',
      brightRed: '#d63a4f',
      brightGreen: '#10945d',
      brightYellow: '#b36b00',
      brightBlue: '#2170c9',
      brightMagenta: '#865cd9',
      brightCyan: '#10899c',
      brightWhite: '#123325',
    },
  },
  {
    id: 'amber',
    name: '暖琥珀控制台',
    description: '柔和暖琥珀主文字配语义高亮，低蓝光夜间值班模式',
    dark: {
      background: '#120f0b',
      foreground: '#f2d9b1',
      cursor: '#ffbe55',
      cursorAccent: '#120f0b',
      selectionBackground: 'rgba(255, 190, 85, 0.28)',
      black: '#262018',
      red: '#ff7373',
      green: '#79e09b',
      yellow: '#ffbe55',
      blue: '#7cb7ff',
      magenta: '#d4a6ff',
      cyan: '#68dce6',
      white: '#f5e2c4',
      brightBlack: '#8c7a62',
      brightRed: '#ff9494',
      brightGreen: '#99ebb4',
      brightYellow: '#ffd180',
      brightBlue: '#9ecbff',
      brightMagenta: '#e3c2ff',
      brightCyan: '#8ee8f0',
      brightWhite: '#fff5e6',
    },
    light: {
      background: '#f7f2ea',
      foreground: '#2e2214',
      cursor: '#a85d00',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(168, 93, 0, 0.20)',
      black: '#2e2214',
      red: '#bf283a',
      green: '#157a49',
      yellow: '#a15800',
      blue: '#1a5eb0',
      magenta: '#7544c4',
      cyan: '#0d7382',
      white: '#5e4b35',
      brightBlack: '#826f57',
      brightRed: '#d4394c',
      brightGreen: '#1c9459',
      brightYellow: '#b86800',
      brightBlue: '#2670c9',
      brightMagenta: '#8a59d9',
      brightCyan: '#138999',
      brightWhite: '#2e2214',
    },
  },
]

export function getXtermTheme(schemeId: TerminalColorSchemeId | undefined, resolvedTheme: 'dark' | 'light') {
  const def = TERMINAL_COLOR_SCHEMES.find(s => s.id === schemeId) || TERMINAL_COLOR_SCHEMES[0]
  return resolvedTheme === 'light' ? def.light : def.dark
}

// Single-pass token regex so tokens never double-wrap or re-match injected ANSI codes.
// Order matters: longer/more specific patterns come first.
const TOKEN_REGEX = new RegExp(
  [
    // 1. Full ISO / Chinese syslog timestamps
    '(?<ts>\\b\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,6})?(?:Z|[+-]\\d{2}:?\\d{2})?|\\d{1,2}月\\s+\\d{1,2}\\s+\\d{2}:\\d{2}:\\d{2}|\\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\s+\\d{1,2}\\s+\\d{2}:\\d{2}:\\d{2})',
    // 2. HTTP/HTTPS URLs
    '(?<url>https?:\\/\\/[^\\s"\'<>)]+)',
    // 3. MyBatis / ORM SQL log prefixes (==> Preparing:, ==> Parameters:, <== Total:)
    '(?<mybatis>(?:==>|<=<|<==)\\s*(?:Preparing|Parameters|Columns|Row|Total|Updates):)',
    // 4. Error / critical keywords, Java exceptions & Chinese failure cues
    '(?<err>\\b(?:FATAL|ERROR|CRIT|CRITICAL|PANIC|FAILED|FAIL|ECONNREFUSED|EACCES|ETIMEDOUT|Caused by:|OutOfMemoryError|NullPointerException|BindException|[A-Z][A-Za-z0-9_]*Exception|[A-Z][A-Za-z0-9_]*Error)\\b|失败|异常|错误|崩溃|拒绝连接)',
    // 5. Warning keywords
    '(?<warn>\\b(?:WARN|WARNING|TIMEOUT|DEPRECATED|RETRY|SLOW)\\b|警告|超时|降级)',
    // 6. Info / success / healthy keywords
    '(?<ok>\\b(?:INFO|SUCCESS|SUCCEEDED|ACTIVE|RUNNING|PASSED|READY|HEALTHY|CONNECTED|UP|OK)\\b|成功|运行中|已完成)',
    // 7. Debug / Trace keywords
    '(?<debug>\\b(?:DEBUG|TRACE)\\b)',
    // 8. Shell prompt brackets like [root@testhost ~]#
    '(?<prompt>\\[[A-Za-z0-9._-]+@[A-Za-z0-9._-]+[^\\]]*\\][#$])',
    // 9. Process[PID] (e.g. nohup[12001], sshd[902])
    '(?<proc>\\b[a-zA-Z][a-zA-Z0-9._-]{1,24}\\[\\d+\\])',
    // Match bracketed IPv6 endpoints before the thread/logger bracket rule.
    '(?<ip>(?:\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?|\\[[a-fA-F0-9:]*:[a-fA-F0-9:]+\\]:\\d{1,5})\\b)',
    // 10. Thread / logger brackets like [quartzScheduler_Worker-5]
    '(?<bracket>\\[[A-Za-z0-9._:/-]{2,64}\\])',
    // 11. MyBatis typed parameter values (e.g. Demo_Threshold(String), 123(Integer))
    '(?<param>\\b[A-Za-z0-9_./-]+\\((?:String|Integer|Long|Boolean|Timestamp|Date|BigDecimal|Double|Float|Short|Byte)\\))',
    // 12. Backtick SQL identifiers (`key`, `value`, `order`, `type`)
    '(?<ident>`[A-Za-z0-9_.$ -]{1,48}`)',
    // 13. SQL keywords
    '(?<sql>\\b(?:SELECT|FROM|WHERE|AND|OR|INSERT|INTO|UPDATE|DELETE|SET|VALUES|LEFT JOIN|RIGHT JOIN|INNER JOIN|JOIN|ORDER BY|GROUP BY|LIMIT|OFFSET|HAVING|AS|IS NULL|IS NOT NULL|DISTINCT|IN|LIKE|BETWEEN)\\b)',
    // 14. Java/dotted class.method path (e.g. org.example.dao.ConfigDao.selectOne)
    '(?<cls>\\b(?:[a-zA-Z_][\\w]*\\.){2,}[A-Za-z_][\\w]*)',
    // 15. Standalone numbers / ratios / counts (e.g. Total: 1, 95%, 200ms)
    '(?<num>\\b\\d+(?:\\.\\d+)?(?:%|ms|s|KiB|MiB|GiB|MB|GB)?\\b)',
  ].join('|'),
  'g',
)

const RST = '\x1b[39;22m' // reset foreground & bold only, preserving background

function colorizePlainSegment(segment: string): string {
  // Never alter short interactive typing echo (single keystrokes, backspace redraws)
  if (segment.length < 4) return segment
  return segment.replace(TOKEN_REGEX, (match, ...args) => {
    const groups = args[args.length - 1] as Record<string, string | undefined>
    if (groups.ts) return `\x1b[90m${match}${RST}`
    if (groups.url) return `\x1b[94m${match}${RST}`
    if (groups.mybatis) return `\x1b[96m${match}${RST}`
    if (groups.err) return `\x1b[1;31m${match}${RST}`
    if (groups.warn) return `\x1b[1;33m${match}${RST}`
    if (groups.ok) return `\x1b[32m${match}${RST}`
    if (groups.debug) return `\x1b[36m${match}${RST}`
    if (groups.prompt) return `\x1b[32m${match}${RST}`
    if (groups.proc) return `\x1b[35m${match}${RST}`
    if (groups.bracket) return `\x1b[35m${match}${RST}`
    if (groups.param) return `\x1b[92m${match}${RST}`
    if (groups.ident) return `\x1b[92m${match}${RST}`
    if (groups.sql) return `\x1b[34m${match}${RST}`
    if (groups.ip) return `\x1b[94m${match}${RST}`
    if (groups.cls) return `\x1b[33m${match}${RST}`
    if (groups.num) {
      // Check the prefix without regex lookbehind, unsupported in early iOS 16 WebViews.
      const offset = args[args.length - 3] as number
      if (offset && /[:=\s]/.test(segment[offset - 1])) return `\x1b[93m${match}${RST}`
    }
    return match
  })
}

// Matches complete CSI, OSC, or 2-byte ESC sequences
const ANSI_SEQ = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

export class TerminalHighlighter {
  private enabled: boolean
  private inAltScreen = false
  private serverColorActive = false
  private escCarry = ''

  constructor(enabled = true) {
    this.enabled = enabled
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
  }

  reset() {
    this.inAltScreen = false
    this.serverColorActive = false
    this.escCarry = ''
  }

  private trackEscape(seq: string) {
    // Alternate screen enter/exit (vim, top, htop, less, tmux)
    if (/^\x1b\[\?(?:1049|1047|47)h$/.test(seq)) {
      this.inAltScreen = true
      return
    }
    if (/^\x1b\[\?(?:1049|1047|47)l$/.test(seq)) {
      this.inAltScreen = false
      return
    }
    // SGR color tracking so we never override server-supplied ANSI colors
    const sgr = seq.match(/^\x1b\[([0-9;]*)m$/)
    if (!sgr) return
    if (sgr[1] === '') {
      this.serverColorActive = false
      return
    }
    const codes = sgr[1].split(';').map(Number)
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]
      if (c === 0 || c === 39) {
        this.serverColorActive = false
      } else if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97)) {
        this.serverColorActive = true
      } else if (c === 38) {
        this.serverColorActive = true
        break
      }
    }
  }

  process(chunk: string): string {
    if (!chunk) return ''
    let input = this.escCarry + chunk
    this.escCarry = ''

    // Preserve an incomplete trailing ESC sequence across chunk boundaries
    const lastEsc = input.lastIndexOf('\x1b')
    if (lastEsc >= 0 && input.length - lastEsc < 32) {
      const tail = input.slice(lastEsc)
      ANSI_SEQ.lastIndex = 0
      const m = ANSI_SEQ.exec(tail)
      // Text following a complete escape (often the final prompt) must render immediately.
      if (!m || m.index !== 0) {
        this.escCarry = tail
        input = input.slice(0, lastEsc)
      }
    }

    if (!input) return ''

    let out = ''
    let cursor = 0
    ANSI_SEQ.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = ANSI_SEQ.exec(input)) !== null) {
      if (match.index > cursor) {
        const plain = input.slice(cursor, match.index)
        out += this.enabled && !this.inAltScreen && !this.serverColorActive ? colorizePlainSegment(plain) : plain
      }
      const seq = match[0]
      this.trackEscape(seq)
      out += seq
      cursor = match.index + seq.length
    }
    if (cursor < input.length) {
      const plain = input.slice(cursor)
      out += this.enabled && !this.inAltScreen && !this.serverColorActive ? colorizePlainSegment(plain) : plain
    }
    return out
  }
}
