// Render only Docker's default, fixed-column container list. Input, saved recordings,
// custom formats, control sequences and ordinary terminal whitespace stay untouched.
const header = /^CONTAINER ID {2,6}IMAGE {2,}COMMAND {2,}CREATED {2,}STATUS {2,}PORTS {2,}NAMES *$/
const headings = ['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES']

function tableLayout(line: string, cols: number) {
  const starts = headings.map(label => line.indexOf(label))
  const widths = starts.slice(1).map((start, i) => start - starts[i])
  // Keep the name beside its ID. Move less important fields under the row on small panes.
  const primary = [0, 1, 2, 3, 4]
  const details: number[] = []
  for (const index of [2, 3, 1, 4]) {
    if (primary.reduce((sum, i) => sum + widths[i], 0) + 16 <= cols) break
    primary.splice(primary.indexOf(index), 1)
    details.push(index)
  }
  const summary = (fields: string[]) => primary.map(i => fields[i].padEnd(widths[i])).join('') + fields[6]
  return {
    title: summary(headings),
    row(text: string) {
      if (!/^[a-f0-9]{12} {2,}/.test(text) || /[\x00-\x1f\x7f]/.test(text)) return
      // Reject misaligned rows instead of splitting a value in the middle.
      if (starts.slice(1).some(start => text.slice(start - 2, start) !== '  ')) return
      const fields = starts.map((start, i) => text.slice(start, starts[i + 1]).trimEnd())
      if (!fields[6] || !fields[1] || !fields[4]) return
      const lines = [summary(fields)]
      let extra = ''
      for (const i of details) {
        const part = '  ' + headings[i].padEnd(9) + fields[i].padEnd(widths[i] - 2)
        if (extra && extra.length + part.trimEnd().length > cols) {
          lines.push(extra.trimEnd())
          extra = ''
        }
        extra += part
      }
      if (extra) lines.push(extra.trimEnd())
      if (fields[5]) {
        const label = '  PORTS    '
        // Keep separators on the preceding mapping without lookbehind (iOS 16.0–16.3).
        const ports = fields[5].split(/, +/).map((port, i, list) => i < list.length - 1 ? port + ',' : port)
        const width = ports.reduce((max, port) => Math.max(max, port.length), 0) + 1
        const count = Math.max(1, Math.floor((cols - label.length + 1) / width))
        for (let j = 0; j < ports.length; j += count) {
          const prefix = j ? ' '.repeat(label.length) : label
          const group = ports.slice(j, j + count).map(port => port.padEnd(width)).join('').trimEnd()
          lines.push(prefix + group)
        }
      }
      return lines.join('\r\n')
    },
  }
}

export class DockerTableLayout {
  private table?: ReturnType<typeof tableLayout>
  private lineStart = true
  private remainder = ''
  private timer?: ReturnType<typeof setTimeout>
  private write: (text: string) => void

  constructor(write: (text: string) => void) {
    this.write = write
  }

  reset() {
    clearTimeout(this.timer)
    if (this.remainder) this.write(this.remainder)
    this.lineStart = false
    this.remainder = ''
    this.table = undefined
  }

  push(chunk: string, cols: number, enabled: boolean) {
    if (!chunk) return
    if (!enabled || /\x1b\[\?(?:1049|1047|47)[hl]/.test(chunk)) {
      this.reset()
      this.write(chunk)
      return
    }
    const startOfLine = this.lineStart
    this.lineStart = /[\r\n]$/.test(chunk)
    if (!this.table && !this.remainder && !chunk.includes('CONTAINER ID') && !chunk.slice(-12).includes('C')) {
      this.write(chunk)
      return
    }
    clearTimeout(this.timer)
    const lines = (this.remainder + chunk).split('\n')
    this.remainder = ''
    const tail = lines.pop()!
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\r$/, '')
      // A shell may turn off bracketed paste and return to column zero just before the header.
      const start = line.lastIndexOf('\r') + 1
      const candidate = line.slice(start)
      if ((i || start || startOfLine) && candidate.trimEnd().length > cols && header.test(candidate)) {
        this.table = tableLayout(candidate, cols)
        lines[i] = line.slice(0, start) + this.table.title + '\r'
      } else if (this.table) {
        const row = this.table.row(line)
        if (row) lines[i] = row + '\r'
        else this.table = undefined
      }
    }
    // Only hold a possible split header/row, never wait for a newline on an interactive prompt.
    const partialLine = tail.replace(/\r$/, '')
    const start = partialLine.lastIndexOf('\r') + 1
    const part = partialLine.slice(start)
    const partial = part && (startOfLine || lines.length || start) &&
      (part.startsWith('CONTAINER ID') || 'CONTAINER ID'.startsWith(part)
      || (this.table && /^[a-f0-9]{1,12}(?: |$)/.test(part)))
    if (partial && tail.length < 65536 && !part.includes('\x1b')) {
      this.remainder = tail
      this.lineStart = true
      this.timer = setTimeout(() => this.reset(), 50)
    } else if (tail) {
      this.table = undefined
    }
    lines.push(this.remainder ? '' : tail)
    const output = lines.join('\n')
    if (output) this.write(output)
  }
}
