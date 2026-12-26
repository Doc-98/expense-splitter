import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchThresholds } from './thresholds'
import { fetchCategories } from './categories'
import { fetchAccountStats, deviceTimeZone } from './statsApi'
import { DEFAULT_CURRENCY } from './currency'
import {
  accountCurrencies,
  filterAccountPayloadByCurrency,
  makeSpendForRangeFromPayload,
  restrictAccountPayloadToGroup,
} from './statsPayload'
import { accountStatsPayloadCache, groupStatsPayloadCache, statsCacheKey } from './statsPayloadCache'
import { groupCategoriesCache } from './groupCategoriesCache'
import { useOnlineStatus } from './onlineStatus'
import { categoryColor } from './categoryPalette'
import { budgetComparisonRange } from './budgetPeriod'
import { budgetRows } from './budgets'
import { loadErrorMessage } from './loadErrorMessage'

// Rows and "here" amounts from the get_account_stats payload, the very one
// Your Stats uses: everywhere = every live group plus any left in the SAME
// currency as this group (so JPY spend never adds into an EUR budget cap);
// here = just this group's own days.
function buildBudgets({ payload, thresholds, groupCategories, groupId, budgetPeriod }) {
  const thisGroup = (payload?.groups || []).find((g) => g.id === groupId)
  if (!thisGroup) return null
  const groupCurrency = thisGroup.currency_code || DEFAULT_CURRENCY
  const scopedPayload = filterAccountPayloadByCurrency(payload, groupCurrency)
  const range = budgetComparisonRange(budgetPeriod)
  const everywhere = makeSpendForRangeFromPayload(scopedPayload)(range)
  const here = makeSpendForRangeFromPayload(restrictAccountPayloadToGroup(scopedPayload, groupId))(range)
  const thisGroupsCategories = new Set(groupCategories.map((c) => c.name.trim().toLowerCase()))
  const colorByKey = new Map((payload.categories || []).map((c) => [c.key, c.color]))
  const rows = budgetRows(thresholds, everywhere, budgetPeriod)
    .filter((row) => thisGroupsCategories.has(row.key))
    .map((row) => ({ ...row, color: categoryColor(colorByKey.get(row.key)) }))
  return {
    groupCurrency,
    isMultiCurrency: accountCurrencies(payload).length > 1,
    rows,
    hereByKey: Object.fromEntries(rows.map((row) => [row.key, here[row.key]?.amount || 0])),
  }
}

// Your own budgets for the categories a group has, measured exactly as Your
// stats measures them (your own share, this week or month, across every
// group and any you've left), plus how much of that was spent in this group.
// Loads its own data (get_account_stats, shared with Your stats through the
// payload cache), and only when you have budgets at all, so the rest of the
// page never waits on it. `budgets` is null until there are any to show;
// `error` only matters while it is.
export function useGroupBudgets({ groupId, budgetPeriod, enabled = true }) {
  const userId = useAuth()?.user?.id
  const active = enabled && Boolean(userId)
  const { isOnline } = useOnlineStatus()
  const [timeZone] = useState(deviceTimeZone)
  // Everything the rows are computed from. The payload doesn't depend on the
  // budget period, so toggling the period just recomputes below.
  const [data, setData] = useState(null) // { payload, thresholds, groupCategories }
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const key = statsCacheKey(userId, timeZone)
    const cachedAccount = accountStatsPayloadCache.get(key)
    const cachedGroupCategories =
      groupStatsPayloadCache.get(statsCacheKey(groupId, timeZone))?.categories ||
      groupCategoriesCache.get(groupId) ||
      null

    if (cachedAccount && cachedGroupCategories && (cachedAccount.thresholds || []).length > 0) {
      setData({
        payload: cachedAccount.payload,
        thresholds: cachedAccount.thresholds,
        groupCategories: cachedGroupCategories,
      })
    }

    if (!isOnline) {
      return () => {
        cancelled = true
      }
    }

    async function load() {
      const thresholds = await fetchThresholds(userId)
      if (thresholds.length === 0) return
      const cached = accountStatsPayloadCache.get(key)
      const groupCategoriesPromise = fetchCategories(groupId)
      const statsPromise = fetchAccountStats(supabase, timeZone)
      const settled = Promise.all([groupCategoriesPromise, statsPromise])
      settled.catch(() => {}) // surfaced below; this keeps the early await from leaving it unhandled

      // Same cache-then-revalidate as Your Stats, which shares this payload.
      if (cached) {
        const groupCategories = await groupCategoriesPromise
        if (!cancelled) setData({ payload: cached.payload, thresholds, groupCategories })
      }
      const [groupCategories, payload] = await settled
      accountStatsPayloadCache.set(key, { payload, thresholds })
      if (!cancelled) {
        setData({ payload, thresholds, groupCategories })
        setError(null)
      }
    }

    setError(null)
    load().catch((err) => !cancelled && setError(loadErrorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [groupId, userId, timeZone, isOnline, active])

  const budgets = useMemo(() => (data ? buildBudgets({ ...data, groupId, budgetPeriod }) : null), [data, groupId, budgetPeriod])

  return { budgets: budgets && budgets.rows.length > 0 ? budgets : null, error }
}
