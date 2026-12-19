// Page figures from the get_group_stats / get_account_stats payloads (see
// docs/brief/stats-rpcs.md, B2-B4). Every payload amount is an integer
// number of cents; sums stay in cents and only the returned figures are
// divided by 100 (euros).

const toEuros = (cents) => cents / 100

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

function compareBiggest(a, b) {
  if (a.total !== b.total) return b.total - a.total
  const ta = new Date(a.created_at).getTime()
  const tb = new Date(b.created_at).getTime()
  if (ta !== tb) return tb - ta
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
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
    return { id: g.id, name: g.name, left: false, paid: toEuros(s.paid), consumed: toEuros(s.consumed) }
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

// Drop-in for budgets.js's makeSpendForRange: range -> { [key]: { name, amount } }.
export function makeSpendForRangeFromPayload(payload) {
  return (range) => categorySpend(payload, range)
}
