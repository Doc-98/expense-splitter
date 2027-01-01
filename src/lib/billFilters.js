// Pure filtering logic for the group bill list's search/tag/price controls
// — kept separate from GroupView.jsx, same convention as csv.js/recapText.js,
// so each piece is testable standalone before ever touching a component.

// Lowercase, without accents: "Caffè" and "caffe" are the same word here.
export function foldText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

// Bills with the same name: the whole title, whatever its case, accents and
// extra spaces.
export const nameKey = (title) => foldText(title).trim().replace(/\s+/g, ' ')

const wordsOf = (foldedText) => foldedText.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const searchableText = (bill) => foldText(`${bill.title || ''} ${bill.note || ''}`)

// Every word typed has to be somewhere in the bill's title or note, in any
// order, ignoring case and accents. Part of a word is enough, so "read"
// still matches "Sourdough bread".
function matchesExactly(text, q, words) {
  // Nothing but symbols or an emoji: look for exactly that.
  if (words.length === 0) return text.includes(q)
  return words.every((word) => text.includes(word))
}

// How many typos apart two words are: a letter missing, extra, wrong, or
// two neighbours swapped each count as one. `b` may also carry on past
// where `a` stops, so a word matches while it's still being typed. Gives
// up past `max`.
function typosFromStartOf(b, a, max) {
  if (a.length - b.length > max) return max + 1
  b = b.slice(0, a.length + max)
  let beforePrev = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforePrev[j - 2] + 1)
      }
    }
    if (Math.min(...row) > max) return max + 1
    beforePrev = prev
    prev = row
  }
  return Math.min(...prev)
}

// Same as matchesExactly, but a word of 4+ letters may have a typo (two from
// 8 letters up), against a whole word or the start of a longer one, so it
// works mid-typing too. Shorter words must be right: nearly everything is
// one letter away from "bar".
function nearlyMatches(text, words) {
  const textWords = wordsOf(text)
  return (
    words.length > 0 &&
    words.every((word) => {
      if (text.includes(word)) return true
      if (word.length < 4) return false
      const max = word.length >= 8 ? 2 : 1
      return textWords.some((w) => typosFromStartOf(w, word, max) <= max)
    })
  )
}

// Similar names only come in when nothing matches as typed, so they never
// dilute a search that worked. `closeMatches` says that's what happened.
export function searchBills(bills, query) {
  const q = foldText(query).trim()
  if (!q) return { bills, closeMatches: false }
  const words = wordsOf(q)
  const searchable = bills.map((bill) => ({ bill, text: searchableText(bill) }))
  const found = (matches) => searchable.filter(({ text }) => matches(text)).map(({ bill }) => bill)

  const exact = found((text) => matchesExactly(text, q, words))
  if (exact.length > 0) return { bills: exact, closeMatches: false }
  return { bills: found((text) => nearlyMatches(text, words)), closeMatches: true }
}

// A bill's effective set of tags — every item's own category if set, else
// the bill's own category, else the synthetic 'uncategorized' bucket (same
// literal key computeCategoryTotals() in categoryStats.js already uses for
// this, so a bill with only untagged items is still filterable rather than
// silently invisible to every tag filter). A bill with no items at all
// (an empty draft nobody finished) contributes no tags either way.
export function getBillTagIds(bill) {
  const ids = new Set()
  for (const item of bill.items || []) {
    ids.add(item.category_id || bill.category_id || 'uncategorized')
  }
  return ids
}

// matchMode 'all': the bill must contain every selected tag, each
// satisfied by at least one item — not necessarily the same item, since an
// item only ever carries one effective category anyway, so "the same item
// covering two tags" could never happen in this data model regardless.
// matchMode 'any': the bill must contain at least one of the selected
// tags. The two modes agree whenever zero or one tag is selected.
export function matchesTags(bill, selectedTagIds, matchMode) {
  if (!selectedTagIds || selectedTagIds.size === 0) return true
  const billTagIds = getBillTagIds(bill)
  if (matchMode === 'all') {
    for (const tagId of selectedTagIds) {
      if (!billTagIds.has(tagId)) return false
    }
    return true
  }
  for (const tagId of selectedTagIds) {
    if (billTagIds.has(tagId)) return true
  }
  return false
}

// Summed fresh from a bill's items rather than trusted from anywhere else
// — GroupView's bill rows don't otherwise carry a precomputed total.
export function billTotal(bill) {
  return (bill.items || []).reduce((sum, item) => sum + Number(item.total_price), 0)
}

export function matchesPriceRange(total, min, max) {
  if (min != null && total < min) return false
  if (max != null && total > max) return false
  return true
}

// The filters panel's two, applied to what the search found — a bill has
// to pass both to appear. Each is a no-op when "unset" (no tags selected,
// min/max both null), so this degrades cleanly back to "show everything"
// with nothing configured, same as landing on the page before ever
// touching the filter panel.
export function filterBills(bills, { tagIds, tagMode = 'any', minPrice, maxPrice } = {}) {
  return bills.filter(
    (bill) =>
      matchesTags(bill, tagIds, tagMode) &&
      matchesPriceRange(billTotal(bill), minPrice, maxPrice)
  )
}
