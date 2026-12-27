import { prefersReducedMotion } from './reducedMotion'
import { SPLIT_MEDIA_QUERY } from './useMediaQuery'

// A row growing into the page it opens, and the page shrinking back into
// its row: a group's card on the home page, a bill's row on the group page.
// Built on the browser's View Transitions: it keeps a picture of the page
// being left, so the new one can open over it. Without them, or with less
// motion asked for, or when opened from the keyboard, the page simply
// changes.

const OPEN_MS = 460
const CLOSE_MS = 330
// The new page usually paints from what's saved on this device. When it
// isn't there yet, open on its placeholder rather than leave the tap
// unanswered.
const WAIT_MS = 250

// What grows into what: how to find the row, and which of its parts fly to
// their place on the page. A part's name on the page itself comes from
// motion.css, by html[data-travel-of].
const KINDS = {
  group: {
    row: (id) => `[data-group-card="${id}"]`,
    parts: { 'group-title': '.card-list-item-title' },
  },
  bill: {
    row: (id) => `[data-bill-row="${id}"]`,
    // A bill you're not in may show a dash instead of its total.
    parts: { 'bill-title': '.card-list-item-title', 'bill-total': '.bill-amount-total:not(.is-uninvolved)' },
  },
}

let current = null

const findRow = (kind, id) => document.querySelector(KINDS[kind].row(id))

// Gives the row's parts their names, and returns how to take them back.
function nameParts(kind, id) {
  const row = findRow(kind, id)
  const named = Object.entries(KINDS[kind].parts)
    .map(([name, selector]) => [name, row?.querySelector(selector)])
    .filter(([, element]) => element)
  for (const [name, element] of named) element.style.setProperty('view-transition-name', name)
  return () => {
    for (const [, element] of named) element.style.removeProperty('view-transition-name')
  }
}

function insetOf(element) {
  const box = element?.getBoundingClientRect()
  if (!box) return null
  const { innerWidth: width, innerHeight: height } = window
  return `inset(${box.top}px ${width - box.right}px ${height - box.bottom}px ${box.left}px round 12px)`
}

// Only a plain tap or click grows; a click made with the keyboard (detail
// 0), one that opens a new tab, or one that was already dealt with (a
// swipe, a press that was held) is left alone.
export function growsOn(event) {
  return (
    !event.defaultPrevented &&
    event.detail > 0 &&
    event.button === 0 &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
    typeof document.startViewTransition === 'function' &&
    !prefersReducedMotion()
  )
}

// From 1024px a bill opens beside the list instead of over it.
export const billGrowsOn = (event) => growsOn(event) && !window.matchMedia?.(SPLIT_MEDIA_QUERY).matches

// The list may come back scrolled elsewhere (its filters are gone, say).
function bringIntoView(row) {
  const box = row?.getBoundingClientRect()
  if (box && (box.top < 0 || box.bottom > window.innerHeight)) row.scrollIntoView({ block: 'center' })
}

function clearTravel() {
  delete document.documentElement.dataset.travel
  delete document.documentElement.dataset.travelOf
}

function travel(direction, kind, id, changePage) {
  const root = document.documentElement
  // Another row tapped before the last trip was over: end that one, since
  // two names on the page at once would cancel the new one's animation.
  current?.end()
  let from = null
  let unname = null
  if (direction === 'open') {
    from = insetOf(findRow(kind, id))
    unname = nameParts(kind, id)
  }
  root.dataset.travel = direction
  root.dataset.travelOf = kind
  const trip = {
    direction,
    id,
    arrived: null,
    motion: null,
    end() {
      trip.arrived?.()
      // Held at its end until here. Left on, it would go on to hide the
      // page being left on the next trip.
      trip.motion?.cancel()
      // Once only: by the second time (taken over, then finished) the names
      // may belong to the next trip from the same row.
      unname?.()
      unname = null
      if (current === trip) current = null
    },
  }
  current = trip

  let transition
  try {
    transition = document.startViewTransition(
      () =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, WAIT_MS)
          trip.arrived = () => {
            clearTimeout(timer)
            resolve()
          }
          changePage()
        }).then(() => {
          if (direction !== 'close' || current !== trip) return
          bringIntoView(findRow(kind, id))
          unname = nameParts(kind, id)
        })
    )
  } catch {
    // The browser won't: the page just changes.
    trip.end()
    clearTravel()
    changePage()
    return
  }
  transition.ready
    .then(() => {
      const opening = direction === 'open'
      const small = opening ? from : insetOf(findRow(kind, id))
      // The row isn't in the list any more (another page of it): the page
      // just changes.
      if (!small) return
      const full = 'inset(0px 0px 0px 0px round 0px)'
      const frames = opening
        ? [{ clipPath: small }, { clipPath: full }]
        : // Fading as well, so the name lands on its row and not on the page's text.
          [{ clipPath: full, opacity: 1 }, { opacity: 0.4, offset: 0.35 }, { clipPath: small, opacity: 0 }]
      if (current !== trip) return
      trip.motion = root.animate(frames, {
        duration: opening ? OPEN_MS : CLOSE_MS,
        easing: 'cubic-bezier(.2,.8,.2,1)',
        fill: 'both',
        pseudoElement: opening ? '::view-transition-new(root)' : '::view-transition-old(root)',
      })
    })
    .catch(() => {}) // skipped by the browser: the page has changed anyway
  transition.finished
    .catch(() => {})
    .then(() => {
      trip.end()
      if (!current) clearTravel()
    })
}

export const growIntoGroup = (groupId, changePage) => travel('open', 'group', groupId, changePage)
export const shrinkIntoCard = (groupId, changePage) => travel('close', 'group', groupId, changePage)
export const growIntoBill = (billId, changePage) => travel('open', 'bill', billId, changePage)
export const shrinkIntoRow = (billId, changePage) => travel('close', 'bill', billId, changePage)

// Called by the page being opened once it has something real to show.
export function pageArrived() {
  current?.arrived?.()
}

// Whether this group's or bill's page is being grown into right now, for
// its rows to rise as it opens.
export const isGrowingInto = (id) => current?.direction === 'open' && current.id === id
