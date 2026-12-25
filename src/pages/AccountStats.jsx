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
  BUDGET_TRACK_RECORD_PERIODS,
} from '../lib/budgets'
import { getPeriodRange } from '../lib/timeRange'
import { formatMonthLabel } from '../lib/billDate'
import { lastMonthKey, monthKey, monthName } from '../lib/monthStory'
import { comparePeriods } from '../lib/periodComparison'
import { formatAccountStatsRecap } from '../lib/recapText'
import TimeRangeSelector from '../components/TimeRangeSelector'
import ComparisonBadge from '../components/ComparisonBadge'
import ShareButton from '../components/ShareButton'
import { PrintableAccountStatsRecap } from '../components/PrintableRecap'
import BackButton from '../components/BackButton'
import { ArrowRightIcon, LineChartIcon, PieChartIcon } from '../components/icons'
import { StatsSkeleton } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import BudgetBars from '../components/BudgetBars'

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
  const [thresholdsPosition] = useState(() => getStatsPreferences().thresholdsPosition)
  const [budgetPeriod] = useState(() => getStatsPreferences().budgetPeriod)
  // Which week or month the Budgets section shows: 0 is the current one,
  // -1 the one before, and so on (its own ‹ › arrows, not the page's).
  const [budgetOffset, setBudgetOffset] = useState(0)
  const [error, setError] = useState(null)
  // False until there's something real to show (the cache, the first
  // fetch, or an error): before that, the payload is just its empty initial
  // value, and the page would claim "No stats yet" to someone who has
  // plenty. Shows a placeholder instead.
  const [loaded, setLoaded] = useState(false)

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
    () => budgetTrackRecord(thresholds, spendForRange, budgetPeriod),
    [thresholds, spendForRange, budgetPeriod]
  )
  const budgetUnit = budgetPeriod === 'week' ? 'week' : 'month'

  const allGroupsStats = useMemo(() => accountStatsForRange(payload, period), [payload, period])
  const stats = useMemo(() => accountStatsForRange(scopedPayload, period), [scopedPayload, period])
  const totalsByCurrency = useMemo(() => accountStatsByCurrency(payload, period), [payload, period])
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
  const maxMonthly = Math.max(1, ...monthlyRows.map(([, v]) => v))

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
  const maxCategoryAmount = Math.max(1, ...categoryRows.map((c) => c.amount))

  const previousTotalsByCurrency = useMemo(() => {
    if (!canCompare || !isMultiCurrency) return new Map()
    const prev = accountStatsByCurrency(payload, getPeriodRange(granularity, offset - 1))
    return new Map(prev.map((row) => [row.currencyCode, row]))
  }, [payload, canCompare, isMultiCurrency, granularity, offset])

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

  // Built once and placed at whichever end of the page thresholdsPosition
  // says — top (above the period selector) or bottom (after everything
  // else) — never in the middle, since every other section on this page
  // moves with the period selector and this one deliberately doesn't. A
  // third preference value, 'hidden', needs no branch of its own here —
  // it just matches neither check below, so thresholdsSection ends up
  // built but never actually placed anywhere on the page.
  // (Variable/preference names here stay "threshold" — see
  // statsPreferences.js — only the heading and links say "Budgets" now.)
  const thresholdsSection = showPersonalBudgets && thresholdRows.length > 0 && (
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
      <BudgetBars rows={thresholdRows} format={formatActive} />
      <table className="stats-table">
        <thead>
          <tr>
            <th>Category</th>
            <th>
              Last {BUDGET_TRACK_RECORD_PERIODS} {budgetUnit}s
            </th>
          </tr>
        </thead>
        <tbody>
          {thresholdRows.map((t) => (
            <tr key={t.key}>
              <td>
                <span className="category-dot" style={{ background: t.color, marginRight: 'var(--space-xs)' }} />
                {t.name}
              </td>
              <td className={trackRecord[t.key] > 0 ? 'balance-negative' : 'muted'}>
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
        <Link to="/settings?section=budgets">Settings → Budgets</Link>; where this
        section sits on the page is set from{' '}
        <Link to="/settings?section=layout">Settings → Layout</Link>.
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
          {thresholdsPosition === 'top' && thresholdsSection}

          <TimeRangeSelector
            granularity={granularity}
            setGranularity={setGranularity}
            offset={offset}
            setOffset={setOffset}
            label={label}
            yearLabel={yearLabel}
          />
          {storyMonth && (
            <Link to={`/stats/month?m=${storyMonth}`} className="story-invite is-quiet">
              <span>See {monthName(storyMonth)} as a story</span>
              <ArrowRightIcon size={18} />
            </Link>
          )}

          <div className={`stats-summary${isMultiCurrency ? ' is-multi-currency' : ''}`}>
            <div className="stats-summary-item">
              {isMultiCurrency ? (
                totalsByCurrency.map((row) => {
                  const prev = previousTotalsByCurrency.get(row.currencyCode)
                  const cmp = canCompare ? comparePeriods(row.paid, prev?.paid || 0) : null
                  return (
                    <div key={row.currencyCode}>
                      <span className="stats-summary-value mono">
                        {formatMoney(row.paid, row.currencyCode)} {row.currencyCode}
                      </span>
                      {cmp && <ComparisonBadge comparison={cmp} />}
                    </div>
                  )
                })
              ) : (
                <span className="stats-summary-value mono">{formatActive(myTotals.paid)}</span>
              )}
              <span className="muted">you fronted</span>
              {!isMultiCurrency && paidComparison && <ComparisonBadge comparison={paidComparison} />}
            </div>
            <div className="stats-summary-item">
              {isMultiCurrency ? (
                totalsByCurrency.map((row) => {
                  const prev = previousTotalsByCurrency.get(row.currencyCode)
                  const cmp = canCompare ? comparePeriods(row.consumed, prev?.consumed || 0) : null
                  return (
                    <div key={row.currencyCode}>
                      <span className="stats-summary-value mono">
                        {formatMoney(row.consumed, row.currencyCode)} {row.currencyCode}
                      </span>
                      {cmp && <ComparisonBadge comparison={cmp} />}
                    </div>
                  )
                })
              ) : (
                <span className="stats-summary-value mono">{formatActive(myTotals.consumed)}</span>
              )}
              <span className="muted">your share</span>
              {!isMultiCurrency && consumedComparison && <ComparisonBadge comparison={consumedComparison} />}
            </div>
            <div className="stats-summary-item">
              {isMultiCurrency ? (
                Object.entries(balancesByCurrency).map(([currencyCode, balance]) => (
                  <div key={currencyCode}>
                    <span
                      className={`stats-summary-value mono ${balance < 0 ? 'balance-negative' : 'balance-positive'}`}
                    >
                      {formatMoney(Math.abs(balance), currencyCode)} {currencyCode}
                    </span>
                    <span className="muted stats-balance-direction">{balanceDirection(balance)}</span>
                  </div>
                ))
              ) : (
                <span className={`stats-summary-value mono ${overallBalance < 0 ? 'balance-negative' : 'balance-positive'}`}>
                  {formatMoney(Math.abs(overallBalance), activeCurrency)}
                </span>
              )}
              <span className="muted">{isMultiCurrency ? 'overall (now)' : `${balanceDirection(overallBalance)} overall (now)`}</span>
            </div>
          </div>
          {isMultiCurrency && (
            <div className="tab-row" role="tablist" aria-label="Currency">
              {currencies.map((cur) => (
                <button
                  key={cur}
                  type="button"
                  role="tab"
                  aria-selected={cur === activeCurrency}
                  className={`tab ${cur === activeCurrency ? 'active' : ''}`}
                  onClick={() => setSelectedCurrency(cur)}
                >
                  {cur}
                </button>
              ))}
            </div>
          )}
          <p className="muted stats-note">
            The first two numbers are for the period selected above, and include groups you've since
            left. What you're owed or owe overall is always right-now, not scoped to a time period — including any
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
                          style={{ width: `${Math.max(0, (c.amount / maxCategoryAmount) * 100)}%`, background: c.color }}
                        />
                      </div>
                      <span className="mono stats-bar-value">{formatActive(c.amount)}</span>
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
                          {balanceDirection(g.balance)} {formatMoney(Math.abs(g.balance), g.currencyCode)}
                          {isMultiCurrency ? ` ${g.currencyCode}` : ''}, left unsettled
                        </span>
                        <button type="button" className="btn-link" disabled={!isOnline} onClick={() => markSettled(g.snapshotId)}>
                          Mark settled
                        </button>
                      </>
                    )}
                  </td>
                  <td className="mono">
                    {formatMoney(g.paid, g.currencyCode)}
                    {isMultiCurrency ? ` ${g.currencyCode}` : ''}
                  </td>
                  <td className="mono">
                    {formatMoney(g.consumed, g.currencyCode)}
                    {isMultiCurrency ? ` ${g.currencyCode}` : ''}
                  </td>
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
                    <span className="stats-bar-label">{formatMonthLabel(key)}</span>
                    <div className="stats-bar-track">
                      <div className="stats-bar-fill" style={{ width: `${Math.max(0, (value / maxMonthly) * 100)}%` }} />
                    </div>
                    <span className="mono stats-bar-value">{formatActive(value)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {thresholdsPosition === 'bottom' && thresholdsSection}
          </div>

          <PrintableAccountStatsRecap recap={recap} format={formatActive} />
        </>
      )}
    </div>
  )
}
