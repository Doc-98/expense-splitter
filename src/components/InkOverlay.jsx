import { useEffect, useRef } from 'react'
import { blotPath, coveringRadius, curtainPath } from '../lib/inkShapes'

const COVER_MS = 640
const HOLD_MS = 420
const LEAVE_MS = 760
// The darker layer runs a little ahead of the main one, like a wet edge.
const EDGE_SEED = 1.4
const MAIN_SEED = 4.1

// One spill of ink, from the first drop to the last (see InkContext.js).
// Drawn straight onto two SVG paths, frame by frame, without re-rendering.
// The whole screen is a button while it's there: a tap skips to the end.
export default function InkOverlay({ ink, onLeaving, onGone }) {
  const edgeRef = useRef(null)
  const mainRef = useRef(null)
  const skipRef = useRef(null)
  const callbacksRef = useRef({ onLeaving, onGone })
  useEffect(() => {
    callbacksRef.current = { onLeaving, onGone }
  })
  // The page under the ink changes exactly once, however the ink ends.
  const coveredRef = useRef(false)

  useEffect(() => {
    const width = window.innerWidth
    const height = window.innerHeight
    const { x, y } = ink.from
    const reach = coveringRadius(x, y, width, height)
    const hold = ink.title ? HOLD_MS : 0
    // `stay`: the next screen is the ink's own colour, so it just takes over.
    const leaveFor = ink.stay ? 0 : LEAVE_MS
    let frame = 0
    let left = false
    const covered = () => {
      if (coveredRef.current) return
      coveredRef.current = true
      ink.onCovered?.()
    }
    const draw = (edge, main) => {
      edgeRef.current?.setAttribute('d', edge)
      mainRef.current?.setAttribute('d', main)
    }
    const leave = () => {
      if (left) return
      left = true
      callbacksRef.current.onLeaving()
    }
    const end = () => {
      cancelAnimationFrame(frame)
      clearTimeout(late)
      covered()
      leave()
      callbacksRef.current.onGone()
    }
    skipRef.current = end

    let start = null
    const step = (now) => {
      start ??= now
      const passed = now - start
      if (passed < COVER_MS) {
        const r = 14 + reach * (passed / COVER_MS) ** 1.7
        draw(blotPath(x, y, r * 1.07 + 6, EDGE_SEED), blotPath(x, y, r, MAIN_SEED))
      } else if (passed < COVER_MS + hold) {
        if (!coveredRef.current) {
          const full = `M0 0H${width}V${height}H0Z`
          draw(full, full)
          covered()
        }
      } else if (passed < COVER_MS + hold + leaveFor) {
        covered()
        leave()
        const p = (passed - COVER_MS - hold) / LEAVE_MS
        const eased = p * p * (3 - 2 * p)
        const edge = height + 80 - (height + 190) * eased
        const waviness = 14 + 70 * Math.sin(Math.PI * p)
        draw(curtainPath(width, edge + 26, waviness, EDGE_SEED), curtainPath(width, edge, waviness, MAIN_SEED))
      } else {
        end()
        return
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    // A tab sent to the background stops getting frames: finish without them
    // rather than leave the page underneath waiting.
    const late = setTimeout(end, COVER_MS + hold + leaveFor + 1500)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(late)
    }
  }, [ink])

  const words = [ink.title, ink.amount, ink.caption].filter(Boolean).join(', ')
  return (
    <button
      type="button"
      className={`ink ${ink.tone ? `is-${ink.tone}` : ''}`}
      aria-label={words ? `${words}. Tap to skip.` : 'Tap to skip'}
      onClick={() => skipRef.current?.()}
    >
      <svg className="ink-shapes" aria-hidden="true">
        <path ref={edgeRef} className="ink-edge" />
        <path ref={mainRef} className="ink-main" />
      </svg>
      {ink.title && (
        <span className="ink-words" aria-hidden="true">
          <span className="ink-title">{ink.title}</span>
          {ink.amount && <span className="ink-amount mono">{ink.amount}</span>}
          {ink.caption && <span className="ink-caption">{ink.caption}</span>}
        </span>
      )}
    </button>
  )
}
