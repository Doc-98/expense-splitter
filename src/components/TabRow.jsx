import { useGlide } from '../lib/useGlide'

// Choices side by side: `.tab` buttons, the one with `.active` over a tile
// that glides from one to the next.
export default function TabRow({ className = '', children, ...props }) {
  const { rowRef, glideRef } = useGlide('.tab.active')
  return (
    <div className={`tab-row ${className}`} ref={rowRef} {...props}>
      <span className="tab-glide" aria-hidden="true" ref={glideRef} />
      {children}
    </div>
  )
}
