import { useLayoutEffect } from 'react'
import { pageArrived } from './pageGrowth'

// Tells the movement that's opening this page (pageGrowth.js) that there's
// something real to show, once `ready`.
export function usePageArrived(ready = true) {
  useLayoutEffect(() => {
    if (ready) pageArrived()
  }, [ready])
}
