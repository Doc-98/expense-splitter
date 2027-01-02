import { listNames } from './listNames'
import { round2 } from './money'

// Everybody picks their own items on a bill (docs/brief/pick-your-own-items.md).
// Plain functions on the picking as the database gives it:
//   { phase, live, bill: { title, currency, total, payers: [{ id, name }] },
//     people: [{ id, name, avatar, account, active, status, unsigned, free }],
//     items: [{ id, name, price, quantity, state, picks: { person: units },
//               shares: { person: shares } }] }

// Picked piece by piece: "×6", but not 0.75 kg, nor 500 g. As
// private.is_counted() in the database.
export function isCounted(quantity) {
  const count = Number(quantity)
  return Number.isInteger(count) && count >= 2 && count <= 999
}

const unitsTaken = (item) => Object.values(item.picks).reduce((sum, units) => sum + units, 0)

// What's still nobody's: pieces of a counted item, or the whole of another.
export function leftOf(item) {
  if (item.state !== 'open') return 0
  if (isCounted(item.quantity)) return Math.max(Number(item.quantity) - unitsTaken(item), 0)
  return unitsTaken(item) ? 0 : 1
}

// What's left of it costs this much.
export const priceOfLeft = (item) => (Number(item.price) * leftOf(item)) / (isCounted(item.quantity) ? Number(item.quantity) : 1)

// What somebody picked of an item costs them, without a part of what's left.
// Not rounded.
function costOf(picking, item, personId) {
  const price = Number(item.price)
  if (item.state === 'everyone') return price / picking.people.length
  if (item.state === 'decided') {
    const all = Object.values(item.shares).reduce((sum, shares) => sum + Number(shares), 0)
    return all ? (price * Number(item.shares[personId] ?? 0)) / all : 0
  }
  const units = item.picks[personId] ?? 0
  // After a smaller quantity there can be more picked than there is.
  if (isCounted(item.quantity)) return (price * units) / Math.max(Number(item.quantity), unitsTaken(item))
  return units ? price / Object.keys(item.picks).length : 0
}

// What somebody's picks and what's for everyone come to: in the basket.
export const pickedBy = (picking, personId) => round2(picking.items.reduce((sum, item) => sum + costOf(picking, item, personId), 0))

// The same with a part of everything nobody picked, which everyone shares
// until somebody says otherwise: what they'd owe as it is now.
export const partOf = (picking, personId) =>
  round2(picking.items.reduce((sum, item) => sum + costOf(picking, item, personId) + priceOfLeft(item) / picking.people.length, 0))

export const personIn = (picking, id) => picking.people.find((p) => p.id === id)
export const isDone = (person) => person?.status === 'done'
// Somebody who left the group isn't waited for.
export const waitedFor = (picking) => picking.people.filter((p) => !isDone(p) && p.active)
export const countDone = (picking) => picking.people.filter(isDone).length
export const hasPicked = (picking, personId) => picking.items.some((item) => item.picks[personId])
export const leftItems = (picking) => picking.items.filter((item) => leftOf(item) > 0)

// ---------- What changes, before the server has answered ----------

const withPerson = (picking, personId, patch) => ({
  ...picking,
  people: picking.people.map((p) => (p.id === personId ? { ...p, ...patch } : p)),
})

// As private.put_pick(): never more than what's left, and whoever changes
// something isn't done any more.
export function withPick(picking, itemId, personId, units) {
  const item = picking.items.find((it) => it.id === itemId)
  if (!item || item.state !== 'open') return picking
  const mine = item.picks[personId] ?? 0
  const most = isCounted(item.quantity) ? Math.max(Number(item.quantity) - unitsTaken(item) + mine, 0) : 1
  const next = Math.min(Math.max(units, 0), most)
  if (next === mine) return picking
  const picks = { ...item.picks, [personId]: next }
  if (!next) delete picks[personId]
  return withPerson(
    { ...picking, items: picking.items.map((it) => (it.id === itemId ? { ...it, picks } : it)) },
    personId,
    { status: 'picking' }
  )
}

export const withDone = (picking, personId, done) => withPerson(picking, personId, { status: done ? 'done' : 'picking' })

// ---------- Setting it up ----------

// What's ticked as "for everyone" to begin with: what was the last time
// (`usual`, latest first), and what costs nothing or less. `likeLastTime`:
// whether the first did anything.
export function usuallyForEveryone(items, usual) {
  const key = (name) => name?.trim().toLowerCase()
  const last = new Map()
  for (const { name, printed_name: printed, everyone } of usual ?? []) {
    for (const k of [key(name), key(printed)]) if (k && !last.has(k)) last.set(k, everyone)
  }
  const wasIt = (item) => last.get(key(item.name)) ?? last.get(key(item.printed_name)) ?? false
  const ids = items.filter((item) => wasIt(item) || Number(item.total_price) <= 0).map((item) => item.id)
  return { ids, likeLastTime: items.some(wasIt) }
}

// Everybody who shares something on the bill, or the whole group when nobody
// does. `peopleIds`: who's in the group now.
export function whoShares(items, peopleIds) {
  const sharing = new Set(items.flatMap((item) => item.item_shares.map((s) => s.member_id)))
  const here = peopleIds.filter((id) => sharing.has(id))
  return here.length > 1 ? here : peopleIds
}

// ---------- What it says ----------

export const things = (n) => (n === 1 ? '1 thing' : `${n} things`)

// People's names, with "you" among them.
export const namesOf = (picking, ids, myId) => listNames(ids.map((id) => (id === myId ? 'you' : (personIn(picking, id)?.name ?? 'somebody'))))

export const pickedSoFar = ({ people, done }) => (done === people ? 'everybody has picked' : `${done} of ${people} ${done === 1 ? 'has' : 'have'} picked`)
export const progress = (picking) => pickedSoFar({ people: picking.people.length, done: countDone(picking) })

// Who else has an item. Past three their faces say enough.
function othersNote(picking, others, mine, myId) {
  if (!others.length) return ''
  if (others.length > 3) return mine ? `with ${others.length} others` : `${others.length} people`
  const names = namesOf(picking, others, myId)
  return mine ? `with ${names}` : names[0].toUpperCase() + names.slice(1)
}

// A line of the receipt, for the person who's being picked for.
export function lineFor(picking, item, personId, myId) {
  const counted = isCounted(item.quantity)
  const mine = item.picks[personId] ?? 0
  const left = leftOf(item)
  const others = Object.keys(item.picks).filter((id) => id !== personId)
  return {
    id: item.id,
    name: item.name,
    counted,
    quantity: Number(item.quantity),
    mine,
    left,
    others,
    full: counted && !left && !mine,
    note: counted ? (left ? `${left} of ${item.quantity} left` : 'all taken') : othersNote(picking, others, mine > 0, myId),
    price: Number(item.price),
    cost: mine ? round2(costOf(picking, item, personId)) : Number(item.price),
  }
}

// Under the receipt: what nobody has to pick.
export function forEveryoneLine(picking, format) {
  const items = picking.items.filter((item) => item.state === 'everyone')
  if (!items.length) return null
  const each = round2(items.reduce((sum, item) => sum + Number(item.price), 0) / picking.people.length)
  return `${things(items.length)} for everyone: ${listNames(items.map((item) => item.name))}. ${format(each)} each.`
}

export function decidedLine(picking) {
  const items = picking.items.filter((item) => item.state === 'decided')
  return items.length ? `Already split by hand: ${listNames(items.map((item) => item.name))}.` : null
}

export function waitingLine(picking) {
  const waiting = waitedFor(picking).length
  return waiting ? `Waiting for ${waiting} more ${waiting === 1 ? 'person' : 'people'}` : 'Everybody has picked'
}

// A counted item has only some of its pieces left, or all of them.
export function leftName(item) {
  if (!isCounted(item.quantity)) return item.name
  const left = leftOf(item)
  return left === Number(item.quantity) ? `${item.name} ×${left}` : `${item.name}, ${left} of ${item.quantity}`
}

// The bill's row in the group's list. `picking`: get_group_bills()'s. What's
// said under its name, what to do about it, and whether that's on the pick
// page or on the bill.
export function rowSays(picking) {
  const { phase, people, done, waiting, left, me } = picking
  if (phase === 'checking') return { note: waiting ? pickedSoFar({ people, done }) : 'all have picked', label: `${left} to check`, tone: 'check', to: 'bill' }
  if (me === 'none') return { note: pickedSoFar({ people, done }), label: 'Pick yours', tone: 'yours', to: 'pick' }
  if (me === 'some') return { note: pickedSoFar({ people, done }), label: 'Finish yours', tone: 'yours', to: 'pick' }
  return { note: me ? 'you’ve picked' : pickedSoFar({ people, done }), label: `Waiting for ${waiting}`, tone: 'wait', to: 'pick' }
}

// Where a row of that list leads.
export const billPath = (groupId, bill) =>
  `/groups/${groupId}/bills/${bill.id}${bill.picking && rowSays(bill.picking).to === 'pick' ? '/pick' : ''}`

// Under the balances, while what somebody owes can still change.
export function unfinishedLine(titles) {
  if (!titles.length) return null
  return `${listNames(titles)} ${titles.length === 1 ? 'isn’t' : 'aren’t'} finished yet, so this can still change.`
}
