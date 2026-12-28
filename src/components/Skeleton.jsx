import { useEffect, useLayoutEffect, useState } from 'react'
import { holdLaunch } from '../lib/launchGate'
import { isTravelling } from '../lib/pageGrowth'

// Loading placeholders: a pale outline of the content about to appear,
// instead of a bare "Loading…" line. Each is sized like the real thing
// (a skeleton row is exactly a .card-list-item's height) so nothing jumps
// when the data lands.
//
// The shapes only show after a short delay (LOADING_DELAY_MS): a load
// that finishes quickly shouldn't flash a placeholder, and revisits
// usually paint straight from a cache anyway. The label is there from the
// first frame, though, for screen readers (role="status") and tests.

const LOADING_DELAY_MS = 300

function useDelayedVisible(delay = LOADING_DELAY_MS) {
  const [visible, setVisible] = useState(delay <= 0)
  useEffect(() => {
    if (delay <= 0) return
    const t = setTimeout(() => setVisible(true), delay)
    return () => clearTimeout(t)
  }, [delay])
  return visible
}

// One placeholder shape. Width/height come in through style so each use
// can mimic the text it stands in for.
export function Skeleton({ className = '', style }) {
  return <span className={`skeleton ${className}`} style={style} />
}

// The wrapper every loading state uses: announces `label`, then after the
// delay shows `children` (the shapes, hidden from assistive tech).
export function LoadingState({ label, children, delay = LOADING_DELAY_MS, className = '' }) {
  const visible = useDelayedVisible(delay)
  // While the app is opening, the launch animation waits for this.
  useLayoutEffect(holdLaunch, [])
  return (
    <div className={`loading-state ${className}`} role="status" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      {visible && <div aria-hidden="true">{children}</div>}
    </div>
  )
}

// Title/note widths cycle through these so a list of placeholders doesn't
// look like one shape stamped out N times.
const TITLE_WIDTHS = ['58%', '42%', '66%', '36%', '52%']
const NOTE_WIDTHS = ['36%', '28%', '40%', '24%', '32%']

// Placeholder .card-list-item rows: a title, and optionally a note under
// it and an amount on the right (bill rows).
export function SkeletonRows({ count = 3, withNote = false, withAmount = false }) {
  return (
    <div className="skeleton-rows">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-row">
          <div className="skeleton-row-main">
            <Skeleton className="skeleton-title" style={{ width: TITLE_WIDTHS[i % TITLE_WIDTHS.length] }} />
            {withNote && <Skeleton className="skeleton-line" style={{ width: NOTE_WIDTHS[i % NOTE_WIDTHS.length] }} />}
          </div>
          {withAmount && <Skeleton className="skeleton-amount" />}
        </div>
      ))}
    </div>
  )
}

// A few plain text lines, for sections that load a short list or a form.
export function SkeletonLines({ count = 3 }) {
  return (
    <div className="skeleton-lines">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="skeleton-line" style={{ width: ['72%', '58%', '64%', '46%'][i % 4] }} />
      ))}
    </div>
  )
}

// A whole page still downloading its code (App.jsx's Suspense fallback):
// a title and a list.
export function PageSkeleton({ label = 'Loading…' }) {
  return (
    <div className="page">
      <LoadingState label={label}>
        <Skeleton className="skeleton-page-title" />
        <SkeletonRows count={4} withNote />
      </LoadingState>
    </div>
  )
}

// Stats pages: the period, the ring, the two figures and a few rows.
export function StatsSkeleton({ label = 'Loading stats…' }) {
  return (
    // At once when the page is opening: its ring is on its way (pageGrowth.js).
    <LoadingState label={label} delay={isTravelling() ? 0 : undefined}>
      <div className="stats-page">
        <div className="period-picker">
          <Skeleton className="skeleton-period" />
        </div>
        <div className="stats-overview">
          <div className="spending-stage">
            <svg className="spending-ring" data-fly="stats.ring" viewBox="0 0 244 244">
              <circle className="spending-ring-track" cx="122" cy="122" r="106" />
            </svg>
            <div className="spending-ring-middle">
              <Skeleton className="skeleton-ring-amount" />
            </div>
          </div>
          <div className="stage-dots" style={{ height: 32 }} />
          <div className="stats-pair">
            {[0, 1].map((i) => (
              <div key={i}>
                <Skeleton className="skeleton-title" style={{ width: '55%', margin: '0 auto 8px' }} />
                <Skeleton className="skeleton-line" style={{ width: '40%', margin: '0 auto' }} />
              </div>
            ))}
          </div>
        </div>
        <div className="stats-detail">
          <Skeleton className="skeleton-tabs" />
          <div className="stats-card">
            {['45%', '60%', '35%', '50%'].map((width, i) => (
              <div key={i} className="stats-row">
                <Skeleton className="skeleton-line" style={{ width }} />
                <Skeleton className="skeleton-amount" style={{ marginLeft: 'auto' }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </LoadingState>
  )
}
