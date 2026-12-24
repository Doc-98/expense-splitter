import { isBoilerplate, isCharge, isDiscount, isSubtotal, isTotal } from './lineWords'

// Reads a receipt from its lines of words, by layout: names on the left,
// prices on the right. No knowledge of any particular store.

const cents = (n) => Math.round(n * 100) / 100

// "3,50", "-0.50", "0,50-", "1.299,00", with a currency sign or a one-letter
// VAT code stuck to it ("€1,50", "1,29A", "2,49*"). Only the letters used as
// codes: "1,50L" is a size.
const PRICE_RE = /^(-?)[€$£]?(-?)(\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,5}[.,]\d{2})(-?)[€$£]?(-?)[A-FNTX*#]?$/
const CURRENCY_RE = /^(€|\$|£|eur|euro|usd|gbp|chf)$/i
const VAT_CODE_RE = /^[A-Za-z*#]$/
const QUANTITY_RE = /^(\d{1,3})[x×]$/i

// How a quantity or a weight is priced, on its own row or after the name's:
// "2 x 1,50", "2x1,50 3,00", "0,620 kg x 1,99 €/kg 1,23".
const MEASURE_RE =
  /^(\d{1,4}(?:[.,]\d{1,3})?)\s*(kg|g|gr|hg|l|lt|pz|pcs|st|stk|lb|lbs|oz)?\s*[x×*@]\s*[€$£]?\s*(\d{1,4}[.,]\d{2,3})\s*(?:€|eur)?\s*(?:\/\s*\p{L}{1,3})?(?:\s+(\S+))?$/iu

const amount = (text) => Number(text.replace(',', '.'))

function readPrice(text) {
  // Failing that, with an O read in place of a zero put right: "1,5O".
  const match = PRICE_RE.exec(text) || (/\d/.test(text) && PRICE_RE.exec(text.replace(/[Oo]/g, '0')))
  if (!match) return null
  const [, before, afterSign, digits, trailing, last] = match
  const separator = digits.at(-3)
  const value = Number(digits.replace(separator === ',' ? /\./g : /,/g, '').replace(',', '.'))
  return before || afterSign || trailing || last ? -value : value
}

// Left to right, one minus sign for all its look-alikes, and prices that came
// apart ("1, 50") put back together.
function tidyWords(words) {
  const texts = [...words]
    .sort((a, b) => a.x - b.x)
    .flatMap((w) => w.text.replace(/[−–—]/g, '-').trim().split(/\s+/))
    .filter(Boolean)
  const tidy = []
  for (const text of texts) {
    const previous = tidy.at(-1)
    const split =
      previous && ((/^-?\d{1,4}[.,]$/.test(previous) && /^\d{2}$/.test(text)) || (/^-?\d{1,4}$/.test(previous) && /^[.,]\d{2}$/.test(text)))
    if (split) tidy[tidy.length - 1] = previous + text
    else tidy.push(text)
  }
  return tidy
}

// One line as { name, price, quantity }; price null when there's none.
function readLine(texts) {
  let at = texts.length - 1
  while (at >= 0 && readPrice(texts[at]) === null) at -= 1
  if (at === -1) return { name: texts.join(' '), price: null, quantity: 1 }

  let price = readPrice(texts[at])
  const name = texts.slice(0, at)
  // Specks read as symbols before the name, but not a minus of its own.
  while (name.length > 1 && /^[^\p{L}\d]+$/u.test(name[0])) name.shift()
  while (name.length && CURRENCY_RE.test(name.at(-1))) name.pop()

  // A minus standing apart, before or after. Beside an ordinary name it's more
  // likely a dash between the two ("Pizza - 8,50") or a speck on the photo.
  const dashBefore = name.at(-1) === '-'
  if (dashBefore) name.pop()
  if ((dashBefore || texts[at + 1] === '-') && (!name.length || isDiscount(name.join(' ')))) price = -Math.abs(price)

  let quantity = 1
  const prefix = name.length && QUANTITY_RE.exec(name[0])
  if (prefix) {
    quantity = Number(prefix[1]) || 1
    name.shift()
  } else if (name.length > 2 && /^\d{1,3}$/.test(name[0]) && /^[x×]$/i.test(name[1])) {
    quantity = Number(name[0]) || 1
    name.splice(0, 2)
  }

  // A stray letter just before the price is a VAT code (Italian receipts
  // print A/B/E in a column of their own), unless it's the whole name.
  if (name.length > 1 && VAT_CODE_RE.test(name.at(-1))) name.pop()
  return { name: name.join(' ').trim(), price, quantity }
}

// A "2 x 1,50" row as { quantity, total, printed }: total is what it comes
// to, printed is whether the row says so itself. Weights count as one item.
function readMeasure(texts) {
  // Without the VAT code at its end: "2 x 1,50 A", "2 x 1,50A".
  const row = texts.length > 1 && VAT_CODE_RE.test(texts.at(-1)) ? texts.slice(0, -1) : texts
  const match = MEASURE_RE.exec(row.join(' ').replace(/(\d)[A-FNTX*#]$/, '$1'))
  if (!match) return null
  const [, count, unit, each, end] = match
  const printed = end ? readPrice(end) : null
  if (end && printed === null) return null
  const whole = /^\d+$/.test(count) && (!unit || /^(pz|pcs|st|stk)$/i.test(unit))
  return {
    quantity: whole ? Number(count) || 1 : 1,
    total: printed ?? cents(amount(count) * amount(each)),
    printed: printed !== null,
  }
}

const makeItem = (name, total, quantity = 1) => ({
  name,
  unit_price: cents(total / quantity),
  quantity,
  total_price: total,
})

// Input: an array of lines, each an array of {text, x} words (x is the
// word's horizontal position). Output: { items, total }, where each item's
// total_price is the figure printed for it, and `total` is the receipt's own
// total, null if it wasn't found.
export function readReceiptLines(lines) {
  const items = []
  let total = null
  let title = null // a line with no price: maybe the name of the next one
  // A "2 x 1,50" row still to be placed. It belongs to the next line if that
  // costs as much; otherwise to `title`, the name above it, if there was one.
  let measure = null
  let totalNext = false // "TOTAL" with its figure on the next line
  let afterSubtotal = false

  function settleMeasure() {
    if (measure?.title) items.push(makeItem(measure.title, measure.total, measure.quantity))
    measure = null
  }

  for (const words of lines) {
    const texts = tidyWords(words || [])
    if (!texts.length) continue

    const measured = readMeasure(texts)
    if (measured) {
      if (afterSubtotal) continue
      settleMeasure()
      const last = items.at(-1)
      if (title && measured.printed) items.push(makeItem(title, measured.total, measured.quantity))
      else if (last && last.quantity === 1 && last.total_price === measured.total) {
        items[items.length - 1] = makeItem(last.name, last.total_price, measured.quantity)
      } else measure = { ...measured, title }
      title = null
      continue
    }

    const { name, price, quantity } = readLine(texts)
    const hasLetters = /\p{L}/u.test(name)
    if (measure?.title && price !== measure.total) settleMeasure()

    if (isTotal(name)) {
      settleMeasure()
      title = null
      totalNext = price === null
      if (price === null) continue
      total = price
      break
    }
    if (price === null) {
      title = hasLetters && !isBoilerplate(name) && !isSubtotal(name) ? name : null
      // "2 x 1,50  3,00", then the name.
      if (title && measure?.printed) {
        items.push(makeItem(title, measure.total, measure.quantity))
        title = null
        measure = null
      }
      continue
    }
    if (isSubtotal(name)) {
      afterSubtotal = true
      title = null
      continue
    }
    if (!name && totalNext && price > 0) {
      total = price
      break
    }
    totalNext = false

    const heading = title
    title = null
    if (price === 0 || isBoilerplate(name)) continue

    if (price < 0) {
      // Nothing but a negative price: it's off the item just above. After a
      // subtotal it's off the whole receipt.
      const last = items.at(-1)
      if (!hasLetters && !afterSubtotal && last && last.total_price + price >= 0) {
        items[items.length - 1] = makeItem(last.name, cents(last.total_price + price), last.quantity)
      } else items.push(makeItem(hasLetters ? name : heading || 'Discount', price))
      continue
    }

    // Between the subtotal and the total only discounts and charges count.
    if (afterSubtotal && !isCharge(name)) continue
    const label = name || heading || measure?.title
    if (!label) continue
    const count = quantity === 1 && measure?.total === price ? measure.quantity : quantity
    items.push(makeItem(label, price, count))
    measure = null
  }

  settleMeasure()
  return { items, total }
}
