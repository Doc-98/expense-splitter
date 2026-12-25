// Whether this device asks for less motion (Windows' "Animation effects",
// iOS' "Reduce Motion"…). The stylesheets answer the same question with
// their own @media blocks; this is for motion driven from JavaScript, which
// then goes straight to its end state.
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}
