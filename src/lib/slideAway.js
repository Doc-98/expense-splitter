import { prefersReducedMotion } from './reducedMotion'

const LEAVE_MS = 240

// A copy of what's going, to look at only.
export function pictureOf(node) {
  const picture = node.cloneNode(true)
  for (const element of [picture, ...picture.querySelectorAll('*')])
    for (const name of ['id', 'name', 'role', 'aria-modal', 'data-own-keys', 'data-fly']) element.removeAttribute(name)
  const typed = [...node.querySelectorAll('input, textarea, select')]
  picture.querySelectorAll('input, textarea, select').forEach((field, i) => {
    if (field.type === 'password') {
      // As many dots, never what was typed, which is in the attribute too.
      field.removeAttribute('value')
      field.value = '•'.repeat(typed[i].value.length)
    } else if (field.type !== 'file') field.value = typed[i].value
    field.checked = typed[i].checked
  })
  picture.setAttribute('aria-hidden', 'true')
  picture.inert = true
  picture.classList.add('is-leaving', 'is-picture')
  return picture
}

// For the `ref` of a pop-up's backdrop: as it closes, for whatever reason, a
// picture of it slides away. The pop-up itself is gone at once, so nothing it
// was asked waits for the movement.
export function slideAway(node) {
  if (!node) return undefined
  return () => {
    if (!node.animate || prefersReducedMotion()) return
    const scrolled = [...node.children].map((child) => child.scrollTop)
    const picture = pictureOf(node)
    queueMicrotask(() => {
      // Still there: React only tried the effect out (StrictMode).
      if (node.isConnected) return
      document.body.append(picture)
      scrolled.forEach((top, i) => (picture.children[i].scrollTop = top))
      setTimeout(() => picture.remove(), LEAVE_MS)
    })
  }
}
