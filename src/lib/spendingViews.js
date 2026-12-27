import { toDateInputValue } from './billDate'
import { getPeriodRange } from './timeRange'

// The three ways a stats page shows a period's spending, from one map of
// days (dailyMapFromAccountPayload/dailyMapFromGroupPayload): the ring only
// needs the period's totals, the columns need it cut into days or months,
// and the line needs the running total beside the period before.

const cents = (amount) => Math.round((amount || 0) * 100)
const dayOf = (key) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const nextDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
const monthStart = (d, by = 0) => new Date(d.getFullYear(), d.getMonth() + by, 1)

// Adds days up in whole cents: { total, categories: { [key]: cents } }.
function adder() {
  const sum = { total: 0, categories: {} }
  return {
    add(day) {
      if (!day) return
      sum.total += cents(day.total)
      for (const [key, amount] of Object.entries(day.categories || {})) sum.categories[key] = (sum.categories[key] || 0) + cents(amount)
    },
    read: () => ({
      total: sum.total / 100,
      categories: Object.fromEntries(Object.entries(sum.categories).map(([key, c]) => [key, c / 100])),
    }),
  }
}

// Point 0 is nothing yet; point n is everything up to and including day n.
function runningTotal(daily, start, until) {
  const sum = adder()
  const points = [{ date: start, ...sum.read() }]
  for (let d = start; d <= until; d = nextDay(d)) {
    sum.add(daily[toDateInputValue(d)])
    points.push({ date: d, ...sum.read() })
  }
  return points
}

const daysBetween = (start, end) => Math.round((end - start) / 86400000)

// The year before, a point for each day of this one, by the date: one of the
// two may have a 29 February the other hasn't.
function sameDates(before, start, days) {
  const year = start.getFullYear() - 1
  return Array.from({ length: days + 1 }, (_, n) => {
    if (n === 0) return before[0]
    const date = new Date(start.getFullYear(), 0, n)
    const lastOfMonth = new Date(year, date.getMonth() + 1, 0).getDate()
    return before[daysBetween(new Date(year, 0, 1), new Date(year, date.getMonth(), Math.min(date.getDate(), lastOfMonth))) + 1]
  })
}

export function buildSpendingViews(daily, { granularity, offset }) {
  const keys = Object.keys(daily).sort()
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const first = keys.length > 0 ? dayOf(keys[0]) : today
  let { start, end } = getPeriodRange(granularity, offset)
  if (granularity === 'all') {
    const last = keys.length > 0 ? dayOf(keys[keys.length - 1]) : today
    start = monthStart(first < today ? first : today)
    end = monthStart(last > today ? last : today, 1)
  }
  const lastIn = keys.filter((k) => dayOf(k) < end).pop()
  // Drawn up to today, or further for a bill dated ahead: the page's total
  // counts it, so the columns and the line have to as well.
  let until = lastIn && dayOf(lastIn) > today ? dayOf(lastIn) : today
  if (until >= end) until = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)

  const byDay = granularity === 'week' || granularity === 'month'
  const columns = []
  for (let d = start; d < end; ) {
    const next = byDay ? nextDay(d) : monthStart(d, 1)
    const sum = adder()
    for (let day = d; day < next && day <= until; day = nextDay(day)) sum.add(daily[toDateInputValue(day)])
    columns.push({
      date: d,
      ...sum.read(),
      ahead: d > until,
      going: d <= today && today < next, // the day or month we're in
      over: next <= today,
      early: next <= first, // before there was anything at all
    })
    d = next
  }

  const days = daysBetween(start, end)
  let before = null
  let beforeDays = 0
  if (granularity !== 'all') {
    const previous = getPeriodRange(granularity, offset - 1)
    if (keys.some((k) => dayOf(k) >= previous.start && dayOf(k) < previous.end)) {
      before = runningTotal(daily, previous.start, new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1))
      if (granularity === 'year') before = sameDates(before, start, days)
      beforeDays = before.length - 1
    }
  }
  return {
    granularity,
    byDay,
    columns,
    lastColumn: columns.findLastIndex((c) => !c.ahead),
    line: runningTotal(daily, start, until),
    before,
    days,
    // Both lines share one scale of days, so a day sits at the same place in
    // each even when one month is longer.
    span: Math.max(days, beforeDays),
  }
}

// What a point (of either kind) comes to for the picked categories, or in
// all when none is picked.
export function amountOf(point, picked) {
  if (picked.length === 0) return point.total
  return picked.reduce((sum, key) => sum + cents(point.categories[key]), 0) / 100
}

// The point of the period before that a day is compared with: the same day
// of the week, month or year, or the last one when that month is shorter.
export function twinOf(views, index) {
  const { before } = views
  return before && before[Math.min(index, before.length - 1)]
}

// A month's typical amount, for the dashed line: whole months only, from the
// first one with anything in it. Null for days, with too few to average, and
// below zero.
export function averageOf(views, picked) {
  if (views.byDay) return null
  const whole = views.columns.filter((c) => c.over && !c.early)
  if (whole.length < 2) return null
  const average = whole.reduce((sum, c) => sum + amountOf(c, picked), 0) / whole.length
  // More came back than was spent: there's no place on the scale for that.
  return average < 0 ? null : average
}

// The round figure at the top of a scale.
export function niceTop(most) {
  if (!(most > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(most))
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((n) => n * power).find((n) => n >= most - 1e-9) ?? 10 * power
}

// How high a column's pieces reach. A category given back more than was spent
// on it takes off the total but has no piece of its own, so that can be more
// than the total.
const stackOf = (column, picked) => {
  const amounts = Object.entries(column.categories)
  const rest = picked.length === 0 ? column.total - amounts.reduce((sum, [, amount]) => sum + amount, 0) : 0
  return amounts
    .filter(([key, amount]) => amount > 0 && (picked.length === 0 || picked.includes(key)))
    .reduce((sum, [, amount]) => sum + amount, Math.max(0, rest))
}

// The top of each picture's scale.
export const columnsTop = ({ columns }, picked) =>
  niceTop(Math.max(...columns.flatMap((c) => [amountOf(c, picked), stackOf(c, picked)])))
export const lineTop = ({ line, before }, picked) => niceTop(Math.max(...[...line, ...(before ?? [])].map((p) => amountOf(p, picked))))

// A scale's figure, short enough for the margin: "€300", "€2.50", "¥120k".
export function shortAmount(amount, format) {
  if (Math.abs(amount) < 10000) return format(amount).replace(/\.00$/, '')
  return `${format(Math.round(amount / 100) / 10).replace(/\.?0+$/, '')}k`
}

// The words under the columns: { at: 0 to 1 along the plot, name }.
export function axisNames({ granularity, columns }) {
  const at = (i) => (i + 0.5) / columns.length
  const month = (date, year) => date.toLocaleDateString(undefined, year ? { month: 'short', year: 'numeric' } : { month: 'short' })
  if (granularity === 'week') {
    return columns.map((c, i) => ({ index: i, at: at(i), name: c.date.toLocaleDateString(undefined, { weekday: 'short' }) }))
  }
  if (granularity === 'month') {
    return columns.map((c, i) => ({ index: i, at: at(i), name: String(i + 1) })).filter((_, i) => i % 7 === 0)
  }
  // Three letters each ("Sept" and "juil." are longer), so that twelve fit.
  if (granularity === 'year') return columns.map((c, i) => ({ index: i, at: at(i), name: month(c.date).slice(0, 3) }))
  // All time: about four across a phone, on round months ("Jan", "Jul").
  const every = [1, 2, 3, 6, 12, 24, 36, 60].find((n) => (n / columns.length) * 4.4 >= 1) ?? 120
  return columns
    .map((c, i) => ({ index: i, at: at(i), name: month(c.date, true), count: c.date.getFullYear() * 12 + c.date.getMonth() }))
    .filter((c) => c.count % every === 0 && (c.at < 0.96 || columns.length === 1))
    .map(({ index, at: place, name }) => ({ index, at: place, name }))
}

export const dayName = (date, withYear = false) =>
  date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) })

export const columnName = (views, column) =>
  views.byDay ? dayName(column.date) : column.date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

// "December", "2026", "the week", "all time": the period inside a sentence.
export function periodInWords(granularity, offset) {
  if (granularity === 'week') return 'the week'
  if (granularity === 'all') return 'all time'
  const { start, label } = getPeriodRange(granularity, offset)
  return granularity === 'month' ? start.toLocaleDateString(undefined, { month: 'long' }) : label
}

// A category's share of the ring, in percent.
export const ringPart = (amount, whole) => (whole > 0 ? (Math.max(0, amount) / whole) * 100 : 0)

// The category at a point of the ring, measured from its centre, or null
// for the middle, the empty part and anywhere outside.
export function sliceAt(x, y, slices, whole) {
  const away = Math.hypot(x, y)
  if (away <= 82 || away >= 134) return null
  const at = ((Math.atan2(x, -y) / Math.PI) * 50 + 100) % 100
  let upTo = 0
  for (const slice of slices) {
    upTo += ringPart(slice.amount, whole)
    if (at < upTo) return slice.key
  }
  return null
}
