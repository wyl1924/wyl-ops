/**
 * R32: Batched terminal output buffer.
 * Coalesces bursts of incoming terminal chunks per flush window while
 * preserving exact byte/character ordering with zero drops.
 */
export class OutputBatcher {
  private queue: string[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private totalIn = 0
  private totalOut = 0
  private batches = 0
  private readonly flushFn: (chunk: string) => void
  private readonly intervalMs: number

  constructor(flushFn: (chunk: string) => void, intervalMs = 16) {
    this.flushFn = flushFn
    this.intervalMs = Math.max(0, intervalMs)
  }

  push(data: string): void {
    if (this.disposed || !data) return
    this.totalIn += data.length
    this.queue.push(data)
    if (this.intervalMs === 0) {
      this.flushNow()
      return
    }
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.flushNow()
      }, this.intervalMs)
    }
  }

  flushNow(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.queue.length || this.disposed) return
    const merged = this.queue.length === 1 ? this.queue[0] : this.queue.join('')
    this.queue = []
    this.totalOut += merged.length
    this.batches++
    this.flushFn(merged)
  }

  stats() {
    return {
      totalIn: this.totalIn,
      totalOut: this.totalOut,
      pending: this.queue.reduce((n, s) => n + s.length, 0),
      dropped: this.totalIn - this.totalOut - this.queue.reduce((n, s) => n + s.length, 0),
      batches: this.batches,
    }
  }

  dispose(): void {
    this.flushNow()
    this.disposed = true
  }
}
