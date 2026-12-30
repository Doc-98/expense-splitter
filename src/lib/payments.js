import { roundCents } from './money'

// Small, pure helpers for the two places a payment gets recorded: Settle
// up's "Mark paid" and the Record a payment form.

// "Marta paid you €12.50." — said back once a payment is saved. "You" for
// whichever side is the person looking.
export function describePayment({ amount, format, ...sides }) {
  return `${describeSides(sides)} ${format(amount)}.`
}

// "You paid Bob"
export function describeSides({ from, to, members, myParticipantId }) {
  const nameOf = (id) => members.find((m) => m.id === id)?.name || 'Someone'
  const payer = from === myParticipantId ? 'You' : nameOf(from)
  const receiver = to === myParticipantId ? 'you' : nameOf(to)
  return `${payer} paid ${receiver}`
}

// Who the Record a payment form starts on, from the group's settled-up
// debts ({ from, to, amount }): you paying the person you owe, or, when
// you're only owed, that person paying you. With more than one candidate
// that side is left for you to pick. Blank until the debts are known, and
// for anyone who has left (they aren't offered by default).
export function defaultPaymentSides({ settlement, members, myParticipantId }) {
  const active = new Set(members.filter((m) => m.active).map((m) => m.id))
  if (!settlement || !active.has(myParticipantId)) return { from: '', to: '' }
  const only = (ids) => (ids.length === 1 && active.has(ids[0]) ? ids[0] : '')
  const iOwe = settlement.filter((t) => t.from === myParticipantId).map((t) => t.to)
  const owesMe = settlement.filter((t) => t.to === myParticipantId).map((t) => t.from)
  if (iOwe.length === 0 && owesMe.length > 0) return { from: only(owesMe), to: myParticipantId }
  return { from: myParticipantId, to: only(iOwe) }
}

// What `from` owes `to` right now, or null if nothing.
export function debtBetween(settlement, from, to) {
  return settlement?.find((t) => t.from === from && t.to === to)?.amount ?? null
}

// Up to three real debts that would fill the side still empty, biggest first:
// who might be paying you back, or whom you might be paying.
export function paymentCandidates({ settlement, people, from, to }) {
  if (!settlement || Boolean(from) === Boolean(to)) return []
  const here = new Set(people.map((m) => m.id))
  return settlement
    .filter((t) => (from ? t.from === from : t.to === to) && here.has(t.from) && here.has(t.to))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
}

// Everyone's net balance, { [memberId]: number }, from the settled-up debts:
// whoever isn't in one is even. Null until the debts are known.
export function balancesFromDebts(settlement) {
  if (!settlement) return null
  const cents = {}
  for (const { from, to, amount } of settlement) {
    cents[from] = (cents[from] ?? 0) - roundCents(amount)
    cents[to] = (cents[to] ?? 0) + roundCents(amount)
  }
  return Object.fromEntries(Object.entries(cents).map(([id, c]) => [id, c / 100]))
}

export function balanceAfter(balance, amount) {
  return (roundCents(balance) + roundCents(amount)) / 100
}

// "Luca owes", "You are owed", or, `later`, "Luca will owe".
export function standing(balance, { name, isMe, later = false }) {
  const who = isMe ? 'You' : name
  if (balance < 0) return `${who} ${later ? 'will owe' : isMe ? 'owe' : 'owes'}`
  const be = later ? 'will be' : isMe ? 'are' : 'is'
  return `${who} ${be} ${balance > 0 ? 'owed' : 'even'}`
}

// The line under the amount: where the person paying stands, now or after
// this payment. In total, never towards the person being paid: who owes whom
// is worked out again after every payment (simplifyDebts), so what's left may
// be owed to somebody else.
// Null until the balances are known. `even` is for a payment that settles it.
export function paymentNote({ balance, amount, name, isMe, format }) {
  if (balance === null) return null
  if (!(amount > 0)) {
    const says = standing(balance, { name, isMe })
    if (balance === 0) return { text: says, even: false }
    return { text: `${says} ${format(Math.abs(balance))}${balance < 0 ? ' in total' : ''}`, even: false }
  }
  const left = balanceAfter(balance, amount)
  if (left === 0) return { text: `After this ${isMe ? "you're" : `${name} is`} even`, even: true }
  const will = isMe ? "you'll" : `${name} will`
  return { text: `After this ${will} ${left < 0 ? 'still owe' : 'be owed'} ${format(Math.abs(left))}`, even: false }
}
