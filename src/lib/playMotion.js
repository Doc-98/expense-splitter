import { useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from './reducedMotion'

// Plays keyframes on an element, unless the device asks for less motion.
export function playMotion(element, frames, options) {
  if (!element?.animate || prefersReducedMotion()) return
  element.animate(frames, options)
}

// Runs `onSwap` when the two people of a payment have just changed places,
// and `onFill` with the side ('from' or 'to') that somebody new has taken,
// before either is painted.
export function useSidesMotion({ from, to }, { onSwap, onFill }) {
  const before = useRef({ from, to })
  const play = useRef({ onSwap, onFill })
  useLayoutEffect(() => {
    play.current = { onSwap, onFill }
  })
  useLayoutEffect(() => {
    const was = before.current
    before.current = { from, to }
    if (was.from === from && was.to === to) return
    if (was.from === to && was.to === from) play.current.onSwap?.()
    else {
      if (from && was.from !== from) play.current.onFill?.('from')
      if (to && was.to !== to) play.current.onFill?.('to')
    }
  }, [from, to])
}

const at = (x, y, scale = 1) => `translate(${x}px, ${y}px) scale(${scale})`

// From `x`, `y` away to its own place, on a curve that goes `lift` above (or
// below) the straight line.
export const arcFrames = (x, y, lift, scale = 1) => [
  { transform: at(x, y) },
  { transform: at(x / 2, y / 2 + lift, scale) },
  { transform: 'none' },
]
