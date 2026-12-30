import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { ArrowRightIcon, ChevronIcon } from './icons'

// The small parts every section of the settings pages is made of, so the two
// pages, and the three ways to lay them out, all read the same.

// A card of lines, a thin rule between them.
export function Card({ as: Tag = 'div', className = '', children, ...rest }) {
  return (
    <Tag className={`set-card ${className}`} {...rest}>
      {children}
    </Tag>
  )
}

export function Cap({ children, ...rest }) {
  return (
    <h2 className="set-cap" {...rest}>
      {children}
    </h2>
  )
}

export function Note({ children, className = '', ...rest }) {
  return (
    <p className={`set-note ${className}`} {...rest}>
      {children}
    </p>
  )
}

export function Failed({ children }) {
  return children ? (
    <p className="status-error" role="alert">
      {children}
    </p>
  ) : null
}

// What a line says: its name, and how it's set or what it does under it.
export function Words({ label, hint, strong = false }) {
  return (
    <span className="set-words">
      <span className={strong ? 'is-strong' : undefined}>{label}</span>
      {hint && <span className="set-sub">{hint}</span>}
    </span>
  )
}

// Opens and closes to its content's own height. Closed, nothing in it can be
// reached.
export function Fold({ open, id, className = '', children }) {
  return (
    <div className={`set-fold ${className}`} id={id} data-open={open || undefined} inert={!open}>
      <div>{children}</div>
    </div>
  )
}

export function Toggle({ label, hint, name = label, checked, disabled = false, onChange }) {
  const hintId = useId()
  return (
    <label className="set-line set-toggle">
      <Words label={label} hint={hint && <span id={hintId}>{hint}</span>} />
      <span className="switch">
        <input
          type="checkbox"
          aria-label={typeof name === 'string' ? name : undefined}
          aria-describedby={hint ? hintId : undefined}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="switch-slider" aria-hidden="true" />
      </span>
    </label>
  )
}

// Two to four choices side by side, the picked one under a tile that glides.
// `options` are [value, label].
export function Segments({ label, hideLabel = false, options, value, disabled = false, onChange, children }) {
  const at = Math.max(0, options.findIndex(([option]) => option === value))
  return (
    <div className="set-pad">
      {!hideLabel && <span className="set-pad-label">{label}</span>}
      <div className="set-seg" role="group" aria-label={label} style={{ '--count': options.length, '--at': at }}>
        <span className="set-seg-thumb" aria-hidden="true" />
        {options.map(([option, text]) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            disabled={disabled}
            onClick={() => onChange(option)}
          >
            {text}
          </button>
        ))}
      </div>
      {children}
    </div>
  )
}

const CLOSES_AFTER_MS = 260

// A line that says what's picked, and unfolds into everything there is.
export function Pick({ label, name = label, options, value, now, disabled = false, onChange }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const lineRef = useRef(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  function pick(option) {
    if (option !== value) onChange(option)
    clearTimeout(timer.current)
    // Long enough to see it light up.
    timer.current = setTimeout(() => {
      lineRef.current?.focus({ preventScroll: true })
      setOpen(false)
    }, prefersReducedMotion() ? 0 : CLOSES_AFTER_MS)
  }

  return (
    <div>
      <button
        ref={lineRef}
        type="button"
        className="set-line"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${name}: ${now ?? options.find(([option]) => option === value)?.[1] ?? ''}`}
        disabled={disabled}
        onClick={() => {
          clearTimeout(timer.current)
          setOpen((o) => !o)
        }}
      >
        <Words label={label} />
        <span className="set-now">{now ?? options.find(([option]) => option === value)?.[1]}</span>
        <Turn open={open} />
      </button>
      <Fold open={open} id={id}>
        <div className="set-chips" role="group" aria-label={name}>
          {options.map(([option, text]) => (
            <button
              key={option}
              type="button"
              className="set-chip"
              aria-pressed={option === value}
              disabled={disabled}
              onClick={() => pick(option)}
            >
              {text}
            </button>
          ))}
        </div>
      </Fold>
    </div>
  )
}

export function Turn({ open }) {
  return <ChevronIcon size={16} className={`set-turn ${open ? 'is-open' : ''}`} aria-hidden="true" />
}

// A line that opens what's under it.
export function Unfolds({ open, onToggle, label, disabled = false, line, children }) {
  const id = useId()
  return (
    <>
      <button
        type="button"
        className="set-line"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
      >
        {line}
        <Turn open={open} />
      </button>
      <Fold open={open} id={id}>
        <div className="set-under">{children}</div>
      </Fold>
    </>
  )
}

// A name to change: the arrow to save it is there once it's different.
export function NameField({ label, saveLabel, saved, placeholder = label, maxLength = 80, disabled = false, onSave }) {
  const [draft, setDraft] = useState(saved)
  const [shownSaved, setShownSaved] = useState(saved)
  // The name changed from elsewhere, or arrived.
  if (saved !== shownSaved) {
    setShownSaved(saved)
    if (draft === shownSaved) setDraft(saved)
  }
  const name = draft.trim()
  const canSave = !disabled && name !== '' && name !== saved
  return (
    <form
      className="set-field"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSave) onSave(name)
      }}
    >
      <label>
        <span className="set-sub">{label}</span>
        <input
          value={draft}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      <button type="submit" className="set-field-save" aria-label={saveLabel} disabled={!canSave}>
        <ArrowRightIcon size={18} />
      </button>
    </form>
  )
}

export function PlaceIcon({ Icon, tone = '', ...rest }) {
  return (
    <span className={`set-icon ${tone ? `is-${tone}` : ''}`} aria-hidden="true">
      <Icon size={22} {...rest} />
    </span>
  )
}

// A line that leads somewhere else: a link with `to`, a button with `onClick`.
export function Leads({ Icon, tone, label, hint, to, disabled = false, ...rest }) {
  const inside = (
    <>
      {Icon && <PlaceIcon Icon={Icon} tone={tone} />}
      <Words label={label} hint={hint} />
      <ChevronIcon size={16} className="set-go" aria-hidden="true" />
    </>
  )
  if (to && !disabled)
    return (
      <Link to={to} className="set-line" {...rest}>
        {inside}
      </Link>
    )
  return (
    <button type="button" className="set-line" disabled={disabled} {...rest}>
      {inside}
    </button>
  )
}

const HOLD_MS = 1200

// For what can't be undone: only a press held until it's full does it. A
// keyboard or a screen reader can't hold, so theirs asks first (`onAsk`).
export function Hold({ children, busy, disabled = false, onHeld, onAsk }) {
  const [holding, setHolding] = useState(false)
  const [tooShort, setTooShort] = useState(false)
  const timer = useRef(null)
  const fromReader = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])

  function start(e) {
    // A phone's screen reader taps with a pointer that has no size.
    fromReader.current = e.width === 0 && e.height === 0
    if (e.button !== 0 || disabled || busy || fromReader.current) return
    setHolding(true)
    setTooShort(false)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      setHolding(false)
      onHeld()
    }, HOLD_MS)
  }
  function stop() {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
    setTooShort(true)
  }

  return (
    <>
      <button
        type="button"
        className={`set-hold ${holding ? 'is-held' : ''}`}
        disabled={disabled || Boolean(busy)}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        // No pointer behind it: Enter, Space, or a screen reader.
        onClick={(e) => (e.detail === 0 || fromReader.current) && onAsk()}
      >
        <span className="set-hold-fill" aria-hidden="true" />
        <span>{typeof busy === 'string' ? busy : children}</span>
      </button>
      <span className="set-hold-hint" role="status">
        {tooShort && !busy ? 'Keep it pressed until it fills up.' : ''}
      </span>
    </>
  )
}
