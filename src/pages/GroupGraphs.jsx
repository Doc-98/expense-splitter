import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { fetchCategories } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { fetchGroupStats, deviceTimeZone } from '../lib/statsApi'
import { dailyMapFromGroupPayload, groupStatsForRange } from '../lib/statsPayload'
import { groupStatsPayloadCache, statsCacheKey } from '../lib/statsPayloadCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { getPeriodRange, getMultiMonthRange } from '../lib/timeRange'
import { buildSeries } from '../lib/timeSeries'
import { useCurrency } from '../context/CurrencyContext'
import GraphsPeriodSelector from '../components/GraphsPeriodSelector'
import LineChart from '../components/LineChart'
import PieChart from '../components/PieChart'
import BackButton from '../components/BackButton'
import { isNotFoundError } from '../lib/notFound'
import { ChartSkeleton } from '../components/Skeleton'

// tab -> the chart's own point granularity — a whole calendar month has
// too many days to plot meaningfully next to a whole year's worth of
// months, but a single month is exactly the one view where day-by-day
// actually says something. (Tried one point per bill/day/week instead —
// day and week especially made the line read as too spiky even with
// smoothing, so this reverts to the coarser, calmer version.)
const GRANULARITY_BY_TAB = { month: 'day', quad: 'month', year: 'month' }

function rangeForTab(tab, offset) {
  if (tab === 'month') return getPeriodRange('month', offset)
  if (tab === 'quad') return getMultiMonthRange(4, offset)
  return getPeriodRange('year', offset)
}

export default function GroupGraphs() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()

  // The payload's day buckets are cut in this zone (get_group_stats).
  const [timeZone] = useState(deviceTimeZone)

  const [groupName, setGroupName] = useState('')
  const [categories, setCategories] = useState([])
  // The get_group_stats payload — the whole history already aggregated per
  // day, so there is no recent-window/backfill step.
  const [payload, setPayload] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  // Defaults to the year view — the whole point of this page is a
  // birds-eye "how does my spending look" glance, and a year is the widest
  // thing on offer here short of scrolling back indefinitely.
  const [tab, setTab] = useState('year')
  const [offset, setOffset] = useState(0)
  // Category id, or '' for every category combined — '' rather than null
  // so it plugs directly into a <select>'s value without a translation step.
  const [categoryFilter, setCategoryFilter] = useState('')

  const load = useCallback(async () => {
    try {
      const [{ data: groupRow, error: groupError }, categoriesData, statsData] = await Promise.all([
        supabase.from('groups').select('name').eq('id', groupId).single(),
        fetchCategories(groupId),
        fetchGroupStats(supabase, groupId, timeZone),
      ])
      // Already gone (deleted elsewhere while this page was open, or no
      // longer a member — the RPC answers null for both) — bounce back
      // rather than render a chart for a group that no longer exists.
      if (isNotFoundError(groupError) || (!groupError && statsData === null)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      if (groupError) throw groupError
      const name = groupRow?.name || ''
      setGroupName(name)
      setCategories(categoriesData)
      setPayload(statsData)
      // Shared with Group Stats (same key), so going back and forth reuses
      // the payload. Only refreshes an entry Stats itself filled — Stats
      // also reads members out of it, which this page never loads.
      const key = statsCacheKey(groupId, timeZone)
      const existing = groupStatsPayloadCache.get(key)
      if (existing) {
        groupStatsPayloadCache.set(key, { ...existing, payload: statsData, categories: categoriesData, groupName: name })
      }
      setError(null)
      setLoading(false)
    } catch (err) {
      setError(`Couldn't load graphs: ${loadErrorMessage(err)}`)
      setLoading(false)
    }
  }, [groupId, navigate, timeZone])

  // Paints straight from the cache Group Stats fills, then refreshes.
  useEffect(() => {
    const cached = groupStatsPayloadCache.get(statsCacheKey(groupId, timeZone))
    if (cached) {
      setGroupName(cached.groupName || '')
      setCategories(cached.categories || [])
      setPayload(cached.payload)
      setLoading(false)
    }
    if (!isOnline) {
      if (!cached) {
        setError("You're offline and this group's graphs aren't saved on this device yet. Reconnect to load them.")
        setLoading(false)
      }
      return
    }
    load()
  }, [groupId, timeZone, isOnline, load])

  // Independent of tab/offset — every day this group has spent anything in,
  // bucketed once. buildSeries() below does its own windowing into whatever
  // span the selector currently has active.
  const daily = useMemo(() => dailyMapFromGroupPayload(payload), [payload])

  const range = rangeForTab(tab, offset)
  const granularity = GRANULARITY_BY_TAB[tab]
  const points = buildSeries(daily, {
    start: range.start,
    end: range.end,
    granularity,
    categoryKey: categoryFilter || null,
  })
  const periodTotal = Math.round(points.reduce((sum, p) => sum + p.amount, 0) * 100) / 100

  const categoryTotals = groupStatsForRange(payload, range).categories
  const pieSlices = Object.entries(categoryTotals).map(([id, amount]) => ({
    key: id,
    name: id === 'uncategorized' ? 'Uncategorized' : categories.find((c) => c.id === id)?.name || 'Uncategorized',
    color: categoryColor(id === 'uncategorized' ? null : categories.find((c) => c.id === id)?.color),
    amount,
  }))

  const selectedCategory = categories.find((c) => c.id === categoryFilter)
  const selectedCategoryLabel = categoryFilter === 'uncategorized' ? 'Uncategorized' : selectedCategory?.name
  const lineColor = categoryFilter === 'uncategorized' ? categoryColor(null) : selectedCategory?.color ? categoryColor(selectedCategory.color) : 'var(--accent)'

  return (
    <div className="page page-wide">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}/stats`} />
        <h1>Graphs{groupName ? ` — ${groupName}` : ''}</h1>
      </header>

      {error && <p className="status-error" role="alert">{error}</p>}

      {loading ? (
        <ChartSkeleton />
      ) : (
        <>
          <GraphsPeriodSelector tab={tab} setTab={setTab} offset={offset} setOffset={setOffset} label={range.label} />
          {categories.length > 0 && (
            <label className="graphs-category-filter">
              Category
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">All spending</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
                <option value="uncategorized">Uncategorized</option>
              </select>
            </label>
          )}

          <p className="graphs-period-total">
            <strong className="mono">{format(periodTotal)}</strong>{' '}
            <span className="muted">{selectedCategoryLabel || 'total'} spent this period</span>
          </p>

          <LineChart points={points} format={format} color={lineColor} />

          <h2 className="settings-section-title">By category</h2>
          <PieChart
            slices={pieSlices}
            format={format}
            selectedKey={categoryFilter}
            onSelectCategory={(key) => setCategoryFilter(key)}
          />
        </>
      )}
    </div>
  )
}
