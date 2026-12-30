import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_CATEGORIES } from '../lib/categories'
import { currencySymbol, formatMoney } from '../lib/currency'
import { useOwnSpend } from '../lib/settingsGlance'
import { saveThreshold, deleteThreshold } from '../lib/thresholds'
import { parseNumber } from '../lib/parseNumber'
import { fetchBudgetsData } from '../lib/prefetchSettings'
import { useOnLeave } from '../lib/useOnLeave'
import { budgetsCache, BUDGETS_CACHE_KEY } from '../lib/budgetsCache'
import { getStatsPreferences, setStatsPreferences } from '../lib/statsPreferences'
import { monthlyToDisplayAmount, displayToMonthlyAmount } from '../lib/budgetPeriod'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { LoadingState, SkeletonLines } from './Skeleton'
import BudgetLine from './BudgetLine'
import { Cap, Card, Failed, Note, Segments } from './SettingsParts'

const PERIODS = [
  ['week', 'Week'],
  ['month', 'Month'],
]

// The actual "budgets" (formerly "spending thresholds" — renamed in the UI,
// see the Settings restructure) UI/logic. Used to also be reachable
// standalone at /budgets (a thin Budgets.jsx page wrapper, for a deep link
// from Your Stats' own "Manage budgets →") — both are gone now that
// Settings → Budgets is the only way in, and this is the only place the
// UI/logic itself lives.
// Kept internally as "threshold" throughout (state, the spending_thresholds
// table, lib/thresholds.js) — only the user-facing copy changed, to avoid a
// database migration and a much wider rename for no visible benefit.
export default function BudgetsSection() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()

  // Seeded straight from budgetsCache when there's anything there — either
  // a prefetch fired the instant the account chip was clicked (see
  // prefetchSettings.js/AppHeader.jsx) or a previous visit this session —
  // same "paint from cache, then quietly revalidate" trick
  // groupsListCache.js already gets Groups.jsx. `loading` starts false in
  // that case since there's already real data to show.
  const cached = budgetsCache.get(BUDGETS_CACHE_KEY)
  const [loading, setLoading] = useState(!cached)
  const [customCategories, setCustomCategories] = useState(cached?.customCategories ?? []) // merged, non-default tags across my groups
  const [thresholdByKey, setThresholdByKey] = useState(cached?.thresholdByKey ?? new Map()) // lowercased name -> { category_name, amount }
  const [drafts, setDrafts] = useState({}) // lowercased name -> in-progress input string
  const [savedKey, setSavedKey] = useState(null)
  const [error, setError] = useState(null)
  // Read once on mount, same as every other per-device preference read this
  // way elsewhere (AccountStats.jsx's own granularity/thresholdsPosition) —
  // this page is the only place it's ever changed, via updatePeriod below.
  const [period, setPeriod] = useState(() => getStatsPreferences().budgetPeriod)

  function updatePeriod(p) {
    setStatsPreferences({ budgetPeriod: p })
    setPeriod(p)
  }

  const load = useCallback(async () => {
    setError(null)
    try {
      const data = await fetchBudgetsData(user.id)
      setCustomCategories(data.customCategories)
      setThresholdByKey(data.thresholdByKey)
      budgetsCache.set(BUDGETS_CACHE_KEY, data)
    } catch (err) {
      // Without this, a failure anywhere above (most likely: the
      // spending_thresholds table not existing yet on a database that
      // hasn't run supabase/migrations/20260820224234_thresholds.sql) left this page
      // spinning on "Loading…" forever with the actual error invisible —
      // setLoading(false) was only ever reached on the success path.
      setError(loadErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [user.id])

  useEffect(() => {
    if (!isOnline) {
      setLoading(false)
      return
    }
    load()
  }, [isOnline, load])

  function draftValue(name) {
    const key = name.trim().toLowerCase()
    if (key in drafts) return drafts[key]
    const existing = thresholdByKey.get(key)
    // thresholdByKey always holds the raw monthly figure straight out of
    // spending_thresholds — converted to whatever this device currently
    // displays only right here, at the point of showing it. Number(...)
    // since Supabase hands numeric columns back as strings, same as
    // AccountStats.jsx's own thresholdRows already has to account for.
    return existing ? monthlyToDisplayAmount(Number(existing.amount), period) : ''
  }

  function updateDraft(name, value) {
    setDrafts((d) => ({ ...d, [name.trim().toLowerCase()]: value }))
  }

  // On screen, and in the cache, which the settings page reads.
  function changeThresholds(change) {
    const next = new Map(budgetsCache.get(BUDGETS_CACHE_KEY)?.thresholdByKey ?? thresholdByKey)
    change(next)
    budgetsCache.set(BUDGETS_CACHE_KEY, { customCategories, thresholdByKey: next })
    setThresholdByKey(next)
  }

  // Category key -> what was typed, once it's on its way.
  const sent = useRef({})
  useOnLeave(() => {
    for (const { name } of [...DEFAULT_CATEGORIES, ...customCategories]) {
      const key = name.trim().toLowerCase()
      if (key in drafts && sent.current[key] !== drafts[key]) saveRow(name)
    }
  })

  async function saveRow(name) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const key = name.trim().toLowerCase()
    if (!(key in drafts)) return // untouched — nothing to save
    const raw = drafts[key]
    sent.current[key] = raw
    setError(null)

    try {
      if (raw.trim() === '') {
        const existing = thresholdByKey.get(key)
        if (existing) {
          await deleteThreshold(user.id, existing.category_name)
          changeThresholds((next) => next.delete(key))
        }
      } else {
        // What's typed is in whatever period this device currently shows
        // (a weekly figure, if `period` is 'week') — converted to the
        // monthly figure spending_thresholds.amount always stores before
        // anything gets validated or saved, so `amount` below is always
        // that canonical monthly number, same as thresholdByKey holds
        // everywhere else in this component.
        const amount = displayToMonthlyAmount(parseNumber(raw), period)
        if (!Number.isFinite(amount) || amount <= 0) {
          setError(`"${raw}" isn't a valid budget amount.`)
          return
        }
        await saveThreshold(user.id, name, amount)
        changeThresholds((next) => next.set(key, { category_name: name, amount }))
      }
      setDrafts((d) => {
        const next = { ...d }
        delete next[key]
        return next
      })
      setSavedKey(key)
      setTimeout(() => setSavedKey(null), 1200)
    } catch (err) {
      setError(loadErrorMessage(err))
    }
  }

  const { currency, spentByKey } = useOwnSpend(user.id, period)

  function renderRow(cat) {
    const key = cat.name.trim().toLowerCase()
    const saved = thresholdByKey.get(key)
    return (
      <BudgetLine
        key={key}
        category={cat}
        value={draftValue(cat.name)}
        amount={saved ? monthlyToDisplayAmount(Number(saved.amount), period) : 0}
        spent={spentByKey && (spentByKey[key]?.amount ?? 0)}
        symbol={currencySymbol(currency)}
        format={(amount) => formatMoney(amount, currency)}
        label={`${cat.name} budget`}
        saved={savedKey === key}
        disabled={!isOnline}
        onChange={(value) => updateDraft(cat.name, value)}
        onSave={() => saveRow(cat.name)}
      />
    )
  }

  return (
    <>
      <Card>
        <Segments label="Every" options={PERIODS} value={period} onChange={updatePeriod} />
      </Card>
      {period === 'week' && (
        <Note>A week is a month&rsquo;s budget divided by 4, so switching between the two can round a cent or two.</Note>
      )}

      {loading ? (
        <LoadingState label="Loading budgets…">
          <SkeletonLines count={4} />
        </LoadingState>
      ) : (
        <>
          <Cap>Your own share, each {period === 'week' ? 'week, Monday to Sunday' : 'month'}</Cap>
          <Card as="ul">{DEFAULT_CATEGORIES.map(renderRow)}</Card>
          <Failed>{error}</Failed>
          <Note>
            Compared with your share of the bills, not with what you&rsquo;ve paid for others. Your stats show how each
            one is going.
          </Note>

          {customCategories.length > 0 && (
            <>
              <Cap>From your groups</Cap>
              <Card as="ul">{customCategories.map(renderRow)}</Card>
              <Note>Categories with the same name in two groups share one budget.</Note>
            </>
          )}
        </>
      )}
      <span className="visually-hidden" role="status">
        {savedKey ? 'Saved' : ''}
      </span>
    </>
  )
}
