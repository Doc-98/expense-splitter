import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { canGrow, closePage, growIntoBill, isChangingPage, openPage, shrinkIntoRow } from './pageGrowth'
import { rememberPage } from './pageTrail'

// The browser's own back and forward (the phone's back gesture, its back
// button) move the way the page's links and back arrow do.

const IN_A_GROUP = {
  'settle-up': 'settle',
  history: 'history',
  'record-payment': 'record',
  stats: 'stats',
  settings: 'settings',
}

// What opens at this address: the page, which one (for a group or a bill),
// and the address it opens from. Settings opens from anywhere.
function pageAt(path) {
  if (path === '/stats') return { page: 'your-stats', from: '/' }
  if (path === '/settings') return { page: 'your-settings', from: null }
  const [, group, inside, bill] = path.match(/^\/groups\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/) ?? []
  if (!group) return null
  if (!inside) return { page: 'group', id: group, from: '/' }
  if (inside === 'bills' && bill && bill !== 'new') return { page: 'bill', id: bill, from: `/groups/${group}` }
  if (IN_A_GROUP[inside] && !bill) return { page: IN_A_GROUP[inside], from: `/groups/${group}` }
  return null
}

const opensFrom = (opened, path) => opened !== null && (opened.from === null || opened.from === path)

// Goes by which page is inside which, not by back or forward: back can also
// lead into a page, after leaving it by its arrow.
export function movementBetween(before, after) {
  if (before === after) return null
  const left = pageAt(before)
  const reached = pageAt(after)
  if (opensFrom(left, after)) return { direction: 'close', page: left.page, id: left.id }
  // From one bill to another, in the list beside them.
  const nextBill = left?.page === 'bill' && reached?.page === 'bill' && left.from === reached.from
  if (nextBill || opensFrom(reached, before)) return { direction: 'open', page: reached.page, id: reached.id }
  return null
}

const MOVES = { close: closePage, open: openPage }
const BILL_MOVES = { close: shrinkIntoRow, open: growIntoBill }

// The page on screen. By the time the browser says it went back, the address
// is already the new one.
let shown = null
export function useShownPage() {
  const location = useLocation()
  useEffect(() => {
    shown = location.pathname
    rememberPage(location.pathname)
  }, [location])
}

// The router would change the page before the browser has its picture of the
// old one, so it's told a moment later, by this.
let passingOn = false
function changePage() {
  passingOn = true
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  passingOn = false
}

function onPopState(event) {
  // It may be part of a movement that's already starting (a back arrow that
  // goes back in history). And some phones show a movement of their own for a
  // swipe: one is enough.
  if (passingOn || event.hasUAVisualTransition || isChangingPage() || !canGrow() || shown === null) return
  const move = movementBetween(shown, window.location.pathname)
  if (!move) return
  event.stopImmediatePropagation()
  // The browser now scrolls to where the other page was, with this one still
  // showing: back again, before it takes its picture.
  const { scrollY } = window
  requestAnimationFrame(() => {
    if (window.scrollY !== scrollY) window.scrollTo(0, scrollY)
  })
  if (move.page === 'bill') BILL_MOVES[move.direction](move.id, changePage)
  else MOVES[move.direction](move.page, changePage, move.id)
}

// Has to be called before the router starts listening (main.jsx): the window
// tells its listeners in the order they came, capturing or not.
export const listenForBrowserMoves = () => window.addEventListener('popstate', onPopState)
