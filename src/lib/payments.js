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
