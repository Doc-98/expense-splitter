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
// The page on screen. When the browser goes back, the address is the new one
// before the page is.
let shown = null
export const shownPage = () => shown

const position = () => window.history.state?.idx ?? 0

export function rememberPage(path) {
  shown = path
  // What's further on stays: forward can jump over a page, and the arrow there
  // still has to find it. Opening something else writes over it as it's walked.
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

// A step back under something that covers the page (the ink), so it has no
// movement of its own.
let unseen = false
export const isReturningUnseen = () => unseen
export function stepBackUnseen(stepBack, arrived) {
  unseen = true
  window.addEventListener(
    'popstate',
    () => {
      unseen = false
      arrived?.()
    },
    { once: true }
  )
  stepBack()
}

// Once something is saved: to the group's page, with a notice, where the form
// was. Steps back like the arrow, so the group isn't in the history twice, and
// back never returns to the form.
export function useReturnWithNotice() {
  const navigate = useNavigate()
  return useCallback(
    (path, notice) => {
      const arrive = () => navigate(path, { replace: true, state: { notice, confirmed: true } })
      const steps = stepsBackTo(path)
      if (!steps) return arrive()
      // Going back can't carry the notice, so it's added on arrival: after the
      // router, which has been listening for longer.
      const arrived = () => {
        arrive()
        // The browser puts the page where it was scrolled. The notice is at its top.
        requestAnimationFrame(() => window.scrollTo(0, 0))
      }
      stepBackUnseen(() => navigate(-steps), arrived)
    },
    [navigate]
  )
}
