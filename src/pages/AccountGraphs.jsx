import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { categoryColor } from '../lib/categoryPalette'
import { fetchAccountStats, deviceTimeZone } from '../lib/statsApi'
import {
  accountCurrencies,
  accountStatsForRange,
  dailyMapFromAccountPayload,
  filterAccountPayloadByCurrency,
} from '../lib/statsPayload'
import { formatMoney } from '../lib/currency'
import { accountStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { getPeriodRange, getMultiMonthRange } from '../lib/timeRange'
import { buildSeries } from '../lib/timeSeries'
import GraphsPeriodSelector from '../components/GraphsPeriodSelector'
import LineChart from '../components/LineChart'
import PieChart from '../components/PieChart'
import BackButton from '../components/BackButton'
import { ChartSkeleton } from '../components/Skeleton'

// tab -> the chart's own point granularity — same reasoning (and the same
// reverted-back-to-this-from-finer-points history) as GroupGraphs.jsx's
// own GRANULARITY_BY_TAB.
const GRANULARITY_BY_TAB = { month: 'day', quad: 'month', year: 'month' }

function rangeForTab(tab, offset) {
  if (tab === 'month') return getPeriodRange('month', offset)
  if (tab === 'quad') return getMultiMonthRange(4, offset)
  return getPeriodRange('year', offset)
}

export default function AccountGraphs() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { code: defaultCurrency, format } = useCurrency()
  // The payload's day buckets are cut in this zone (get_account_stats).
  const [timeZone] = useState(deviceTimeZone)

  // The get_account_stats payload: my own consumed share per (day, live
  // group), departed groups' frozen days, and the category names/colours,
  // all in integer cents — the whole history, so there is no
  // recent-window/backfill step.
  const [payload, setPayload] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selectedCurrency, setSelectedCurrency] = useState(null)

  const [tab, setTab] = useState('year')
  const [offset, setOffset] = useState(0)
  // The payload's lowercased-trimmed category key (the same key every other
  // cross-group category merge in this app uses), or '' for every category
  // combined.
  const [categoryFilter, setCategoryFilter] = useState('')

  const load = useCallback(async () => {
    try {
      const statsData = await fetchAccountStats(supabase, timeZone)
      setPayload(statsData)
      // Shared with Your Stats (same key). Only refreshes an entry Your
      // Stats itself filled — it also reads budgets out of it, which this
      // page never loads.
      const key = statsCacheKey(user.id, timeZone)
      const existing = accountStatsPayloadCache.get(key)
      if (existing) accountStatsPayloadCache.set(key, { ...existing, payload: statsData })
      setError(null)
    } catch (err) {
      setError(`Couldn't load graphs: ${loadErrorMessage(err)}`)
    } finally {
      setLoading(false)
    }
  }, [user.id, timeZone])

  // Paints straight from the cache Your Stats (or Group Stats' budgets)
  // fills, then refreshes.
  useEffect(() => {
    const cached = accountStatsPayloadCache.get(statsCacheKey(user.id, timeZone))
    if (cached) {
      setPayload(cached.payload)
      setLoading(false)
    }
    if (!isOnline) {
      if (!cached) {
        setError("You're offline and your graphs aren't saved on this device yet. Reconnect to load them.")
        setLoading(false)
      }
      return
    }
    load()
  }, [user.id, timeZone, isOnline, load])

  const currencies = useMemo(() => accountCurrencies(payload), [payload])
  const isMultiCurrency = currencies.length > 1
  const activeCurrency =
    selectedCurrency && currencies.includes(selectedCurrency)
      ? selectedCurrency
      : currencies.includes(defaultCurrency)
        ? defaultCurrency
        : currencies[0] || defaultCurrency

  const scopedPayload = useMemo(
    () => (isMultiCurrency ? filterAccountPayloadByCurrency(payload, activeCurrency) : payload),
    [payload, isMultiCurrency, activeCurrency]
  )
  const formatActive = useCallback(
    (amount) => (currencies.length > 0 ? formatMoney(amount, activeCurrency) : format(amount)),
    [currencies.length, activeCurrency, format]
  )

  // Independent of tab/offset, same reasoning as GroupGraphs.jsx's own
  // `daily` — my own share per day across every live group plus every
  // departed group (scoped to activeCurrency when multi-currency so EUR and
  // JPY are never summed together).
  const daily = useMemo(() => dailyMapFromAccountPayload(scopedPayload), [scopedPayload])

  // Live groups' categories (and any only departed groups had), by key, with
  // the display name and colour the payload resolves. Include "Uncategorized"
  // when uncategorized spending exists so the dropdown matches PieChart.
  const categoryByKey = useMemo(() => new Map((payload?.categories || []).map((c) => [c.key, c])), [payload])
  const hasUncategorized = useMemo(
    () => (scopedPayload?.days || []).some((d) => Number(d.categories?.uncategorized || 0) !== 0),
    [scopedPayload]
  )
  const mergedCategories = useMemo(
    () =>
      (payload?.categories || []).filter(
        (c) => c.key !== 'uncategorized' || hasUncategorized
      ),
    [payload, hasUncategorized]
  )

  const range = rangeForTab(tab, offset)
  const granularity = GRANULARITY_BY_TAB[tab]

  const points = buildSeries(daily, {
    start: range.start,
    end: range.end,
    granularity,
    categoryKey: categoryFilter || null,
  })
  const periodTotal = Math.round(points.reduce((sum, p) => sum + p.amount, 0) * 100) / 100

  // Per-category totals for the pie chart — the days in the selected range,
  // summed per key (departed groups included, scoped by currency).
  const pieSlices = Object.entries(accountStatsForRange(scopedPayload, range).categories).map(([key, { name, amount }]) => ({
    key,
    name,
    color: categoryColor(categoryByKey.get(key)?.color),
    amount,
  }))

  const selectedCategory = categoryByKey.get(categoryFilter)
  const lineColor = categoryFilter && selectedCategory?.color ? categoryColor(selectedCategory.color) : 'var(--accent)'

  return (
    <div className="page page-wide">
      <header className="page-header">
        <BackButton to="/stats" />
        <h1>Graphs</h1>
      </header>

      {error && <p className="status-error" role="alert">{error}</p>}

      {loading ? (
        <ChartSkeleton />
      ) : (
        <>
          <GraphsPeriodSelector tab={tab} setTab={setTab} offset={offset} setOffset={setOffset} label={range.label} />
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
          {mergedCategories.length > 0 && (
            <label className="graphs-category-filter">
              Category
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">All spending</option>
                {mergedCategories.map((cat) => (
                  <option key={cat.key} value={cat.key}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <p className="graphs-period-total">
            <strong className="mono">{formatActive(periodTotal)}</strong>{' '}
            <span className="muted">{selectedCategory?.name || 'total'} spent this period</span>
          </p>

          <LineChart points={points} format={formatActive} color={lineColor} />

          <h2 className="settings-section-title">By category</h2>
          <PieChart
            slices={pieSlices}
            format={formatActive}
            selectedKey={categoryFilter}
            onSelectCategory={(key) => setCategoryFilter(key)}
          />
        </>
      )}
    </div>
  )
}
