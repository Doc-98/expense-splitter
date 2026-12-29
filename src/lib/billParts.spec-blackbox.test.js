import { describe, expect, it } from 'vitest'
import { computeBillParts } from './billParts'

const MEMBERS = ['marta', 'you', 'luca', 'sofia'].map((id) => ({ id, name: id, active: true }))
const even = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const item = (id, total_price, item_shares, extra = {}) => ({
  id,
  name: id,
  total_price,
  item_shares,
  ...extra,
})

const byId = (parts) => Object.fromEntries(parts.people.map((p) => [p.id, p]))

describe('computeBillParts (black-box refunds and set_aside)', () => {
  it('computes a -€10.00 refund paid by two and shared by the same two as -€5.00 each and 0 net', () => {
    const parts = computeBillParts({
      bill: { id: 'b', paid_by: null },
      billPayers: [
        { member_id: 'you', amount: -5 },
        { member_id: 'marta', amount: -5 },
      ],
      items: [item('refund', -10, even('you', 'marta'))],
      members: MEMBERS,
      myParticipantId: 'you',
    })

    const map = byId(parts)
    expect(parts.unassigned).toBe(0)
    expect(map.you).toMatchObject({ id: 'you', isYou: true, share: -5, paid: -5, net: 0 })
    expect(map.marta).toMatchObject({ id: 'marta', isYou: false, share: -5, paid: -5, net: 0 })
    expect(parts.people.reduce((sum, p) => sum + p.net, 0)).toBeCloseTo(0, 6)
  })

  it('splits a -€10.00 refund shared by three and paid by one so shares, paid, and net balance cleanly', () => {
    const parts = computeBillParts({
      bill: { id: 'b', paid_by: 'you' },
      billPayers: [],
      items: [item('refund', -10, even('you', 'marta', 'luca'))],
      members: MEMBERS,
      myParticipantId: 'you',
    })

    const map = byId(parts)
    expect(parts.unassigned).toBe(0)
    expect(map.you.paid).toBe(-10)
    expect(map.marta.paid).toBe(0)
    expect(map.luca.paid).toBe(0)

    const totalShare = parts.people.reduce((sum, p) => sum + p.share, 0)
    const totalNet = parts.people.reduce((sum, p) => sum + p.net, 0)
    expect(totalShare).toBeCloseTo(-10, 2)
    expect(totalNet).toBeCloseTo(0, 6)
    expect(map.you.net).toBeCloseTo(map.you.paid - map.you.share, 6)
    expect(map.marta.net).toBeCloseTo(-map.marta.share, 6)
    expect(map.luca.net).toBeCloseTo(-map.luca.share, 6)
  })

  it('ignores everything inside items.set_aside so nothing leaks into shares, paid, net, items, or unassigned', () => {
    const parts = computeBillParts({
      bill: { id: 'b', paid_by: 'marta' },
      billPayers: [],
      items: [
        item('active', 48, even('marta', 'you', 'luca'), {
          set_aside: [
            item('hidden-1', 20, even('sofia', 'you')),
            item('hidden-2', 28, []),
          ],
        }),
      ],
      members: MEMBERS,
      myParticipantId: 'you',
    })

    const map = byId(parts)
    expect(parts.unassigned).toBe(0)
    expect(map.sofia).toBeUndefined()
    expect(map.marta.share).toBeCloseTo(16, 2)
    expect(map.you.share).toBeCloseTo(16, 2)
    expect(map.luca.share).toBeCloseTo(16, 2)
    expect(map.marta.paid).toBe(48)
    expect(map.marta.net).toBeCloseTo(32, 2)
    expect(map.you.net).toBeCloseTo(-16, 2)
    expect(map.luca.net).toBeCloseTo(-16, 2)
    expect(map.you.items).toHaveLength(1)
    expect(map.you.items[0].id).toBe('active')
  })

  it('handles the brief edge case: €10.00 shared by three + €4.00 unassigned paid by you', () => {
    const parts = computeBillParts({
      bill: { id: 'b', paid_by: 'you' },
      billPayers: [],
      items: [
        item('shared', 10, even('you', 'marta', 'luca')),
        item('extra', 4, []),
      ],
      members: MEMBERS,
      myParticipantId: 'you',
    })

    const map = byId(parts)
    expect(parts.unassigned).toBe(4)
    expect(map.you.share).toBeCloseTo(3.33, 2)
    expect(map.marta.share).toBeCloseTo(3.33, 2)
    expect(map.luca.share).toBeCloseTo(3.33, 2)
    expect(map.you.paid).toBe(14)
    expect(map.you.net).toBeCloseTo(10.67, 2)
  })

  it('keeps a payer who no longer shares the bill and an inactive member who is part of it', () => {
    const members = [
      { id: 'marta', name: 'marta', active: false },
      { id: 'you', name: 'you', active: true },
      { id: 'sofia', name: 'sofia', active: true },
    ]
    const parts = computeBillParts({
      bill: { id: 'b', paid_by: 'sofia' },
      billPayers: [],
      items: [item('shared', 10, even('you', 'marta'))],
      members,
      myParticipantId: 'you',
    })

    const map = byId(parts)
    expect(map.sofia).toMatchObject({ id: 'sofia', share: 0, paid: 10, net: 10 })
    expect(map.marta).toMatchObject({ id: 'marta', share: 5, paid: 0, net: -5 })
    expect(map.you).toMatchObject({ id: 'you', isYou: true, share: 5, paid: 0, net: -5 })
  })
})
