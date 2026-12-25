import {
  accountCurrencies,
  accountStatsForRange,
  dailyMapFromAccountPayload,
  dayInRange,
  filterAccountPayloadByCurrency,
} from './statsPayload'
import { comparePeriods } from './periodComparison'

// The figures behind "Your month" (pages/MonthStory.jsx), from the same
// get_account_stats payload as Your stats, so the two always agree. Every
// amount is your own share, never what you fronted. Months are written
// "2026-11" and cut in the device's own calendar, like everywhere else.

const BARS = 6
const TOP_CATEGORIES = 5

export const monthKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
export const isMonthKey = (key) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key || '')

const startOf = (key, offset = 0) => {
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month - 1 + offset, 1)
}
export const monthRange = (key, offset = 0) => ({ start: startOf(key, offset), end: startOf(key, offset + 1) })
export const lastMonthKey = (now = new Date()) => monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1))
export const monthName = (key, now = new Date()) => {
  const start = startOf(key)
  const sameYear = start.getFullYear() === now.getFullYear()
  // Last December needs no year in January.
  const recent = sameYear || now - start < 1000 * 60 * 60 * 24 * 200
  return start.toLocaleDateString(undefined, recent ? { month: 'long' } : { month: 'long', year: 'numeric' })
}

// The month's main currency: the one you spent in on most days. The others
// get a line at the end, never a sum.
function currenciesByUse(payload, range) {
  return accountCurrencies(payload)
    .map((code) => {
      const own = filterAccountPayloadByCurrency(payload, code)
      const days = Object.entries(dailyMapFromAccountPayload(own)).filter(([day, d]) => d.total > 0 && dayInRange(day, range))
      return { code, own, days: days.length }
    })
    .filter((c) => c.days > 0)
    .sort((a, b) => b.days - a.days)
}

// null when nothing was spent that month.
export function buildMonthStory(payload, month, now = new Date()) {
  const range = monthRange(month)
  const [main, ...others] = currenciesByUse(payload, range)
  if (!main) return null

  const stats = accountStatsForRange(main.own, range)
  const ongoing = month === monthKey(now)
  const colours = new Map((payload.categories || []).map((c) => [c.key, c.color]))
  const categories = Object.entries(stats.categories)
    .filter(([, c]) => c.amount > 0)
    .map(([key, c]) => ({ key, name: c.name, color: colours.get(key) ?? null, amount: c.amount }))
    .sort((a, b) => b.amount - a.amount)

  const shareOf = (offset) => accountStatsForRange(main.own, monthRange(month, offset)).consumed
  const months = Array.from({ length: BARS }, (_, i) => {
    const offset = i - BARS + 1
    return {
      key: monthKey(startOf(month, offset)),
      label: startOf(month, offset).toLocaleDateString(undefined, { month: 'short' }),
      amount: shareOf(offset),
    }
  })
  // A month still going on can't be compared with a whole one.
  const before = ongoing ? null : comparePeriods(stats.consumed, months.at(-2).amount)

  return {
    month,
    name: monthName(month, now),
    ongoing,
    currency: main.code,
    share: stats.consumed,
    fronted: stats.paid,
    days: main.days,
    // Bars before the first month with any spending would only be blanks.
    months: months.slice(Math.max(0, months.findIndex((m) => m.amount > 0))),
    change:
      before && before.changePercent !== null
        ? { percent: Math.round(before.changePercent), than: monthName(months.at(-2).key, now) }
        : null,
    categories: categories.slice(0, TOP_CATEGORIES),
    // Only "Uncategorized" says nothing worth a page.
    hasCategories: categories.some((c) => c.key !== 'uncategorized'),
    others: others.map(({ code, own }) => ({ code, share: accountStatsForRange(own, range).consumed })),
  }
}
