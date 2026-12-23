import { useEffect, useRef } from 'react'
import { clearQueue, getQueue } from './receiptQueue'

// For the pages that show a queue of receipts. One that's finished only
// lasts while you go between "All done" and its bills: leaving any other
// way forgets it. Set the returned ref to true right before such a step.
export function useQueueExit(active = true) {
  const stayingRef = useRef(false)
  const openRef = useRef(false)
  useEffect(() => {
    if (!active) return
    openRef.current = true
    stayingRef.current = false
    const id = getQueue()?.id
    return () => {
      openRef.current = false
      if (stayingRef.current) return
      // After React has settled: in development it closes and reopens a page once.
      queueMicrotask(() => {
        const queue = getQueue()
        if (!openRef.current && !stayingRef.current && queue?.id === id && !queue.currentId) clearQueue()
      })
    }
  }, [active])
  return stayingRef
}
