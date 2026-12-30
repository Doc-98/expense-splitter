import { supabase } from '../supabaseClient'
import { createSaveQueue } from './saveQueue'
import { budgetComparisonRange, monthlyToDisplayAmount } from './budgetPeriod'
import { BUDGET_TRACK_RECORD_PERIODS } from './budgets'
import { categoryColor } from './categoryPalette'

const saves = createSaveQueue()

// Shared group budgets — tracked against the group's total spending (all
// members combined) per category, separate from personal spending_thresholds.
// Stored as canonical monthly amounts in public.group_budgets.

export async function fetchGroupBudgets(groupId) {
  await saves.settled()
  const { data, error } = await supabase
    .from('group_budgets')
    .select('id, group_id, category_id, amount')
    .eq('group_id', groupId)
  if (error) throw new Error(error.message)
  return data || []
}

export const saveGroupBudget = (groupId, categoryId, monthlyAmount) =>
  saves.run(() => save(groupId, categoryId, monthlyAmount))
async function save(groupId, categoryId, monthlyAmount) {
  const { error } = await supabase
    .from('group_budgets')
    .upsert(
      { group_id: groupId, category_id: categoryId, amount: monthlyAmount },
      { onConflict: 'group_id,category_id' }
    )
  if (error) throw new Error(error.message)
}

export const deleteGroupBudget = (groupId, categoryId) => saves.run(() => remove(groupId, categoryId))
async function remove(groupId, categoryId) {
  const { error } = await supabase
    .from('group_budgets')
    .delete()
    .eq('group_id', groupId)
    .eq('category_id', categoryId)
  if (error) throw new Error(error.message)
}

export async function setGroupBudgetsEnabled(groupId, enabled) {
  const { data, error } = await supabase.rpc('set_group_budgets_enabled', {
    target_group_id: groupId,
    enabled: Boolean(enabled),
  })
  if (error) throw new Error(error.message)
  return Boolean(data)
}

// One row per configured group budget whose category still exists, sorted
// alphabetically by category name. `spendByCategoryId` is `{ [categoryId]: euros }`
// from groupStatsForRange(payload, range).categories (group total spending,
// never an individual member's share).
export function groupBudgetRows(budgets, categories, spendByCategoryId, period) {
  const categoryById = new Map((categories || []).map((c) => [c.id, c]))
  return (budgets || [])
    .map((b) => {
      const cat = categoryById.get(b.category_id)
      if (!cat) return null
      const spent = Number(spendByCategoryId?.[b.category_id] || 0)
      const amount = monthlyToDisplayAmount(Number(b.amount), period)
      return {
        key: b.category_id,
        categoryId: b.category_id,
        name: cat.name,
        color: categoryColor(cat.color),
        spent,
        amount,
        over: spent > amount,
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name))
}

// For each configured group budget, counts how many of the `count` past
// weeks/months exceeded today's group cap against total group spending.
export function groupBudgetTrackRecord(budgets, categories, spendForRange, period, count = BUDGET_TRACK_RECORD_PERIODS) {
  const baseRows = groupBudgetRows(budgets, categories, {}, period)
  const overCounts = Object.fromEntries(baseRows.map((row) => [row.key, 0]))
  for (let offset = -1; offset >= -count; offset--) {
    const range = budgetComparisonRange(period, offset)
    const rows = groupBudgetRows(budgets, categories, spendForRange(range), period)
    for (const row of rows) {
      if (row.over) overCounts[row.key] = (overCounts[row.key] || 0) + 1
    }
  }
  return baseRows.map((row) => ({
    key: row.key,
    name: row.name,
    color: row.color,
    overCount: overCounts[row.key] || 0,
    periods: count,
  }))
}
