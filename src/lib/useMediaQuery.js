import { useEffect, useState } from 'react'

// Wide enough for the bill list and a bill side by side: a laptop, or a
// tablet held sideways. Kept in step with the @media blocks for
// .group-split in src/styles/layout.css and .fab-group in
// src/styles/components/buttons.css.
export const SPLIT_MEDIA_QUERY = '(min-width: 1024px)'

// Worked with a mouse or trackpad: a receipt there is a file to drop or
// choose, not something to photograph.
export const COMPUTER_QUERY = '(hover: hover) and (pointer: fine)'

// Whether a CSS media query matches right now, kept current as the window
// is resized or a tablet rotates. False where matchMedia doesn't exist
// (tests, very old browsers), so callers fall back to the phone layout.
export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return
    const update = () => setMatches(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [query])
  return matches
}
