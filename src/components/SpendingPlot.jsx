import { axisNames, shortAmount } from '../lib/spendingViews'

// What the columns and the line have around them: three rules with their
// amounts in the margin, and the days or months along the bottom.
export function SpendingScale({ top, format }) {
  return [1, 0.5, 0].map((part) => (
    <span key={part} className="spending-rule" style={{ top: `${(1 - part) * 120}px` }}>
      {part > 0 && shortAmount(top * part, format)}
    </span>
  ))
}

// `stretch` is how much of the width the period takes (the line leaves room
// for a longer month before it).
export function SpendingAxis({ views, point = null, stretch = 1 }) {
  return (
    <div className={`spending-axis is-${views.granularity}`}>
      {axisNames(views).map(({ index, at, name }) => (
        <span key={index} className={index === point ? 'is-read' : ''} style={{ left: `${at * stretch * 100}%` }}>
          {name}
        </span>
      ))}
    </div>
  )
}
