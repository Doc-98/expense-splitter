import { ChevronIcon } from './icons'

// ‹ something ›: an arrow either side of what they step through. `unit` is
// what they're called to a screen reader ("month", "period"). Turning off
// `canGoBack`/`canGoOn` disables the arrow at that end.
export default function PeriodStepper({ unit, canGoBack = true, canGoOn = true, onStep, children }) {
  return (
    <div className="period-stepper">
      <button type="button" className="period-arrow" disabled={!canGoBack} onClick={() => onStep(-1)} aria-label={`Previous ${unit}`}>
        <ChevronIcon size={20} className="is-back" />
      </button>
      {children}
      <button type="button" className="period-arrow" disabled={!canGoOn} onClick={() => onStep(1)} aria-label={`Next ${unit}`}>
        <ChevronIcon size={20} />
      </button>
    </div>
  )
}
