import { memo } from 'react'
import { amountOf, niceTop, twinOf } from '../lib/spendingViews'
import { SpendingAxis, SpendingScale } from './SpendingPlot'

const HEIGHT = 120
const WIDTH = 1000
// Every line is drawn with as many points, so that one period's can bend
// into the next one's: enough for each day of a year.
const POINTS = 366

// The running total through the period, up to today, with the period before
// beside it in grey. `point` is the day being read, the latest otherwise.
export default memo(function SpendingLine({ views, picked, point, color, nowName, beforeName, format, margin }) {
  const { line, before, span } = views
  const at = point ?? line.length - 1
  const twin = twinOf(views, at)
  const top = niceTop(Math.max(...line.map((p) => amountOf(p, picked)), ...(before ?? []).map((p) => amountOf(p, picked))))
  const y = (amount) => HEIGHT - (Math.max(0, amount) / top) * HEIGHT

  // `upTo` is where it ends, in days along the plot. Each day's point is in
  // the middle of its day, over its name; the first half day climbs to it.
  function pathOf(points, upTo) {
    const steps = Array.from({ length: POINTS + 1 }, (_, i) => {
      const along = (i / POINTS) * upTo
      const day = along < 0.5 ? along * 2 : along + 0.5
      const low = Math.min(points.length - 1, Math.floor(day))
      const high = Math.min(points.length - 1, low + 1)
      const from = amountOf(points[low], picked)
      const amount = from + (amountOf(points[high], picked) - from) * (day - Math.floor(day))
      return `${((along / span) * WIDTH).toFixed(1)},${y(amount).toFixed(1)}`
    })
    return `M${steps.join('L')}`
  }
  const end = line.length - 1.5
  const now = pathOf(line, end)
  const area = `${now}L${((end / span) * WIDTH).toFixed(1)},${HEIGHT}L0,${HEIGHT}Z`
  // A shorter month before runs on level to the end of this one.
  const old = before && pathOf(before, span)
  // As an attribute, and as a style where the browser can animate that.
  const shape = (d) => ({ d, style: { d: `path("${d}")` } })
  const left = `${((at - 0.5) / span) * 100}%`

  return (
    <div className="spending-view spending-line" aria-hidden="true" style={{ '--spending-line': color }}>
      <div className="spending-chart" style={{ '--spending-margin': margin }}>
        <SpendingScale top={top} format={format} />
        <div className="spending-plot">
          <svg className="spending-runs" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
            <path className="spending-area spending-late" {...shape(area)} />
            {old && <path className="spending-run is-before" {...shape(old)} />}
            <path className="spending-run" {...shape(now)} />
          </svg>
          <div className="spending-marks spending-late">
            <span className="spending-marker" style={{ left }} />
            {twin && <span className="spending-dot is-before" style={{ left, top: y(amountOf(twin, picked)) }} />}
            <span className="spending-dot" style={{ left, top: y(amountOf(line[at], picked)) }} />
          </div>
        </div>
        <SpendingAxis views={views} stretch={views.days / span} />
      </div>
      <p className="spending-key">
        <span>
          <i />
          {nowName}
        </span>
        {before && (
          <span>
            <i className="is-before" />
            {beforeName.charAt(0).toUpperCase() + beforeName.slice(1)}
          </span>
        )}
      </p>
    </div>
  )
})
