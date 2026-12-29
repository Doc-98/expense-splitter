import { round2 } from './money'

// What the new bill page and the bill page say about how a bill is split.

export const countItems = (n) => (n === 1 ? '1 item' : `${n} items`)

// Under the switch, when one total is shared: by how many.
export function splitLine(ids, nameOf, myId) {
  if (ids.length === 0) return 'Nobody shares it yet'
  if (ids.length === 1) return ids[0] === myId ? 'All yours' : `All for ${nameOf(ids[0])}`
  return ids.length === 2 ? 'Split in two' : ids.length === 3 ? 'Split three ways' : `Split ${ids.length} ways`
}

// Under the items: how far they are from the total typed before switching to
// them. `typed` is null when there wasn't one.
export function totalReminder(typed, listed, hasItems, format) {
  if (!typed) return null
  const amount = `the ${format(typed)} you typed`
  if (!hasItems) return `The items should add up to ${amount}.`
  const apart = round2(typed - listed)
  if (apart === 0) return `Adds up to ${amount}.`
  // Towards the total or past it, also for a refund.
  const short = typed < 0 ? apart < 0 : apart > 0
  return short ? `${format(Math.abs(apart))} of ${amount} is still to add.` : `${format(Math.abs(apart))} more than ${amount}.`
}

// Who shares an item, under its name. Nothing for everyone: that's the usual.
// `ids` are its people, `everyone` those who'd be expected.
export function sharersNote(ids, everyone, nameOf) {
  if (ids.length === 0) return 'nobody yet'
  const missing = everyone.filter((id) => !ids.includes(id))
  if (missing.length === 0) return ''
  if (ids.length < 3) return ids.map(nameOf).join(', ')
  return missing.length === 1 ? `all but ${nameOf(missing[0])}` : `${ids.length} people`
}

// The same, over the faces in an item's sheet.
export function sharersLine(ids, everyone, nameOf, myId) {
  if (ids.length === 0) return 'Nobody yet'
  if (everyone.every((id) => ids.includes(id))) return 'Shared by everyone'
  if (ids.length === 1) return ids[0] === myId ? 'Only you' : `Only ${nameOf(ids[0])}`
  const missing = everyone.filter((id) => !ids.includes(id))
  return missing.length === 1 ? `Shared by all but ${nameOf(missing[0])}` : `Shared by ${ids.length} people`
}

// Up to six faces in a row, then even rows.
export const facesPerRow = (n) => (n <= 6 ? Math.max(n, 1) : Math.ceil(n / Math.ceil(n / 6)))
