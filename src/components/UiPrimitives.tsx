import React, { useId, useState } from 'react'
import { Check, CircleAlert, CircleCheck, Copy, Info, TriangleAlert, X } from 'lucide-react'

export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'gray'

export function Tag({ tone = 'green', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`tag ${tone}`}>{children}</span>
}

export function Dot({ tone = 'green' }: { tone?: Tone }) {
  return <i className={`dot ${tone}`} aria-hidden="true" />
}

export function Notice({ tone = 'blue', children }: { tone?: 'blue' | 'amber' | 'red' | 'green'; children: React.ReactNode }) {
  const Icon = tone === 'red' ? CircleAlert : tone === 'amber' ? TriangleAlert : tone === 'green' ? CircleCheck : Info
  return (
    <div className={`notice ${tone}`} role={tone === 'red' ? 'alert' : 'status'}>
      <Icon size={17} style={{ flexShrink: 0, marginTop: 2 }} />
      <div className="notice-text">{children}</div>
    </div>
  )
}

export function ProgressBar({ value, tone = 'green' }: { value: number | null; tone?: Tone }) {
  const pct = value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value))
  return (
    <div className="progress-track">
      <div className={`progress-fill ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function StepBar({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div className="steps-bar">
      {steps.map((label, idx) => {
        const cls = idx < current ? 'done' : idx === current ? 'current' : ''
        return (
          <div className={`step-item ${cls}`} key={label}>
            <span className="step-num">{idx < current ? <Check size={13} /> : idx + 1}</span>
            <span>{label}</span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * SVG area/line sparkline chart matching design-src/ui.cjs.
 * Null values break the line so missing metrics are NEVER drawn as zero (F05 invariant).
 */
export function SparkChart({
  values,
  tone = 'green',
  height = 56,
  maxHint,
}: {
  values: Array<number | null>
  tone?: Tone
  height?: number
  maxHint?: number
}) {
  const gid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v))
  if (!valid.length) {
    return (
      <div
        style={{
          height,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 6,
          background: 'var(--input)',
          color: 'var(--muted)',
          fontSize: 12,
        }}
      >
        暂无有效采样数据
      </div>
    )
  }

  const max = Math.max(maxHint ?? 0, ...valid, 1)
  const min = Math.min(0, ...valid)
  const span = max - min || 1
  const count = Math.max(values.length, 2)

  // Split into contiguous valid segments so null gaps are never plotted as 0
  const segments: Array<Array<{ x: number; y: number }>> = []
  let current: Array<{ x: number; y: number }> = []
  values.forEach((v, idx) => {
    if (v === null || !Number.isFinite(v)) {
      if (current.length) {
        segments.push(current)
        current = []
      }
      return
    }
    const x = values.length === 1 ? 500 : (1000 * idx) / (count - 1)
    const y = height - 4 - ((v - min) / span) * (height - 10)
    current.push({ x, y })
  })
  if (current.length) segments.push(current)

  return (
    <svg
      className={tone}
      height={height}
      width="100%"
      viewBox={`0 0 1000 ${height}`}
      preserveAspectRatio="none"
      style={{ display: 'block' }}
    >
      <defs>
        <linearGradient id={`grad-${gid}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop stopColor="currentColor" stopOpacity="0.24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.2, 0.5, 0.85].map(ratio => (
        <path
          key={ratio}
          d={`M0 ${ratio * height} H1000`}
          stroke="currentColor"
          strokeOpacity="0.11"
          vectorEffect="non-scaling-stroke"
          strokeDasharray="4 4"
        />
      ))}
      {segments.map((seg, i) => {
        if (seg.length === 1) {
          return <circle key={i} cx={seg[0].x} cy={seg[0].y} r="4" fill="currentColor" />
        }
        const line = seg.map((p, j) => `${j ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
        const area = `${line} L${seg[seg.length - 1].x.toFixed(1)} ${height} L${seg[0].x.toFixed(1)} ${height} Z`
        return (
          <g key={i}>
            <path d={area} fill={`url(#grad-${gid})`} />
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )
      })}
    </svg>
  )
}

export function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore
    }
  }
  return (
    <button type="button" className="btn btn-sm" onClick={handleCopy}>
      {copied ? <Check size={14} className="green" /> : <Copy size={14} />}
      {copied ? '已复制' : label}
    </button>
  )
}

export function EmptyState({
  icon,
  title,
  description,
}: {
  icon?: React.ReactNode
  title: string
  description: string
}) {
  return (
    <div style={{ padding: '26px 14px', textAlign: 'center', color: 'var(--muted)' }}>
      {icon && <div style={{ marginBottom: 8, opacity: 0.7 }}>{icon}</div>}
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{title}</div>
      <div style={{ fontSize: 12.5, marginTop: 4 }}>{description}</div>
    </div>
  )
}

export function Modal({
  title,
  subtitle,
  wide = false,
  onClose,
  footer,
  children,
}: {
  title: string
  subtitle?: string
  wide?: boolean
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-panel" style={wide ? { maxWidth: 860, width: '92vw' } : undefined}>
        <div className="modal-header">
          <div>
            <div style={{ fontSize: 16, fontWeight: 620 }}>{title}</div>
            {subtitle && <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" aria-label="关闭弹窗" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  )
}
