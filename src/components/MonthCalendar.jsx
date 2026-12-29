import { useState } from 'react'
import { MONTHS, monthGrid, toDay, today } from '../lib/dayWords'
import { ChevronIcon } from './icons'

const HEADS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

// One month at a time, for a date the wheel is too far from.
export default function MonthCalendar({ value, onPick }) {
  const [shown, setShown] = useState(() => {
    const day = toDay(value)
    return { year: day.getFullYear(), month: day.getMonth() }
  })
  const now = today()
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
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => turn(1)}>
          <ChevronIcon size={18} />
        </button>
      </div>
      <div className="calendar-grid">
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
