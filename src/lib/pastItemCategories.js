import { foldText } from './billFilters'

// What a group filed its items under before, so a scan can do the same: the
// saved category is the one a person left or corrected. Nothing extra is
// stored for this. fetchPastCategories.js reads the items.

const CHOICES_KEPT = 3
const MAX_EXAMPLES = 40
const MAX_NAME_LENGTH = 60

// The same item, whatever its capitals, accents and punctuation.
const keyOf = (name) =>
  foldText(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(' ')

// A bill that is one amount, typed in or imported, has one item named after
// itself: "Lidl", or a bank's "Transfer to Mario Rossi". That's no product, and
// may be somebody's name, so it's neither learned from nor sent anywhere.
const isWholeBill = (row) => /^Imported from /.test(row.bills?.note || '') || keyOf(row.name) === keyOf(row.bills?.title)

// `rows`: items with a category of their own, the latest first. Each name gets
// the category it had most often in its last few times, the latest if that's a
// draw.
//
// `sure`: at least two of those times it had that category and its bill didn't.
// Once may be an AI's guess nobody looked at, and one equal to the bill's may
// only have been filled in from there.
export function pastCategories(rows, categories) {
  const nameById = new Map(categories.map((c) => [c.id, c.name]))
  const byItem = new Map()
  for (const row of rows || []) {
    const key = keyOf(row.name)
    const category = nameById.get(row.category_id)
    if (!key || !category || isWholeBill(row)) continue
    const seen = byItem.get(key) || { name: row.name.trim(), choices: [] }
    if (seen.choices.length < CHOICES_KEPT) seen.choices.push({ category, own: row.category_id !== row.bills?.category_id })
    byItem.set(key, seen)
  }
  return [...byItem.values()].map(({ name, choices }) => {
    const times = (category) => choices.filter((c) => c.category === category).length
    const { category } = choices.reduce((best, c) => (times(c.category) > times(best.category) ? c : best))
    return { name, category, sure: choices.filter((c) => c.category === category && c.own).length >= 2 }
  })
}

// Items the group has had before. A `sure` category is the item's, whatever
// the service thought. Another only helps when the service had no idea, as
// `pastCategory`: the bill's own category, if it has one, goes before it.
export function withPastCategories(items, past = []) {
  const known = new Map(past.map((p) => [keyOf(p.name), p]))
  return items.map((item) => {
    const before = known.get(keyOf(item.name)) || known.get(keyOf(item.printed))
    if (before?.sure) return { ...item, category: before.category }
    return before && !item.category ? { ...item, pastCategory: before.category } : item
  })
}

// The ones worth showing an AI service: a few from every category, so the
// biggest one doesn't crowd out the rest.
export function categoryExamples(past = []) {
  const byCategory = new Map()
  for (const p of [...past].sort((a, b) => b.sure - a.sure)) {
    if (p.name.length > MAX_NAME_LENGTH) continue
    byCategory.set(p.category, [...(byCategory.get(p.category) || []), p])
  }
  const lists = [...byCategory.values()]
  const examples = []
  for (let i = 0; examples.length < MAX_EXAMPLES && lists.some((l) => l[i]); i++) {
    examples.push(...lists.flatMap((l) => l[i] || []))
  }
  return examples.slice(0, MAX_EXAMPLES).map(({ name, category }) => ({ name, category }))
}
