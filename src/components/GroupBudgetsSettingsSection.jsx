import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { fetchGroupRole } from '../lib/groupRole'
import { fetchCategories } from '../lib/categories'
import { currencySymbol } from '../lib/currency'
import { groupStatsForRange } from '../lib/statsPayload'
import { useStatsPayload } from '../lib/useStatsPayload'
import { fetchGroupBudgets, saveGroupBudget, deleteGroupBudget, setGroupBudgetsEnabled } from '../lib/groupBudgets'
import { groupBudgetsCache } from '../lib/groupBudgetsCache'
import { useOnLeave } from '../lib/useOnLeave'
import { getStatsPreferences, setStatsPreferences } from '../lib/statsPreferences'
import { budgetComparisonRange, monthlyToDisplayAmount, displayToMonthlyAmount } from '../lib/budgetPeriod'
import { parseNumber } from '../lib/parseNumber'
import { isNotFoundError } from '../lib/notFound'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { LoadingState, SkeletonLines } from './Skeleton'
import EmptyState from './EmptyState'
import BudgetLine from './BudgetLine'
import { Cap, Card, Failed, Note, Segments, Toggle } from './SettingsParts'
import { BudgetIcon } from './icons'

const PERIODS = [
  ['week', 'Week'],
  ['month', 'Month'],
]

// Group Settings → Budgets (?section=budgets):
// - Admin sees an opt-in switch (off by default) to turn shared group budgets
//   on/off for this group, and monthly/weekly category budget inputs when on.
// - Non-admin members never see the switch and cannot edit amounts (enforced
//   both here and in Postgres RLS); when budgets are enabled they see a clean
//   read-only list of the group's budgets.
export default function GroupBudgetsSettingsSection({ onEnabledChange }) {
  const { groupId } = useParams()
  const { user } = useAuth()
  const { code, format } = useCurrency()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()

  const cached = groupBudgetsCache.get(groupId)
  const [loading, setLoading] = useState(!cached)
  const [isAdmin, setIsAdmin] = useState(cached?.isAdmin ?? false)
  const [enabled, setEnabled] = useState(cached?.enabled ?? false)
  const [categories, setCategories] = useState(cached?.categories ?? [])
  const [budgetByCatId, setBudgetByCatId] = useState(() =>
    new Map((cached?.budgets || []).map((b) => [b.category_id, Number(b.amount)]))
  )
  const [drafts, setDrafts] = useState({})
  const [savedKey, setSavedKey] = useState(null)
  const [toggling, setToggling] = useState(false)
  const [error, setError] = useState(null)
  const [period, setPeriod] = useState(() => getStatsPreferences().budgetPeriod)

  function updatePeriod(p) {
    setStatsPreferences({ budgetPeriod: p })
    setPeriod(p)
  }

  const load = useCallback(async () => {
    setError(null)
    try {
      const [role, categoriesData, budgetsData] = await Promise.all([
        fetchGroupRole(supabase, groupId, user.id),
        fetchCategories(groupId),
        fetchGroupBudgets(groupId),
      ])
      const nextAdmin = Boolean(role.isAdmin)
      const nextEnabled = Boolean(role.groupBudgetsEnabled)
      setIsAdmin(nextAdmin)
      setEnabled(nextEnabled)
      setCategories(categoriesData)
      setBudgetByCatId(new Map(budgetsData.map((b) => [b.category_id, Number(b.amount)])))
      groupBudgetsCache.set(groupId, {
        isAdmin: nextAdmin,
        enabled: nextEnabled,
        categories: categoriesData,
        budgets: budgetsData,
      })
      onEnabledChange?.(nextEnabled)
    } catch (err) {
      if (isNotFoundError(err)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      setError(loadErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [groupId, user.id, navigate, onEnabledChange])

  useEffect(() => {
    if (!isOnline) {
      setLoading(false)
      return
    }
    load()
  }, [isOnline, load])

  async function handleToggle(next) {
    if (!isAdmin || toggling) return
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const previous = enabled
    setToggling(true)
    setEnabled(next)
    setError(null)
    try {
      const saved = await setGroupBudgetsEnabled(groupId, next)
      setEnabled(saved)
      onEnabledChange?.(saved)
      const current = groupBudgetsCache.get(groupId)
      if (current) groupBudgetsCache.set(groupId, { ...current, enabled: saved })
    } catch (err) {
      setEnabled(previous)
      setError(loadErrorMessage(err))
    } finally {
      setToggling(false)
    }
  }

  function draftValue(categoryId) {
    if (categoryId in drafts) return drafts[categoryId]
    const monthly = budgetByCatId.get(categoryId)
    return monthly != null ? String(monthlyToDisplayAmount(monthly, period)) : ''
  }

  function updateDraft(categoryId, value) {
    setDrafts((d) => ({ ...d, [categoryId]: value }))
  }

  // On screen, and in the cache, which the settings page reads.
  function changeBudgets(change) {
    const current = groupBudgetsCache.get(groupId)
    const next = new Map(current ? current.budgets.map((b) => [b.category_id, Number(b.amount)]) : budgetByCatId)
    change(next)
    const budgets = [...next].map(([category_id, amount]) => ({ category_id, amount }))
    if (current) groupBudgetsCache.set(groupId, { ...current, budgets })
    setBudgetByCatId(next)
  }

  // Category id -> what was typed, once it's on its way.
  const sent = useRef({})
  useOnLeave(() => {
    for (const { id } of categories) if (id in drafts && sent.current[id] !== drafts[id]) saveRow(id)
  })

  async function saveRow(categoryId) {
    if (!isAdmin) return
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!(categoryId in drafts)) return
    const raw = drafts[categoryId]
    sent.current[categoryId] = raw
    setError(null)

    try {
      if (raw.trim() === '') {
        if (budgetByCatId.has(categoryId)) {
          await deleteGroupBudget(groupId, categoryId)
          changeBudgets((next) => next.delete(categoryId))
        }
      } else {
        const monthlyAmount = displayToMonthlyAmount(parseNumber(raw), period)
        if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) {
          setError(`"${raw}" isn't a valid budget amount.`)
          return
        }
        await saveGroupBudget(groupId, categoryId, monthlyAmount)
        changeBudgets((next) => next.set(categoryId, monthlyAmount))
      }
      setDrafts((d) => {
        const next = { ...d }
        delete next[categoryId]
        return next
      })
      setSavedKey(categoryId)
      setTimeout(() => setSavedKey(null), 1200)
    } catch (err) {
      setError(loadErrorMessage(err))
    }
  }

  const payload = useStatsPayload({ userId: user.id, groupId, enabled })
  const spentById = useMemo(
    () => payload && groupStatsForRange(payload, budgetComparisonRange(period)).categories,
    [payload, period]
  )

  if (loading) {
    return (
      <LoadingState label="Loading group budgets…">
        <SkeletonLines count={4} />
      </LoadingState>
    )
  }

  const rows = isAdmin ? categories : categories.filter((c) => budgetByCatId.has(c.id))

  return (
    <>
      {isAdmin ? (
        <Card>
          <Toggle
            label="Shared group budgets"
            hint="Limits on what the whole group spends"
            name="Enable shared group budgets"
            checked={enabled}
            disabled={toggling || !isOnline}
            onChange={handleToggle}
          />
        </Card>
      ) : (
        !enabled && <Note>Shared group budgets are turned off. Only the group admin can enable them.</Note>
      )}
      <Failed>{error}</Failed>

      {enabled && (
        <div className="set-swap">
          <Card className="is-apart">
            <Segments label="Every" options={PERIODS} value={period} onChange={updatePeriod} />
          </Card>
          <Cap>Every {period}, all together</Cap>
          {rows.length === 0 ? (
            <EmptyState icon={BudgetIcon} title="No category budgets set yet">
              {isAdmin
                ? 'Add a category first, then give it a limit here.'
                : 'Ask the group admin to add category limits in this group’s settings.'}
            </EmptyState>
          ) : (
            <Card as="ul">
              {rows.map((cat) => {
                const monthly = budgetByCatId.get(cat.id)
                return (
                  <BudgetLine
                    key={cat.id}
                    category={cat}
                    value={draftValue(cat.id)}
                    amount={monthly == null ? 0 : monthlyToDisplayAmount(monthly, period)}
                    spent={spentById && Number(spentById[cat.id] || 0)}
                    symbol={currencySymbol(code)}
                    format={format}
                    label={`${cat.name} group budget`}
                    saved={savedKey === cat.id}
                    disabled={!isOnline}
                    onChange={isAdmin ? (value) => updateDraft(cat.id, value) : undefined}
                    onSave={() => saveRow(cat.id)}
                  />
                )
              })}
            </Card>
          )}
          <Note>
            {isAdmin
              ? 'Everyone in the group sees these, and how they’re going, on Group stats.'
              : 'Only the group admin can edit group budgets.'}
          </Note>
        </div>
      )}
      <span className="visually-hidden" role="status">
        {savedKey ? 'Saved' : ''}
      </span>
    </>
  )
}
