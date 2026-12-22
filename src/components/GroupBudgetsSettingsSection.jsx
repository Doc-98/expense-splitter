import { useCallback, useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { fetchGroupRole } from '../lib/groupRole'
import { fetchCategories } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { fetchGroupBudgets, saveGroupBudget, deleteGroupBudget, setGroupBudgetsEnabled } from '../lib/groupBudgets'
import { groupBudgetsCache } from '../lib/groupBudgetsCache'
import { getStatsPreferences, setStatsPreferences } from '../lib/statsPreferences'
import { BUDGET_PERIOD_OPTIONS, monthlyToDisplayAmount, displayToMonthlyAmount } from '../lib/budgetPeriod'
import { parseNumber } from '../lib/parseNumber'
import { isNotFoundError } from '../lib/notFound'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { LoadingState, SkeletonLines } from './Skeleton'
import EmptyState from './EmptyState'
import { BudgetIcon } from './icons'

const BUDGET_PERIOD_LABELS = { week: 'Week', month: 'Month' }

// Group Settings → Budgets (?section=budgets):
// - Admin sees an opt-in switch (off by default) to turn shared group budgets
//   on/off for this group, and monthly/weekly category budget inputs when on.
// - Non-admin members never see the switch and cannot edit amounts (enforced
//   both here and in Postgres RLS); when budgets are enabled they see a clean
//   read-only list of the group's budgets.
export default function GroupBudgetsSettingsSection({ onEnabledChange }) {
  const { groupId } = useParams()
  const { user } = useAuth()
  const { format } = useCurrency()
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

  async function saveRow(categoryId) {
    if (!isAdmin) return
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!(categoryId in drafts)) return
    const raw = drafts[categoryId]
    setError(null)

    try {
      if (raw.trim() === '') {
        if (budgetByCatId.has(categoryId)) {
          await deleteGroupBudget(groupId, categoryId)
          setBudgetByCatId((prev) => {
            const next = new Map(prev)
            next.delete(categoryId)
            return next
          })
        }
      } else {
        const monthlyAmount = displayToMonthlyAmount(parseNumber(raw), period)
        if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) {
          setError(`"${raw}" isn't a valid budget amount.`)
          return
        }
        await saveGroupBudget(groupId, categoryId, monthlyAmount)
        setBudgetByCatId((prev) => new Map(prev).set(categoryId, monthlyAmount))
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

  if (loading) {
    return (
      <LoadingState label="Loading group budgets…">
        <SkeletonLines count={4} />
      </LoadingState>
    )
  }

  const configuredRows = categories
    .filter((c) => budgetByCatId.has(c.id))
    .map((c) => ({
      ...c,
      displayAmount: monthlyToDisplayAmount(budgetByCatId.get(c.id), period),
    }))

  return (
    <>
      <h2 className="settings-section-title">Shared group budgets</h2>
      <p className="muted">
        Track spending limits against the group&rsquo;s total spending (all members combined), separate from your
        personal budgets in Settings.
      </p>

      {isAdmin && (
        <div className="settings-row">
          <span>Enable shared group budgets</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={enabled}
              disabled={toggling || !isOnline}
              onChange={(e) => handleToggle(e.target.checked)}
              aria-label="Enable shared group budgets"
            />
            <span className="switch-slider" />
          </label>
        </div>
      )}

      {error && <p className="status-error">{error}</p>}

      {!enabled ? (
        <p className="muted">
          {isAdmin
            ? 'Shared group budgets are off. Turn them on to set category limits visible to everyone in the group.'
            : 'Shared group budgets are turned off. Only the group admin can enable them.'}
        </p>
      ) : (
        <>
          <div className="settings-row">
            <span>Display period</span>
          </div>
          <div className="tab-row">
            {BUDGET_PERIOD_OPTIONS.map((p) => (
              <button
                key={p}
                type="button"
                className={`tab ${period === p ? 'active' : ''}`}
                aria-pressed={period === p}
                onClick={() => updatePeriod(p)}
              >
                {BUDGET_PERIOD_LABELS[p]}
              </button>
            ))}
          </div>

          {isAdmin ? (
            <>
              <p className="muted">
                Enter a {period === 'week' ? 'weekly' : 'monthly'} limit for any category. Leave blank to remove a
                budget. Everyone in the group sees these budgets and their progress on Group Stats.
              </p>
              <ul className="member-list">
                {categories.map((cat) => (
                  <li key={cat.id} className="member-list-item threshold-row">
                    <span className="category-label">
                      <span className="category-dot" style={{ background: categoryColor(cat.color) }} />
                      {cat.name}
                    </span>
                    <span className="threshold-input-wrap">
                      <input
                        value={draftValue(cat.id)}
                        onChange={(e) => updateDraft(cat.id, e.target.value)}
                        onBlur={() => saveRow(cat.id)}
                        placeholder="No budget"
                        inputMode="decimal"
                        aria-label={`${cat.name} group budget`}
                        disabled={!isOnline}
                      />
                      {savedKey === cat.id && <span className="muted note-saved">Saved</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="muted">Only the group admin can edit group budgets.</p>
              {configuredRows.length === 0 ? (
                <EmptyState icon={BudgetIcon} title="No category budgets set yet">
                  Ask the group admin to add category limits in this group&rsquo;s settings.
                </EmptyState>
              ) : (
                <ul className="member-list">
                  {configuredRows.map((cat) => (
                    <li key={cat.id} className="member-list-item threshold-row">
                      <span className="category-label">
                        <span className="category-dot" style={{ background: categoryColor(cat.color) }} />
                        {cat.name}
                      </span>
                      <span className="mono">{format(cat.displayAmount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}
