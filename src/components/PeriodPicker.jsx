import { useEffect, useRef, useState } from 'react'
import { isTypingTarget } from '../lib/isTypingTarget'
import { GRANULARITIES, granularityLabel } from '../lib/granularity'
import { getPeriodRange, periodOffset } from '../lib/timeRange'
import { useEscapeKey } from '../lib/useEscapeKey'
import { slideAway } from '../lib/slideAway'
import { ChevronIcon } from './icons'
import PeriodStepper from './PeriodStepper'
import TabRow from './TabRow'

// Which week, month or year a stats page is showing: its name between two
// arrows, and a sheet behind the name to go straight to any other one.
// Nothing before `firstDay` (a Date, the first day there's anything to
// show) or after today can be picked. Shared by Your stats and Group stats.
export default function PeriodPicker({ granularity, offset, onChange, firstDay }) {
  const [open, setOpen] = useState(false)
  const nameRef = useRef(null)
  const { label, yearLabel } = getPeriodRange(granularity, offset)
  // A week's label has no year in it: said when it isn't this one.
  const name = yearLabel && yearLabel !== String(new Date().getFullYear()) ? `${label}, ${yearLabel}` : label
  // The only bills there are may be dated ahead.
  const today = new Date()
  const first = firstDay && firstDay < today ? firstDay : today
  const canGoBack = offset > periodOffset(granularity, first)
  const canGoOn = granularity !== 'all' && offset < 0

  // ←/→ are the arrows' own keys.
  useEffect(() => {
    if (open) return
    function onKeyDown(e) {
      const step = { ArrowLeft: canGoBack && -1, ArrowRight: canGoOn && 1 }[e.key]
      if (!step || isTypingTarget(document.activeElement)) return
      e.preventDefault()
      onChange(granularity, offset + step)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, granularity, offset, canGoBack, canGoOn, onChange])

  // Back on the name once the sheet has gone: picking "All time" (or leaving
  // it) draws the name anew, so it can't be focused any sooner.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) nameRef.current?.focus()
    wasOpen.current = open
  }, [open])
  const close = () => setOpen(false)

  const pill = (
    <button
      type="button"
      className="period-name"
      ref={nameRef}
      aria-haspopup="dialog"
      aria-label={`${name}. Change period`}
      onClick={() => setOpen(true)}
    >
      {name}
      <ChevronIcon size={16} className="is-down" />
    </button>
  )

  return (
    <div className="period-picker">
      {granularity === 'all' ? (
        pill
      ) : (
        <PeriodStepper unit="period" canGoBack={canGoBack} canGoOn={canGoOn} onStep={(step) => onChange(granularity, offset + step)}>
          {pill}
        </PeriodStepper>
      )}
      {open && (
        <PeriodSheet
          granularity={granularity}
          offset={offset}
          firstDay={first}
          onPick={(nextGranularity, nextOffset) => {
            onChange(nextGranularity, nextOffset)
            close()
          }}
          onClose={close}
        />
      )}
    </div>
  )
}

const monthStart = (date, by = 0) => new Date(date.getFullYear(), date.getMonth() + by, 1)

// The choices under each kind of period: { offset, name }.
function monthsOf(year) {
  return Array.from({ length: 12 }, (_, month) => {
    const start = new Date(year, month, 1)
    return { offset: periodOffset('month', start), name: start.toLocaleDateString(undefined, { month: 'short' }) }
  })
}
function weeksOf(month) {
  // Every week that starts in the month.
  const weeks = []
  for (let offset = periodOffset('week', month); ; offset++) {
    const { start, label } = getPeriodRange('week', offset)
    if (start >= monthStart(month, 1)) return weeks
    if (start >= month) weeks.push({ offset, name: label })
  }
}
function yearsFrom(firstDay) {
  const first = periodOffset('year', firstDay)
  return Array.from({ length: 1 - first }, (_, i) => ({ offset: first + i, name: getPeriodRange('year', first + i).label }))
}

function PeriodSheet({ granularity, offset, firstDay, onPick, onClose }) {
  const [kind, setKind] = useState(granularity)
  // The month or year whose weeks or months are listed, kept to those that
  // have any: a week belongs to the month it starts in.
  const [chosen, setChosen] = useState(() => monthStart(getPeriodRange(granularity, offset).start ?? new Date()))
  const today = new Date()
  const monthOf = (date) =>
    monthStart(kind === 'week' ? getPeriodRange('week', periodOffset('week', date)).start : date)
  const firstMonth = monthOf(firstDay)
  const lastMonth = monthOf(today)
  const at = chosen > lastMonth ? lastMonth : chosen < firstMonth ? firstMonth : chosen
  const panelRef = useRef(null)
  useEscapeKey(onClose, true)
  useEffect(() => panelRef.current?.focus(), [])

  const byYear = kind === 'month'
  const choices = kind === 'week' ? weeksOf(at) : kind === 'month' ? monthsOf(at.getFullYear()) : kind === 'year' ? yearsFrom(firstDay) : []
  const earliest = periodOffset(kind, firstDay)

  const step = (by) => setChosen(monthStart(at, byYear ? by * 12 : by))

  return (
    <div className="sheet-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="period-sheet-title"
        tabIndex={-1}
        ref={panelRef}
        style={{ outline: 'none' }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="period-sheet-title">Show me</h2>
        <TabRow className="stats-tabs" role="group" aria-label="Kind of period">
          {GRANULARITIES.map((g) => (
            <button
              key={g}
              type="button"
              className={`tab ${kind === g ? 'active' : ''}`}
              aria-pressed={kind === g}
              onClick={() => (g === 'all' ? onPick('all', 0) : setKind(g))}
            >
              {granularityLabel(g)}
            </button>
          ))}
        </TabRow>
        {(kind === 'week' || kind === 'month') && (
          <PeriodStepper
            unit={byYear ? 'year' : 'month'}
            canGoBack={byYear ? at.getFullYear() > firstMonth.getFullYear() : at > firstMonth}
            canGoOn={byYear ? at.getFullYear() < lastMonth.getFullYear() : at < lastMonth}
            onStep={step}
          >
            <span className="period-step-name" aria-live="polite">
              {byYear ? at.getFullYear() : at.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </span>
          </PeriodStepper>
        )}
        {kind !== 'all' && (
          <div className={`period-choices is-${kind}`}>
            {choices.map((choice) => {
              const current = kind === granularity && choice.offset === offset
              return (
                <button
                  key={choice.offset}
                  type="button"
                  className={`period-choice ${current ? 'is-current' : ''}`}
                  aria-pressed={current}
                  disabled={choice.offset > 0 || choice.offset < earliest}
                  onClick={() => onPick(kind, choice.offset)}
                >
                  {choice.name}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
