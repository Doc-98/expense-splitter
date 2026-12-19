import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { computeSpendingTotals } from '../lib/settlement'
import { computeMyCategorySpend, mergeCategorySpend } from '../lib/categoryStats'
import { mergeCategoriesByName } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { fetchThresholds } from '../lib/thresholds'
import { fetchBillsForGroups } from '../lib/groupViewSnapshot'
import { fetchGroupBalances } from '../lib/groupBalances'
import { toWindowStart } from '../lib/groupStatsSnapshot'
import { overallBalanceFrom, totalsByBill } from '../lib/accountStatsMath'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { accountStatsCache } from '../lib/accountStatsCache'
import { getStatsPreferences } from '../lib/statsPreferences'
import { budgetComparisonRange } from '../lib/budgetPeriod'
import {
  budgetRows,
  budgetTrackRecord,
  describeTrackRecord,
  makeSpendForRange,
  BUDGET_HISTORY_MAX_STEPS,
  BUDGET_TRACK_RECORD_PERIODS,
} from '../lib/budgets'
import {
  getPeriodRange,
  filterByDateRange,
  sumDailyInRange,
  sumCategoryDailyInRange,
  monthlyFromDaily,
  getStatsWindowStart,
} from '../lib/timeRange'
import { deriveBillsItemsShares } from '../lib/deriveBillData'
import { comparePeriods } from '../lib/periodComparison'
import { formatAccountStatsRecap } from '../lib/recapText'
import TimeRangeSelector from '../components/TimeRangeSelector'
import ComparisonBadge from '../components/ComparisonBadge'
import ShareButton from '../components/ShareButton'
import { PrintableAccountStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { LineChartIcon, PieChartIcon } from '../components/icons'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import BudgetBars from '../components/BudgetBars'

function monthKey(dateStr) {
  const d = new Date(dateStr)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(key) {
  const [year, month] = key.split('-')
  const d = new Date(Number(year), Number(month) - 1, 1)
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

// Your own paid/consumed in one live group, out of an already date-filtered
// set of bills/items/shares spanning every group — what both the "By group"
// rows and the previous-period comparison need, per group.
function myGroupTotals(groupId, myId, { bills, items, itemShares }) {
  const groupBills = bills.filter((b) => b.group_id === groupId)
  const groupBillIds = new Set(groupBills.map((b) => b.id))
  const groupItems = items.filter((it) => groupBillIds.has(it.bill_id))
  const groupItemIds = new Set(groupItems.map((it) => it.id))
  const groupShares = itemShares.filter((s) => groupItemIds.has(s.item_id))
  return computeSpendingTotals({ bills: groupBills, items: groupItems, itemShares: groupShares })[myId]
}

export default function AccountStats() {
  const { user } = useAuth()
  const { format } = useCurrency()

  const [groups, setGroups] = useState([]) // currently active groups: [{ id, name }]
  // My own participant ID is a *different* group_members.id in every group
  // now (bills/items/payments reference that, not the account ID directly)
  // — so "which row is me" has to be looked up per group, not assumed to
  // be a single constant the way user.id used to be.
  const [myParticipantByGroup, setMyParticipantByGroup] = useState(new Map())
  const [rawBills, setRawBills] = useState([]) // includes group_id
  const [rawItems, setRawItems] = useState([])
  const [rawShares, setRawShares] = useState([])
  const [rawCategories, setRawCategories] = useState([]) // every category across all my active groups
  const [thresholds, setThresholds] = useState([])
  const [snapshots, setSnapshots] = useState([]) // departed groups' frozen records
  const [overallBalance, setOverallBalance] = useState(0)
  // Read once on mount — the lazy useState initializer form, so this never
  // re-reads localStorage on a later render. Always applied with offset 0;
  // "default" is a granularity (week/month/year/all), never a specific
  // frozen point in time.
  const [granularity, setGranularity] = useState(() => getStatsPreferences().defaultGranularity)
  const [offset, setOffset] = useState(0)
  // No setter — this page only ever reads it, same "read once on mount"
  // reasoning as granularity above. Both preferences are set exclusively
  // from Settings → Profile now, not from any control on this page itself.
  const [thresholdsPosition] = useState(() => getStatsPreferences().thresholdsPosition)
  const [budgetPeriod] = useState(() => getStatsPreferences().budgetPeriod)
  // Which week or month the Budgets section shows: 0 is the current one,
  // -1 the one before, and so on (its own ‹ › arrows, not the page's).
  const [budgetOffset, setBudgetOffset] = useState(0)
  const [error, setError] = useState(null)
  // 'loading' until the background backfill (see load() below) finishes,
  // 'complete' once every one of my groups' full history is in rawBills,
  // 'failed' if the backfill errored. The notice is gated on historyStatus
  // alone, not on isViewCovered like GroupStats.jsx — this page mixes
  // several groups' histories, and keeps the simpler rule.
  const [historyStatus, setHistoryStatus] = useState('loading')
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that, groups/snapshots are just their empty
  // initial values, and the page would claim "No stats yet" to someone
  // who has plenty. Shows a placeholder instead.
  const [loaded, setLoaded] = useState(false)
  const [historyWindowStart, setHistoryWindowStart] = useState(null)

  function applyRawBills(rawBillsData) {
    const { list, items, itemShares } = deriveBillsItemsShares(rawBillsData)
    setRawBills(
      list.map((b) => ({
        id: b.id,
        group_id: b.group_id,
        title: b.title,
        created_at: b.created_at,
        paid_by: b.paid_by,
        category_id: b.category_id,
        payers: b.payers,
      }))
    )
    setRawItems(items)
    setRawShares(itemShares)
  }

  // Bills come from get_group_bills (one call per group, in parallel), the
  // group page's own fast call, in two phases like GroupStats.jsx: a
  // "recent window" (this year plus last year — see getStatsWindowStart)
  // up front so the page renders immediately with correct numbers for any
  // of today's default views, then every group's complete history in the
  // background. With complete history already cached from a previous
  // visit, the complete lists are fetched in one go instead, so older
  // periods never briefly drop out.
  //
  // The overall balance doesn't wait on any of that: it's each group's
  // server-computed balance (get_group_balances, the same figure the group
  // page shows) plus any unsettled balance frozen from a group left.
  const load = useCallback(async () => {
    setError(null)
    try {
      const windowStart = getStatsWindowStart()
      const hadCompleteHistory = accountStatsCache.get(user.id)?.historyStatus === 'complete'
      if (!hadCompleteHistory) setHistoryWindowStart(windowStart)

      // None of these three depend on each other — group_members only needs
      // user.id, and thresholds/departure snapshots are scoped to the
      // account, not to any particular group — so all three fire at once
      // (everything below this needs groupIds, which only comes from the
      // first of these).
      const [memberResult, thresholdsData, snapshotResult] = await Promise.all([
        supabase.from('group_members').select('id, group_id').eq('user_id', user.id).eq('active', true),
        fetchThresholds(user.id),
        supabase.from('departure_snapshots').select('*').eq('user_id', user.id),
      ])
      if (memberResult.error) throw memberResult.error
      if (snapshotResult.error) throw snapshotResult.error
      const memberRows = memberResult.data

      const groupIds = (memberRows || []).map((r) => r.group_id)
      const participantByGroup = new Map((memberRows || []).map((r) => [r.group_id, r.id]))
      setMyParticipantByGroup(participantByGroup)
      setThresholds(thresholdsData)

      // Departed groups' frozen records — a group you're back in shouldn't
      // also show a stale snapshot, live data already covers it fully.
      const snapshotData = (snapshotResult.data || []).filter((s) => !groupIds.includes(s.group_id))
      setSnapshots(snapshotData)

      const [groupsResult, billsData, categoriesResult, balancesByGroup] = await Promise.all([
        groupIds.length
          ? supabase.from('groups').select('id, name').in('id', groupIds)
          : Promise.resolve({ data: [], error: null }),
        fetchBillsForGroups(supabase, groupIds, hadCompleteHistory ? {} : { since: windowStart }),
        // For the "Budgets" section below — every category across every
        // group I'm in (so same-named tags from different groups can be
        // merged, see mergeCategoriesByName).
        groupIds.length
          ? supabase
              .from('categories')
              .select('id, name, color')
              .in('group_id', groupIds)
              .order('created_at', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        Promise.all(groupIds.map((groupId) => fetchGroupBalances(supabase, groupId))),
      ])
      if (groupsResult.error) throw groupsResult.error
      if (categoriesResult.error) throw categoriesResult.error

      setGroups(groupsResult.data || [])
      applyRawBills(billsData)
      setRawCategories(categoriesResult.data || [])
      setOverallBalance(overallBalanceFrom(groupIds, participantByGroup, balancesByGroup, snapshotData))
      setLoaded(true)
      if (hadCompleteHistory) {
        setHistoryStatus('complete')
        return
      }

      try {
        applyRawBills(await fetchBillsForGroups(supabase, groupIds))
        setHistoryStatus('complete')
      } catch {
        // The recent window above is still shown, correctly, for anything
        // within it — this only means older history couldn't be reached, so
        // the "still loading" notice below stays up rather than
        // disappearing, but nothing already on screen is wrong.
        setHistoryStatus('failed')
      }
    } catch (err) {
      // Without this, a failure anywhere above (most likely: fetchThresholds
      // hitting a spending_thresholds table that doesn't exist yet on a
      // database that hasn't run supabase/migrations/20260820224234_thresholds.sql)
      // silently aborted the rest of load() with nothing shown — whatever
      // state had already been set before the failure just stayed on
      // screen, incomplete, with no indication anything had gone wrong.
      setError(loadErrorMessage(err))
    } finally {
      setLoaded(true)
    }
  }, [user.id])

  // Same cache-then-revalidate pattern as GroupView.jsx/GroupStats.jsx:
  // paint instantly from whatever Your Stats looked like last time this
  // page was open (if anything), then always fetch fresh anyway — a
  // revisit is never worse than today's plain reload, just sometimes
  // faster to first paint. Depends only on [user.id, load] (not on the
  // state it hydrates), so this fires once per account, not every time
  // load() finishes populating that same state — the write-back effect
  // just below stays in sync with it on every change instead.
  useEffect(() => {
    const cached = accountStatsCache.get(user.id)
    if (cached) {
      setGroups(cached.groups)
      setMyParticipantByGroup(cached.myParticipantByGroup)
      setRawBills(cached.rawBills)
      setRawItems(cached.rawItems)
      setRawShares(cached.rawShares)
      setRawCategories(cached.rawCategories)
      setThresholds(cached.thresholds)
      setSnapshots(cached.snapshots)
      setOverallBalance(cached.overallBalance)
      setHistoryStatus(cached.historyStatus)
      setHistoryWindowStart(toWindowStart(cached.historyWindowStart))
      setLoaded(true)
    }
    load()
  }, [user.id, load])

  useEffect(() => {
    if (!groups.length && !snapshots.length) return
    accountStatsCache.set(user.id, {
      groups,
      myParticipantByGroup,
      rawBills,
      rawItems,
      rawShares,
      rawCategories,
      thresholds,
      snapshots,
      overallBalance,
      historyStatus,
      historyWindowStart,
    })
  }, [
    user.id,
    groups,
    myParticipantByGroup,
    rawBills,
    rawItems,
    rawShares,
    rawCategories,
    thresholds,
    snapshots,
    overallBalance,
    historyStatus,
    historyWindowStart,
  ])

  // Unlike GroupStats.jsx, not gated on isViewCovered for the selected
  // period — overallBalance above is always on screen and always needs
  // full history, so as long as that backfill hasn't finished, the notice
  // stays up regardless of which period happens to be selected.
  const historyIncomplete = historyStatus !== 'complete' && Boolean(historyWindowStart)

  // Everything below is derived from the loaded data and the selected
  // periods, and memoized in independent pieces: stepping the Budgets
  // section's own arrows only recomputes the budget figures, stepping the
  // page's period only the period figures, and a re-render that changes
  // neither (an error message, a share sheet opening) recomputes nothing.
  const period = useMemo(() => getPeriodRange(granularity, offset), [granularity, offset])
  const { start, end, label, yearLabel } = period
  const { bills, items, itemShares } = useMemo(
    () => filterByDateRange(rawBills, rawItems, rawShares, period.start, period.end),
    [rawBills, rawItems, rawShares, period]
  )

  const { myParticipantIds, categoryNameById, categoryColorByKey } = useMemo(
    () => ({
      myParticipantIds: new Set(myParticipantByGroup.values()),
      categoryNameById: new Map(rawCategories.map((c) => [c.id, c.name])),
      categoryColorByKey: new Map(mergeCategoriesByName(rawCategories).map((c) => [c.name.toLowerCase(), c.color])),
    }),
    [myParticipantByGroup, rawCategories]
  )

  // Budgets follow their own period, not the selector above: the week or
  // month Settings → Budgets has set (lib/budgetPeriod.js), the current one
  // unless the Budgets section's own arrows have stepped back. The track
  // record always looks at the weeks or months before the current one.
  const spendForRange = useMemo(
    () =>
      makeSpendForRange({
        bills: rawBills,
        items: rawItems,
        itemShares: rawShares,
        myParticipantIds,
        categoryNameById,
        snapshots,
      }),
    [rawBills, rawItems, rawShares, myParticipantIds, categoryNameById, snapshots]
  )
  const budgetRange = useMemo(() => budgetComparisonRange(budgetPeriod, budgetOffset), [budgetPeriod, budgetOffset])
  const thresholdRows = useMemo(
    () =>
      budgetRows(thresholds, spendForRange(budgetRange), budgetPeriod).map((row) => ({
        ...row,
        color: categoryColor(categoryColorByKey.get(row.key)),
      })),
    [thresholds, spendForRange, budgetRange, budgetPeriod, categoryColorByKey]
  )
  const trackRecord = useMemo(
    () => budgetTrackRecord(thresholds, spendForRange, budgetPeriod),
    [thresholds, spendForRange, budgetPeriod]
  )
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'

  const showMonthly = granularity === 'all' || granularity === 'year'
  const monthlyRows = useMemo(() => {
    const monthly = {}
    const billTotalById = totalsByBill(items)
    for (const b of bills) {
      // Only counts bills *you* fronted — has to match what a departed
      // group's snapshot can supply below (just your own portion, by design),
      // or the chart would silently mix "everyone's spending" with "just my
      // spending" depending on whether a group happens to still be live.
      // On a multi-payer bill, "you fronted" means your own entry in
      // b.payers, not the bill's paid_by (which is null once a bill has any
      // payers rows at all).
      const myId = myParticipantByGroup.get(b.group_id)
      let myContribution = 0
      if (b.payers && b.payers.length > 0) {
        const mine = b.payers.find((p) => p.member_id === myId)
        if (mine) myContribution = Number(mine.amount)
      } else if (b.paid_by === myId) {
        myContribution = billTotalById.get(b.id) || 0
      }
      if (myContribution <= 0) continue
      const key = monthKey(b.created_at)
      monthly[key] = (monthly[key] || 0) + myContribution
    }
    for (const s of snapshots) {
      for (const [key, value] of Object.entries(monthlyFromDaily(s.daily_totals))) {
        monthly[key] = (monthly[key] || 0) + value
      }
    }
    return Object.entries(monthly).sort(([a], [b]) => (a > b ? -1 : 1))
  }, [bills, items, snapshots, myParticipantByGroup])
  const maxMonthly = Math.max(1, ...monthlyRows.map(([, v]) => v))

  const { byGroup, myTotals } = useMemo(() => {
    const activeGroupRows = groups.map((g) => {
      const myId = myParticipantByGroup.get(g.id)
      const totals = myGroupTotals(g.id, myId, { bills, items, itemShares }) || { paid: 0, consumed: 0 }
      return { id: g.id, name: g.name, left: false, ...totals }
    })

    const departedGroupRows = snapshots
      .map((s) => {
        const t = sumDailyInRange(s.daily_totals, start, end)
        return {
          id: s.group_id,
          snapshotId: s.id,
          name: s.group_name,
          left: true,
          balance: Number(s.balance),
          balanceSettled: s.balance_settled,
          ...t,
        }
      })
      .filter((g) => granularity === 'all' || g.paid > 0 || g.consumed > 0)

    const rows = [...activeGroupRows, ...departedGroupRows]

    // Rather than a separate merged computation across every group at once
    // (which can't work now — "my ID" differs per group, so there's no
    // single key to look up in a pooled result), the top summary is just the
    // sum of the already-correct, per-group rows above.
    const totals = rows.reduce(
      (acc, g) => ({ paid: acc.paid + g.paid, consumed: acc.consumed + g.consumed }),
      { paid: 0, consumed: 0 }
    )
    totals.paid = Math.round(totals.paid * 100) / 100
    totals.consumed = Math.round(totals.consumed * 100) / 100
    return { byGroup: rows, myTotals: totals }
  }, [groups, myParticipantByGroup, bills, items, itemShares, snapshots, start, end, granularity])

  // "Previous period" only means something for week/month/year — there's no
  // period before "all time" to compare against, same reasoning as
  // GroupStats.
  const canCompare = granularity !== 'all'

  const { paidComparison, consumedComparison, categoryRows } = useMemo(() => {
    // A departed group's category spend for a given range, combined across
    // every snapshot — a snapshot recorded before category tracking existed
    // simply has no `categories` key on any of its days and contributes
    // nothing here (see sumCategoryDailyInRange), so this stays correct for
    // a mix of old and new snapshots without any special-casing.
    function snapshotCategorySpendForRange(rangeStart, rangeEnd) {
      return snapshots.reduce(
        (acc, s) => mergeCategorySpend(acc, sumCategoryDailyInRange(s.daily_totals, rangeStart, rangeEnd)),
        {}
      )
    }

    // Same paid/consumed aggregation as byGroup/myTotals above (live groups'
    // computeSpendingTotals plus departed groups' sumDailyInRange), just for
    // an arbitrary range with no per-group rows kept around — only used
    // to get the *previous* period's totals to compare the current ones
    // against, so there's nothing here that needs its own table.
    function computeMyPaidConsumedForRange(filtered, rangeStart, rangeEnd) {
      let paid = 0
      let consumed = 0
      for (const g of groups) {
        const totals = myGroupTotals(g.id, myParticipantByGroup.get(g.id), filtered)
        paid += totals?.paid || 0
        consumed += totals?.consumed || 0
      }
      for (const s of snapshots) {
        const t = sumDailyInRange(s.daily_totals, rangeStart, rangeEnd)
        paid += t.paid
        consumed += t.consumed
      }
      return { paid: Math.round(paid * 100) / 100, consumed: Math.round(consumed * 100) / 100 }
    }

    // Category spend for whatever period is currently selected (independent
    // of the fixed-to-this-month threshold spend computed above) — always
    // shown, same as GroupStats' own "By category" section, whether or not
    // there's a previous period to compare against. Includes departed
    // groups' snapshots, same as the threshold spend above.
    const currentCategorySpend = mergeCategorySpend(
      computeMyCategorySpend({ bills, items, itemShares, myParticipantIds, categoryNameById }),
      snapshotCategorySpendForRange(start, end)
    )

    let paidCmp = null
    let consumedCmp = null
    let previousCategorySpend = {}
    if (canCompare) {
      const previousRange = getPeriodRange(granularity, offset - 1)
      const previousFiltered = filterByDateRange(rawBills, rawItems, rawShares, previousRange.start, previousRange.end)
      const previousTotals = computeMyPaidConsumedForRange(previousFiltered, previousRange.start, previousRange.end)
      paidCmp = comparePeriods(myTotals.paid, previousTotals.paid)
      consumedCmp = comparePeriods(myTotals.consumed, previousTotals.consumed)

      previousCategorySpend = mergeCategorySpend(
        computeMyCategorySpend({
          bills: previousFiltered.bills,
          items: previousFiltered.items,
          itemShares: previousFiltered.itemShares,
          myParticipantIds,
          categoryNameById,
        }),
        snapshotCategorySpendForRange(previousRange.start, previousRange.end)
      )
    }

    const rows = Object.entries(currentCategorySpend)
      .map(([key, { name, amount }]) => ({
        key,
        name,
        color: categoryColor(categoryColorByKey.get(key)),
        amount,
        comparison: canCompare ? comparePeriods(amount, previousCategorySpend[key]?.amount || 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount)
    return { paidComparison: paidCmp, consumedComparison: consumedCmp, categoryRows: rows }
  }, [
    bills,
    items,
    itemShares,
    myParticipantIds,
    categoryNameById,
    categoryColorByKey,
    snapshots,
    start,
    end,
    canCompare,
    granularity,
    offset,
    rawBills,
    rawItems,
    rawShares,
    groups,
    myParticipantByGroup,
    myTotals,
  ])
  const maxCategoryAmount = Math.max(1, ...categoryRows.map((c) => c.amount))

  // Feeds both the "Share as text" and "Download as PDF" recap options
  // (see ShareButton/PrintableAccountStatsRecap below) — one object, built
  // once from whatever's already on screen, same reasoning as GroupStats.jsx's
  // own `recap`.
  const recap = {
    periodLabel: yearLabel ? `${yearLabel} — ${label}` : label,
    paid: myTotals.paid,
    consumed: myTotals.consumed,
    overallBalance,
    categoryRows,
    byGroupRows: byGroup.map((g) => ({
      id: g.id,
      name: g.left ? `${g.name} (left)` : g.name,
      fronted: g.paid,
      share: g.consumed,
    })),
    monthlyRows: showMonthly ? monthlyRows.map(([key, amount]) => ({ key, label: monthLabel(key), amount })) : [],
  }

  async function markSettled(snapshotId) {
    const { error: settleError } = await supabase
      .from('departure_snapshots')
      .update({ balance_settled: true })
      .eq('id', snapshotId)
    if (settleError) {
      setError(settleError.message)
    } else {
      load()
    }
  }

  // Built once and placed at whichever end of the page thresholdsPosition
  // says — top (above the period selector) or bottom (after everything
  // else) — never in the middle, since every other section on this page
  // moves with the period selector and this one deliberately doesn't. A
  // third preference value, 'hidden', needs no branch of its own here —
  // it just matches neither check below, so thresholdsSection ends up
  // built but never actually placed anywhere on the page.
  // (Variable/preference names here stay "threshold" — see
  // statsPreferences.js — only the heading and links say "Budgets" now.)
  const thresholdsSection = thresholdRows.length > 0 && (
    <section className="stats-section">
      <h2 className="settings-section-title">Budgets</h2>
      <div className="time-range-nav">
        <button
          type="button"
          className="btn-icon"
          onClick={() => setBudgetOffset((o) => o - 1)}
          disabled={budgetOffset <= -BUDGET_HISTORY_MAX_STEPS[budgetPeriod]}
          aria-label={`Previous ${budgetUnit}`}
        >
          ‹
        </button>
        <span className="time-range-label-stack">
          {budgetRange.yearLabel && <span className="time-range-year mono">{budgetRange.yearLabel}</span>}
          <span className="time-range-label">{budgetRange.label}</span>
        </span>
        <button
          type="button"
          className="btn-icon"
          onClick={() => setBudgetOffset((o) => Math.min(0, o + 1))}
          disabled={budgetOffset >= 0}
          aria-label={`Next ${budgetUnit}`}
        >
          ›
        </button>
      </div>
      <BudgetBars rows={thresholdRows} />
      <table className="stats-table">
        <thead>
          <tr>
            <th>Budget</th>
            <th>
              Last {BUDGET_TRACK_RECORD_PERIODS} {budgetUnit}s
            </th>
          </tr>
        </thead>
        <tbody>
          {thresholdRows.map((t) => (
            <tr key={t.key}>
              <td>{t.name}</td>
              <td className={trackRecord[t.key] > 0 ? 'balance-negative' : undefined}>
                {describeTrackRecord(trackRecord[t.key], budgetPeriod)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted stats-note">
        {budgetPeriod === 'week' ? 'Weeks run Monday–Sunday. ' : ''}Always your own share, for the{' '}
        {budgetUnit} picked here rather than the page&rsquo;s own period; past {budgetUnit}s are
        compared with each budget as it is today. Manage budgets, or
        switch between weekly and monthly, from{' '}
        <strong><Link to="/settings?section=budgets">Settings → Budgets</Link></strong>; where this
        section sits on the page is set from{' '}
        <strong><Link to="/settings?section=layout">Settings → Layout</Link></strong>.
      </p>
    </section>
  )

  return (
    <div className="page page-wide">
      <header className="page-header">
        <BackButton to="/" label="Groups" />
        <h1>Your stats</h1>
        {/* Share (icon mode, same as GroupView.jsx's header) sits left of
            Graphs — the two are the only header controls here, so
            menuAlign="right" (its popover opening from the right edge)
            keeps it from spilling past the page edge the way it would
            opening left of a button already near the right side. */}
        <ShareButton
          icon
          menuAlign="right"
          label="Share recap"
          title="Your stats"
          getText={() => formatAccountStatsRecap(recap, format)}
        />
        {/* Sized up a little from the default 20px (LineChartIcon's thin
            diagonal line covers less of its own viewBox than ShareIcon's
            three circles do of theirs, so the same nominal size reads as
            less "there") — .page-header centers every icon button in the
            row regardless of size, so this doesn't need its own alignment
            class the way it once did. */}
        <Link to="/stats/graphs" className="icon-btn" aria-label="See graphs" title="See graphs">
          <LineChartIcon size={26} />
        </Link>
      </header>

      {/* Rendered above the groups.length check below, not inside it — a
          failed load() leaves groups at its empty initial state, and that
          check alone would otherwise show "Join or create a group" instead
          of the actual error, which is exactly the kind of silently
          misleading result this is meant to prevent. */}
      {error && <p className="status-error">Couldn't load your stats: {error}</p>}
      {historyIncomplete && (
        <p className="muted">
          {historyStatus === 'failed'
            ? "Couldn't load your full history, so the numbers below may be incomplete — try refreshing."
            : 'Still loading your full history — the numbers below may be incomplete until it finishes.'}
        </p>
      )}

      {!loaded ? (
        <StatsSkeleton label="Loading your stats…" />
      ) : groups.length === 0 && snapshots.length === 0 ? (
        <EmptyState
          icon={PieChartIcon}
          title="No stats yet"
          action={
            <Link to="/" className="btn-secondary">
              Go to your groups
            </Link>
          }
        >
          Stats appear once you're in a group with some bills.
        </EmptyState>
      ) : (
        <>
          {thresholdsPosition === 'top' && thresholdsSection}

          <TimeRangeSelector
            granularity={granularity}
            setGranularity={setGranularity}
            offset={offset}
            setOffset={setOffset}
            label={label}
            yearLabel={yearLabel}
          />

          <div className="stats-summary">
            <div className="stats-summary-item">
              <span className="stats-summary-value mono">{format(myTotals.paid)}</span>
              <span className="muted">you fronted</span>
              {paidComparison && <ComparisonBadge comparison={paidComparison} />}
            </div>
            <div className="stats-summary-item">
              <span className="stats-summary-value mono">{format(myTotals.consumed)}</span>
              <span className="muted">your share</span>
              {consumedComparison && <ComparisonBadge comparison={consumedComparison} />}
            </div>
            <div className="stats-summary-item">
              <span className={`stats-summary-value mono ${overallBalance < 0 ? 'balance-negative' : 'balance-positive'}`}>
                {overallBalance >= 0 ? '+' : ''}
                {format(overallBalance)}
              </span>
              <span className="muted">overall balance (now)</span>
            </div>
          </div>
          <p className="muted stats-note">
            The first two numbers are for the period selected above, and include groups you've since
            left. Overall balance is always right-now, not scoped to a time period — including any
            not-yet-settled balance frozen from a group you've left.
          </p>

          {/* One <section> per heading, so a tablet or laptop can set them
              out two to a row (.stats-grid, see pages/stats.css). */}
          <div className="stats-grid">
          {categoryRows.length > 0 && (
            <section className="stats-section">
              <h2 className="settings-section-title">By category</h2>
              <div className="stats-bars">
                {categoryRows.map((c) => (
                  <div key={c.key} className="stats-bar-group">
                    <div className="stats-bar-row">
                      <span className="stats-bar-label">
                        <span className="category-dot" style={{ background: c.color }} />
                        {c.name}
                      </span>
                      <div className="stats-bar-track">
                        <div
                          className="stats-bar-fill"
                          style={{ width: `${(c.amount / maxCategoryAmount) * 100}%`, background: c.color }}
                        />
                      </div>
                      <span className="mono stats-bar-value">{format(c.amount)}</span>
                    </div>
                    {c.comparison && <ComparisonBadge comparison={c.comparison} />}
                  </div>
                ))}
              </div>
              <p className="muted stats-note">
                For the period selected above, and your own share only — same as the summary
                numbers, including departed groups. The one exception is a group left before this
                breakdown existed: its snapshot has no category data for that period to draw from,
                so it's missing here even though its total still counts in the summary above.
              </p>
            </section>
          )}

          <section className="stats-section">
          <h2 className="settings-section-title">By group</h2>
          <table className="stats-table">
            <thead>
              <tr>
                <th>Group</th>
                <th>Fronted</th>
                <th>Your share</th>
              </tr>
            </thead>
            <tbody>
              {byGroup.map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.left ? (
                      <span className="muted">{g.name} (left)</span>
                    ) : (
                      <Link to={`/groups/${g.id}/stats`}>{g.name}</Link>
                    )}
                    {g.left && !g.balanceSettled && Math.abs(g.balance) > 0.01 && (
                      <>
                        <span className={`stale-balance mono ${g.balance < 0 ? 'balance-negative' : 'balance-positive'}`}>
                          {g.balance >= 0 ? '+' : ''}
                          {format(g.balance)} left unsettled
                        </span>
                        <button type="button" className="btn-link" onClick={() => markSettled(g.snapshotId)}>
                          Mark settled
                        </button>
                      </>
                    )}
                  </td>
                  <td className="mono">{format(g.paid)}</td>
                  <td className="mono">{format(g.consumed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </section>

          {showMonthly && monthlyRows.length > 0 && (
            <section className="stats-section">
              <h2 className="settings-section-title">By month (fronted)</h2>
              <div className="stats-bars">
                {monthlyRows.map(([key, value]) => (
                  <div key={key} className="stats-bar-row">
                    <span className="stats-bar-label">{monthLabel(key)}</span>
                    <div className="stats-bar-track">
                      <div className="stats-bar-fill" style={{ width: `${(value / maxMonthly) * 100}%` }} />
                    </div>
                    <span className="mono stats-bar-value">{format(value)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {thresholdsPosition === 'bottom' && thresholdsSection}
          </div>

          <PrintableAccountStatsRecap recap={recap} />
        </>
      )}
    </div>
  )
}
