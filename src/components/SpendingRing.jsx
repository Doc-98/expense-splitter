import { memo } from 'react'
import { ringPart } from '../lib/spendingViews'

export const RING_SIZE = 244
const RADIUS = 106
// In percent of the ring: the gap between two arcs, and the least a
// category gets, so that a tiny one can still be seen.
const GAP = 0.8
const LEAST = 0.6

// What a figure went on, clockwise from the top in the list's own order.
// `slices` are { key, color, amount } for every category there is, spent on
// or not; `whole` is what a full ring stands for. The picked ones stand out
// and the rest fade. Only a picture: SpendingStage takes the touches, and
// the Categories rows do the same with a name beside each colour.
export default memo(function SpendingRing({ slices, whole, picked }) {
  const several = slices.filter((s) => s.amount > 0).length > 1
  let from = 0
  const arcs = slices.map((slice) => {
    const size = ringPart(slice.amount, whole)
    const gap = size > 0 && several ? GAP : 0
    const length = size > 0 ? Math.max(size - gap, LEAST) : 0
    const arc = { ...slice, dash: `${length} ${100 - length}`, offset: -(from + gap / 2) }
    from += size
    return arc
  })
  // Drawn in an order that never changes: an arc that's moved in the page
  // would jump to its new place instead of sliding there.
  arcs.sort((a, b) => (a.key < b.key ? -1 : 1))

  return (
    <svg className="spending-ring" data-fly="stats.ring" viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true">
      <circle className="spending-ring-track" cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RADIUS} />
      {arcs.map((arc) => (
        <circle
          key={arc.key}
          className={`spending-ring-arc ${picked.length === 0 ? '' : picked.includes(arc.key) ? 'is-selected' : 'is-faded'}`}
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RADIUS}
          pathLength={100}
          style={{ stroke: arc.color, strokeDasharray: arc.dash, strokeDashoffset: arc.offset }}
        />
      ))}
    </svg>
  )
})
