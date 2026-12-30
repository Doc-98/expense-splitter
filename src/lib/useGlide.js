import { useEffect, useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from './reducedMotion'

// The highlight that glides under whichever choice in a row is on, and brings
// that one to the middle when the row scrolls. `chosen` finds it in the row.
export function useGlide(chosen) {
  const rowRef = useRef(null)
  const glideRef = useRef(null)
  const placed = useRef({ on: null, at: '' })

  const place = useRef(() => {
    const row = rowRef.current
    const on = row?.querySelector(chosen)
    if (!on) return
    const was = placed.current
    const at = [on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight].join()
    if (was.on === on && was.at === at) return
    const glides = Boolean(was.on) && was.on !== on
    placed.current = { on, at }
    const glide = glideRef.current
    glide.classList.toggle('is-still', !glides)
    glide.style.width = `${on.offsetWidth}px`
    glide.style.height = `${on.offsetHeight}px`
    glide.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`
    if (was.on === on) return
    row.scrollTo?.({
      left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2,
      behavior: glides && !prefersReducedMotion() ? 'smooth' : 'auto',
    })
  }).current

  // After every render: another choice, or one more in the row.
  useLayoutEffect(place)
  // The names change width once their font is there, or the window is resized.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(place)
    for (const button of rowRef.current.querySelectorAll('button')) watching.observe(button)
    watching.observe(rowRef.current)
    return () => watching.disconnect()
  }, [place])
  return { rowRef, glideRef }
}
