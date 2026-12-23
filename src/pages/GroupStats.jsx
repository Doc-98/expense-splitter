import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchAllGroupMembers } from '../lib/members'
import { fetchCategories } from '../lib/categories'
import { fetchGroupBudgets } from '../lib/groupBudgets'
import { categoryColor } from '../lib/categoryPalette'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { fetchGroupStats, deviceTimeZone } from '../lib/statsApi'
import { groupStatsForRange } from '../lib/statsPayload'
import { groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { getPeriodRange } from '../lib/timeRange'
import { formatMonthLabel } from '../lib/billDate'
import { comparePeriods } from '../lib/periodComparison'
import { getStatsPreferences } from '../lib/statsPreferences'
import { formatGroupStatsRecap } from '../lib/recapText'
import { useCurrency } from '../context/CurrencyContext'
import TimeRangeSelector from '../components/TimeRangeSelector'
import GroupBudgetsSection from '../components/GroupBudgetsSection'
import SharedGroupBudgetsSection from '../components/SharedGroupBudgetsSection'
import ComparisonBadge from '../components/ComparisonBadge'
import ShareButton from '../components/ShareButton'
import { PrintableGroupStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { LineChartIcon, PieChartIcon, ReceiptIcon } from '../components/icons'
import { isNotFoundError } from '../lib/notFound'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'

export default function GroupStats() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const auth = useAuth()
  const user = auth?.user ?? null
  const { format } = useCurrency()
  // The payload's day buckets are cut in this zone (get_group_stats), and the
  // period picker below works in the same device-local time.
  const [timeZone] = useState(deviceTimeZone)

  // Only ever used for the printable/text recap's own title ("Stats —
  // {name}") — the page itself never shows it, relying on the nav context
  // you arrived through instead. Not worth its own cache-hydrated loading
  // state on top of that; empty just means the recap's header is briefly
  // titled "Stats" alone until this resolves.
  const [groupName, setGroupName] = useState('')
  const [isPersonal, setIsPersonal] = useState(false)
  const [adminId, setAdminId] = useState(null)
  const [groupBudgetsEnabled, setGroupBudgetsEnabled] = useState(false)
  const [groupBudgets, setGroupBudgets] = useState([])
  const [members, setMembers] = useState([])
  const [categories, setCategories] = useState([])
  // The get_group_stats payload: per-day aggregates in integer cents. Every
  // figure below is a sum of the days inside the selected period.
  const [payload, setPayload] = useState(null)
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
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that every figure below would read as a
  // confident zero. Shows a placeholder instead.
  const [loaded, setLoaded] = useState(false)

  const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Someone'

  // A failed fetch here used to just leave every number on this page at its
  // initial empty default — indistinguishable from "this group genuinely has
  // no bills for that period." Now it surfaces instead.
  //
  // One RPC (get_group_stats) returns the whole history already aggregated
  // per day, so there is no recent-window/backfill step: members,
  // categories, the group's own name and the stats don't depend on each
  // other and are fetched at once.
  const load = useCallback(
    async (isCancelled = () => false) => {
      try {
        const [membersData, categoriesData, groupResult, statsData] = await Promise.all([
          fetchAllGroupMembers(groupId),
          fetchCategories(groupId),
          supabase.from('groups').select('name, is_personal, admin_id, group_budgets_enabled').eq('id', groupId).single(),
          fetchGroupStats(supabase, groupId, timeZone),
        ])
        if (isCancelled()) return
        // Already gone (deleted elsewhere while this page was open, or no
        // longer a member — the RPC answers null for both) — bounce back
        // rather than sink the rest of this load into a page with nothing
        // left to show stats for.
        if (isNotFoundError(groupResult.error) || (!groupResult.error && statsData === null)) {
          navigate('/', { state: { notice: 'This group is no longer available.' } })
          return
        }
        if (groupResult.error) throw groupResult.error
        const nextName = groupResult.data?.name ?? ''
        const nextPersonal = groupResult.data?.is_personal ?? false
        const nextAdminId = groupResult.data?.admin_id ?? null
        const nextGroupBudgetsEnabled = !nextPersonal && Boolean(groupResult.data?.group_budgets_enabled)
        let nextGroupBudgets = []
        if (nextGroupBudgetsEnabled) {
          try {
            nextGroupBudgets = await fetchGroupBudgets(groupId)
          } catch (err) {
            console.warn('Could not load group budgets:', err)
            nextGroupBudgets = []
          }
          if (isCancelled()) return
        }
        setMembers(membersData)
        setCategories(categoriesData)
        setGroupName(nextName)
        setIsPersonal(nextPersonal)
        setAdminId(nextAdminId)
        setGroupBudgetsEnabled(nextGroupBudgetsEnabled)
        setGroupBudgets(nextGroupBudgets)
        setPayload(statsData)
        groupStatsPayloadCache.set(statsCacheKey(groupId, timeZone), {
          payload: statsData,
          members: membersData,
          categories: categoriesData,
          groupName: nextName,
          isPersonal: nextPersonal,
          adminId: nextAdminId,
          groupBudgetsEnabled: nextGroupBudgetsEnabled,
          groupBudgets: nextGroupBudgets,
        })
        setError(null)
        setLoaded(true)
      } catch (err) {
        if (isCancelled()) return
        setError(loadErrorMessage(err))
      } finally {
        if (!isCancelled()) setLoaded(true)
      }
    },
    [groupId, navigate, timeZone]
  )

  // Same cache-then-revalidate pattern as GroupView.jsx: paint instantly
  // from whatever this group's stats looked like last time this page was
  // open (if anything), then always fetch fresh anyway — a revisit is
  // never worse than today's plain reload, just sometimes faster to first
  // paint. See statsPayloadCache.js/lruCache.js: an in-memory LRU
  // mirrored to sessionStorage, so it survives a refresh but not the tab. Depends
  // only on [groupId, timeZone, load] so this fires once per group visit.
  useEffect(() => {
    let cancelled = false
    const cached = groupStatsPayloadCache.get(statsCacheKey(groupId, timeZone))
    if (cached) {
      setGroupName(cached.groupName || '')
      setIsPersonal(cached.isPersonal || false)
      setAdminId(cached.adminId ?? null)
      setGroupBudgetsEnabled(Boolean(cached.groupBudgetsEnabled))
      setGroupBudgets(cached.groupBudgets || [])
      setMembers(cached.members)
      setCategories(cached.categories)
      setPayload(cached.payload)
      setLoaded(true)
    }
    if (!isOnline) {
      if (!cached) {
        setError("You're offline and this group's stats aren't saved on this device yet. Reconnect to load them.")
        setLoaded(true)
      }
      return
    }
    load(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [groupId, timeZone, isOnline, load])

  // Derived from the payload and the selected period, memoized so a
  // re-render that changes neither (an error message, a share sheet
  // opening) doesn't re-sum every day of the group.
  const period = useMemo(() => getPeriodRange(granularity, offset), [granularity, offset])
  const { label, yearLabel } = period
  const stats = useMemo(() => groupStatsForRange(payload, period), [payload, period])
  const { total: groupTotal, billCount, avgBill, biggestBills } = stats
  const monthlyRows = stats.monthly

  // "Previous period" only means something for week/month/year — there's
  // no period before "all time" to compare against, so the comparison
  // simply doesn't appear in that view rather than showing something
  // meaningless.
  const canCompare = granularity !== 'all'
  const { overallComparison, categoryRows } = useMemo(() => {
    let comparison = null
    let previousCategoryTotals = {}
    if (canCompare) {
      const previous = groupStatsForRange(payload, getPeriodRange(granularity, offset - 1))
      comparison = comparePeriods(groupTotal, previous.total)
      previousCategoryTotals = previous.categories
    }

    const categoryById = new Map(categories.map((c) => [c.id, c]))
    const rows = Object.entries(stats.categories)
      .map(([categoryId, amount]) => ({
        id: categoryId,
        name: categoryId === 'uncategorized' ? 'Uncategorized' : categoryById.get(categoryId)?.name || 'Uncategorized',
        color: categoryColor(categoryById.get(categoryId)?.color),
        amount,
        comparison: canCompare ? comparePeriods(amount, previousCategoryTotals[categoryId] || 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount)
    return { overallComparison: comparison, categoryRows: rows }
  }, [stats, canCompare, granularity, offset, payload, groupTotal, categories])
  const maxCategoryAmount = Math.max(1, ...categoryRows.map((c) => c.amount))

  // A month-by-month breakdown only makes sense when the view already spans
  // multiple months — showing it while already looking at a single week or
  // month would just be one lonely bar.
  const showMonthly = granularity === 'all' || granularity === 'year'
  const maxMonthly = Math.max(1, ...monthlyRows.map(([, v]) => v))

  const totals = stats.members
  const peopleWithData = useMemo(() => members.filter((m) => totals[m.id]), [members, totals])
  const paidByLabel = (b) => (b.payerIds.length > 0 ? b.payerIds.map(nameOf).join(', ') : 'Someone')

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
    monthlyRows: showMonthly ? monthlyRows.map(([key, amount]) => ({ key, label: formatMonthLabel(key), amount })) : [],
    biggestBills: biggestBills.map((b) => ({
      id: b.id,
      title: b.title,
      paidByLabel: paidByLabel(b),
      total: b.total,
    })),
  }

  return (
    <div className="page page-wide">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}`} />
        <div className="page-header-titles">
          <h1>Group stats</h1>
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

      {error && <p className="status-error" role="alert">Couldn't load stats: {error}</p>}

      {!loaded ? (
        <StatsSkeleton label="Loading stats…" />
      ) : !error && (payload?.days || []).length === 0 ? (
        <EmptyState
          icon={ReceiptIcon}
          title="No bills yet"
          action={
            <Link to={`/groups/${groupId}`} className="btn-secondary">
              Back to the group
            </Link>
          }
        >
          Add a bill to start tracking spending here.
        </EmptyState>
      ) : (
        <>
        {thresholdsPosition === 'top' && budgetsSection}
        {!isPersonal && groupBudgetsEnabled && groupBudgets.length > 0 && (
          <SharedGroupBudgetsSection
            groupId={groupId}
            payload={payload}
            categories={categories}
            budgets={groupBudgets}
            budgetPeriod={budgetPeriod}
            isAdmin={Boolean(user?.id && members.some((m) => m.userId === user.id && m.id === adminId))}
          />
        )}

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
                      style={{ width: `${Math.max(0, (c.amount / maxCategoryAmount) * 100)}%`, background: c.color }}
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
                <span className="stats-bar-label">{formatMonthLabel(key)}</span>
                <div className="stats-bar-track">
                  <div className="stats-bar-fill" style={{ width: `${Math.max(0, (value / maxMonthly) * 100)}%` }} />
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
                    paid by {paidByLabel(b)}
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
