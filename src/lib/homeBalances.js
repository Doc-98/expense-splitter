import { supabase } from '../supabaseClient'
import { DEFAULT_CURRENCY } from './currency'
import { createLruCache } from './lruCache'
import { fetchPeopleByGroup } from './members'
import { deviceTimeZone, fetchAccountStats } from './statsApi'

// What the home page says about money, from the get_account_stats payload
// (integer cents throughout): where you stand in each group, and across all
// of them, one line per currency since currencies are never added together.
//
// A group you've left with a balance still open counts towards the total,
// the same as on Your stats, and `left` says how many there are, since no
// card on the page would explain them. The personal space is never a debt.
export function homeBalances(payload) {
  const byGroup = {}
  const totals = new Map()
  const add = (code, cents, left) => {
    const total = totals.get(code) || { code, owed: 0, owe: 0, left: 0 }
    if (cents > 0) total.owed += cents
    else total.owe -= cents
    if (left) total.left += 1
    totals.set(code, total)
  }
  for (const g of payload?.groups || []) {
    if (g.is_personal) continue
    const code = g.currency_code || DEFAULT_CURRENCY
    byGroup[g.id] = { cents: g.balance, code }
    add(code, g.balance, false)
  }
  for (const d of payload?.departed || []) {
    if (!d.balance_settled && d.balance !== 0) add(d.currency_code || DEFAULT_CURRENCY, d.balance, true)
  }
  return { byGroup, totals: [...totals.values()] }
}

// Painted straight away on the next visit, then replaced by a fresh fetch,
// like every other page's cache. One account, so one entry.
export const homeBalancesCache = createLruCache(1, 'spesa-cache-home-balances')
export const HOME_BALANCES_KEY = 'mine'

// Everything the home page shows besides the list of groups itself:
// balances, who's in each group, and which months have spending (for the
// month story). Throws on failure.
export async function fetchHomeDetails(groupIds) {
  const [payload, people] = await Promise.all([
    fetchAccountStats(supabase, deviceTimeZone()),
    fetchPeopleByGroup(groupIds),
  ])
  const months = new Set()
  // Groups you've left count too, as they do in the story itself.
  const days = [...(payload?.days || []), ...(payload?.departed || []).flatMap((d) => d.days || [])]
  for (const day of days) if (day.consumed > 0) months.add(day.day.slice(0, 7))
  const details = { ...homeBalances(payload), people, months: [...months] }
  homeBalancesCache.set(HOME_BALANCES_KEY, details)
  return details
}
