import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useEscapeKey } from '../lib/useEscapeKey'

const LEAVE_MS = 220

// A panel that comes up from the bottom to choose or fill in one thing, and
// goes back down when it's done. `children` gets `close`, to call once
// something is chosen; `done` closes it from outside. Focus goes to the panel, or to what has
// `data-autofocus` in it, and back to what opened it.
export default function Drawer({ title, aside, className = '', done = false, onClose, children }) {
  const titleId = useId()
  const panelRef = useRef(null)
  const [leaving, setLeaving] = useState(false)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  const close = useCallback(() => setLeaving(true), [])
  useEffect(() => {
    if (!leaving && !done) return
    // Never at once: what was just chosen has to reach `onClose` first.
    const timer = setTimeout(() => onCloseRef.current(), prefersReducedMotion() ? 0 : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [leaving, done])
  useEscapeKey(close, true)
  useEffect(() => {
    const opener = document.activeElement
    const panel = panelRef.current
    ;(panel.querySelector('[data-autofocus]') || panel).focus({ preventScroll: true })
    return () => opener?.focus?.({ preventScroll: true })
  }, [])

  return (
    <div
      className={`sheet-backdrop drawer-backdrop ${leaving || done ? 'is-leaving' : ''}`}
      data-own-keys
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className={`sheet-panel drawer ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={panelRef}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="drawer-head">
          <h2 id={titleId}>{title}</h2>
          {aside}
        </div>
        {children(close)}
      </div>
    </div>
  )
}
