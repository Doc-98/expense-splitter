import { billTotal, nameKey } from '../billFilters'
import { sharedCategory } from '../categoryFromLastTime'
import { extractSplitwiseCategoryFromNote, matchCategoryByName } from './categoryMatch'

// Sorting older bills into categories (CategorizeBills.jsx). Bills without a
// category come in "receipts", one for each name and category:
//
//   { id, key, name, category, bills, ask, own, why }
//
// `category` is an id, or null for none yet. `ask`: nothing says where it
// goes, so a person is asked. Otherwise `why` is what said so: { from:
// 'splitwise', name }, { from: 'others' } or { from: 'items' }. `own`: a person
// chose the category here. Nothing in this file changes what it's given.

const newestFirst = (a, b) => new Date(b.at) - new Date(a.at) || (a.id < b.id ? 1 : -1)

function readBill(bill) {
  const payers = (bill.bill_payers ?? []).filter((p) => Number(p.amount) !== 0).map((p) => p.member_id)
  return {
    id: bill.id,
    at: bill.created_at,
    total: billTotal(bill),
    paidBy: payers.length > 0 ? payers : bill.paid_by ? [bill.paid_by] : [],
    sharedBy: [...new Set((bill.items ?? []).flatMap((item) => (item.item_shares ?? []).map((s) => s.member_id)))],
  }
}

// What the bill itself says: its items' category, or the one Splitwise had.
function ownAnswer(bill, categories) {
  const shared = sharedCategory(bill)
  if (categories.some((c) => c.id === shared)) return { category: shared, why: { from: 'items' } }
  const called = extractSplitwiseCategoryFromNote(bill.note)
  const matched = matchCategoryByName(called, categories)
  return matched && { category: matched.id, why: { from: 'splitwise', name: called } }
}

// Every receipt there is: first those to ask about, the name with the most
// bills first, then the ones with an answer. `bills` are all of the group's,
// as get_group_bills() gives them, so the ones with a category can answer for
// others of the same name, as long as they all agree. `chosen`, a Map from a
// bill's id to a category's, is what was chosen here before and not saved.
export function toReceipts(bills, categories, chosen = new Map()) {
  const known = new Set(categories.map((c) => c.id))
  const saidBy = new Map(bills.filter((b) => !b.category_id).map((b) => [b.id, ownAnswer(b, categories)]))
  const byName = new Map() // name -> the categories of its bills
  for (const bill of bills) {
    const category = bill.category_id ?? saidBy.get(bill.id)?.category
    const key = nameKey(bill.title)
    if (!key || !known.has(category)) continue
    if (!byName.has(key)) byName.set(key, new Set())
    byName.get(key).add(category)
  }

  const receipts = new Map()
  for (const bill of bills) {
    if (bill.category_id) continue
    const key = nameKey(bill.title)
    const others = byName.get(key)
    const answer = saidBy.get(bill.id) ?? (others?.size === 1 ? { category: [...others][0], why: { from: 'others' } } : null)
    const own = chosen.has(bill.id) && (chosen.get(bill.id) === null || known.has(chosen.get(bill.id)))
    const category = own ? chosen.get(bill.id) : (answer?.category ?? null)
    const ask = !answer
    const place = JSON.stringify([key, category, ask])
    if (!receipts.has(place)) {
      receipts.set(place, { key, name: bill.title?.trim() || 'Untitled bill', category, bills: [], ask, own, why: answer?.why ?? null })
    }
    const receipt = receipts.get(place)
    receipt.bills.push(readBill(bill))
    receipt.own ||= own
  }

  const ofName = new Map()
  for (const { key, ask, bills: list } of receipts.values()) if (ask) ofName.set(key, (ofName.get(key) ?? 0) + list.length)
  return [...receipts.values()]
    .map((r) => ({ ...r, bills: r.bills.sort(newestFirst) }))
    .sort(
      (a, b) =>
        b.ask - a.ask ||
        (a.ask ? ofName.get(b.key) - ofName.get(a.key) : b.bills.length - a.bills.length) ||
        a.name.localeCompare(b.name) ||
        b.bills.length - a.bills.length
    )
    .map((r, id) => ({ id, ...r }))
}

// Some of a receipt's bills, or all of it when `billIds` is empty, into a
// category (null for none). What ends up with the same name and category is
// one receipt again. Gives back the new list, how many bills moved, and the
// id of the receipt that has them now.
export function moveBills(receipts, id, billIds, category) {
  const from = receipts.find((r) => r.id === id)
  const some = billIds.length > 0 && billIds.length < from.bills.length
  const moved = some ? from.bills.filter((b) => billIds.includes(b.id)) : from.bills
  if (category === from.category || moved.length === 0) return { receipts, moved: 0, id }
  const same = receipts.find((r) => r.id !== id && r.key === from.key && r.ask === from.ask && r.category === category)
  const joined = (r) => ({ ...r, own: true, bills: [...r.bills, ...moved].sort(newestFirst) })

  const next = receipts.flatMap((r) => {
    if (r === same) return [joined(r)]
    if (r !== from) return [r]
    const left = some ? [{ ...r, bills: r.bills.filter((b) => !moved.includes(b)) }] : []
    if (same) return left
    return [...left, { ...r, id: some ? Math.max(...receipts.map((x) => x.id)) + 1 : id, category, own: true, bills: moved }]
  })
  const now = same ? same.id : next.find((r) => r.bills.includes(moved[0])).id
  return { receipts: next, moved: moved.length, id: now }
}

// Receipts of one name and category are one again, where the first of them was.
function joined(receipts) {
  const places = new Map()
  for (const r of receipts) {
    const place = JSON.stringify([r.key, r.category, r.ask])
    const one = places.get(place)
    places.set(place, one ? { ...one, own: one.own || r.own, bills: [...one.bills, ...r.bills].sort(newestFirst) } : r)
  }
  return [...places.values()]
}

// The same receipts once some categories are gone: what was going there has
// none again, and a person is asked.
export function withoutGone(receipts, categories) {
  const known = new Set(categories.map((c) => c.id))
  return joined(receipts.map((r) => (r.category && !known.has(r.category) ? { ...r, category: null, ask: true, own: false, why: null } : r)))
}

// What to go back to when saving is taken back: `before`, with the bills that
// are still on the receipts `now` as they are there, as some may have been
// changed after a part failed. Without the bills in `others`, a Set.
export function toGoBackTo(before, now, others) {
  const here = new Set(now.flatMap((r) => r.bills.map((b) => b.id)))
  return joined([...before.map((r) => ({ ...r, bills: r.bills.filter((b) => !here.has(b.id)) })), ...now])
    .map((r) => ({ ...r, bills: r.bills.filter((b) => !others.has(b.id)) }))
    .filter((r) => r.bills.length > 0)
    .map((r, id) => ({ ...r, id }))
}

// What a person chose, to go on from later: a bill's id to its category's.
export function chosenHere(receipts) {
  return new Map(receipts.filter((r) => r.own).flatMap((r) => r.bills.map((b) => [b.id, r.category])))
}

// What to save: a category's id to its bills'.
export function billsByCategory(receipts) {
  const found = new Map()
  for (const { category, bills } of receipts) {
    if (category) found.set(category, [...(found.get(category) ?? []), ...bills.map((b) => b.id)])
  }
  return found
}

export const totalOf = (bills) => bills.reduce((sum, b) => sum + Math.round(b.total * 100), 0) / 100

// Where a long list is cut by amount, for money worth about a euro; others
// are so many times that.
const CUTS = [10, 25, 50]
const WORTH = { JPY: 100, SEK: 10, NOK: 10, DKK: 10, CZK: 10 }

export const ORDERS = ['Date', 'Amount', 'Who paid']

// A long list in parts, each with a name: [{ name, bills }]. `payer` says who
// paid a bill ("Luca"), `me` is what it calls the reader, who comes first.
export function inParts(bills, order, { payer, me = 'You', currency = { code: 'EUR', symbol: '€' }, month }) {
  const cuts = CUTS.map((cut) => cut * (WORTH[currency.code] ?? 1))
  const money = (n) => `${currency.symbol}${n.toLocaleString()}`
  const names = {
    Date: (b) => month(b.at),
    Amount: ({ total }) => {
      const over = cuts.filter((cut) => total >= cut).length
      if (over === 0) return `Under ${money(cuts[0])}`
      return over === cuts.length ? `${money(cuts.at(-1))} and over` : `${money(cuts[over - 1])} to ${money(cuts[over])}`
    },
    'Who paid': (b) => `${payer(b)} paid`,
  }
  const sorted = [...bills].sort((a, b) => {
    if (order === 'Amount') return a.total - b.total || newestFirst(a, b)
    if (order === 'Who paid') {
      const [x, y] = [payer(a), payer(b)]
      return (y === me) - (x === me) || x.localeCompare(y) || newestFirst(a, b)
    }
    return newestFirst(a, b)
  })
  const parts = []
  for (const bill of sorted) {
    const name = names[order](bill)
    if (parts.at(-1)?.name !== name) parts.push({ name, bills: [] })
    parts.at(-1).bills.push(bill)
  }
  return parts
}
