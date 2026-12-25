import { useSyncExternalStore } from 'react'

// The bill just saved on the new bill page, for the group page to show
// arriving in its list. Kept here rather than in the router's state because
// going back to the group (the usual way there) can't carry any.
// { id, groupId, title, total } or null; totals are in the group's currency.
let added = null
let expiry = null
const listeners = new Set()

function publish(next) {
  clearTimeout(expiry)
  expiry = null
  added = next
  for (const listener of listeners) listener()
}

export const announceAddedBill = (bill) => publish(bill)
export function clearAddedBill() {
  if (added) publish(null)
}
// Once it's on screen it's news for a moment only, also if the page is left
// in the meantime.
export function expireAddedBill(ms) {
  if (added && !expiry) expiry = setTimeout(clearAddedBill, ms)
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAddedBill(groupId) {
  const bill = useSyncExternalStore(subscribe, () => added)
  return bill?.groupId === groupId ? bill : null
}

// Where a group's list was last on screen in the app's history, so saving a
// bill can step back to it instead of leaving a second copy on top. Only
// when it's the very page before this one.
let listVisit = null
const historyIndex = () => window.history.state?.idx ?? null

export const rememberListVisit = (groupId) => (listVisit = { groupId, index: historyIndex() })
export function cameFromList(groupId) {
  const here = historyIndex()
  return here !== null && listVisit?.groupId === groupId && listVisit.index === here - 1
}
