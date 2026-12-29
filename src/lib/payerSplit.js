import { parseAmount } from './parseNumber'
import { round2 } from './money'
import { splitEvenly } from './splitEvenly'

// Who paid a bill, as chosen in the "Who paid?" drawer (PayerDrawer.jsx):
// { ids, typed }, where `typed` holds the amounts typed in, as text, by person.
// Whoever has none (or an emptied field) shares what's left equally, so for two
// people one number is enough.

export const onePayer = (id) => ({ ids: [id], typed: {} })

// The rows saved with a bill ({ member_id, amount }) as a choice, all typed:
// they're facts, not something to work out again when the total changes.
export function choiceFromPayers(rows) {
  return {
    ids: rows.map((r) => r.member_id),
    typed: Object.fromEntries(rows.map((r) => [r.member_id, Number(r.amount).toFixed(2)])),
  }
}

const amountOf = (text) => {
  const amount = parseAmount(text)
  return Number.isFinite(amount) ? round2(amount) : 0
}
const isTyped = (typed, id) => Boolean(typed[id]?.trim())

// Whether everything typed is an amount. What isn't counts as nothing, and
// must not be saved as that.
export const payersAreValid = ({ ids, typed }) =>
  ids.length < 2 || ids.every((id) => !isTyped(typed, id) || Number.isFinite(parseAmount(typed[id])))

// What each of them paid, by id.
export function payerAmounts({ ids, typed }, total) {
  if (ids.length === 1) return { [ids[0]]: round2(total) }
  const known = ids.filter((id) => isTyped(typed, id))
  const open = ids.filter((id) => !isTyped(typed, id))
  const left = round2(total - known.reduce((sum, id) => sum + amountOf(typed[id]), 0))
  // Past the total there's nothing left to share. A refund's total is negative.
  const shared = splitEvenly(total < 0 ? Math.min(0, left) : Math.max(0, left), open.length)
  return Object.fromEntries([
    ...known.map((id) => [id, amountOf(typed[id])]),
    ...open.map((id, i) => [id, shared[i]]),
  ])
}

// What's still to share out: negative once they come to more than the total.
export function payerGap(choice, total) {
  if (!total || choice.ids.length < 2) return 0
  const paid = Object.values(payerAmounts(choice, total)).reduce((sum, amount) => sum + amount, 0)
  const gap = round2(total - paid)
  return total < 0 && gap !== 0 ? -gap : gap
}

export function payerHint(choice, total, format) {
  if (choice.ids.length < 2) return 'Tap everyone who paid.'
  if (!total) return 'Split equally between them, once the bill has a total.'
  if (!payersAreValid(choice)) return "That amount isn't a number."
  const gap = payerGap(choice, total)
  if (gap === 0) return `Adds up to ${format(total)}.`
  return gap > 0 ? `${format(gap)} still to share out.` : `${format(-gap)} too much.`
}

// "You", "You and Marta", "3 people".
export function payerNames(ids, nameOf) {
  return ids.length > 2 ? `${ids.length} people` : ids.map(nameOf).join(' and ')
}

// As it's saved: one person in `paidBy`, or several with their amounts.
// Somebody who paid nothing didn't pay.
export function payersToSave(choice, total) {
  const rows = Object.entries(payerAmounts(choice, total))
    .filter(([, amount]) => amount !== 0)
    .map(([member_id, amount]) => ({ member_id, amount }))
  if (choice.ids.length < 2 || rows.length < 2) return { paidBy: rows[0]?.member_id ?? choice.ids[0], payers: [] }
  return { paidBy: null, payers: rows }
}
