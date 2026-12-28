import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

// Which page is at each place in the app's own history, by react-router's
// count of them (history.state.idx): the browser doesn't tell. Kept for the
// tab's visit, as the history is, so a refresh doesn't lose it.
const STORAGE_KEY = 'spesa-page-trail'

function readTrail() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY))
    return Array.isArray(kept) ? kept : []
  } catch {
    return []
  }
}

const trail = readTrail()
const position = () => window.history.state?.idx ?? 0

export function rememberPage(path) {
  // What's further on is written again as it's walked, or still right.
  trail[position()] = path
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(trail))
  } catch {
    // Only a refresh forgets it.
  }
}

// How many steps back this page was last on screen, or 0 if it isn't there.
export function stepsBackTo(path) {
  const here = position()
  const found = trail.slice(0, here).lastIndexOf(path)
  return found === -1 ? 0 : here - found
}

// For a back arrow: really goes back to `path`, so the page being left isn't
// waiting behind it for the phone's own back. When it isn't in the history
// (the page was opened from a notification or a link), it takes this page's
// place.
export function useStepBack() {
  const navigate = useNavigate()
  return useCallback(
    (path) => {
      const steps = stepsBackTo(path)
      if (steps) navigate(-steps)
      else navigate(path, { replace: true })
    },
    [navigate]
  )
}
