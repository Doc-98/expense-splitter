import { useEffect, useState } from 'react'

// How far one way before it counts, and how near an end is the end.
const TURN_PX = 24
const TOP_PX = 48
const BOTTOM_PX = 24
// Nobody's finger goes this far between two scroll events: the page was put
// back where it was.
const jumpPx = () => window.innerHeight / 2

// Whether buttons floating over the page are out of the way: they go while
// it's scrolled down, and come back on the way up and at either end.
export function useTuckAway() {
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    let last = null
    // Where it last changed direction.
    let turn = 0
    let away = false
    const put = (next, y) => {
      away = next
      turn = y
      setTucked(next)
    }
    function onScroll() {
      const most = document.documentElement.scrollHeight - window.innerHeight
      const y = Math.min(Math.max(0, window.scrollY), Math.max(0, most))
      const jumped = last === null || Math.abs(y - last) > jumpPx()
      last = y
      if (y < TOP_PX || most - y < BOTTOM_PX) return put(false, y)
      if (jumped) {
        turn = y
        return
      }
      turn = away ? Math.max(turn, y) : Math.min(turn, y)
      if (Math.abs(y - turn) > TURN_PX) put(!away, y)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return tucked
}
