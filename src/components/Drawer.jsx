import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useEscapeKey } from '../lib/useEscapeKey'

const LEAVE_MS = 220
const CAN_FOCUS = 'button:not(:disabled), input:not(:disabled), textarea, select, a[href], [tabindex="0"]'

// A panel that comes up from the bottom to choose or fill in one thing, and
// goes back down when it's done. `children` (and `aside`, beside the title,
// if it's a function) gets `close`, to call once
// something is chosen; `done` closes it from outside. Focus goes to the panel,
// or to what has `data-autofocus` in it, stays inside, and goes back to what
// opened it, or to `returnTo()` when that's gone. `locked`: what was asked for is
// under way, so nothing closes it.
export default function Drawer({ title, aside, className = '', done = false, locked = false, returnTo, onClose, children }) {
  const titleId = useId()
  const panelRef = useRef(null)
  const [leaving, setLeaving] = useState(false)
  const onCloseRef = useRef(onClose)
  const returnToRef = useRef(returnTo)
  const lockedRef = useRef(locked)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
    returnToRef.current = returnTo
    lockedRef.current = locked
  })
  const close = useCallback(() => {
    if (!lockedRef.current) setLeaving(true)
  }, [])
  useEffect(() => {
    if (!leaving && !done) return
    // Never at once: what was just chosen has to reach `onClose` first.
    const timer = setTimeout(() => onCloseRef.current(), prefersReducedMotion() ? 0 : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [leaving, done])
  // What's asked on top of it (a confirm sheet) goes first.
  const escape = useCallback(() => {
    if (!panelRef.current?.querySelector('[role="dialog"]')) close()
  }, [close])
  useEscapeKey(escape, true)
  const openerRef = useRef(null)
  const giveBack = useRef((panel) => {
    // Somebody quick is in a field already: what they type has to stay there.
    const now = document.activeElement
    if (now && now !== document.body && !panel.contains(now)) return
    const opener = openerRef.current
    ;(opener?.isConnected ? opener : returnToRef.current?.())?.focus?.({ preventScroll: true })
  }).current
  // As it goes, and once more after: what opened it may be going too, and
  // what takes its place isn't there before.
  useLayoutEffect(() => {
    const panel = panelRef.current
    return () => giveBack(panel)
  }, [giveBack])
  useEffect(() => {
    const panel = panelRef.current
    openerRef.current = document.activeElement
    ;(panel.querySelector('[data-autofocus]') || panel).focus({ preventScroll: true })
    return () => giveBack(panel)
  }, [giveBack])
  function keepFocus(e) {
    if (e.key !== 'Tab' || e.target.closest('[role="dialog"]') !== panelRef.current) return
    const stops = [...panelRef.current.querySelectorAll(CAN_FOCUS)]
    const [from, to] = e.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]]
    if (document.activeElement !== from && !(e.shiftKey && document.activeElement === panelRef.current)) return
    e.preventDefault()
    to?.focus()
  }
  const going = leaving || done

  return (
    <div
      className={`sheet-backdrop drawer-backdrop ${going ? 'is-leaving' : ''}`}
      data-own-keys
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      {/* On its way out it takes no second tap. */}
      <div
        className={`sheet-panel drawer ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
        inert={going}
        onKeyDown={keepFocus}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="drawer-head">
          <h2 id={titleId}>{title}</h2>
          {typeof aside === 'function' ? aside(close) : aside}
        </div>
        {children(close)}
      </div>
    </div>
  )
}
