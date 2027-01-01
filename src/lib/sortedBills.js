import { supabase } from '../supabaseClient'
import { AT_ONCE, changeListed } from './turnedBills'

// Saving what was sorted on the Categorize page, and taking it back. Both
// work in parts, so some can go through when others don't: what comes back is
// { done, failed, error }: `done` is a Map from a category's id to the bills
// that went through, `failed` a Set of those that didn't, and `error` the first
// thing that went wrong, or null.

// Only bills still without a category: somebody else may have sorted one
// meanwhile, and that stays.
export const saveCategories = (groupId, byCategory) =>
  inParts(groupId, byCategory, (query) => query.is('category_id', null), (category) => category)

// Only where the category is still the one saved.
export const clearCategories = (groupId, byCategory) =>
  inParts(groupId, byCategory, (query, category) => query.eq('category_id', category), () => null)

async function inParts(groupId, byCategory, only, becomes) {
  const parts = [...byCategory].flatMap(([category, ids]) =>
    Array.from({ length: Math.ceil(ids.length / AT_ONCE) }, (_, i) => ({ category, ids: ids.slice(i * AT_ONCE, (i + 1) * AT_ONCE) }))
  )
  const results = await Promise.all(
    parts.map(async ({ category, ids }) => {
      try {
        return await only(supabase.from('bills').update({ category_id: becomes(category) }).eq('group_id', groupId).in('id', ids), category).select('id')
      } catch (error) {
        return { error }
      }
    })
  )
  const done = new Map()
  const categoryOf = new Map()
  results.forEach(({ data, error }, i) => {
    if (error) return
    const { category } = parts[i]
    const ids = (data ?? []).map((row) => row.id)
    if (ids.length > 0) done.set(category, [...(done.get(category) ?? []), ...ids])
    for (const id of ids) categoryOf.set(id, becomes(category))
  })
  changeListed(groupId, (bills) => bills.map((b) => (categoryOf.has(b.id) ? { ...b, category_id: categoryOf.get(b.id) } : b)))
  const failed = new Set(results.flatMap(({ error }, i) => (error ? parts[i].ids : [])))
  return { done, failed, error: results.find((r) => r.error)?.error ?? null }
}
