import { useLayoutEffect, useState } from 'react'

// How wide the element of `ref` is, for what's laid out by hand in it.
export function useWidth(ref, initial) {
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const measure = () => ref.current?.clientWidth && setWidth(ref.current.clientWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [ref])
  return width
}
