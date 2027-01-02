import { prefersReducedMotion } from './reducedMotion'

const FLY_MS = 500

// A word that flies from one element into another, getting small as it lands.
// Only for show: what it stands for has happened already.
export function flyInto(text, from, to, onLanded) {
  if (!from || !to?.animate || prefersReducedMotion()) return
  const start = from.getBoundingClientRect()
  const end = to.getBoundingClientRect()
  const word = document.createElement('span')
  word.className = 'pick-flight'
  word.setAttribute('aria-hidden', 'true')
  word.textContent = text
  word.style.left = `${start.left}px`
  word.style.top = `${start.top}px`
  document.body.append(word)
  const size = word.getBoundingClientRect()
  const x = end.left + end.width / 2 - (start.left + size.width / 2)
  const y = end.top + end.height / 2 - (start.top + size.height / 2)
  const flight = word.animate(
    [
      { transform: 'none' },
      { transform: `translate(${x * 0.12}px, -26px) scale(1.04)`, offset: 0.3 },
      { transform: `translate(${x}px, ${y}px) scale(0.3)`, opacity: 0.2 },
    ],
    { duration: FLY_MS, easing: 'cubic-bezier(.5, 0, .7, .6)' }
  )
  const over = () => word.remove()
  flight.finished.then(onLanded, () => {}).finally(over)
}
