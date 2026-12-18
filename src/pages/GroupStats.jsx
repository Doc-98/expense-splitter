import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { fetchAllGroupMembers } from '../lib/members'
import { fetchCategories } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { fetchGroupBills } from '../lib/groupViewSnapshot'
import { statsRawFromBills, toWindowStart } from '../lib/groupStatsSnapshot'
import { totalsByBill } from '../lib/accountStatsMath'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { groupStatsCache } from '../lib/groupStatsCache'
import { computeSpendingTotals } from '../lib/settlement'
import { computeCategoryTotals } from '../lib/categoryStats'
import { getPeriodRange, filterByDateRange, getStatsWindowStart, isViewCovered } from '../lib/timeRange'
import { comparePeriods } from '../lib/periodComparison'
import { getStatsPreferences } from '../lib/statsPreferences'
import { formatGroupStatsRecap } from '../lib/recapText'
import { useCurrency } from '../context/CurrencyContext'
import TimeRangeSelector from '../components/TimeRangeSelector'
import GroupBudgetsSection from '../components/GroupBudgetsSection'
import ComparisonBadge from '../components/ComparisonBadge'
import ShareButton from '../components/ShareButton'
import { PrintableGroupStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { LineChartIcon, PieChartIcon } from '../components/icons'
import { isNotFoundError } from '../lib/notFound'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'

function monthKey(dateStr) {
  const d = new Date(dateStr)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(key) {
  const [year, month] = key.split('-')
  const d = new Date(Number(year), Number(month) - 1, 1)
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export default function GroupStats() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { format } = useCurrency()

  // Only ever used for the printable/text recap's own title ("Stats —
  // {name}") — the page itself never shows it, relying on the nav context
  // you arrived through instead. Not worth its own cache-hydrated loading
  // state on top of that; empty just means the recap's header is briefly
  // titled "Stats" alone until this resolves.
  const [groupName, setGroupName] = useState('')
  const [isPersonal, setIsPersonal] = useState(false)
  const [members, setMembers] = useState([])
  const [categories, setCategories] = useState([])
  const [rawBills, setRawBills] = useState([])
  const [rawItems, setRawItems] = useState([])
  const [rawShares, setRawShares] = useState([])
  // Same shared, per-device preference Your Stats reads/writes (see
  // src/lib/statsPreferences.js) — deliberately one preference, not a
  // separate one per group: "default period on load" is how you like to
  // look at spending in general, and it should behave identically no
  // matter which stats page you land on.
  const [granularity, setGranularity] = useState(() => getStatsPreferences().defaultGranularity)
  const [offset, setOffset] = useState(0)
  // Your own budgets for this group's categories, at the same end of the
  // page as on Your Stats (Settings → Layout), or nowhere.
  const [{ thresholdsPosition, budgetPeriod }] = useState(() => getStatsPreferences())
  const budgetsSection = thresholdsPosition !== 'hidden' && (
    <GroupBudgetsSection groupId={groupId} budgetPeriod={budgetPeriod} />
  )
  const [error, setError] = useState(null)
  // 'loading' until the background backfill (see load() below) finishes,
  // 'complete' once this group's full history is in rawBills, 'failed' if
  // the backfill itself errored (the recent window it already has stays
  // shown either way — this only ever adds to what's on screen, never
  // takes anything away). historyWindowStart is the actual boundary the
  // *current* rawBills data was fetched from — needed by isViewCovered
  // below to know whether the selected period is fully within it.
  const [historyStatus, setHistoryStatus] = useState('loading')
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that every figure below would read as a
  // confident zero. Shows a placeholder instead.
  const [loaded, setLoaded] = useState(false)
  const [historyWindowStart, setHistoryWindowStart] = useState(null)

  const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Someone'

  function applyRawBills(rawBillsData) {
    const { rawBills: nextBills, rawItems: nextItems, rawShares: nextShares } = statsRawFromBills(rawBillsData)
    setRawBills(nextBills)
    setRawItems(nextItems)
    setRawShares(nextShares)
  }

  // A failed fetch here used to just leave every number on this page at its
  // initial empty-array default — indistinguishable from "this group
  // genuinely has no bills for that period." Now it surfaces instead.
  //
  // Bills come from get_group_bills (the group page's own single fast call).
  // Normally this page already painted from groupStatsCache — filled by the
  // group page itself (see groupStatsSnapshot.js) — and this is only the
  // background refresh: with complete history already on screen, it
  // re-fetches the complete list in one go, so older periods never
  // briefly drop out. With nothing complete cached yet (a link straight to
  // this page), it first fetches a "recent window" (this year plus last
  // year — see getStatsWindowStart) so the page renders right away with
  // correct numbers for today's default views, then the complete history
  // in the background; isViewCovered (below, in render) is how the page
  // knows whether the selected period needs that second step first.
  const load = useCallback(async () => {
    try {
      const windowStart = getStatsWindowStart()
      const hadCompleteHistory = groupStatsCache.get(groupId)?.historyStatus === 'complete'
      if (!hadCompleteHistory) setHistoryWindowStart(windowStart)

      // Members, categories, the group's own name, and the bills don't
      // depend on each other — fetch all four at once.
      const [membersData, categoriesData, groupResult, billsData] = await Promise.all([
        fetchAllGroupMembers(groupId),
        fetchCategories(groupId),
        supabase.from('groups').select('name, is_personal').eq('id', groupId).single(),
        fetchGroupBills(supabase, groupId, hadCompleteHistory ? {} : { since: windowStart }),
      ])
      // Already gone (deleted elsewhere while this page was open) — bounce
      // back rather than sink the rest of this load into a page with
      // nothing left to show stats for.
      if (isNotFoundError(groupResult.error)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      if (groupResult.error) throw groupResult.error
      setMembers(membersData)
      setCategories(categoriesData)
      if (groupResult.data) {
        setGroupName(groupResult.data.name)
        setIsPersonal(groupResult.data.is_personal)
      }
      applyRawBills(billsData)
      setError(null)
      setLoaded(true)
      if (hadCompleteHistory) {
        setHistoryStatus('complete')
        return
      }

      try {
        applyRawBills(await fetchGroupBills(supabase, groupId))
        setHistoryStatus('complete')
      } catch {
        // The recent window above is still shown, correctly, for anything
        // within it — this only means older history couldn't be reached,
        // so the "still loading" notice below stays up rather than
        // disappearing, but nothing already on screen is wrong.
        setHistoryStatus('failed')
      }
    } catch (err) {
      setError(loadErrorMessage(err))
    } finally {
      setLoaded(true)
    }
  }, [groupId, navigate])

  // Same cache-then-revalidate pattern as GroupView.jsx: paint instantly
  // from whatever this group's stats looked like last time this page was
  // open (if anything), then always fetch fresh anyway — a revisit is
  // never worse than today's plain reload, just sometimes faster to first
  // paint. See groupStatsCache.js/lruCache.js for why this is a plain
  // in-memory, session-only cache rather than anything persisted. Depends
  // only on [groupId, load] (not on the state it hydrates) so this fires
  // once per group visit, not every time load() finishes populating that
  // same state — the write-back effect just below is what stays in sync
  // with it on every change instead.
  useEffect(() => {
    const cached = groupStatsCache.get(groupId)
    if (cached) {
      setGroupName(cached.groupName || '')
      setIsPersonal(cached.isPersonal || false)
      setMembers(cached.members)
      setCategories(cached.categories)
      setRawBills(cached.rawBills)
      setRawItems(cached.rawItems)
      setRawShares(cached.rawShares)
      setHistoryStatus(cached.historyStatus)
      setHistoryWindowStart(toWindowStart(cached.historyWindowStart))
      setLoaded(true)
    }
    load()
  }, [groupId, load])

  useEffect(() => {
    if (!members.length) return
    groupStatsCache.set(groupId, {
      groupName,
      isPersonal,
      members,
      categories,
      rawBills,
      rawItems,
      rawShares,
      historyStatus,
      historyWindowStart,
    })
  }, [groupId, groupName, isPersonal, members, categories, rawBills, rawItems, rawShares, historyStatus, historyWindowStart])

  // Whether the currently selected period (and its "previous period"
  // comparison, if it has one) is fully covered by whatever's actually in
  // rawBills right now — true once history is 'complete', or true earlier
  // if the view just happens to fall entirely within the recent window
  // already fetched. Only matters while historyWindowStart is known at
  // all; before that (the very first moment this page has fetched
  // nothing yet) there's nothing meaningful to compare against.
  const historyGapAffectsView =
    historyStatus !== 'complete' && Boolean(historyWindowStart) && !isViewCovered(granularity, offset, historyWindowStart)

  // Derived from the loaded data and the selected period, memoized so a
  // re-render that changes neither (an error message, a share sheet
  // opening) doesn't re-filter and re-total every bill in the group.
  const period = useMemo(() => getPeriodRange(granularity, offset), [granularity, offset])
  const { label, yearLabel } = period
  const { bills, items, itemShares } = useMemo(
    () => filterByDateRange(rawBills, rawItems, rawShares, period.start, period.end),
    [rawBills, rawItems, rawShares, period]
  )
  const totals = useMemo(() => computeSpendingTotals({ bills, items, itemShares }), [bills, items, itemShares])

  const billTotals = useMemo(() => {
    const billTotalById = totalsByBill(items)
    return bills.map((b) => ({
      id: b.id,
      title: b.title,
      created_at: b.created_at,
      paid_by: b.paid_by,
      payers: b.payers,
      total: billTotalById.get(b.id) || 0,
    }))
  }, [bills, items])

  const groupTotal = useMemo(() => billTotals.reduce((sum, b) => sum + b.total, 0), [billTotals])
  const billCount = billTotals.length
  const avgBill = billCount ? groupTotal / billCount : 0

  // "Previous period" only means something for week/month/year — there's
  // no period before "all time" to compare against, so the comparison
  // simply doesn't appear in that view rather than showing something
  // meaningless.
  const canCompare = granularity !== 'all'
  const { overallComparison, categoryRows } = useMemo(() => {
    const categoryTotals = computeCategoryTotals({ bills, items })
    let comparison = null
    let previousCategoryTotals = {}
    if (canCompare) {
      const previousRange = getPeriodRange(granularity, offset - 1)
      const previousFiltered = filterByDateRange(rawBills, rawItems, rawShares, previousRange.start, previousRange.end)
      const previousGroupTotal = previousFiltered.items.reduce((sum, it) => sum + Number(it.total_price), 0)
      comparison = comparePeriods(groupTotal, previousGroupTotal)
      previousCategoryTotals = computeCategoryTotals({ bills: previousFiltered.bills, items: previousFiltered.items })
    }

    const categoryById = new Map(categories.map((c) => [c.id, c]))
    const rows = Object.entries(categoryTotals)
      .map(([categoryId, amount]) => ({
        id: categoryId,
        name: categoryId === 'uncategorized' ? 'Uncategorized' : categoryById.get(categoryId)?.name || 'Uncategorized',
        color: categoryColor(categoryById.get(categoryId)?.color),
        amount,
        comparison: canCompare ? comparePeriods(amount, previousCategoryTotals[categoryId] || 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount)
    return { overallComparison: comparison, categoryRows: rows }
  }, [bills, items, canCompare, granularity, offset, rawBills, rawItems, rawShares, groupTotal, categories])
  const maxCategoryAmount = Math.max(1, ...categoryRows.map((c) => c.amount))

  // A month-by-month breakdown only makes sense when the view already spans
  // multiple months — showing it while already looking at a single week or
  // month would just be one lonely bar.
  const showMonthly = granularity === 'all' || granularity === 'year'
  const monthlyRows = useMemo(() => {
    const monthly = {}
    for (const b of billTotals) {
      const key = monthKey(b.created_at)
      monthly[key] = (monthly[key] || 0) + b.total
    }
    return Object.entries(monthly).sort(([a], [b]) => (a > b ? -1 : 1))
  }, [billTotals])
  const maxMonthly = Math.max(1, ...monthlyRows.map(([, v]) => v))

  const biggestBills = useMemo(() => [...billTotals].sort((a, b) => b.total - a.total).slice(0, 5), [billTotals])

  const peopleWithData = useMemo(() => members.filter((m) => totals[m.id]), [members, totals])

  // Feeds both the "Share as text" and "Download as PDF" recap options
  // (see ShareButton/PrintableGroupStatsRecap below) — one object, built
  // once from whatever's already on screen, rather than each of those two
  // re-deriving the same rows in its own format.
  const recap = {
    groupName,
    periodLabel: yearLabel ? `${yearLabel} — ${label}` : label,
    groupTotal,
    billCount,
    avgBill,
    peopleRows: peopleWithData.map((m) => ({
      id: m.id,
      name: m.name,
      fronted: totals[m.id]?.paid || 0,
      share: totals[m.id]?.consumed || 0,
    })),
    categoryRows,
    monthlyRows: showMonthly ? monthlyRows.map(([key, amount]) => ({ key, label: monthLabel(key), amount })) : [],
    biggestBills: biggestBills.map((b) => ({
      id: b.id,
      title: b.title,
      paidByLabel: b.payers?.length > 0 ? b.payers.map((p) => nameOf(p.member_id)).join(', ') : nameOf(b.paid_by),
      total: b.total,
    })),
  }

  return (
    <div className="page page-wide">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}`} />
        <div className="page-header-titles">
          <h1>Group Stats</h1>
          {groupName && <p className="page-header-subtitle">{groupName}</p>}
        </div>
        {/* Share (icon mode, same as GroupView.jsx's header) sits left of
            Graphs — see the identical comment on AccountStats.jsx's own
            header for why menuAlign="right". */}
        <ShareButton
          icon
          menuAlign="right"
          label="Share recap"
          title={`Stats — ${groupName || 'group'}`}
          getText={() => formatGroupStatsRecap(recap, format)}
        />
        {/* Sized up a little from the default 20px (LineChartIcon's thin
            diagonal line covers less of its own viewBox than ShareIcon's
            three circles do of theirs, so the same nominal size reads as
            less "there") — .page-header centers every icon button in the
            row regardless of size, so this doesn't need its own alignment
            class the way it once did. */}
        <Link to={`/groups/${groupId}/stats/graphs`} className="icon-btn" aria-label="See graphs" title="See graphs">
          <LineChartIcon size={26} />
        </Link>
      </header>

      {error && <p className="status-error">Couldn't load stats: {error}</p>}
      {historyGapAffectsView && (
        <p className="muted">
          {historyStatus === 'failed'
            ? "Couldn't load this group's full history, so numbers for this period may be incomplete — try refreshing."
            : "Still loading this group's full history — numbers for this period may be incomplete until it finishes."}
        </p>
      )}

      {!loaded ? (
        <StatsSkeleton label="Loading stats…" />
      ) : (
        <>
        {thresholdsPosition === 'top' && budgetsSection}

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
            <span className="stats-summary-value mono">{format(groupTotal)}</span>
            <span className="muted">total spent</span>
            {overallComparison && <ComparisonBadge comparison={overallComparison} />}
          </div>
          <div className="stats-summary-item">
            <span className="stats-summary-value mono">{billCount}</span>
            <span className="muted">bills</span>
          </div>
          <div className="stats-summary-item">
            <span className="stats-summary-value mono">{format(avgBill)}</span>
            <span className="muted">avg. bill</span>
          </div>
        </div>

        {/* "Fronted" vs. "their share" only ever tells you something once
            there's more than one person for them to differ between — with
            just you in a personal space the two columns are always
            identical, and the gap this table exists to surface (what the
            settle-up on the group page is for) doesn't exist here. */}
        {/* One <section> per heading, so a tablet or laptop can set them
            out two to a row (.stats-grid, see pages/stats.css). */}
        <div className="stats-grid">
        {!isPersonal && (
          <section className="stats-section">
            <h2 className="settings-section-title">By person</h2>
            {peopleWithData.length === 0 && (
              <EmptyState icon={PieChartIcon} title="No spending in this period">
                Pick another period above to see who spent what.
              </EmptyState>
            )}
            {peopleWithData.length > 0 && (
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Fronted</th>
                    <th>Their share</th>
                  </tr>
                </thead>
                <tbody>
                  {peopleWithData.map((m) => (
                    <tr key={m.id}>
                      <td>
                        {m.name}
                        {m.isGuest && <span className="muted"> (guest)</span>}
                        {!m.active && <span className="muted"> (left)</span>}
                      </td>
                      <td className="mono">{format(totals[m.id]?.paid || 0)}</td>
                      <td className="mono">{format(totals[m.id]?.consumed || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="muted stats-note">
              "Fronted" is what they've paid at checkout. "Their share" is what they've actually
              consumed — these rarely match, that gap is exactly what the settle-up on the group
              page is for.
            </p>
          </section>
      )}

      {categoryRows.length > 0 && (
        <section className="stats-section">
          <h2 className="settings-section-title">By category</h2>
          <div className="stats-bars">
            {categoryRows.map((c) => (
              <div key={c.id} className="stats-bar-group">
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
        </section>
      )}

      {showMonthly && monthlyRows.length > 0 && (
        <section className="stats-section">
          <h2 className="settings-section-title">By month</h2>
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

      {biggestBills.length > 0 && (
        <section className="stats-section">
          <h2 className="settings-section-title">Biggest bills</h2>
          <ul className="settlement-list">
            {biggestBills.map((b) => (
              <li key={b.id}>
                <Link to={`/groups/${groupId}/bills/${b.id}`} className="debtor">
                  {b.title}
                </Link>
                {/* Same reasoning as the By person table above — "paid by
                    you" on every single row of your own space says
                    nothing a real group's "paid by" doesn't already say
                    for free. */}
                {!isPersonal && (
                  <span className="settlement-verb">
                    paid by {b.payers?.length > 0 ? b.payers.map((p) => nameOf(p.member_id)).join(', ') : nameOf(b.paid_by)}
                  </span>
                )}
                <span className="mono amount">{format(b.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
        </div>

        {thresholdsPosition === 'bottom' && budgetsSection}
        </>
      )}

      <PrintableGroupStatsRecap recap={recap} />
    </div>
  )
}
