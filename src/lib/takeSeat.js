import { isPageLoading } from './launchGate'
import { prefersReducedMotion } from './reducedMotion'
import { pictureOf } from './slideAway'

// Your name comes from your profile, just after you're in, and the page under
// this one takes a moment to draw. Without a name by then, the sign-in page
// only fades.
const MOST_WAIT_MS = 1100
const LOOK_MS = 30
// The same as .seat-flight's movement in auth.css, and a little over.
const FLIGHT_MS = 780
const FADE_MS = 200

const nameButton = () => document.querySelector('.app-header .account-chip')
const nameOn = (button) => {
  const name = button?.textContent.trim()
  return name && name !== '…' ? name : null
}

// From when the movement is on the screen: the first frame of a new page can
// take a while. A tab that's put away never paints.
const NEVER_PAINTS_MS = 500
function oncePainted(then) {
  let done = false
  const once = () => {
    if (done) return
    done = true
    then()
  }
  requestAnimationFrame(() => requestAnimationFrame(once))
  setTimeout(once, NEVER_PAINTS_MS)
}

// Signed in: your circle on the sign-in page flies up and becomes the button
// with your name, one thing all the way. The real button only shows once it's
// there. Call it before the page changes; what it needs of the old page, it
// keeps a picture of.
export function takeSeat() {
  const door = document.querySelector('.door')
  const seat = door?.querySelector('[data-seat]')
  if (!seat?.animate || prefersReducedMotion() || document.hidden || document.querySelector('.launch')) return
  const root = document.documentElement
  // On its way already: a second one would show the button half way.
  if (root.dataset.entering) return
  const from = seat.getBoundingClientRect()
  const picture = pictureOf(door)
  picture.classList.replace('is-leaving', 'is-staying')
  picture.style.top = `${door.getBoundingClientRect().top}px`
  document.body.append(picture)
  root.dataset.entering = 'soon'

  const since = Date.now()
  let last = since
  const waiting = setInterval(() => {
    const now = Date.now()
    // Late: the browser is still busy with the new page, and would skip the
    // start of the flight.
    const busy = now - last > 2 * LOOK_MS
    last = now
    const name = nameOn(nameButton())
    if ((!name || busy || isPageLoading()) && now - since < MOST_WAIT_MS) return
    clearInterval(waiting)
    enter(name)
  }, LOOK_MS)

  function enter(name) {
    picture.classList.replace('is-staying', 'is-leaving')
    root.dataset.entering = 'now'
    const flight = name && fly(name)
    oncePainted(() => {
      setTimeout(() => picture.remove(), FADE_MS)
      // Once more on the way: the button's font may only just have come.
      if (flight) setTimeout(flight.land, FLIGHT_MS / 3)
      setTimeout(() => {
        delete root.dataset.entering
        flight?.circle.remove()
      }, FLIGHT_MS)
    })
  }

  function fly(name) {
    picture.querySelector('[data-seat]').style.visibility = 'hidden'
    const circle = document.createElement('span')
    circle.className = 'seat-flight'
    circle.setAttribute('aria-hidden', 'true')
    const [initial, ...rest] = name
    for (const [part, text] of [['initial', initial], ['rest', rest.join('')]]) {
      const span = document.createElement('span')
      span.className = `seat-flight-${part}`
      span.textContent = text
      circle.append(span)
    }
    const put = ({ left, top, width, height }) =>
      Object.assign(circle.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
    put(from)
    circle.style.fontSize = getComputedStyle(seat).fontSize || '20px'
    document.body.append(circle)
    const land = () => {
      const button = nameButton()
      if (!button) return
      put(button.getBoundingClientRect())
      circle.style.fontSize = ''
      circle.classList.add('is-landing')
    }
    // Painted where it was first, or it would start from where it lands.
    circle.getBoundingClientRect()
    land()
    return { circle, land }
  }
}
