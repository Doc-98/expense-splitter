import { foldText } from './billFilters'

// The category a new bill starts with: whatever the latest bill of the same
// name in this group has ("Lidl" was Groceries last time). Same name means
// the whole title, ignoring case, accents and extra spaces. When that bill
// is only categorized item by item, it counts if every item agrees. Null
// when there's nothing to go on.
export function categoryFromLastTime(title, bills, categories) {
  const nameOf = (text) => foldText(text).trim().replace(/\s+/g, ' ')
  const name = nameOf(title)
  if (!name || !bills || !categories) return null
  const known = new Set(categories.map((c) => c.id))

  let latest = null
  for (const bill of bills) {
    if (nameOf(bill.title) !== name) continue
    const categoryId = sharedCategory(bill)
    if (!known.has(categoryId)) continue
    if (!latest || new Date(bill.created_at) > new Date(latest.createdAt)) {
      latest = { categoryId, createdAt: bill.created_at }
    }
  }
  return latest?.categoryId ?? null
}

function sharedCategory(bill) {
  if (bill.category_id) return bill.category_id
  const ids = new Set((bill.items || []).map((item) => item.category_id || null))
  return ids.size === 1 ? [...ids][0] : null
}
