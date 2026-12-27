// Given a granularity and an offset from the current period (0 = current
// period, -1 = previous, -2 = the one before that, etc.), returns the
// [start, end) boundaries for that period plus a human-readable label.
// 'all' has no boundaries at all — everything is included.
export function getPeriodRange(granularity, offset) {
  const now = new Date()

  if (granularity === 'week') {
    const day = now.getDay() // 0 = Sunday .. 6 = Saturday
    const diffToMonday = (day === 0 ? -6 : 1) - day
    const currentMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday)
    const start = new Date(currentMonday.getFullYear(), currentMonday.getMonth(), currentMonday.getDate() + offset * 7)
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7)
    const lastDay = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)
    const label = `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${lastDay.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
    // Week is the one granularity whose label has no year in it at all
    // (month spells it out, "August 2026"; year obviously is one) — a
    // week's own short date range reads as ambiguous once you're more
    // than a few months from today, so callers show this alongside the
    // label instead of folding it in, to keep the two visually distinct
    // rather than a longer, harder-to-scan single string. A week that
    // crosses a year boundary (e.g. Dec 29 – Jan 4) shows both years.
    const yearLabel =
      start.getFullYear() === lastDay.getFullYear()
        ? String(start.getFullYear())
        : `${start.getFullYear()}–${lastDay.getFullYear()}`
    return { start, end, label, yearLabel }
  }

  if (granularity === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1)
    const label = start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    return { start, end, label }
  }

  if (granularity === 'year') {
    const start = new Date(now.getFullYear() + offset, 0, 1)
    const end = new Date(now.getFullYear() + offset + 1, 0, 1)
    const label = String(start.getFullYear())
    return { start, end, label }
  }

  return { start: null, end: null, label: 'All time' }
}

// The other way round: the offset of the week, month or year a date is in.
// There's only one "all time".
export function periodOffset(granularity, date) {
  if (granularity === 'all') return 0
  const now = getPeriodRange(granularity, 0).start
  if (granularity === 'year') return date.getFullYear() - now.getFullYear()
  if (granularity === 'month') return (date.getFullYear() - now.getFullYear()) * 12 + date.getMonth() - now.getMonth()
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  // Rounded to whole days first: a day with a clock change isn't 24 hours.
  return Math.floor(Math.round((day - now) / 86400000) / 7)
}

// What to call the period before this one in a comparison ("3% more than
// November").
export function previousPeriodName(granularity, offset) {
  const { start, label } = getPeriodRange(granularity, offset - 1)
  if (granularity === 'week') return 'the week before'
  return granularity === 'month' ? start.toLocaleDateString(undefined, { month: 'long' }) : label
}

// How far back a group page's *first* bill fetch reaches, before it
// backfills the rest of the history in the background — a whole current
// calendar year plus a whole previous calendar year, a superset of what
// every granularity's current-vs-previous comparison needs. (The stats
// pages no longer use it: they read per-day totals from Postgres.)
export function getStatsWindowStart(now = new Date()) {
  return new Date(now.getFullYear() - 1, 0, 1)
}

// Narrows a bills/items/itemShares dataset down to only what falls inside
// [start, end). Passing nulls (the 'all time' case) returns everything
// unchanged.
export function filterByDateRange(bills, items, itemShares, start, end) {
  if (!start && !end) return { bills, items, itemShares }

  const filteredBills = bills.filter((b) => {
    const t = new Date(b.created_at).getTime()
    return (!start || t >= start.getTime()) && (!end || t < end.getTime())
  })
  const billIds = new Set(filteredBills.map((b) => b.id))
  const filteredItems = items.filter((it) => billIds.has(it.bill_id))
  const itemIds = new Set(filteredItems.map((it) => it.id))
  const filteredItemShares = itemShares.filter((s) => itemIds.has(s.item_id))

  return { bills: filteredBills, items: filteredItems, itemShares: filteredItemShares }
}

