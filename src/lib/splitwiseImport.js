import { toDateInputValue } from './billDate'
import { parseCsv } from './csv'
import { isSettleUp } from './handedMoney'
import { roundCents } from './money'

// Reads the spreadsheet Splitwise exports for a group: Date, Description,
// Category, Cost, Currency, then a column per person holding their NET for
// that row (positive = they're owed, negative = they owe), not their share.
// A last row, "Total balance", has everybody's balance.
//
// What it comes to (splitwisePlan.js decides what to do with it):
//   people      the names, in the file's order, of whoever has a part in it
//   entries     one for each row that counts, amounts in whole cents:
//     { key, kind, day, title, category, cost, net: { name: cents } } and
//       bill      payer, shares: { name: cents }
//       payment   payer, receiver
//       unclear   nothing more: the nets don't say who paid
//   totals      { name: cents }, nothing for whoever is even, or null without
//               that last row
//   elsewhere   { currency: rows } left out for being in another one
//   unread      rows that couldn't be read, in words
//   problem     why the whole file is no use, or null

const NOTHING = { people: [], entries: [], totals: null, elsewhere: {}, unread: [], problem: null }

// `currency` is the group's: amounts in any other can't be added to its own.
export function parseSplitwiseCsv(text, currency) {
  const rows = parseCsv(text)
  if (rows.length < 2) return { ...NOTHING, problem: 'That file looks empty.' }

  const header = rows[0].map((h) => h.trim())
  const at = (name) => header.findIndex((h) => h.toLowerCase() === name)
  const [dateAt, titleAt, categoryAt, costAt, currencyAt] = ['date', 'description', 'category', 'cost', 'currency'].map(at)
  if (dateAt === -1 || titleAt === -1 || costAt === -1) {
    return { ...NOTHING, problem: "This doesn't look like a Splitwise export: it has no Date, Description or Cost column." }
  }
  const own = new Set([dateAt, titleAt, categoryAt, costAt, currencyAt])
  const columns = header.map((name, index) => ({ name, index })).filter((c) => c.name && !own.has(c.index))

  const entries = []
  const unread = []
  const elsewhere = {}
  const seen = new Map()
  let totals = null

  for (const row of rows.slice(1)) {
    const cell = (index) => (index === -1 ? '' : row[index]?.trim() || '')
    const title = cell(titleAt)
    if (!title) continue
    const isTotal = title.toLowerCase().includes('total balance')
    const rowCurrency = cell(currencyAt).toUpperCase()
    if (rowCurrency && rowCurrency !== currency) {
      if (!isTotal) elsewhere[rowCurrency] = (elsewhere[rowCurrency] || 0) + 1
      continue
    }

    const net = {}
    let unreadable = null
    for (const { name, index } of columns) {
      const amount = Number(cell(index) || 0)
      if (!Number.isFinite(amount)) unreadable ??= name
      else if (roundCents(amount) !== 0) net[name] = roundCents(amount)
    }

    if (isTotal) {
      totals = net
      continue
    }
    const day = dayOf(cell(dateAt))
    if (!day) {
      unread.push(`“${title}” has no date that can be read.`)
      continue
    }
    const cost = roundCents(cell(costAt))
    if (cost <= 0) {
      unread.push(`“${title}” has no amount.`)
      continue
    }
    if (unreadable) {
      unread.push(`${unreadable}'s part of “${title}” isn't a number.`)
      continue
    }
    if (!addsUp(net, cost)) {
      unread.push(`The amounts of “${title}” don't add up.`)
      continue
    }

    const entry = { day, title, category: cell(categoryAt), cost, net }
    // Nobody's name is in it, so somebody renamed in Splitwise doesn't make
    // everything new.
    const same = [entry.day, title, cost, Object.values(net).sort((a, b) => a - b).join(' ')].join('|')
    seen.set(same, (seen.get(same) || 0) + 1)
    entries.push({ key: `${same}|${seen.get(same)}`, ...entry, ...whatItIs(entry) })
  }

  const others = Object.keys(elsewhere)
  if (entries.length === 0 && others.length > 0) {
    return { ...NOTHING, elsewhere, problem: `Everything in this file is in ${others.join(' and ')}, and this group counts in ${currency}.` }
  }
  const names = columns.map((c) => c.name)
  const involved = names.filter((name) => totals?.[name] || entries.some((e) => name in e.net))
  return { people: involved.length > 0 ? involved : names, entries, totals, elsewhere, unread, problem: null }
}

// Whatever some are owed, the others owe, and nobody more than it cost. A cent
// each may be Splitwise's rounding. With nobody owed, somebody who isn't in the
// file paid.
function addsUp(net, cost) {
  const nets = Object.values(net)
  const owed = nets.reduce((sum, cents) => sum + Math.max(0, cents), 0)
  const left = nets.reduce((sum, cents) => sum + cents, 0)
  return owed === 0 || (Math.abs(left) <= nets.length && owed <= cost + nets.length)
}

function whatItIs({ title, category, cost, net }) {
  const up = Object.keys(net).filter((name) => net[name] > 0)
  const down = Object.keys(net).filter((name) => net[name] < 0)

  // Money handed from one to the other, not something bought. Splitwise files
  // its own "settle all balances" under General, and names it in the
  // language of whoever pressed it.
  const isPayment = category.toLowerCase() === 'payment' || (isSettleUp(title) && net[up[0]] === cost)
  if (isPayment && up.length === 1 && down.length === 1 && Math.abs(net[up[0]] - cost) <= 1) {
    return { kind: 'payment', payer: up[0], receiver: down[0] }
  }

  // Only with one person owed anything do the nets say who paid. Nobody owed
  // is a bill somebody kept for themselves (or an outsider paid); several
  // owed means several paid, and not how much each.
  if (up.length !== 1) return { kind: 'unclear' }
  const [payer] = up
  const shares = Object.fromEntries(down.map((name) => [name, -net[name]]))
  const theirs = cost - down.reduce((sum, name) => sum - net[name], 0)
  // The others' shares never come to more than the bill, but for a cent of
  // Splitwise's own rounding.
  if (theirs > 0) shares[payer] = theirs
  return { kind: 'bill', payer, shares }
}

function dayOf(text) {
  const [iso] = text.match(/^\d{4}-\d{2}-\d{2}/) ?? []
  const date = new Date(iso ? `${iso}T00:00:00Z` : text)
  if (Number.isNaN(date.getTime())) return null
  // JavaScript makes 2 March of 30 February, and a year of any number.
  if (iso) return date.toISOString().startsWith(iso) ? iso : null
  return /\D/.test(text) && /\d{4}/.test(text) ? toDateInputValue(date) : null
}
