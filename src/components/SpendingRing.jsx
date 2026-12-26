import RollingAmount from './RollingAmount'

const SIZE = 244
const RADIUS = 106
// In percent of the ring: the gap between two arcs, and the least a
// category gets, so that a tiny one can still be seen.
const GAP = 0.8
const LEAST = 0.6

// The figure a stats page is about, inside a ring of what it went on.
//
// `slices` are { key, name, color, amount }, in an order that stays the
// same from one period to the next (nothing spent included), so that each
// arc grows or shrinks in its place instead of trading places. Choosing one
// (`onSelect`, its key, or null to let go) puts it in the middle, as a part
// of the `whole` ("your share"). The arcs
// are only a shortcut: the rows of the Categories tab do the same with a
// name beside the colour, which is what a keyboard or a screen reader uses.
export default function SpendingRing({ label, whole: wholeName, total, slices, selected, onSelect, note, noteTone, format }) {
  const spent = slices.map((s) => ({ ...s, amount: Math.max(0, s.amount) }))
  // Less than the total when a group you left has no categories saved, more
  // when a refund took some off it.
  const whole = Math.max(total, spent.reduce((sum, s) => sum + s.amount, 0))
  const several = spent.filter((s) => s.amount > 0).length > 1
  const chosen = slices.find((s) => s.key === selected)
  const percentOf = (amount) => (whole > 0 ? (amount / whole) * 100 : 0)

  const amount = format(chosen ? chosen.amount : total)

  let from = 0
  const arcs = spent.map((slice) => {
    const size = percentOf(slice.amount)
    const gap = size > 0 && several ? GAP : 0
    const length = size > 0 ? Math.max(size - gap, LEAST) : 0
    const arc = { ...slice, dash: `${length} ${100 - length}`, offset: -(from + gap / 2) }
    from += size
    return arc
  })

  return (
    <div className="spending-ring">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle className="spending-ring-track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} />
        {arcs.map((arc) => (
          <circle
            key={arc.key}
            className={`spending-ring-arc ${arc.key === selected ? 'is-selected' : ''}`}
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            pathLength={100}
            style={{ stroke: arc.color, strokeDasharray: arc.dash, strokeDashoffset: arc.offset }}
            onClick={() => onSelect(arc.key === selected ? null : arc.key)}
          />
        ))}
      </svg>
      <div className="spending-ring-middle">
        <span className="spending-ring-label">{chosen ? chosen.name : label}</span>
        <RollingAmount className={`spending-ring-amount mono ${amount.length > 9 ? 'is-long' : ''}`} text={amount} fromZero />
        <span className={`spending-ring-note ${chosen ? 'muted' : noteTone}`}>
          {chosen ? `${Math.round(percentOf(Math.max(0, chosen.amount)))}% of ${wholeName}` : note}
        </span>
      </div>
    </div>
  )
}
