import { foldText } from './billFilters'

// Readable names for scanned items. Receipts print "FR ROSSA" or "POMOD.
// CILIEG.", so a scanned item keeps what was printed (`printed`, saved as
// `printed_name`) next to the name it goes by. That name is, in this order:
// what the group called the same text before, an AI's suggestion, or the
// printed text in normal capitals. itemRenames.js saves and loads the group's.

const wordsOf = (text) =>
  foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

// The same words, whatever their capitals, accents and punctuation.
export const sameWords = (a, b) => wordsOf(a).join(' ') === wordsOf(b).join(' ')

// How a printed text is recognised the next time. It forgives what OCR mixes
// up, and nothing else: a near miss can be another product.
const LOOK_ALIKES = { 0: 'o', 1: 'l', i: 'l', 5: 's', 8: 'b' }
export const printedKey = (text) =>
  wordsOf(text)
    .join(' ')
    .replace(/[01i58]/g, (c) => LOOK_ALIKES[c])

// The shop, as far as the bill's name says: "Lidl 12/12" is Lidl.
export const shopKey = (title) =>
  wordsOf(title)
    .filter((w) => !/^\d+$/.test(w))
    .join(' ')

// Text that stands for a whole department or a discount. What it was one time
// says nothing about the next.
const NOT_ONE_PRODUCT = new Set(
  [
    'alimentari articolo articoli abbuono buono discount drogheria forno frutta gastronomia generi item latticini',
    'macelleria merce ortofrutta panetteria pescheria rabatt reparto salumeria sconto surgelati varie vari verdura',
  ].flatMap((line) => line.split(' ').map(printedKey))
)
const DEPARTMENT_RE = /^(rep|reparto|dept|department|abt)\b/
const standsForOneProduct = (text) => {
  const words = wordsOf(text).filter((w) => /\p{L}/u.test(w))
  return words.length > 0 && !DEPARTMENT_RE.test(words.join(' ')) && !words.every((w) => NOT_ONE_PRODUCT.has(printedKey(w)))
}

const STAY_UPPER = new Set(['DOP', 'IGP', 'IGT', 'STG', 'DOC', 'DOCG', 'UHT', 'LED', 'USB', 'TV', 'WC', 'XL', 'XXL', 'AA', 'AAA'])

// "LATTE INTERO 1L" as "Latte intero 1L". Text with any small letter was
// written that way on purpose.
export function tidyCapitals(text) {
  const trimmed = String(text || '').trim()
  if (/\p{Ll}/u.test(trimmed)) return trimmed
  return trimmed
    .replace(/[\p{L}\p{N}]+/gu, (word) => {
      if (STAY_UPPER.has(word)) return word
      return /^\d+L$/.test(word) ? word : word.toLowerCase()
    })
    .replace(/\p{L}/u, (letter, at, all) => (/\d/.test(all[at - 1] || '') ? letter : letter.toUpperCase()))
}

// An AI's name for a printed text, or null when it's no use: the same words, or
// with a number (a size, a count) more often than the receipt has it.
export function usableSuggestion(name, printed) {
  const tidy = tidyCapitals(name)
  if (!tidy || tidy.length > 120 || sameWords(tidy, printed)) return null
  const numbers = (text) => String(text).match(/\d+/g) || []
  const left = numbers(printed)
  const isOnReceipt = (n) => left.includes(n) && left.splice(left.indexOf(n), 1)
  return numbers(tidy).every(isOnReceipt) ? tidy : null
}

// The group's saved renames as printed key -> name. `rows` come latest first;
// one from the same shop goes before a later one from another.
export function renamesFor(rows, title) {
  const shop = shopKey(title)
  const names = new Map()
  for (const row of [...rows.filter((r) => shop && r.shop === shop), ...rows]) {
    if (!names.has(row.printed_key)) names.set(row.printed_key, row.name)
  }
  return names
}

// What a scan found, with the names to show. `printed` is missing when a
// service gives one text only (Free OCR), and empty for a row without any.
// `asRead`: what the name would be without the group's own.
export function withReadableNames(items, renames = new Map()) {
  return items.map((item) => {
    const printed = ((item.printed === undefined ? item.name : item.printed) || '').trim()
    if (!printed) return { ...item, printed: null, suggested: false }
    const suggestion = usableSuggestion(item.name, printed)
    const asPrinted = tidyCapitals(sameWords(item.name, printed) ? item.name : printed)
    const asRead = { name: suggestion || asPrinted, suggested: Boolean(suggestion) }
    const own = renames.get(printedKey(printed))
    return own ? { ...item, name: own, printed, suggested: false, asRead } : { ...item, ...asRead, printed }
  })
}

// Below, `item` is one on a bill: { name, printed_name, name_suggested }.

// Items of a bill not saved yet, by what its group (`renames`) calls them. Each
// keeps the name it had without that in `asRead`, for when the group or the
// shop changes. Names a person decided on (`named`) stay.
export function withGroupNames(items, renames) {
  return items.map((item) => {
    if (!item.printed_name || item.named) return item
    const { asRead = { name: item.name, name_suggested: item.name_suggested }, ...rest } = item
    const own = renames.get(printedKey(item.printed_name))
    return own ? { ...rest, name: own, name_suggested: false, asRead } : { ...rest, ...asRead }
  })
}

export const printedDiffers = (item) => Boolean(item.printed_name) && !sameWords(item.name, item.printed_name)

export const keptName = () => ({ name_suggested: false })
export const printedNameBack = (item) => ({ name: tidyCapitals(item.printed_name), name_suggested: false })

// Whether there's any sense in asking an AI for a clearer name.
export const couldBeClearer = (item) =>
  Boolean(item.printed_name) && !item.name_suggested && !printedDiffers(item) && standsForOneProduct(item.printed_name)

// Names a person typed, kept or put back, as rows to save.
export function renameRows(groupId, title, items) {
  const rows = new Map()
  for (const { printed_name: printed, name } of items) {
    const key = printedKey(printed)
    if (!key || !name?.trim() || !standsForOneProduct(printed)) continue
    rows.set(key, { group_id: groupId, printed_key: key, shop: shopKey(title), name: name.trim() })
  }
  return [...rows.values()]
}
