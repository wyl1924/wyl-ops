/**
 * Lightweight, zero-dependency syntax tokenizer, line diff engine, and transfer retry classifier
 * for R13 (Remote File Editor) and R11 (Transient Network Error Auto-Retry).
 */

export type SyntaxTokenKind = 'comment' | 'key' | 'keyword' | 'string' | 'number' | 'section' | 'plain'

export interface SyntaxToken {
  kind: SyntaxTokenKind
  text: string
}

export function detectLanguage(fileName: string): 'yaml' | 'json' | 'shell' | 'ini' | 'code' | 'plain' {
  const ext = (fileName.split('.').pop() || '').toLowerCase()
  if (['yml', 'yaml'].includes(ext)) return 'yaml'
  if (['json', 'jsonc'].includes(ext)) return 'json'
  if (['sh', 'bash', 'zsh', 'env'].includes(ext)) return 'shell'
  if (['ini', 'conf', 'cfg', 'properties', 'service', 'socket', 'timer', 'target', 'toml'].includes(ext)) return 'ini'
  if (['js', 'mjs', 'cjs', 'ts', 'tsx', 'java', 'py', 'go', 'rs', 'sql', 'xml', 'html', 'css'].includes(ext)) return 'code'
  return 'plain'
}

const CODE_REGEX = /(?<comment>\/\/.*$|#.*$|--\s.*$)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(?<keyword>\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|import|export|from|class|public|private|protected|static|final|void|try|catch|finally|async|await|def|elif|pass|true|false|null|None|SELECT|FROM|WHERE|AND|OR|INSERT|UPDATE|DELETE|JOIN|ORDER|GROUP|LIMIT|echo|export|fi|then|do|done|esac|local|exit|sudo|systemctl)\b)|(?<number>\b\d+(?:\.\d+)?\b)/g

export function tokenizeCodeLine(line: string, lang: ReturnType<typeof detectLanguage>): SyntaxToken[] {
  if (!line || lang === 'plain') return [{ kind: 'plain', text: line }]

  // Full-line comments
  if (/^\s*(#|;|\/\/)/.test(line)) return [{ kind: 'comment', text: line }]

  // INI / systemd [Section]
  if (lang === 'ini' && /^\s*\[[^\]]+\]\s*$/.test(line)) {
    return [{ kind: 'section', text: line }]
  }

  // YAML / INI / Properties key: value or key=value
  if (lang === 'yaml' || lang === 'ini') {
    const m = lang === 'yaml'
      ? line.match(/^(\s*-?\s*)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/)
      : line.match(/^(\s*)([A-Za-z0-9_.-]+)(\s*=\s*)(.*)$/)
    if (m) {
      const tokens: SyntaxToken[] = []
      if (m[1]) tokens.push({ kind: 'plain', text: m[1] })
      tokens.push({ kind: 'key', text: m[2] })
      tokens.push({ kind: 'plain', text: m[3] })
      if (m[4]) tokens.push(...tokenizeCodeLine(m[4], 'code'))
      return tokens
    }
  }

  // JSON "key": value
  if (lang === 'json') {
    const m = line.match(/^(\s*)("(?:\\.|[^"\\])*")(\s*:\s*)(.*)$/)
    if (m) {
      const tokens: SyntaxToken[] = []
      if (m[1]) tokens.push({ kind: 'plain', text: m[1] })
      tokens.push({ kind: 'key', text: m[2] })
      tokens.push({ kind: 'plain', text: m[3] })
      if (m[4]) tokens.push(...tokenizeCodeLine(m[4], 'code'))
      return tokens
    }
  }

  const out: SyntaxToken[] = []
  let last = 0
  CODE_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CODE_REGEX.exec(line)) !== null) {
    if (match.index > last) out.push({ kind: 'plain', text: line.slice(last, match.index) })
    const g = match.groups || {}
    const kind: SyntaxTokenKind = g.comment
      ? 'comment'
      : g.string
        ? 'string'
        : g.keyword
          ? 'keyword'
          : g.number
            ? 'number'
            : 'plain'
    out.push({ kind, text: match[0] })
    last = match.index + match[0].length
  }
  if (last < line.length) out.push({ kind: 'plain', text: line.slice(last) })
  return out
}

export interface DiffLine {
  kind: 'equal' | 'removed' | 'added'
  remoteLineNo: number | null
  localLineNo: number | null
  text: string
}

/**
 * Computes a clean line-by-line diff (remote = baseline, local = user's unsaved edits)
 * using bounded LCS DP so large config files stay fast.
 */
export function computeLineDiff(remoteText: string, localText: string, maxLines = 600): DiffLine[] {
  const a = remoteText.replaceAll('\r', '').split('\n')
  const b = localText.replaceAll('\r', '').split('\n')

  if (a.length > maxLines || b.length > maxLines) {
    // Fast linear fallback for huge files
    const out: DiffLine[] = []
    const n = Math.max(a.length, b.length)
    for (let i = 0; i < n; i++) {
      if (i < a.length && i < b.length && a[i] === b[i]) {
        out.push({ kind: 'equal', remoteLineNo: i + 1, localLineNo: i + 1, text: a[i] })
      } else {
        if (i < a.length) out.push({ kind: 'removed', remoteLineNo: i + 1, localLineNo: null, text: a[i] })
        if (i < b.length) out.push({ kind: 'added', remoteLineNo: null, localLineNo: i + 1, text: b[i] })
      }
    }
    return out
  }

  const m = a.length
  const n = b.length
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const result: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ kind: 'equal', remoteLineNo: i + 1, localLineNo: j + 1, text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ kind: 'removed', remoteLineNo: i + 1, localLineNo: null, text: a[i] })
      i++
    } else {
      result.push({ kind: 'added', remoteLineNo: null, localLineNo: j + 1, text: b[j] })
      j++
    }
  }
  while (i < m) {
    result.push({ kind: 'removed', remoteLineNo: i + 1, localLineNo: null, text: a[i] })
    i++
  }
  while (j < n) {
    result.push({ kind: 'added', remoteLineNo: null, localLineNo: j + 1, text: b[j] })
    j++
  }
  return result
}

/**
 * R11: Identifies transient network errors safe for bounded automatic retry.
 * Explicitly returns false for auth, permission, conflict, and SHA-256 integrity failures.
 */
export function isTransientTransferError(message: string): boolean {
  if (!message) return false
  if (/权限|Permission denied|认证|密码|私钥|已存在|校验|SHA-256|mismatch|损坏|无效|不存在|ENOENT|EACCES/i.test(message)) {
    return false
  }
  return /ECONNRESET|ETIMEDOUT|EPIPE|broken pipe|connection reset|closed unexpectedly|超时|连接断开|网络中断|暂时性/i.test(message)
}
