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
export function periodOffset(granularity, date) {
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

// Same calendar-anchored, offset-paged idea as getPeriodRange, but for a
// fixed *span* of consecutive months rather than one calendar unit — used
// by the spending-graphs page's "Last N months" tab, where a single month
// or a whole year are already exactly what getPeriodRange itself covers.
// offset steps by one whole span at a time (offset -1 = the monthCount
// months immediately before the current span, contiguous with it, no gap
// or overlap) — same "page a whole period, not one unit within it"
// convention as month/year already use elsewhere in this app.
//
// offset 0's span always *ends* on the current calendar month (inclusive)
// — e.g. monthCount=4 in August gives May–August — since "last 4 months"
// means "up to and including now," not a span that stops short of it.
export function getMultiMonthRange(monthCount, offset) {
  const now = new Date()
  const endMonthIndex = now.getMonth() + offset * monthCount // 0-based, relative to now's year; may fall outside 0-11
  const start = new Date(now.getFullYear(), endMonthIndex - monthCount + 1, 1)
  const end = new Date(now.getFullYear(), endMonthIndex + 1, 1)
  const lastMonth = new Date(end.getFullYear(), end.getMonth() - 1, 1)

  const startLabel = start.toLocaleDateString(undefined, { month: 'short' })
  const endLabel = lastMonth.toLocaleDateString(undefined, { month: 'short' })
  const label =
    start.getFullYear() === lastMonth.getFullYear()
      ? `${startLabel} – ${endLabel} ${start.getFullYear()}`
      : `${startLabel} ${start.getFullYear()} – ${endLabel} ${lastMonth.getFullYear()}`

  return { start, end, label }
}

// How far back a group page's *first* bill fetch reaches, before it
// backfills the rest of the history in the background — a whole current
// calendar year plus a whole previous calendar year, a superset of what
// every granularity's current-vs-previous comparison needs. (The stats and
// graphs pages no longer use it: they read per-day totals from Postgres.)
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

