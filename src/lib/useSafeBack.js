import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

// True when this page is the first entry of the app's own history stack
// (react-router keeps its position in `history.state.idx`), i.e. it was
// opened directly from a link, bookmark or refresh — navigate(-1) would
// leave the app or do nothing.
export function isFirstHistoryEntry() {
  return window.history.state?.idx === 0
}

// "Go back to wherever you came from", except on a direct visit, where
// there's nothing to go back to: then it goes to `fallback` (home, or the
// parent group page) instead.
export function useSafeBack(fallback = '/') {
  const navigate = useNavigate()
  return useCallback(() => {
    if (isFirstHistoryEntry()) navigate(fallback, { replace: true })
    else navigate(-1)
  }, [navigate, fallback])
}
