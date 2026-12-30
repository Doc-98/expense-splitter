import { useEffect, useRef } from 'react'

// Runs `leave`, as it was last rendered, when the component goes away: for
// something typed and not saved yet. The phone's own back, or a swipe to
// another section, takes a field away without it ever losing the focus.
export function useOnLeave(leave) {
  const latest = useRef(leave)
  useEffect(() => {
    latest.current = leave
  })
  useEffect(() => () => latest.current(), [])
}
