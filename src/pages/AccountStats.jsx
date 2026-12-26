import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { categoryColor } from '../lib/categoryPalette'
import { fetchThresholds } from '../lib/thresholds'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { fetchAccountStats, deviceTimeZone } from '../lib/statsApi'
import {
  accountCurrencies,
  accountStatsByCurrency,
  accountStatsForRange,
  filterAccountPayloadByCurrency,
  firstStatsDay,
  overallBalance as overallBalanceFrom,
  overallBalanceByCurrency,
  makeSpendForRangeFromPayload,
} from '../lib/statsPayload'
import { balanceDirection, formatMoney } from '../lib/currency'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { getStatsPreferences } from '../lib/statsPreferences'
import { budgetComparisonRange } from '../lib/budgetPeriod'
import {
  budgetRows,
  budgetTrackRecord,
  describeTrackRecord,
  BUDGET_HISTORY_MAX_STEPS,
} from '../lib/budgets'
import { getPeriodRange, previousPeriodName } from '../lib/timeRange'
import { useOpening } from '../lib/useOpening'
import { formatMonthLabel } from '../lib/billDate'
import { lastMonthKey, monthKey, monthName } from '../lib/monthStory'
import { comparePeriods, comparisonTone, describeComparison } from '../lib/periodComparison'
import { formatAccountStatsRecap } from '../lib/recapText'
import PeriodPicker from '../components/PeriodPicker'
import PeriodStepper from '../components/PeriodStepper'
import SpendingRing from '../components/SpendingRing'
import StatsTabs from '../components/StatsTabs'
import StatsNotes from '../components/StatsNotes'
import { CategoryList, MonthBars, StatsList } from '../components/StatsList'
import ComparisonBadge from '../components/ComparisonBadge'
import ShareButton from '../components/ShareButton'
import { PrintableAccountStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { ArrowRightIcon, LineChartIcon, PieChartIcon } from '../components/icons'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import BudgetBars from '../components/BudgetBars'

// The page's entrance, last row included (.is-opening in pages/stats.css).
const OPENING_MS = 1400

// Your stats: the period on top, your share of it in a ring of categories,
// and everything else in tabs under it (beside it on a wide screen).
export default function AccountStats() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { code: defaultCurrency, format } = useCurrency()
  // The payload's day buckets are cut in this zone (get_account_stats), and
  // the period pickers work in the same device-local time.
  const [timeZone] = useState(deviceTimeZone)

  // The get_account_stats payload: my own paid/consumed per (day, live
  // group), departed groups' frozen days, category names/colours and
  // balances, all in integer cents. Every figure below is a sum of the days
  // inside the selected period.
  const [payload, setPayload] = useState(null)
  const [thresholds, setThresholds] = useState([])
  // Active currency pill when live + departed groups span 2+ currencies.
  const [selectedCurrency, setSelectedCurrency] = useState(null)
  // Read once on mount — the lazy useState initializer form, so this never
  // re-reads localStorage on a later render. Always applied with offset 0;
  // "default" is a granularity (week/month/year/all), never a specific
  // frozen point in time.
  const [granularity, setGranularity] = useState(() => getStatsPreferences().defaultGranularity)
  const [offset, setOffset] = useState(0)
  // No setter — this page only ever reads it, same "read once on mount"
  // reasoning as granularity above. Both preferences are set exclusively
  // from Settings → Profile now, not from any control on this page itself.
  const [showBudgets] = useState(() => getStatsPreferences().thresholdsPosition !== 'hidden')
  const [budgetPeriod] = useState(() => getStatsPreferences().budgetPeriod)
  // Which week or month the Budgets tab shows: 0 is the current one, -1 the
  // one before, and so on (its own arrows, not the page's).
  const [budgetOffset, setBudgetOffset] = useState(0)
  const [error, setError] = useState(null)
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that, the payload is just its empty initial
  // value, and the page would claim "No stats yet" to someone who has
  // plenty. Shows a placeholder instead.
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

  // One RPC (get_account_stats) returns everything: live groups' own
  // figures per day, departed groups' snapshots, category names and each
  // group's balance. Budgets' thresholds are scoped to the account and
  // fetched alongside.
  const load = useCallback(async () => {
    setError(null)
    try {
      const [statsData, thresholdsData] = await Promise.all([
        fetchAccountStats(supabase, timeZone),
        fetchThresholds(user.id),
      ])
      setPayload(statsData)
      setThresholds(thresholdsData)
      accountStatsPayloadCache.set(statsCacheKey(user.id, timeZone), { payload: statsData, thresholds: thresholdsData })
      setLoaded(true)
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
  }, [user.id, timeZone])

  // Same cache-then-revalidate pattern as GroupView.jsx/GroupStats.jsx:
  // paint instantly from whatever Your Stats looked like last time this
  // page was open (if anything), then always fetch fresh anyway — a
  // revisit is never worse than today's plain reload, just sometimes
  // faster to first paint. Depends only on [user.id, timeZone, load], so
  // this fires once per account.
  useEffect(() => {
    const cached = accountStatsPayloadCache.get(statsCacheKey(user.id, timeZone))
    if (cached) {
      setPayload(cached.payload)
      setThresholds(cached.thresholds)
      setLoaded(true)
    }
    if (!isOnline) {
      if (!cached) {
        setError("You're offline and your stats aren't saved on this device yet. Reconnect to load them.")
        setLoaded(true)
      }
      return
    }
    load()
  }, [user.id, timeZone, isOnline, load])

  const groupCount = (payload?.groups || []).length
  const departedCount = (payload?.departed || []).length
  const currencies = useMemo(() => accountCurrencies(payload), [payload])
  const isMultiCurrency = currencies.length > 1
  const personalCurrency = useMemo(
    () => (payload?.groups || []).find((g) => g.is_personal)?.currency_code || defaultCurrency,
    [payload, defaultCurrency]
  )
  const activeCurrency =
    selectedCurrency && currencies.includes(selectedCurrency)
      ? selectedCurrency
      : currencies.includes(defaultCurrency)
        ? defaultCurrency
        : currencies[0] || defaultCurrency
  // Personal budgets (spending_thresholds) store caps in the user's own
  // currency without a per-row currency_code, so only display them on the
  // personal/home currency tab in multi-currency accounts (never format e.g.
  // a €60 limit as ¥60.00).
  const showPersonalBudgets = !isMultiCurrency || activeCurrency === personalCurrency

  // Single-currency accounts render identically to before; multi-currency
  // accounts keep summary tiles and balances stacked per currency (never
  // summed across currencies) and scope category/month/budget bars to the
  // selected currency tab.
  const scopedPayload = useMemo(
    () => (isMultiCurrency ? filterAccountPayloadByCurrency(payload, activeCurrency) : payload),
    [payload, isMultiCurrency, activeCurrency]
  )
  const formatActive = useCallback(
    (amount) => (currencies.length > 0 ? formatMoney(amount, activeCurrency) : format(amount)),
    [currencies.length, activeCurrency, format]
  )

  const overallBalance = useMemo(() => overallBalanceFrom(scopedPayload), [scopedPayload])
  const balancesByCurrency = useMemo(() => overallBalanceByCurrency(payload), [payload])

  // Everything below is derived from the payload and the selected periods,
  // and memoized in independent pieces: stepping the Budgets section's own
  // arrows only recomputes the budget figures, stepping the page's period
  // only the period figures, and a re-render that changes neither (an error
  // message, a share sheet opening) recomputes nothing.
  const period = useMemo(() => getPeriodRange(granularity, offset), [granularity, offset])
  // The month to offer as a story (MonthStory.jsx): the one on screen, or
  // the last whole one when looking at another kind of period. Only if
  // there was spending in it.
  const storyMonth = useMemo(() => {
    const month = granularity === 'month' ? monthKey(period.start) : lastMonthKey()
    const days = [...(payload?.days || []), ...(payload?.departed || []).flatMap((d) => d.days || [])]
    return days.some((d) => d.consumed > 0 && d.day.startsWith(month)) ? month : null
  }, [granularity, period, payload])
  const { label, yearLabel } = period
  const firstDay = useMemo(() => firstStatsDay(payload), [payload])

  const categoryColorByKey = useMemo(
    () => new Map((payload?.categories || []).map((c) => [c.key, c.color])),
    [payload]
  )

  // Budgets follow their own period, not the selector above: the week or
  // month Settings → Budgets has set (lib/budgetPeriod.js), the current one
  // unless the Budgets section's own arrows have stepped back. The track
  // record always looks at the weeks or months before the current one.
  // In multi-currency accounts, personal budgets scope to activeCurrency so
  // e.g. JPY spending is never added into a EUR budget cap.
  const spendForRange = useMemo(() => makeSpendForRangeFromPayload(scopedPayload), [scopedPayload])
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
    () =>
      Object.fromEntries(
        Object.entries(budgetTrackRecord(thresholds, spendForRange, budgetPeriod)).map(([key, over]) => [
          key,
          { over: over > 0, text: describeTrackRecord(over, budgetPeriod) },
        ])
      ),
    [thresholds, spendForRange, budgetPeriod]
  )
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'

  const allGroupsStats = useMemo(() => accountStatsForRange(payload, period), [payload, period])
  const stats = useMemo(() => accountStatsForRange(scopedPayload, period), [scopedPayload, period])
  const totalsByCurrency = useMemo(() => accountStatsByCurrency(payload, period), [payload, period])
  const previousByCurrency = useMemo(
    () => (granularity === 'all' ? [] : accountStatsByCurrency(payload, getPeriodRange(granularity, offset - 1))),
    [payload, granularity, offset]
  )
  const myTotals = { paid: stats.paid, consumed: stats.consumed }

  // "Previous period" only means something for week/month/year — there's no
  // period before "all time" to compare against, same reasoning as
  // GroupStats.
  const canCompare = granularity !== 'all'

  const showMonthly = granularity === 'all' || granularity === 'year'
  // "By month (fronted)": what you fronted, month by month — live and
  // departed groups alike, so the chart never mixes "everyone's spending"
  // with "just my spending" depending on whether a group is still live.
  const monthlyRows = stats.monthly

  // A departed group's row only shows for "all time" or when it has
  // something in the selected period. Always shows every group across all
  // currencies, each formatted in its own currency.
  const byGroup = useMemo(
    () => allGroupsStats.byGroup.filter((g) => !g.left || granularity === 'all' || g.paid > 0 || g.consumed > 0),
    [allGroupsStats, granularity]
  )

  const { paidComparison, consumedComparison, categoryRows } = useMemo(() => {
    let paidCmp = null
    let consumedCmp = null
    let previousCategorySpend = {}
    if (canCompare) {
      const previous = accountStatsForRange(scopedPayload, getPeriodRange(granularity, offset - 1))
      paidCmp = comparePeriods(stats.paid, previous.paid)
      consumedCmp = comparePeriods(stats.consumed, previous.consumed)
      previousCategorySpend = previous.categories
    }

    // Category spend for whatever period is currently selected — always
    // shown, same as GroupStats' own "By category" section, whether or not
    // there's a previous period to compare against. Includes departed
    // groups' snapshots.
    const rows = Object.entries(stats.categories)
      .map(([key, { name, amount }]) => ({
        key,
        name,
        color: categoryColor(categoryColorByKey.get(key)),
        amount,
        comparison: canCompare ? comparePeriods(amount, previousCategorySpend[key]?.amount || 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount)
    return { paidComparison: paidCmp, consumedComparison: consumedCmp, categoryRows: rows }
  }, [stats, scopedPayload, canCompare, granularity, offset, categoryColorByKey])
  // The ring keeps every category in one order, spent on or not, so its
  // arcs move in place from one period to the next.
  const slices = useMemo(() => {
    const amounts = new Map(categoryRows.map((c) => [c.key, c]))
    const known = (payload?.categories || []).map((c) => ({ key: c.key, name: c.name, color: categoryColor(c.color), amount: 0 }))
    const extra = categoryRows.filter((c) => !known.some((k) => k.key === c.key))
    return [...known.map((k) => amounts.get(k.key) ?? k), ...extra]
  }, [payload, categoryRows])

  // Feeds both the "Share as text" and "Download as PDF" recap options
  // (see ShareButton/PrintableAccountStatsRecap below) — one object, built
  // once from whatever's already on screen, same reasoning as GroupStats.jsx's
  // own `recap`.
  const recap = {
    periodLabel: yearLabel ? `${yearLabel} — ${label}` : label,
    isMultiCurrency,
    activeCurrency,
    paid: myTotals.paid,
    consumed: myTotals.consumed,
    overallBalance,
    totalsByCurrency,
    balancesByCurrency,
    categoryRows,
    byGroupRows: byGroup.map((g) => ({
      id: g.id,
      name: g.left ? `${g.name} (left)` : g.name,
      currencyCode: g.currencyCode,
      fronted: g.paid,
      share: g.consumed,
    })),
    monthlyRows: showMonthly ? monthlyRows.map(([key, amount]) => ({ key, label: formatMonthLabel(key), amount })) : [],
  }

  async function markSettled(snapshotId) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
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

  const before = canCompare ? previousPeriodName(granularity, offset) : ''
  const withCode = (amount, code) => `${formatMoney(amount, code)}${isMultiCurrency ? ` ${code}` : ''}`

  const tabs = [
    {
      key: 'categories',
      name: 'Categories',
      content: (
        <CategoryList rows={categoryRows} before={before} selected={chosen} onSelect={setChosen} format={formatActive}>
          {categoryRows.length === 0 && <li className="stats-row muted">No spending in this period.</li>}
          {storyMonth && (
            <li style={{ '--rise-order': Math.min(categoryRows.length, 9) }}>
              <Link to={`/stats/month?m=${storyMonth}`} className="stats-row stats-story">
                See {monthName(storyMonth)} as a story
                <ArrowRightIcon size={18} />
              </Link>
            </li>
          )}
        </CategoryList>
      ),
    },
    {
      key: 'groups',
      name: 'Groups',
      content: (
        <StatsList
          caption="your share"
          rows={byGroup.map((g) => ({
            key: g.id,
            name: g.left ? <span className="muted">{g.name} (left)</span> : <Link to={`/groups/${g.id}/stats`}>{g.name}</Link>,
            amount: withCode(g.consumed, g.currencyCode),
            note: (
              <>
                fronted <span className="mono">{withCode(g.paid, g.currencyCode)}</span>
                {g.left && !g.balanceSettled && Math.abs(g.balance) > 0.01 && (
                  <span className="stats-row-unsettled">
                    <span className={g.balance < 0 ? 'balance-negative' : 'balance-positive'}>
                      {balanceDirection(g.balance)} {withCode(Math.abs(g.balance), g.currencyCode)}, left unsettled
                    </span>
                    <button type="button" className="btn-link" disabled={!isOnline} onClick={() => markSettled(g.snapshotId)}>
                      Mark settled
                    </button>
                  </span>
                )}
              </>
            ),
          }))}
        />
      ),
    },
    showMonthly &&
      monthlyRows.length > 0 && {
        key: 'months',
        name: 'Months',
        content: (
          <MonthBars
            caption="what you fronted"
            rows={monthlyRows.map(([key, amount]) => ({ key, label: formatMonthLabel(key), amount }))}
            format={formatActive}
          />
        ),
      },
    showBudgets &&
      showPersonalBudgets &&
      thresholdRows.length > 0 && {
        key: 'budgets',
        name: 'Budgets',
        content: (
          <>
            <PeriodStepper
              unit={budgetUnit}
              canGoBack={budgetOffset > -BUDGET_HISTORY_MAX_STEPS[budgetPeriod]}
              canGoOn={budgetOffset < 0}
              onStep={(step) => setBudgetOffset((o) => o + step)}
            >
              <span className="period-step-name" aria-live="polite">
                {budgetRange.label}
              </span>
            </PeriodStepper>
            <BudgetBars rows={thresholdRows} records={trackRecord} format={formatActive} />
          </>
        ),
      },
  ].filter(Boolean)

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
          getText={() => formatAccountStatsRecap(recap, formatActive)}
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

      {/* Rendered above the empty-state check below, not inside it — a
          failed load() leaves the payload at its empty initial state, and that
          check alone would otherwise show "Join or create a group" instead
          of the actual error, which is exactly the kind of silently
          misleading result this is meant to prevent. */}
      {error && <p className="status-error" role="alert">Couldn't load your stats: {error}</p>}

      {!loaded ? (
        <StatsSkeleton label="Loading your stats…" />
      ) : groupCount === 0 && departedCount === 0 ? (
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
          <div className={`stats-page ${opening ? 'is-opening' : ''}`}>
            <PeriodPicker granularity={granularity} offset={offset} onChange={changePeriod} firstDay={firstDay} />

            <div className="stats-overview">
              {isMultiCurrency && (
                <div className="tab-row stats-tabs" role="tablist" aria-label="Currency">
                  {currencies.map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      role="tab"
                      aria-selected={cur === activeCurrency}
                      className={`tab ${cur === activeCurrency ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedCurrency(cur)
                        setChosen(null)
                      }}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
              )}
              <SpendingRing
                key={activeCurrency}
                label="Your share"
                whole="your share"
                total={myTotals.consumed}
                slices={slices}
                selected={chosen}
                onSelect={setChosen}
                note={consumedComparison ? describeComparison(consumedComparison, before) : ''}
                noteTone={consumedComparison ? comparisonTone(consumedComparison) : ''}
                format={formatActive}
              />
              <dl className="stats-pair">
                <div>
                  <dt>you fronted</dt>
                  <dd className="mono">{withCode(myTotals.paid, activeCurrency)}</dd>
                  {paidComparison && (
                    <dd>
                      <ComparisonBadge comparison={paidComparison} before={before} />
                    </dd>
                  )}
                </div>
                <div>
                  <dt>{balanceDirection(overallBalance)} overall, as of now</dt>
                  <dd className={`mono ${overallBalance < 0 ? 'balance-negative' : 'balance-positive'}`}>
                    {withCode(Math.abs(overallBalance), activeCurrency)}
                  </dd>
                </div>
              </dl>
              {isMultiCurrency && (
                <ul className="stats-others">
                  {currencies
                    .filter((cur) => cur !== activeCurrency)
                    .map((cur) => {
                      const totals = totalsByCurrency.find((row) => row.currencyCode === cur)
                      const previous = previousByCurrency.find((row) => row.currencyCode === cur)
                      const change = (figure) =>
                        canCompare && (
                          <>
                            {' '}
                            <ComparisonBadge
                              comparison={comparePeriods(totals?.[figure] ?? 0, previous?.[figure] ?? 0)}
                              before={before}
                            />
                          </>
                        )
                      const balance = balancesByCurrency[cur] ?? 0
                      return (
                        <li key={cur}>
                          Your share <span className="mono">{withCode(totals?.consumed ?? 0, cur)}</span>
                          {change('consumed')}, you fronted{' '}
                          <span className="mono">{withCode(totals?.paid ?? 0, cur)}</span>
                          {change('paid')}, {balanceDirection(balance)}
                          {balance !== 0 && (
                            <>
                              {' '}
                              <span className="mono">{withCode(Math.abs(balance), cur)}</span>
                            </>
                          )}{' '}
                          overall
                        </li>
                      )
                    })}
                </ul>
              )}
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
                  Your share and what you fronted are for the period at the top, and include groups you&rsquo;ve since
                  left. What you&rsquo;re owed or owe overall is always as of now, with any balance still unsettled from
                  a group you&rsquo;ve left.
                </p>
                <p>
                  Categories count your own share. A group left before Spesa kept track of categories has none to show:
                  it counts in the total, and is the empty part of the ring.
                </p>
                <p>
                  Budgets are your own share too, for the {budgetUnit} picked there and not the page&rsquo;s own period.
                  {budgetPeriod === 'week' ? ' Weeks run Monday to Sunday.' : ''} Earlier {budgetUnit}s are compared with
                  each budget as it is today. Change them, or switch between weekly and monthly, in{' '}
                  <Link to="/settings?section=budgets">Settings → Budgets</Link>; hide them here in{' '}
                  <Link to="/settings?section=layout">Settings → Layout</Link>.
                </p>
              </StatsNotes>
            </div>
          </div>

          <PrintableAccountStatsRecap recap={recap} format={formatActive} />
        </>
      )}
    </div>
  )
}
