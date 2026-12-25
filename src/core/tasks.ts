export interface ProcessInfo {
  pid: number
  name: string
  user: string
  state: string
  cpu: number | null
  memPct: number | null
  rssBytes: number | null
  elapsedSec: number | null
  // Platform-specific start identity used to detect PID reuse before sending SIGTERM.
  started: string
  protectedReason?: string
}

export interface ServiceInfo {
  name: string
  description: string
  protectedReason?: string
  pid?: number
  started?: string
}

export interface TaskSnapshot {
  processes: ProcessInfo[]
  // An unavailable service manager differs from a successful empty listing.
  services: ServiceInfo[] | null
  truncated?: boolean
}

export type ProcessSort = 'cpu' | 'rssBytes' | 'elapsedSec' | 'pid' | 'name'

export function queryProcesses(rows: ProcessInfo[], search: string, sort: ProcessSort, ascending: boolean) {
  const term = search.trim().toLowerCase()
  return rows.filter(row => !term || String(row.pid).includes(term)
    || row.name.toLowerCase().includes(term) || row.user.toLowerCase().includes(term))
    .sort((a, b) => {
      const x = a[sort]
      const y = b[sort]
      if (x === y) return a.pid - b.pid
      if (x === null) return 1
      if (y === null) return -1
      const order = typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)
      return ascending ? order : -order
    })
}
