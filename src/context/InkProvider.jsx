import { useCallback, useMemo, useRef, useState } from 'react'
import { InkContext } from './InkContext'
import InkOverlay from '../components/InkOverlay'
import { prefersReducedMotion } from '../lib/reducedMotion'

// Sits above the routes, so the ink stays while the page under it changes.
export function InkProvider({ children }) {
  const [ink, setInk] = useState(null)
  const [covering, setCovering] = useState(false)
  const nextId = useRef(0)

  const spill = useCallback((wanted) => {
    if (prefersReducedMotion()) {
      wanted.onCovered?.()
      return
    }
    setCovering(true)
    setInk({ ...wanted, id: ++nextId.current })
  }, [])

  const leaving = useCallback(() => setCovering(false), [])
  const gone = useCallback((id) => {
    setCovering(false)
    setInk((current) => (current?.id === id ? null : current))
  }, [])

  const value = useMemo(() => ({ covering, spill }), [covering, spill])
  return (
    <InkContext.Provider value={value}>
      {children}
      {ink && <InkOverlay key={ink.id} ink={ink} onLeaving={leaving} onGone={() => gone(ink.id)} />}
    </InkContext.Provider>
  )
}
