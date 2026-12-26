import { useEffect, useState } from 'react'

// Whether a page is still playing its entrance: true from the start when
// `starts` says so, until `ms` after there is something to show (`ready`).
// Only once per visit, so rows that come later don't play it again. The
// second value ends it early (something on the page was tapped).
export function useOpening(starts, ms, ready = true) {
  const [opening, setOpening] = useState(starts)
  useEffect(() => {
    if (!opening || !ready) return
    const timer = setTimeout(() => setOpening(false), ms)
    return () => clearTimeout(timer)
  }, [opening, ready, ms])
  return [opening, () => setOpening(false)]
}
