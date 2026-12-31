import { foldText } from './billFilters'
import { roundCents } from './money'

// Money handed from one person to another that was written down as a bill:
// "Debt", one paid, the other owes all of it. As a bill it counts as spending;
// as a payment it doesn't, and everybody owes the same either way. The page
// that finds them (MoneyBills.jsx), the import (splitwisePlan.js) and the bill
// page (BillView.jsx) all go by what's here. Its shape alone isn't enough, as
// a gift or a lift home looks the same: the name says which are likely, and a
// person has the last word.

// What Splitwise calls settling a whole group, in the languages it's known in.
const SETTLED_UP = /^(settle all balances|pareggia tutti i bilanci)$/

// A transfer is money when it's all there is to the name: not "Airport transfer".
const TRANSFER = /^((bank|wire) )?transfers?$|^transferencia( bancaria)?$/

// Words for debts, loans and paying back, without accents, in English,
// Italian, Spanish, French, German and Portuguese. The first are beginnings
// ("reimburs-ement"), the second whole words ("cash", not "cashews").
const BEGINNINGS =
  /(^|[^\p{L}])(debt|loan|repa[iy]|reimburs|refund|settl(e|ed|ement|ing)(?![\p{L}])|debit[oi]|prestit|pareggi|rimbors|bonific|restitu|deuda|prestamo|reembols|dinero|emprunt|rembours|virement|schuld|darlehen|ruckzahl|uberweis|divida|emprest|dinheiro)/u
const WORDS =
  /(^|[^\p{L}])(owed?|owes|lent|iou|cash|money|payback|(paid|pay|pays|paying|gave|give) (\p{L}+ )?back|sold(i|ini|oni)|contanti|devo|deve|saldo|dette|dettes|argent|geld|bargeld|bizum|pix)(?![\p{L}])/u

export const isSettleUp = (title) => SETTLED_UP.test(foldText(title).trim())

// 'sure', 'maybe', or null for a name that says nothing about money.
export function soundsLikeMoney(title) {
  const text = foldText(title).trim()
  if (SETTLED_UP.test(text)) return 'sure'
  return TRANSFER.test(text) || BEGINNINGS.test(text) || WORDS.test(text) ? 'maybe' : null
}

// { from, to, amount } when one person paid a bill and one other owes all of
// it, or null. One payer is always `paid_by`: `bill_payers` is for several
// (payersToSave() in payerSplit.js). The bill with its `bill_payers`, `items` and their
// `item_shares`, as get_group_bills() gives it. turn_into_payments() in
// schema.sql goes by the same rule.
export function handedOver({ paid_by: from, bill_payers: payers, items }) {
  if (!from || payers?.length > 0 || !items?.length) return null
  const to = items[0].item_shares[0]?.member_id
  if (!to || to === from) return null
  if (!items.every((item) => item.item_shares.length === 1 && item.item_shares[0].member_id === to)) return null
  const cents = items.reduce((sum, item) => sum + roundCents(item.total_price), 0)
  return cents > 0 ? { from, to, amount: cents / 100 } : null
}

// Whatever has the same `title` together, [{ title, sure, list }]: the sure
// ones first, then the name that comes back most. Each `list` stays in the
// order it came in.
export function byName(things) {
  const groups = new Map()
  for (const thing of things) {
    const name = foldText(thing.title).trim().replace(/\s+/g, ' ')
    if (!groups.has(name)) groups.set(name, { title: thing.title.trim(), sure: isSettleUp(name), list: [] })
    groups.get(name).list.push(thing)
  }
  return [...groups.values()].sort((a, b) => b.sure - a.sure || b.list.length - a.list.length || a.title.localeCompare(b.title))
}

// The bills to ask about, oldest first: [{ id, title, at, from, to, amount }].
// Not what somebody already said is a real bill.
export function moneyBills(bills) {
  const asked = []
  for (const bill of bills) {
    const handed = !bill.real_bill && soundsLikeMoney(bill.title) && handedOver(bill)
    if (handed) asked.push({ id: bill.id, title: bill.title, at: bill.created_at, ...handed })
  }
  return asked.sort((a, b) => new Date(a.at) - new Date(b.at))
}
