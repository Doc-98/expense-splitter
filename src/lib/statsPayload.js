// Page figures from the get_group_stats / get_account_stats payloads (see
// docs/brief/stats-rpcs.md, B2-B4). Every payload amount is an integer
// number of cents; sums stay in cents and only the returned figures are
// divided by 100 (euros).

import { DEFAULT_CURRENCY } from './currency'

const toEuros = (cents) => cents / 100
const currencyOf = (row) => row?.currency_code || DEFAULT_CURRENCY

// A "YYYY-MM-DD" day is in [start, end) when its local midnight is, the same
// rule sumDailyInRange uses. A null bound is open.
export function dayInRange(day, range) {
  const { start = null, end = null } = range || {}
  if (!start && !end) return true
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(y, m - 1, d).getTime()
  if (start && t < start.getTime()) return false
  if (end && t >= end.getTime()) return false
  return true
}

const monthDesc = (monthly) =>
  Object.entries(monthly)
    .sort(([a], [b]) => (a > b ? -1 : 1))
    .map(([key, cents]) => [key, toEuros(cents)])

// Mirrors the SQL `order by total desc, created_at desc, id desc` in get_group_stats.
function compareBiggest(a, b) {
  if (a.total !== b.total) return b.total - a.total
  const ta = new Date(a.created_at).getTime()
  const tb = new Date(b.created_at).getTime()
  if (ta !== tb) return tb - ta
  // Sub-millisecond tie-break when both timestamps are UTC ISO-8601 strings
  // emitted by Postgres (.US microsecond precision).
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

// The first day there's anything to show, as a local Date, or null.
// Groups you've left count too (get_account_stats only).
export function firstStatsDay(payload) {
  const days = [...(payload?.days || []), ...(payload?.departed || []).flatMap((d) => d.days || [])].map((d) => d.day)
  if (days.length === 0) return null
  const [year, month, day] = days.reduce((a, b) => (a < b ? a : b)).split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function groupStatsForRange(payload, range) {
  let total = 0
  let billCount = 0
  const members = {}
  const categories = {}
  const monthly = {}
  const candidates = []

  for (const day of payload?.days || []) {
    if (!dayInRange(day.day, range)) continue
    total += day.total
    billCount += day.bill_count
    for (const [memberId, v] of Object.entries(day.members || {})) {
      const m = (members[memberId] ||= { paid: 0, consumed: 0 })
      m.paid += v.paid
      m.consumed += v.consumed
    }
    for (const [key, cents] of Object.entries(day.categories || {})) {
      categories[key] = (categories[key] || 0) + cents
    }
    const month = day.day.slice(0, 7)
    monthly[month] = (monthly[month] || 0) + day.total
    candidates.push(...(day.top_bills || []))
  }

  const eurosOf = (obj) => Object.fromEntries(Object.entries(obj).map(([k, cents]) => [k, toEuros(cents)]))
  return {
    total: toEuros(total),
    billCount,
    avgBill: billCount ? toEuros(total) / billCount : 0,
    members: Object.fromEntries(
      Object.entries(members).map(([id, v]) => [id, { paid: toEuros(v.paid), consumed: toEuros(v.consumed) }])
    ),
    categories: eurosOf(categories),
    monthly: monthDesc(monthly),
    biggestBills: candidates
      .sort(compareBiggest)
      .slice(0, 5)
      .map((b) => ({ id: b.id, title: b.title, total: toEuros(b.total), payerIds: b.payer_ids || [] })),
  }
}

// One entry per (live) day plus every departed day, so category and month
// sums can treat both alike.
function* eachDayInRange(payload, range) {
  for (const day of payload?.days || []) if (dayInRange(day.day, range)) yield day
  for (const dep of payload?.departed || []) {
    for (const day of dep.days || []) if (dayInRange(day.day, range)) yield day
  }
}

function categorySpend(payload, range) {
  const names = new Map((payload?.categories || []).map((c) => [c.key, c.name]))
  const cents = {}
  for (const day of eachDayInRange(payload, range)) {
    for (const [key, amount] of Object.entries(day.categories || {})) cents[key] = (cents[key] || 0) + amount
  }
  return Object.fromEntries(
    Object.entries(cents).map(([key, amount]) => [key, { name: names.get(key) || key, amount: toEuros(amount) }])
  )
}

export function accountStatsForRange(payload, range) {
  const live = new Map((payload?.groups || []).map((g) => [g.id, { paid: 0, consumed: 0 }]))
  for (const day of payload?.days || []) {
    if (!dayInRange(day.day, range)) continue
    const sums = live.get(day.group_id)
    if (!sums) continue
    sums.paid += day.paid
    sums.consumed += day.consumed
  }

  const byGroup = (payload?.groups || []).map((g) => {
    const s = live.get(g.id)
    return {
      id: g.id,
      name: g.name,
      currencyCode: currencyOf(g),
      left: false,
      paid: toEuros(s.paid),
      consumed: toEuros(s.consumed),
    }
  })
  for (const dep of payload?.departed || []) {
    let paid = 0
    let consumed = 0
    for (const day of dep.days || []) {
      if (!dayInRange(day.day, range)) continue
      paid += day.paid
      consumed += day.consumed
    }
    byGroup.push({
      id: dep.group_id,
      snapshotId: dep.snapshot_id,
      name: dep.group_name,
      currencyCode: currencyOf(dep),
      left: true,
      balance: toEuros(dep.balance),
      balanceSettled: dep.balance_settled,
      paid: toEuros(paid),
      consumed: toEuros(consumed),
    })
  }

  let paidCents = 0
  let consumedCents = 0
  const monthly = {}
  for (const day of eachDayInRange(payload, range)) {
    paidCents += day.paid
    consumedCents += day.consumed
    const month = day.day.slice(0, 7)
    monthly[month] = (monthly[month] || 0) + day.paid
  }

  return {
    paid: toEuros(paidCents),
    consumed: toEuros(consumedCents),
    byGroup,
    categories: categorySpend(payload, range),
    monthly: monthDesc(monthly),
  }
}

// What you owe / are owed right now: live groups' balances plus the frozen,
// unsettled balance of every group left.
export function overallBalance(payload) {
  let cents = 0
  for (const g of payload?.groups || []) cents += g.balance
  for (const d of payload?.departed || []) if (!d.balance_settled) cents += d.balance
  return toEuros(cents)
}

// The category spend for any range: range -> { [key]: { name, amount } }.
export function makeSpendForRangeFromPayload(payload) {
  return (range) => categorySpend(payload, range)
}

const centsMapToEuros = (cents) => Object.fromEntries(Object.entries(cents).map(([key, c]) => [key, toEuros(c)]))

// Day-keyed euro maps in the { 'YYYY-MM-DD': { total, categories } } shape
// buildSpendingViews() reads (spendingViews.js: the columns and the running
// total). Sums stay in integer cents per day and are divided by 100 once at
// the end; whoever adds days up does it in cents again.
function dailyMapFromDays(days) {
  const cents = {}
  for (const { day, total, categories } of days) {
    const bucket = (cents[day] ||= { total: 0, categories: {} })
    bucket.total += total
    for (const [key, c] of Object.entries(categories || {})) bucket.categories[key] = (bucket.categories[key] || 0) + c
  }
  return Object.fromEntries(
    Object.entries(cents).map(([day, b]) => [day, { total: toEuros(b.total), categories: centsMapToEuros(b.categories) }])
  )
}

// A group's own spend per day, categories by id ('uncategorized' for none).
export function dailyMapFromGroupPayload(payload) {
  return dailyMapFromDays(payload?.days || [])
}

// The caller's own share (consumed) per day, summed over every live group
// plus every departed group's days; categories by the payload's lowercased
// name key. With `groupId`, only that live group's days.
export function dailyMapFromAccountPayload(payload, { groupId = null } = {}) {
  const asDays = (days) => days.map((d) => ({ day: d.day, total: d.consumed, categories: d.categories }))
  if (groupId) return dailyMapFromDays(asDays((payload?.days || []).filter((d) => d.group_id === groupId)))
  const departed = (payload?.departed || []).flatMap((dep) => dep.days || [])
  return dailyMapFromDays(asDays([...(payload?.days || []), ...departed]))
}

// The account payload reduced to one live group's days (no departed groups),
// for the "spent in this group" half of a group's budgets.
export function restrictAccountPayloadToGroup(payload, groupId) {
  return { ...payload, days: (payload?.days || []).filter((d) => d.group_id === groupId), departed: [] }
}

// Distinct currencies present across the caller's live groups and departed
// snapshots, in deterministic order (personal space's currency first when
// present, then live groups, then departed snapshots).
export function accountCurrencies(payload) {
  const seen = new Set()
  const ordered = []
  const add = (code) => {
    if (!seen.has(code)) {
      seen.add(code)
      ordered.push(code)
    }
  }
  const groups = payload?.groups || []
  for (const g of groups) if (g.is_personal) add(currencyOf(g))
  for (const g of groups) add(currencyOf(g))
  for (const d of payload?.departed || []) add(currencyOf(d))
  return ordered
}

// Filters an account stats payload to a single currency so cross-group charts,
// category totals, monthly bars, and budgets never add EUR + JPY together.
export function filterAccountPayloadByCurrency(payload, currencyCode) {
  if (!payload) return null
  const target = currencyCode || DEFAULT_CURRENCY
  const groups = (payload.groups || []).filter((g) => currencyOf(g) === target)
  const groupIds = new Set(groups.map((g) => g.id))
  const days = (payload.days || []).filter((d) => groupIds.has(d.group_id))
  const departed = (payload.departed || []).filter((d) => currencyOf(d) === target)
  return { ...payload, groups, days, departed }
}

// Per-currency period totals: one separate stats summary per currency, never
// summed across currencies.
export function accountStatsByCurrency(payload, range) {
  return accountCurrencies(payload).map((currencyCode) => ({
    currencyCode,
    ...accountStatsForRange(filterAccountPayloadByCurrency(payload, currencyCode), range),
  }))
}

// Per-currency right-now balance (live groups + unsettled departed snapshots):
// one separate entry per currency keyed by ISO code, never summed across currencies.
export function overallBalanceByCurrency(payload) {
  const result = {}
  for (const currencyCode of accountCurrencies(payload)) {
    result[currencyCode] = overallBalance(filterAccountPayloadByCurrency(payload, currencyCode))
  }
  return result
}
