import { applyDateInputValue, toDateInputValue } from './billDate'
import { soundsLikeMoney } from './handedMoney'
import { roundCents } from './money'
import { splitEvenly } from './splitEvenly'
import { generateUuid } from './uuid'

// What bringing a Splitwise file into a group comes to, before anything is
// added: who's who, what's here already, what still needs an answer, and
// whether everybody ends up with the balance Splitwise says. All of it plain
// data; amounts are whole cents. `here` is what imports.js reads from the group:
//   { byKey: Map, bills: [{ title, note, at, payer, total }],
//     payments: [{ from, to, amount, at }] }
// with member ids; `byKey` has what an import on record added, and by what key.
// A bill that was turned into a payment here is in both lists, the same object.

const DAY = 86400000
// How far apart the same thing can be dated by two people writing it down.
const DAYS_APART = 7

const split = (cents, n) => splitEvenly(cents / 100, n).map(roundCents)
const sum = (amounts) => Object.values(amounts).reduce((total, cents) => total + cents, 0)
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY

// Names and titles without case, accents, emojis or punctuation.
const plain = (text) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\(removed\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

// ---- What's here already ---------------------------------------------------

// The entries an earlier import added, { key: the bill or payment }. Those on
// record are known by their key; before there was a record, by the note on
// the bill, or a payment dated midnight, and what they say.
export function alreadyHere(entries, here) {
  const found = new Map()
  for (const { key } of entries) if (here.byKey.has(key)) found.set(key, here.byKey.get(key))

  const match = (left, pool, ...ways) => {
    const free = new Set(pool)
    for (const [entryAs, thingAs] of ways) {
      const alike = {}
      for (const thing of free) (alike[thingAs(thing)] ||= []).push(thing)
      for (const entry of left) {
        const thing = !found.has(entry.key) && alike[entryAs(entry)]?.shift()
        if (!thing) continue
        found.set(entry.key, thing)
        free.delete(thing)
      }
    }
    return [...free]
  }

  const utcDay = (thing) => new Date(thing.at).toISOString().slice(0, 10)
  const { bills: noted, payments: unrecorded } = offRecord(here)
  const bills = noted.filter((b) => b.note?.includes('from Splitwise'))
  const rest = match(entries, bills, [(e) => `${e.day}|${e.title}|${e.cost}`, (b) => `${utcDay(b)}|${b.title.trim()}|${b.total}`])
  match(
    entries.filter((e) => e.kind === 'payment'),
    unrecorded.filter((p) => new Date(p.at).getTime() % DAY === 0 && !bills.includes(p)),
    [(e) => `${e.day}|${e.cost}`, (p) => `${utcDay(p)}|${p.amount}`]
  )
  // Renamed since, or its amount put right.
  match(
    entries.filter((e) => e.kind !== 'payment'),
    rest,
    [(e) => `${e.day}|${e.cost}`, (b) => `${utcDay(b)}|${b.total}`],
    [(e) => `${e.day}|${e.title}`, (b) => `${utcDay(b)}|${b.title.trim()}`]
  )
  return found
}

function offRecord({ byKey, bills, payments }) {
  const onRecord = new Set(byKey.values())
  return { bills: bills.filter((b) => !onRecord.has(b)), payments: payments.filter((p) => !onRecord.has(p)) }
}

// Entries somebody seems to have written down here by hand as well, while the
// group used both apps: [{ entry, bill } or { entry, payment }]. `ids` is
// { name: member id or null }; `found` is what alreadyHere() found.
export function maybeTwice(entries, ids, here, found) {
  const known = new Set(found.values())
  const { bills, payments: unrecorded } = offRecord(here)
  const byHand = bills.filter((b) => !b.note?.includes('from Splitwise'))
  const payments = unrecorded.filter((p) => !known.has(p))
  const daysApart = (entry, thing) => Math.abs(dayNumber(entry.day) - dayNumber(toDateInputValue(thing.at)))

  const pairs = []
  for (const entry of entries) {
    if (found.has(entry.key)) continue
    const payer = ids[entry.payer]
    const receiver = entry.receiver ?? handedTo(entry)
    if (receiver) {
      for (const payment of payments) {
        const same = payment.from === payer && payment.to === ids[receiver] && Math.abs(payment.amount - entry.cost) <= 1
        if (same) pairs.push({ entry, payment, days: daysApart(entry, payment) })
      }
    }
    if (entry.kind === 'payment') continue
    const words = wordsOf(entry.title)
    for (const bill of byHand) {
      if (Math.abs(bill.total - entry.cost) > 1) continue
      if (entry.payer && bill.payer && bill.payer !== payer) continue
      if (wordsOf(bill.title).some((word) => words.includes(word))) pairs.push({ entry, bill, days: daysApart(entry, bill) })
    }
  }

  // The closest in time first, and each only once.
  const taken = new Set()
  const twice = []
  for (const { entry, bill, payment, days } of pairs.sort((a, b) => a.days - b.days)) {
    const thing = bill ?? payment
    if (days > DAYS_APART || taken.has(entry) || taken.has(thing)) continue
    taken.add(entry).add(thing)
    twice.push(bill ? { entry, bill } : { entry, payment })
  }
  return twice.sort((a, b) => entries.indexOf(a.entry) - entries.indexOf(b.entry))
}

const wordsOf = (title) =>
  plain(title)
    .split(' ')
    .filter((word) => word.length >= 3 && !/^\d+$/.test(word))

// ---- Money, not spending ---------------------------------------------------

// Who got the money, for a bill that sounds like it was only that: one paid,
// one other owes all of it, and the name says so (handedMoney.js). Or null.
export function handedTo({ kind, title, payer, cost, net }) {
  if (kind !== 'bill' || !soundsLikeMoney(title)) return null
  const [receiver, ...more] = Object.keys(net).filter((name) => name !== payer)
  return more.length === 0 && net[payer] === cost && net[receiver] === -cost ? receiver : null
}

// ---- Who's who -------------------------------------------------------------

// { name: member id, or null for somebody new }. What an earlier import made
// of a name counts most, whatever anybody is called by now. Then the names
// themselves, as long as only one person fits, and only this name fits them.
export function whoIsWho(people, members, found = new Map(), entries = []) {
  const votes = {}
  const vote = (name, id) => {
    if (!name || !members.some((m) => m.id === id)) return
    votes[name] ??= {}
    votes[name][id] = (votes[name][id] || 0) + 1
  }
  for (const entry of entries) {
    const thing = found.get(entry.key)
    if (!thing) continue
    vote(entry.payer, thing.payer ?? thing.from)
    vote(entry.receiver, thing.to)
  }

  const ids = Object.fromEntries(people.map((name) => [name, null]))
  const settle = (fits) => {
    const names = people.filter((name) => !ids[name])
    const free = members.filter((m) => !Object.values(ids).includes(m.id))
    const pairs = names.flatMap((name) => free.filter((m) => fits(name, m)).map((m) => [name, m.id]))
    for (const [name, id] of pairs) {
      if (pairs.filter(([n, i]) => n === name || i === id).length === 1) ids[name] = id
    }
  }
  settle((name, m) => {
    const mine = votes[name]?.[m.id] || 0
    return mine * 2 > sum(votes[name] || {})
  })
  settle((name, m) => plain(name) !== '' && plain(name) === plain(m.name))
  settle((name, m) => sameName(plain(name).split(' '), plain(m.name).split(' ')))
  settle((name, m) => shortFor(plain(name), plain(m.name)) || shortFor(plain(m.name), plain(name)))
  return ids
}

// "Luca B." and "Luca", or "Luca Bianchi"; not "Luca Rossi".
function sameName([first, ...rest], [otherFirst, ...otherRest]) {
  if (!first || first !== otherFirst) return false
  const [a, b] = [rest.join(' '), otherRest.join(' ')]
  return a.startsWith(b) || b.startsWith(a)
}

// "Ale" for "Alessandro".
function shortFor(short, long) {
  const [first] = short.split(' ')
  return !short.includes(' ') && first.length >= 3 && long.split(' ')[0].startsWith(first)
}

// ---- Bills the file isn't clear on ----------------------------------------

// The likely answer to an `unclear` entry, { paid, shares } by name, or null
// when the file has nothing to go on. Whatever this says, everybody's balance
// comes out right, since each payer paid what they're owed plus their share.
// `exact`: sharing it evenly explains every amount, so it's surely that.
export function likelyAnswer({ net, cost }) {
  const names = Object.keys(net)
  const payers = names.filter((name) => net[name] > 0)
  if (payers.length === 0) return null
  const others = names.filter((name) => net[name] < 0)

  const each = cost / names.length
  const exact = others.length > 0 && others.every((name) => Math.abs(-net[name] - each) <= 1)
  const shares = Object.fromEntries(others.map((name) => [name, -net[name]]))
  const left = Math.max(0, cost - sum(shares))
  split(left, payers.length).forEach((cents, i) => (shares[payers[i]] = cents))

  const paid = Object.fromEntries(payers.map((name) => [name, net[name] + shares[name]]))
  // A cent of Splitwise's rounding.
  paid[payers[0]] += sum(shares) - sum(paid)
  return { paid, shares, exact }
}

// An unclear entry with the people chosen as its payers, as { paid, shares }.
// `isOwn`: it's nobody's debt, so it's all one person's.
export const isOwn = (entry) => Object.keys(entry.net).length === 0

export function answered(entry, who) {
  if (who.length === 0) return null
  if (isOwn(entry)) return { paid: { [who[0]]: entry.cost }, shares: { [who[0]]: entry.cost } }
  const likely = likelyAnswer(entry)
  if (likely && samePeople(Object.keys(likely.paid), who)) return likely

  const shares = likely ? { ...likely.shares } : Object.fromEntries(Object.entries(entry.net).map(([name, cents]) => [name, -cents]))
  const missing = entry.cost - sum(shares)
  if (missing > 0) shares[who[0]] = (shares[who[0]] || 0) + missing
  const amounts = split(sum(shares), who.length)
  return { paid: Object.fromEntries(who.map((name, i) => [name, amounts[i]])), shares }
}

const samePeople = (a, b) => a.length === b.length && a.every((name) => b.includes(name))

export const likelyPayers = (entry) => Object.keys(likelyAnswer(entry)?.paid ?? {})

// ---- All of it together ----------------------------------------------------

// Splitwise's total can be a few cents off the sum of its own rows.
const CLOSE_ENOUGH = 5

// `answers` is { [key]: { who: [names], out } } for unclear entries somebody
// has looked at, and `also` the keys of entries that seem to be here by hand
// and are to be added all the same. `asPayments` has the keys of bills that
// were only money handed over, out of the plan's `handed`.
export function makePlan({ parsed, found, twice, answers, also, asPayments }) {
  const twiceKeys = new Set(twice.map(({ entry }) => entry.key))
  const news = parsed.entries.filter((e) => !found.has(e.key) && (!twiceKeys.has(e.key) || also.has(e.key)))
  const unclear = news.filter((e) => e.kind === 'unclear')

  const got = Object.fromEntries(parsed.people.map((name) => [name, 0]))
  const count = (amounts, sign) => {
    for (const [name, cents] of Object.entries(amounts)) got[name] = (got[name] || 0) + sign * cents
  }
  const bills = []
  const payments = []
  const reasons = []
  const isNew = new Set(news)
  for (const entry of parsed.entries) {
    const answer = entry.kind === 'unclear' && isNew.has(entry) ? answers[entry.key] : null
    if (answer) {
      const parts = answer.out ? null : answered(entry, answer.who)
      if (parts) {
        bills.push({ entry, ...parts, reviewed: true })
        count(parts.paid, 1)
        count(parts.shares, -1)
      }
      const changes = answer.out ? !isOwn(entry) : !isOwn(entry) && !samePeople(likelyPayers(entry), answer.who)
      if (changes) reasons.push({ entry, out: answer.out })
      continue
    }
    count(entry.net, 1)
    if (!isNew.has(entry) || entry.kind === 'unclear') continue
    if (entry.kind === 'payment') payments.push(entry)
    else if (asPayments.has(entry.key) && handedTo(entry)) payments.push({ ...entry, receiver: handedTo(entry) })
    else bills.push({ entry, paid: { [entry.payer]: sum(entry.shares) }, shares: entry.shares })
  }

  const balances = parsed.people.map((name) => {
    const wanted = parsed.totals ? parsed.totals[name] || 0 : got[name]
    return { name, wanted, got: got[name], off: Math.abs(got[name] - wanted) > CLOSE_ENOUGH }
  })
  const used = new Set([
    ...bills.flatMap((b) => [...Object.keys(b.paid), ...Object.keys(b.shares)]),
    ...payments.flatMap((p) => [p.payer, p.receiver]),
    ...unclear.filter((e) => !answers[e.key]).flatMap((e) => Object.keys(e.net)),
  ])
  return {
    bills,
    payments,
    unclear,
    toLookAt: unclear.filter((e) => !answers[e.key]),
    handed: news.filter(handedTo),
    leftOut: unclear.filter((e) => answers[e.key]?.out).length,
    alreadyHere: found.size,
    balances,
    off: balances.some((b) => b.off),
    reasons,
    used,
  }
}

// ---- What the database is asked to add -------------------------------------

const NOTE = 'Imported from Splitwise'
const REVIEWED = ' — Splitwise import: reviewed manually'

// add_import()'s arguments. Every id is made here, once, so the same request
// sent twice adds everything once. `categoryOf` gives the category an entry
// comes in with, or null (splitwiseCategories.js).
export function toRequest(groupId, plan, ids, categoryOf = () => null) {
  const guests = []
  const idOf = Object.fromEntries(
    [...plan.used].map((name) => {
      if (ids[name]) return [name, ids[name]]
      const guest = { id: generateUuid(), name }
      guests.push(guest)
      return [name, guest.id]
    })
  )
  const parts = (amounts) =>
    Object.entries(amounts)
      .filter(([, cents]) => cents > 0)
      .map(([name, cents]) => ({ member_id: idOf[name], amount: cents / 100 }))

  return {
    target_group_id: groupId,
    new_import_id: generateUuid(),
    guests,
    new_bills: plan.bills.map(({ entry, paid, shares, reviewed }) => {
      const payers = parts(paid)
      return {
        id: generateUuid(),
        key: entry.key,
        title: entry.title,
        category_id: categoryOf(entry)?.id ?? null,
        // Categorize reads Splitwise's own category back out of this.
        note: `${NOTE}${entry.category ? ` (${entry.category})` : ''}${reviewed ? REVIEWED : ''}`,
        at: momentOf(entry.day),
        paid_by: payers.length === 1 ? payers[0].member_id : null,
        payers: payers.length === 1 ? [] : payers,
        shares: parts(shares),
      }
    }),
    new_payments: plan.payments.map((entry) => ({
      id: generateUuid(),
      key: entry.key,
      from_member: idOf[entry.payer],
      to_member: idOf[entry.receiver],
      amount: entry.cost / 100,
      at: momentOf(entry.day),
    })),
  }
}

// Midday, which is the same day for nearly everybody, wherever they are. Not
// later than now, for today.
function momentOf(day, now = new Date()) {
  if (day === toDateInputValue(now)) return now.toISOString()
  return applyDateInputValue(new Date(2000, 0, 1, 12), day)
}
