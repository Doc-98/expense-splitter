import { prefersReducedMotion } from './reducedMotion'

// A group's card on the home page growing into the group's page, and the
// page shrinking back into its card. Built on the browser's View
// Transitions: it keeps a picture of the page being left, so the new one
// can open over it. Without them, or with less motion asked for, or when
// opened from the keyboard, the page simply changes.

const OPEN_MS = 460
const CLOSE_MS = 330
// The new page usually paints from what's saved on this device. When it
// isn't there yet, open on its placeholder rather than leave the tap
// unanswered.
const WAIT_MS = 250

let current = null

export const cardSelector = (groupId) => `[data-group-card="${groupId}"]`
const card = (groupId) => document.querySelector(cardSelector(groupId))
const cardTitle = (groupId) => card(groupId)?.querySelector('.card-list-item-title')

function insetOf(element) {
  const box = element?.getBoundingClientRect()
  if (!box) return null
  const { innerWidth: width, innerHeight: height } = window
  return `inset(${box.top}px ${width - box.right}px ${height - box.bottom}px ${box.left}px round 12px)`
}

// Only a plain tap or click grows; a click made with the keyboard (detail
// 0), or one that opens a new tab, is left to the link itself.
export function growsOn(event) {
  return (
    event.detail > 0 &&
    event.button === 0 &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
    typeof document.startViewTransition === 'function' &&
    !prefersReducedMotion()
  )
}

function travel(direction, groupId, changePage) {
  const root = document.documentElement
  // Another card tapped before the last trip was over: end that one, since
  // two names on the page at once would cancel the new one's animation.
  current?.end()
  let from = null
  let title = null
  if (direction === 'open') {
    from = insetOf(card(groupId))
    title = cardTitle(groupId)
    title?.style.setProperty('view-transition-name', 'group-title')
  }
  root.dataset.travel = direction
  const trip = {
    direction,
    groupId,
    arrived: null,
    end() {
      trip.arrived?.()
      title?.style.removeProperty('view-transition-name')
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
          title = cardTitle(groupId)
          title?.style.setProperty('view-transition-name', 'group-title')
        })
    )
  } catch {
    // The browser won't: the page just changes.
    trip.end()
    delete root.dataset.travel
    changePage()
    return
  }
  transition.ready
    .then(() => {
      const opening = direction === 'open'
      const small = opening ? from : insetOf(card(groupId))
      // The card isn't in the list any more (another page of it): the page
      // just changes.
      if (!small) return
      const full = 'inset(0px 0px 0px 0px round 0px)'
      const frames = opening
        ? [{ clipPath: small }, { clipPath: full }]
        : // Fading as well, so the name lands on its card and not on the page's text.
          [{ clipPath: full, opacity: 1 }, { opacity: 0.4, offset: 0.35 }, { clipPath: small, opacity: 0 }]
      root.animate(frames, {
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
      if (!current) delete root.dataset.travel
    })
}

export const growIntoGroup = (groupId, changePage) => travel('open', groupId, changePage)
export const shrinkIntoCard = (groupId, changePage) => travel('close', groupId, changePage)

// Called by the page being opened once it has something real to show.
export function pageArrived() {
  current?.arrived?.()
}

// Whether this group's page is being grown into right now, for its rows to
// rise as it opens.
export const isGrowingInto = (groupId) => current?.direction === 'open' && current.groupId === groupId
