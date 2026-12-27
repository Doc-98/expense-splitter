import { memo } from 'react'
import { amountOf, averageOf, niceTop, shortAmount } from '../lib/spendingViews'
import { SpendingAxis, SpendingScale } from './SpendingPlot'

const HEIGHT = 120

// A period cut into days, or a year and all time into months: one column
// each, its categories stacked in the list's order from the bottom up. Days
// still to come have a place and nothing in it. `point` is the column being
// read; the others step back.
export default memo(function SpendingColumns({ views, order, picked, point, format, margin }) {
  const { columns, byDay, granularity } = views
  const stacks = columns.map((column) => {
    const pieces = order
      .filter((c) => column.categories[c.key] > 0)
      .map((c) => ({ key: c.key, color: c.color, amount: picked.length === 0 || picked.includes(c.key) ? column.categories[c.key] : 0 }))
    // From a group left before categories were recorded: the ring's empty part.
    const known = Object.values(column.categories).reduce((sum, amount) => sum + amount, 0)
    if (column.total - known > 0.005) {
      pieces.push({ key: 'rest', rest: true, amount: picked.length === 0 ? column.total - known : 0 })
    }
    return pieces
  })
  const top = niceTop(
    Math.max(...columns.map((c) => amountOf(c, picked)), ...stacks.map((pieces) => pieces.reduce((sum, p) => sum + p.amount, 0)))
  )
  const average = averageOf(views, picked)
  const height = (amount) => (amount > 0 ? Math.max(2, (amount / top) * HEIGHT) : 0)

  return (
    <div className="spending-view spending-columns" aria-hidden="true">
      <div className="spending-chart" style={{ '--spending-margin': margin }}>
        <SpendingScale top={top} format={format} />
        <div className={`spending-plot is-${granularity}`}>
          {stacks.map((pieces, i) => {
            let below = false
            return (
              <div key={i} className={`spending-column ${point !== null && point !== i ? 'is-faded' : ''}`}>
                <div className="spending-stack">
                  {pieces.map((piece, j) => {
                    const gap = below && piece.amount > 0 ? 2 : 0
                    if (piece.amount > 0) below = true
                    return (
                      <span
                        key={j}
                        className={piece.rest ? 'is-rest' : ''}
                        style={{ height: Math.max(0, height(piece.amount) - gap), marginBottom: gap, background: piece.color }}
                      />
                    )
                  })}
                </div>
              </div>
            )
          })}
          {average !== null && <span className="spending-average" style={{ top: HEIGHT - (Math.max(0, average) / top) * HEIGHT }} />}
        </div>
        <SpendingAxis views={views} point={point} />
      </div>
      <p className="spending-key">
        {average !== null && !byDay && (
          <span>
            <i className="is-average" />
            {shortAmount(Math.abs(average) < 10 ? average : Math.round(average), format)} a month on average
            {columns.some((c) => c.going) ? ', without this month' : ''}
          </span>
        )}
      </p>
    </div>
  )
})
