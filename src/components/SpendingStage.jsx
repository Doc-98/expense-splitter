import { useRef } from 'react'
import { useStageTurn } from '../lib/useStageTurn'
import { COLUMNS, LINE, RING } from '../lib/useSpendingStage'
import { amountOf, niceTop, shortAmount, sliceAt } from '../lib/spendingViews'
import RollingAmount from './RollingAmount'
import SpendingColumns from './SpendingColumns'
import SpendingLine from './SpendingLine'
import SpendingRing, { RING_SIZE } from './SpendingRing'

const VIEWS = [
  { view: RING, name: 'Ring' },
  { view: COLUMNS, name: 'Columns' },
  { view: LINE, name: 'Running total' },
]

// The figure a stats page is about, and what it's made of, in three
// pictures: a ring by category, columns by day or month, and a running
// total. Swiping turns from one to the next, the dots under it do the same,
// and touching a picture picks a category or reads a day.
//
// `stage` comes from useSpendingStage(). The pictures are hidden from
// screen readers: the figure in the middle, the dots and the Categories
// rows say the same in words, and the arrow keys move through the days.
export default function SpendingStage({ stage, format, onStart }) {
  const { turns, onTurn, view, views, order, ringWhole, picked, point, last, onPick, onRead, clear, middle, label, nowName, before } = stage
  const stageRef = useRef(null)
  const { turnTo, handlers } = useStageTurn({ stageRef, turns, onTurn, onTap: touch, onStart })

  function touch(x, y) {
    if (view === RING) {
      const box = stageRef.current.getBoundingClientRect()
      onPick(sliceAt(x - box.left - box.width / 2, y - box.top - RING_SIZE / 2, order, ringWhole))
      return
    }
    const plot = stageRef.current.querySelector(`${view === COLUMNS ? '.spending-columns' : '.spending-line'} .spending-plot`)
    const box = plot.getBoundingClientRect()
    const along = Math.max(0, Math.min(0.9999, (x - box.left) / box.width))
    let index
    if (view === COLUMNS) {
      const spent = (i) => i >= 0 && i <= last && amountOf(views.columns[i], picked) !== 0
      index = Math.min(last, Math.floor(along * views.columns.length))
      // Thin columns: beside one counts as on it.
      if (!spent(index)) index = [index - 1, index + 1].find(spent) ?? index
    } else {
      index = Math.min(last, Math.floor(along * views.span) + 1)
    }
    onRead(index === point ? null : index)
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && clear) {
      e.preventDefault()
      clear.onClear()
    } else if (view !== RING && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      // The page's own arrows change the period.
      e.stopPropagation()
      const step = e.key === 'ArrowRight' ? 1 : -1
      onRead(point === null ? last : Math.max(view === LINE ? 1 : 0, Math.min(last, point + step)))
    }
  }

  const amount = format(middle.amount)
  // Room for the longest amount on either scale.
  const longest = Math.max(
    ...[views.columns, views.line].map((points) => {
      const top = niceTop(Math.max(...points.map((p) => p.total)))
      return Math.max(shortAmount(top, format).length, shortAmount(top / 2, format).length)
    })
  )
  const margin = `max(36px, ${longest}ch + 4px)`
  const what = view === RING ? 'by category' : view === LINE ? 'running total' : views.byDay ? 'by day' : 'by month'

  return (
    <div className="spending-stage-block">
      <div
        className="spending-stage"
        ref={stageRef}
        role="group"
        tabIndex={0}
        aria-label={`${label}, ${what}`}
        data-view={VIEWS[view].name}
        onKeyDown={onKeyDown}
        {...handlers}
      >
        <div className="spending-window">
          <div>
            <SpendingRing slices={order} whole={ringWhole} picked={picked} />
            <SpendingColumns
              views={views}
              order={order}
              picked={picked}
              point={view === COLUMNS ? point : null}
              format={format}
              margin={margin}
            />
            <SpendingLine
              views={views}
              picked={picked}
              point={view === LINE ? point : null}
              color={picked.length === 1 ? order.find((c) => c.key === picked[0])?.color : undefined}
              nowName={nowName}
              beforeName={before}
              format={format}
              margin={margin}
            />
          </div>
        </div>
        <div className={`spending-ring-middle ${view === RING ? 'is-inside' : ''}`} aria-live="polite">
          <span className="spending-ring-label">{middle.name}</span>
          <RollingAmount className={`spending-ring-amount mono ${amount.length > 9 ? 'is-long' : ''}`} text={amount} fromZero />
          <span className={`spending-ring-note ${middle.tone}`}>{middle.note}</span>
        </div>
      </div>
      <div className="stage-dots" role="group" aria-label="Show spending as">
        {VIEWS.map(({ view: to, name }) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={view === to}
            onClick={() => {
              onStart?.()
              turnTo(to)
            }}
          >
            <span />
          </button>
        ))}
      </div>
    </div>
  )
}
