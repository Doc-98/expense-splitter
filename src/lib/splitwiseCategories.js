import { isUnsorted, matchCategoryByName } from './billCategorization/categoryMatch'

// What Splitwise filed each bill under, as one of the group's own categories.
//
// `entries` are the bills that come in (splitwiseImport.js), `categories` the
// group's, and `picks` what somebody chose instead of the likely one:
// { [name on Splitwise, as keyed here]: category id, or null for none }.
//   rows      one per name on Splitwise, what has no category here first, then
//             the most bills: { key, name, bills, category or null }
//   sorted    how many bills come in with a category
//   without   how many have none on Splitwise either (or all of them, in a
//             group without categories: there's nothing to choose)
//   categoryOf(entry)   the category an entry comes in with, or null
export function sortIntoCategories(entries, categories, picks = {}) {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const rows = new Map()
  let without = 0
  for (const { category } of entries) {
    const key = keyOf(category)
    if (!rows.has(key)) {
      const likely = matchCategoryByName(category, categories)
      if (!likely && (isUnsorted(category) || categories.length === 0)) {
        without++
        continue
      }
      // Something picked that has been deleted since is no category.
      rows.set(key, { key, name: category.trim(), bills: 0, category: key in picks ? (byId.get(picks[key]) ?? null) : likely })
    }
    rows.get(key).bills++
  }
  const list = [...rows.values()].sort((a, b) => Boolean(a.category) - Boolean(b.category) || b.bills - a.bills || a.name.localeCompare(b.name))
  return {
    rows: list,
    sorted: list.reduce((sum, row) => sum + (row.category ? row.bills : 0), 0),
    without,
    categoryOf: (entry) => rows.get(keyOf(entry.category))?.category ?? null,
  }
}

const keyOf = (category) => (category || '').trim().toLowerCase()
