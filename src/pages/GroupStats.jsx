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
import { firstStatsDay, groupStatsForRange } from '../lib/statsPayload'
import { groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { getPeriodRange, previousPeriodName } from '../lib/timeRange'
import { useOpening } from '../lib/useOpening'
import { useGroupBudgets } from '../lib/useGroupBudgets'
import { formatMonthLabel } from '../lib/billDate'
import { comparePeriods, comparisonTone, describeComparison } from '../lib/periodComparison'
import { getStatsPreferences } from '../lib/statsPreferences'
import { formatGroupStatsRecap } from '../lib/recapText'
import { useCurrency } from '../context/CurrencyContext'
import PeriodPicker from '../components/PeriodPicker'
import SpendingRing from '../components/SpendingRing'
import StatsTabs from '../components/StatsTabs'
import StatsNotes from '../components/StatsNotes'
import { CategoryList, MonthBars, StatsList } from '../components/StatsList'
import GroupBudgetsSection from '../components/GroupBudgetsSection'
import SharedGroupBudgetsSection from '../components/SharedGroupBudgetsSection'
import ShareButton from '../components/ShareButton'
import { PrintableGroupStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { LineChartIcon, ReceiptIcon } from '../components/icons'
import { isNotFoundError } from '../lib/notFound'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'

// The page's entrance, last row included (.is-opening in pages/stats.css).
const OPENING_MS = 1400

// A group's stats, built like Your stats: the period on top, what the group
// spent in a ring of categories, and the rest in tabs.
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
  // Your own budgets for this group's categories, in the Budgets tab unless
  // Settings → Layout hides them.
  const [{ thresholdsPosition, budgetPeriod }] = useState(() => getStatsPreferences())
  const [budgetOffset, setBudgetOffset] = useState(0)
  const yourBudgets = useGroupBudgets({ groupId, budgetPeriod, enabled: thresholdsPosition !== 'hidden' })
  const [error, setError] = useState(null)
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that every figure below would read as a
  // confident zero. Shows a placeholder instead.
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState('categories')
  // The category in the middle of the ring, by key.
  const [chosen, setChosen] = useState(null)
  const [opening, endOpening] = useOpening(true, OPENING_MS, loaded)
  const changePeriod = useCallback((nextGranularity, nextOffset) => {
    setGranularity(nextGranularity)
    setOffset(nextOffset)
    setChosen(null)
  }, [])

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
  const firstDay = useMemo(() => firstStatsDay(payload), [payload])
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
        key: categoryId,
        name: categoryId === 'uncategorized' ? 'Uncategorized' : categoryById.get(categoryId)?.name || 'Uncategorized',
        color: categoryColor(categoryById.get(categoryId)?.color),
        amount,
        comparison: canCompare ? comparePeriods(amount, previousCategoryTotals[categoryId] || 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount)
    return { overallComparison: comparison, categoryRows: rows }
  }, [stats, canCompare, granularity, offset, payload, groupTotal, categories])
  // The ring keeps every category in one order, spent on or not, so its
  // arcs move in place from one period to the next.
  const slices = useMemo(() => {
    const amounts = new Map(categoryRows.map((c) => [c.key, c]))
    const known = categories.map((c) => ({ key: c.id, name: c.name, color: categoryColor(c.color), amount: 0 }))
    const extra = categoryRows.filter((c) => !known.some((k) => k.key === c.key))
    return [...known.map((k) => amounts.get(k.key) ?? k), ...extra]
  }, [categories, categoryRows])

  // A month-by-month breakdown only makes sense when the view already spans
  // multiple months — showing it while already looking at a single week or
  // month would just be one lonely bar.
  const showMonthly = granularity === 'all' || granularity === 'year'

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

  const before = canCompare ? previousPeriodName(granularity, offset) : ''
  const groupBudgetsShown = !isPersonal && groupBudgetsEnabled && groupBudgets.length > 0
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'
  const nothing = <li className="stats-row muted">No spending in this period.</li>

  // "Fronted" and "their share" only differ with more than one person, so a
  // personal space has no People tab, and its bills don't say who paid.
  const tabs = [
    {
      key: 'categories',
      name: 'Categories',
      content: (
        <CategoryList rows={categoryRows} before={before} selected={chosen} onSelect={setChosen} format={format}>
          {categoryRows.length === 0 && nothing}
        </CategoryList>
      ),
    },
    !isPersonal && {
      key: 'people',
      name: 'People',
      content: (
        <StatsList
          caption="their share"
          rows={peopleWithData.map((m) => ({
            key: m.id,
            name: (
              <>
                {m.name}
                {m.isGuest && <span className="muted"> (guest)</span>}
                {!m.active && <span className="muted"> (left)</span>}
              </>
            ),
            note: (
              <>
                fronted <span className="mono">{format(totals[m.id]?.paid || 0)}</span>
              </>
            ),
            amount: format(totals[m.id]?.consumed || 0),
          }))}
        >
          {peopleWithData.length === 0 && nothing}
        </StatsList>
      ),
    },
    showMonthly &&
      monthlyRows.length > 0 && {
        key: 'months',
        name: 'Months',
        content: (
          <MonthBars
            caption="total spent"
            rows={monthlyRows.map(([key, amount]) => ({ key, label: formatMonthLabel(key), amount }))}
            format={format}
          />
        ),
      },
    biggestBills.length > 0 && {
      key: 'bills',
      name: 'Bills',
      content: (
        <StatsList
          caption="the biggest ones"
          rows={biggestBills.map((b) => ({
            key: b.id,
            name: <Link to={`/groups/${groupId}/bills/${b.id}`}>{b.title}</Link>,
            note: isPersonal ? null : `paid by ${paidByLabel(b)}`,
            amount: format(b.total),
          }))}
        />
      ),
    },
    (yourBudgets.budgets || yourBudgets.error || groupBudgetsShown) && {
      key: 'budgets',
      name: 'Budgets',
      content: (
        <>
          <GroupBudgetsSection {...yourBudgets} budgetPeriod={budgetPeriod} />
          {groupBudgetsShown && (
            <SharedGroupBudgetsSection
              groupId={groupId}
              payload={payload}
              categories={categories}
              budgets={groupBudgets}
              budgetPeriod={budgetPeriod}
              offset={budgetOffset}
              onOffset={setBudgetOffset}
              isAdmin={Boolean(user?.id && members.some((m) => m.userId === user.id && m.id === adminId))}
            />
          )}
        </>
      ),
    },
  ].filter(Boolean)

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
        <div className={`stats-page ${opening ? 'is-opening' : ''}`}>
          <PeriodPicker granularity={granularity} offset={offset} onChange={changePeriod} firstDay={firstDay} />

          <div className="stats-overview">
            <SpendingRing
              label="Total spent"
              whole="the total"
              total={groupTotal}
              slices={slices}
              selected={chosen}
              onSelect={setChosen}
              note={overallComparison ? describeComparison(overallComparison, before) : ''}
              noteTone={overallComparison ? comparisonTone(overallComparison) : ''}
              format={format}
            />
            <dl className="stats-pair">
              <div>
                <dt>{billCount === 1 ? 'bill' : 'bills'}</dt>
                <dd className="mono">{billCount}</dd>
              </div>
              <div>
                <dt>average bill</dt>
                <dd className="mono">{format(avgBill)}</dd>
              </div>
            </dl>
          </div>

          <div className="stats-detail">
            <StatsTabs
              tabs={tabs}
              open={tab}
              onOpen={(key) => {
                endOpening()
                setTab(key)
              }}
            />
            <StatsNotes>
              <p>
                {isPersonal
                  ? 'Everything here is for the period at the top.'
                  : 'Everything here is the whole group’s spending, for the period at the top.'}
              </p>
              {!isPersonal && (
                <p>
                  &ldquo;Fronted&rdquo; is what someone paid at checkout, &ldquo;their share&rdquo; what was theirs to
                  pay. The two rarely match: that gap is what settling up on the group page is for.
                </p>
              )}
              <p>
                Budgets go by the {budgetUnit}, not by the page&rsquo;s own period.
                {budgetPeriod === 'week' ? ' Weeks run Monday to Sunday.' : ''} Yours cover the categories this group
                has, and their history is on <Link to="/stats">Your stats</Link>. Change them in{' '}
                <Link to="/settings?section=budgets">Settings → Budgets</Link>, or hide them here in{' '}
                <Link to="/settings?section=layout">Settings → Layout</Link>.
              </p>
            </StatsNotes>
          </div>
        </div>
      )}

      <PrintableGroupStatsRecap recap={recap} />
    </div>
  )
}
