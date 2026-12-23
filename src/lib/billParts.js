import { computeSpendingTotals } from './settlement'
import { round2 } from './money'

// Everyone's part of one bill, for the bill page's "Everyone's part"
// (BillParts.jsx): per person, their share of the items, what they paid,
// and the difference, plus the items that make up their share. Shares and
// payments come from computeSpendingTotals, the same maths as the bill
// row's "You lent/borrowed", so the two can never disagree.
//
// Only people who paid or share something are listed: you first, then in
// the group's own order. `unassigned` is what the items nobody shares come
// to, so shares + unassigned add up to the total (give or take a few cents:
// each share is rounded on its own).
export function computeBillParts({ bill, billPayers = [], items, members, myParticipantId }) {
  const assigned = new Map() // member id -> [{ id, name, amount, people, even }]
  const itemShares = []
  let unassigned = 0

  for (const item of items) {
    const shares = (item.item_shares || []).filter((s) => Number(s.shares) > 0)
    const totalShares = shares.reduce((sum, s) => sum + Number(s.shares), 0)
    if (totalShares <= 0) {
      unassigned += Number(item.total_price) || 0
      continue
    }
    const even = shares.every((s) => Number(s.shares) === Number(shares[0].shares))
    for (const s of shares) {
      itemShares.push({ item_id: item.id, user_id: s.member_id, shares: s.shares })
      if (!assigned.has(s.member_id)) assigned.set(s.member_id, [])
      assigned.get(s.member_id).push({
        id: item.id,
        name: item.name,
        amount: round2((Number(item.total_price) * Number(s.shares)) / totalShares),
        people: shares.length,
        even,
      })
    }
  }

  const totals = computeSpendingTotals({
    // A €0 payer didn't pay (same rule as groupViewSnapshot.js).
    bills: [{ id: bill.id, paid_by: bill.paid_by, payers: billPayers.filter((p) => Number(p.amount) !== 0) }],
    items: items.map((it) => ({ id: it.id, bill_id: bill.id, total_price: it.total_price })),
    itemShares,
  })

  const memberById = new Map(members.map((m) => [m.id, m]))
  const position = new Map(members.map((m, i) => [m.id, i]))
  const order = (id) => (id === myParticipantId ? -1 : (position.get(id) ?? members.length))
  const people = Object.entries(totals)
    .map(([id, { paid, consumed }]) => ({
      id,
      member: memberById.get(id) || null,
      isYou: id === myParticipantId,
      share: consumed,
      paid,
      net: round2(paid - consumed),
      items: assigned.get(id) || [],
    }))
    .sort((a, b) => order(a.id) - order(b.id))

  return { people, unassigned: round2(unassigned) }
}
