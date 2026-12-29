import { useEffect, useRef, useState } from 'react'
import { MONTHS, monthGrid, toDay, today } from '../lib/dayWords'
import { ChevronIcon } from './icons'

const HEADS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

// One month at a time, for a date the wheel is too far from. Up to today: a
// bill is something already paid.
export default function MonthCalendar({ value, onPick }) {
  const [shown, setShown] = useState(() => {
    const day = toDay(value)
    return { year: day.getFullYear(), month: day.getMonth() }
  })
  const now = today()
  const gridRef = useRef(null)
  useEffect(() => gridRef.current.querySelector('[aria-pressed="true"]').focus({ preventScroll: true }), [])
  const first = toDay(now)
  const isLast = shown.year * 12 + shown.month >= first.getFullYear() * 12 + first.getMonth()
  const turn = (by) =>
    setShown(({ year, month }) => {
      const first = new Date(year, month + by, 1)
      return { year: first.getFullYear(), month: first.getMonth() }
    })

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button type="button" className="icon-btn is-back" aria-label="Previous month" onClick={() => turn(-1)}>
          <ChevronIcon size={18} />
        </button>
        <p role="status">
          {MONTHS[shown.month]} {shown.year}
        </p>
        <button type="button" className="icon-btn" aria-label="Next month" disabled={isLast} onClick={() => turn(1)}>
          <ChevronIcon size={18} />
        </button>
      </div>
      <div className="calendar-grid" ref={gridRef}>
        {HEADS.map((head) => (
          <span key={head} className="calendar-weekday" aria-hidden="true">
            {head}
          </span>
        ))}
        {monthGrid(shown.year, shown.month).map((day, i) =>
          day === null ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              type="button"
              className={`calendar-day ${day === now ? 'is-today' : ''}`}
              aria-label={`${toDay(day).getDate()} ${MONTHS[shown.month]} ${shown.year}${day === now ? ', today' : ''}`}
              aria-pressed={day === value}
              // One dated ahead before stays as it is until it's changed.
              disabled={day > now && day !== value}
              onClick={() => onPick(day)}
            >
              <span>{toDay(day).getDate()}</span>
            </button>
          )
        )}
      </div>
    </div>
  )
}
