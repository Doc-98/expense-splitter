import { prefersReducedMotion } from './reducedMotion'

// A `ref` for something that appears further down than what was tapped: the
// page moves just enough to show it. Its scroll-margin leaves room for what
// floats over the page.
export function bringIntoView(element) {
  element?.scrollIntoView?.({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}
