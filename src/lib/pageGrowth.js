import { getPageOpening } from './pageOpening'
import { shownPage } from './pageTrail'
import { prefersReducedMotion } from './reducedMotion'

// How one page turns into another. A bill's row flattens into the line its
// receipt hangs from, and back. A new bill spreads out of the + and is taken
// back into it. A group, and the pages inside it, open
// the way chosen in Settings > Secret (pageOpening.js):
//   'along'  what was tapped comes along: the parts both pages have (a name,
//            an amount, a face, the button's own words) fly to their place
//            on the new page, and the rest of it comes in around them
//   'sheet'  the page comes up from the bottom, over the one you were on
//   'side'   it comes in from the right
// and each plays backwards on the way out.
//
// Built on the browser's View Transitions: it keeps a picture of the page
// being left, and moves any element that has the same view-transition-name
// before and after. Without them, or with less motion asked for, or when
// opened from the keyboard, the page simply changes. The movements
// themselves are in motion.css, by html[data-travel] ('open' or 'close'),
// [data-travel-style], [data-arriving] and [data-returning].

const LINE_MS = { open: 500, close: 400 }
const BLOOM_MS = { open: 500, close: 300 }
// The new page usually paints from what's saved on this device. When it
// isn't there yet, open on its placeholder rather than leave the tap
// unanswered.
const WAIT_MS = 250
// The last thing to come in on a page that opens 'along' is in place by then.
const ARRIVING_MS = 1300

let current = null
let arriving = null

// The id is from the address, so it can be anything: never part of a selector.
const findBill = (id) => [...document.querySelectorAll('[data-bill-row]')].find((row) => row.dataset.billRow === String(id))
const findCard = (id) => [...document.querySelectorAll('[data-group-card]')].find((card) => card.dataset.groupCard === String(id))

// The parts of a bill that fly between its row and its page. Only one side
// has the names at a time: from 1024px the list stays beside the open bill,
// so both are on the screen. A bill you're not in may show a dash in its row
// instead of its total.
const ROW_PARTS = { 'bill-title': '.card-list-item-title', 'bill-total': '.bill-amount-total:not(.is-uninvolved)', 'bill-dot': '.category-dot' }
const BILL_PAGE_PARTS = { 'bill-title': '.bill-title-text', 'bill-total': '.bill-total-figure', 'bill-dot': '.bill-meta .category-dot' }

function findParts(within, selectors) {
  const parts = Object.entries(selectors).map(([name, selector]) => [name, within?.querySelector(selector)])
  return new Map(parts.filter(([, element]) => element))
}

// What the line becomes: the bar the receipt hangs from, or without one the
// people's own.
function findBillParts() {
  const parts = findParts(document, BILL_PAGE_PARTS)
  const line = document.querySelector('.bill-page .slip-slot') ?? document.querySelector('.bill-page .split-bar, .bill-one-amount')
  return line ? parts.set('bill-line', line) : parts
}

// The bill's row, unless it's scrolled out of the list beside the bill: the
// list stays where you put it, and nothing flies to what can't be seen.
function findBillRow(id) {
  const row = findBill(id)
  const list = row?.closest('.group-split-list')?.getBoundingClientRect()
  const box = row?.getBoundingClientRect()
  return list && (box.bottom <= list.top || box.top >= list.bottom) ? null : row
}

function isOnScreen(element) {
  const box = element.getBoundingClientRect()
  if (box.bottom < 0 || box.top > window.innerHeight) return false
  return element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true
}

// What's on this page that flies when `page` opens or closes. An element
// says what it is in data-fly, as one or more "<page>.<part>": the same part
// on both pages is one thing that moves. The floating buttons ("fabs") get
// out of the way of any page without them. On the home page, only the card
// that was tapped takes part.
function findFlying(page, id) {
  // Your stats has a ring like a group's. Your settings has no gear to fly to.
  const prefix = `${page === 'your-stats' ? 'stats' : page}.`
  const found = new Map()
  for (const element of document.querySelectorAll('[data-fly]')) {
    const card = element.closest('[data-group-card]')
    if (card && card.dataset.groupCard !== String(id)) continue
    const part = element.dataset.fly.split(' ').find((p) => p === 'fabs' || p.startsWith(prefix))
    const name = part && `fly-${part.replace(/[^\w-]/g, '-')}`
    if (name && !found.has(name) && isOnScreen(element)) found.set(name, element)
  }
  return found
}

// Gives the parts their names, and returns how to take them back.
function nameParts(parts) {
  for (const [name, element] of parts) element.style.setProperty('view-transition-name', name)
  return () => {
    for (const element of parts.values()) element.style.removeProperty('view-transition-name')
  }
}

// Where something that's flying is, or lands. Read off the browser's own
// picture of it: where the address bar slides away, that one starts higher up
// than the page does. Null without one: a page that took too long came in
// after the names were given.
function pictureOf(name) {
  const style = getComputedStyle(document.documentElement, `::view-transition-group(${name})`)
  const { m41: left, m42: top } = new DOMMatrix(style.transform)
  const width = parseFloat(style.width)
  const height = parseFloat(style.height)
  return Number.isFinite(width) && Number.isFinite(height) ? { left, top, width, height } : null
}

const movePicture = (picture, frames, duration) =>
  document.documentElement.animate(frames, { duration, fill: 'both', pseudoElement: `::view-transition-${picture}` })

// Whether this browser, on this device, moves between pages at all.
export const canGrow = () => typeof document.startViewTransition === 'function' && !prefersReducedMotion()

// Only a plain tap or click grows; a click made with the keyboard (detail
// 0), one that opens a new tab, or one that was already dealt with (a
// swipe, a press that was held) is left alone.
export function growsOn(event) {
  return (
    !event.defaultPrevented &&
    event.detail > 0 &&
    event.button === 0 &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
    canGrow()
  )
}

// The page may come back scrolled elsewhere (a list's filters are gone, say).
function bringIntoView(row) {
  const box = row?.getBoundingClientRect()
  if (box && (box.top < 0 || box.bottom > window.innerHeight)) row.scrollIntoView({ block: 'center' })
}

// html[data-arriving]: what's on the page comes in piece by piece, or all
// together for one you're back on (html[data-returning]). Only for a moment,
// so nothing that shows up later does it too.
function setArriving(direction, page) {
  const { dataset } = document.documentElement
  clearTimeout(arriving)
  delete dataset.arriving
  delete dataset.returning
  if (!page) return
  dataset[direction === 'open' ? 'arriving' : 'returning'] = page
  arriving = setTimeout(setArriving, ARRIVING_MS)
}

function clearTravel() {
  const { dataset } = document.documentElement
  delete dataset.travel
  delete dataset.travelOf
  delete dataset.travelStyle
}

// Each kind of movement: what to name before and after the page changes,
// and what to move by hand once the browser is ready.
const line = {
  before: ({ direction, id }) => {
    if (direction === 'close') return { parts: findBillParts() }
    const row = findBillRow(id)
    return { from: row?.getBoundingClientRect(), parts: findParts(row, ROW_PARTS) }
  },
  after: ({ direction, id }) => {
    if (direction === 'open') return findBillParts()
    const row = findBillRow(id)
    if (!row?.closest('.group-split-list')) bringIntoView(row)
    return findParts(row, ROW_PARTS)
  },
  // The row flattens into a line, which goes to where the receipt hangs from.
  // Without a row (it's on another page of the list), the line only fades.
  move: ({ direction, id }, start) => {
    const opening = direction === 'open'
    const hanging = opening ? document.querySelector('.bill-page') && findBillParts().get('bill-line') : start.parts.get('bill-line')
    if (!hanging) return []
    const row = opening ? start.from : findBillRow(id)?.getBoundingClientRect()
    if (!row) return opening ? [] : [movePicture('group(bill-line)', [{ opacity: 1 }, { opacity: 0 }], LINE_MS.close / 2)]
    const end = pictureOf('bill-line')
    if (!end) return []
    // How far the pictures are from the page.
    const lift = opening ? end.top - hanging.getBoundingClientRect().top : 0
    const color = hanging.matches('.slip-slot') ? 'var(--slip-slot)' : hanging.matches('.split-bar') ? 'var(--slice)' : 'var(--surface)'
    const place = (left, top, width, height) => ({ transform: `translate(${left}px, ${top + lift}px)`, width: `${width}px`, height: `${height}px` })
    const asRow = { ...place(row.left, row.top, row.width, row.height), borderRadius: '12px', background: 'var(--surface-tint)' }
    const flat = { ...place(end.left, row.top + row.height / 2 - 3.5, end.width, 7), borderRadius: '9px', background: color }
    const hung = { ...place(end.left, end.top - lift, end.width, end.height), borderRadius: '9px', background: color }
    const easing = 'cubic-bezier(.4,0,.2,1)'
    const frames = opening
      ? [{ ...asRow, easing }, { ...flat, easing, offset: 0.42 }, { ...hung, offset: 0.96 }, hung]
      : [hung, { ...hung, easing, offset: 0.2 }, { ...flat, easing, offset: 0.64 }, { ...asRow, opacity: 1, offset: 0.92 }, { ...asRow, opacity: 0 }]
    return [movePicture('group(bill-line)', frames, LINE_MS[direction])]
  },
}

// The new bill page, in a circle around the + with a green wash over it.
const findPlus = () => findParts(document, { bloom: '.fab-group > .fab:not(.fab-small)' })
const bloom = {
  before: () => ({ parts: findPlus() }),
  after: ({ direction, page }) => {
    // Back in a group, its list knows where it was (GroupSplit.jsx).
    if (direction === 'open' || leftAt.has(window.location.pathname)) placeOnArrival(direction, page)
    setArriving(direction, page)
    return direction === 'open' ? null : findPlus()
  },
  move: ({ direction }, start) => {
    const opening = direction === 'open'
    const page = opening ? 'new(root)' : 'old(root)'
    const duration = BLOOM_MS[direction]
    const plus = (opening ? start.parts : findPlus()).size ? pictureOf('bloom') : null
    if (!plus)
      return [movePicture(page, opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], duration)]
    const x = plus.left + plus.width / 2
    const y = plus.top + plus.height / 2
    const far = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + Math.abs(plus.top)
    const small = { clipPath: `circle(28px at ${x}px ${y}px)` }
    const full = { clipPath: `circle(${far}px at ${x}px ${y}px)` }
    const wash = { transform: 'none', width: '100%', height: '100%', background: 'var(--accent)' }
    const easing = opening ? 'cubic-bezier(.3,.7,.2,1)' : 'cubic-bezier(.5,0,.6,1)'
    const path = opening ? [small, full] : [full, small]
    return [
      movePicture(page, path.map((frame) => ({ ...frame, easing })), duration),
      movePicture('group(bloom)', path.map((frame) => ({ ...frame, ...wash, easing })), duration),
      movePicture('group(bloom)', opening ? [{ opacity: 1 }, { opacity: 0, offset: 0.68 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: 0.7 }, { opacity: 1 }], duration),
    ]
  },
}

const wholePage = {
  before: () => null,
  after: ({ direction, page, id }) => {
    placeOnArrival(direction, page, id)
    return null
  },
  move: () => [],
}

const along = {
  before: ({ page, id }) => {
    const parts = findFlying(page, id)
    return { parts, from: parts.get('fly-history-title')?.closest('a')?.getBoundingClientRect() }
  },
  after: ({ direction, page, id }, start) => {
    placeOnArrival(direction, page, id)
    const parts = findFlying(page, id)
    // Something only the new page has comes in with the rest of it.
    for (const name of parts.keys()) if (name !== 'fly-fabs' && !start.parts.has(name)) parts.delete(name)
    setArriving(direction, page)
    return parts
  },
  // The payments fan out of the button they were behind.
  move: ({ direction, page }, start) => {
    if (direction !== 'open' || page !== 'history' || !start.from) return []
    const { left, top, width, height } = start.from
    return [...document.querySelectorAll('.page .bill-list-item')].slice(0, 10).map((row, i) => {
      const box = row.getBoundingClientRect()
      const x = left + width / 2 - box.left - box.width / 2
      const y = top + height / 2 - box.top - box.height / 2
      return row.animate([{ transform: `translate(${x}px, ${y}px) scale(.3)`, opacity: 0 }, { opacity: 1, offset: 0.5 }, { transform: 'none' }], {
        duration: 480,
        delay: 120 + i * 55,
        easing: 'cubic-bezier(.2,.85,.25,1)',
        fill: 'backwards',
      })
    })
  },
}

const STYLES = { line, bloom, along, sheet: wholePage, side: wholePage }

// A page opens at its top, and closing it finds the one under it where you
// left it, with the right card in sight on the list of groups. By address:
// two quick swipes land one page further than the movement they started.
const leftAt = new Map()
export const rememberPlace = () => void leftAt.set(shownPage(), window.scrollY)
function placeOnArrival(direction, page, id) {
  if (direction === 'open') return window.scrollTo(0, 0)
  const { pathname } = window.location
  window.scrollTo(0, leftAt.get(pathname) ?? 0)
  leftAt.delete(pathname)
  if (page === 'group') bringIntoView(findCard(id))
}

function travel({ direction, style, page, id = '', changePage }) {
  // A page is about to change already (a double tap): once is enough.
  if (isAboutToChange()) return
  const root = document.documentElement
  const what = { direction, page, id }
  // Another row tapped before the last trip was over: end that one, since
  // two names on the page at once would cancel the new one's animation.
  current?.end()
  setArriving()
  if (direction === 'open' && style !== 'line') rememberPlace()
  const start = STYLES[style].before(what)
  let unname = start?.parts && nameParts(start.parts)
  root.dataset.travel = direction
  root.dataset.travelOf = page
  root.dataset.travelStyle = style
  const trip = {
    direction,
    id,
    changed: false,
    settled: false,
    arrived: null,
    motions: [],
    over: null,
    end() {
      trip.arrived?.()
      // Held at its end until here. Left on, it would go on to hide the
      // page being left on the next trip.
      if (style === 'line' || style === 'bloom') trip.motions.forEach((motion) => motion.cancel())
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
          trip.changed = true
          changePage()
        }).then(() => {
          trip.settled = true
          if (current !== trip) return
          const parts = STYLES[style].after(what, start)
          if (!parts) return
          unname?.()
          unname = nameParts(parts)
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
      if (current === trip) trip.motions = STYLES[style].move(what, start)
    })
    .catch(() => {}) // skipped by the browser: the page has changed anyway
  trip.over = transition.finished
    .catch(() => {})
    .then(() => {
      trip.end()
      if (!current) clearTravel()
    })
}

// `page`: 'group', or a page inside one or beside it (pageChunks.js).
// `changePage` does the navigating. `id` is for a group: which one.
export const openPage = (page, changePage, id) =>
  travel({ direction: 'open', style: getPageOpening(), page, id, changePage })
export const closePage = (page, changePage, id) =>
  travel({ direction: 'close', style: getPageOpening(), page, id, changePage })
export const growIntoBill = (id, changePage) => travel({ direction: 'open', style: 'line', page: 'bill', id, changePage })
export const shrinkIntoRow = (id, changePage) => travel({ direction: 'close', style: 'line', page: 'bill', id, changePage })
export const openNewBill = (changePage) => travel({ direction: 'open', style: 'bloom', page: 'new-bill', changePage })
export const closeNewBill = (changePage) => travel({ direction: 'close', style: 'bloom', page: 'new-bill', changePage })

// Called by the page being opened once it has something real to show.
export function pageArrived() {
  current?.arrived?.()
}

// Whether a page is about to change: the browser is taking its picture.
export const isAboutToChange = () => current !== null && !current.changed

// The same, or waiting for the new one.
export const isChangingPage = () => current !== null && !current.settled

// Whether a page is opening or closing right now, and when that's over: an
// element taken off the page while it flies would cut the movement short.
export const isTravelling = () => current !== null
export const travelEnded = () => current?.over ?? Promise.resolve()

// Whether this bill's page is opening from its row right now, for what's on
// it to come in.
export const isGrowingInto = (id) => current?.direction === 'open' && current.id === id
