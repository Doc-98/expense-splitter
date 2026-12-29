import { useId, useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '../lib/reducedMotion'

export const ROW_HEIGHT = 44 // .wheel-option's own height

// A list that turns under your finger: the one in the middle is the answer.
// A tap on another brings it there, and so do the arrow keys. A finger
// scrolls it by itself; a mouse can drag it too.
export default function Wheel({ label, options, value, onChange }) {
  const id = useId()
  const listRef = useRef(null)
  // Where a move started from here is heading: what passes under the middle
  // on the way isn't a choice.
  const aimRef = useRef(null)
  const draggedAtRef = useRef(0)
  const index = Math.max(0, options.findIndex((o) => o.value === value))

  const placedRef = useRef(false)
  useLayoutEffect(() => {
    const list = listRef.current
    const top = index * ROW_HEIGHT
    const smooth = placedRef.current && !prefersReducedMotion()
    placedRef.current = true
    // Turned there by hand: it's in place, or about to snap to it.
    if (Math.abs(list.scrollTop - top) < ROW_HEIGHT / 2) return
    aimRef.current = index
    if (list.scrollTo) list.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
    else list.scrollTop = top
  }, [index])

  function handleScroll() {
    const at = Math.round(listRef.current.scrollTop / ROW_HEIGHT)
    if (aimRef.current !== null) {
      if (aimRef.current === at) aimRef.current = null
      return
    }
    const reached = options[Math.max(0, Math.min(options.length - 1, at))]
    if (reached && reached.value !== value) onChange(reached.value)
  }

  function handleKeyDown(e) {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5, Home: -options.length, End: options.length }[e.key]
    if (!step) return
    e.preventDefault()
    const next = options[Math.max(0, Math.min(options.length - 1, index + step))]
    if (next.value !== value) onChange(next.value)
  }

  function handlePointerDown(e) {
    aimRef.current = null
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const list = listRef.current
    const from = e.clientY
    const start = list.scrollTop
    let moved = false
    function move(event) {
      if (!moved && Math.abs(event.clientY - from) < 5) return
      moved = true
      list.style.scrollSnapType = 'none'
      list.scrollTop = start + from - event.clientY
    }
    function up() {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (!moved) return
      draggedAtRef.current = Date.now()
      list.scrollTo({ top: Math.round(list.scrollTop / ROW_HEIGHT) * ROW_HEIGHT, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      setTimeout(() => (list.style.scrollSnapType = ''), 400)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return (
    <div className="wheel-window">
      <span className="wheel-band" aria-hidden="true" />
      <div
        ref={listRef}
        className="wheel"
        role="listbox"
        aria-label={label}
        aria-activedescendant={`${id}-${index}`}
        tabIndex={0}
        data-autofocus
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onWheel={() => (aimRef.current = null)}
      >
        {options.map((option, i) => (
          <div
            key={option.value ?? ''}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === index}
            className="wheel-option"
            // The end of a drag also clicks what's under the mouse.
            onClick={() => Date.now() - draggedAtRef.current > 80 && option.value !== value && onChange(option.value)}
          >
            <span>
              {option.color && <span className="category-dot" style={{ background: option.color }} />}
              {option.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
