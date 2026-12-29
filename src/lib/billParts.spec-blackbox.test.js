import { describe, expect, it } from 'vitest'
import { computeBillParts } from './billParts'

const MEMBERS = [
  { id: 'you', name: 'You', active: true },
  { id: 'marta', name: 'Marta', active: true },
  { id: 'luca', name: 'Luca', active: true },
]
const even = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const item = (id, total_price, item_shares) => ({ id, name: id, total_price, item_shares })

describe('computeBillParts (black-box)', () => {
  it('splits €10.00 three ways paid by you: each part €3.33 and you lent €6.67', () => {
    const result = computeBillParts({
      bill: { id: 'b1', paid_by: 'you' },
      billPayers: [],
      items: [item('dinner', '10.00', even('you', 'marta', 'luca'))],
      members: MEMBERS,
      myParticipantId: 'you',
    })
    expect(result.unassigned).toBe(0)
    expect(result.people.map((p) => [p.id, p.isYou, p.share, p.paid, p.net])).toEqual([
      ['you', true, 3.33, 10, 6.67],
      ['marta', false, 3.33, 0, -3.33],
      ['luca', false, 3.33, 0, -3.33],
    ])
  })

  it('tracks €4.00 shared by nobody alongside €10.00 shared by three (you lent €10.67)', () => {
    const result = computeBillParts({
      bill: { id: 'b2', paid_by: 'you' },
      billPayers: [],
      items: [
        item('shared', '10.00', even('you', 'marta', 'luca')),
        item('mystery', '4.00', []),
      ],
      members: MEMBERS,
      myParticipantId: 'you',
    })
    expect(result.unassigned).toBe(4)
    expect(result.people.map((p) => [p.id, p.share, p.paid, p.net])).toEqual([
      ['you', 3.33, 14, 10.67],
      ['marta', 3.33, 0, -3.33],
      ['luca', 3.33, 0, -3.33],
    ])
  })

  it('handles a refund (-€10.00) paid by two and shared by two', () => {
    const result = computeBillParts({
      bill: { id: 'b3', paid_by: null },
      billPayers: [
        { member_id: 'you', amount: -5 },
        { member_id: 'marta', amount: -5 },
      ],
      items: [item('refund', '-10.00', even('you', 'marta'))],
      members: MEMBERS,
      myParticipantId: 'you',
    })
    expect(result.unassigned).toBe(0)
    expect(result.people.map((p) => [p.id, p.share, p.paid, p.net])).toEqual([
      ['you', -5, -5, 0],
      ['marta', -5, -5, 0],
    ])
  })

  it('keeps a former member who is part of the bill and omits uninvolved active members', () => {
    const membersWithFormer = [
      ...MEMBERS,
      { id: 'former', name: 'Former', active: false },
    ]
    const result = computeBillParts({
      bill: { id: 'b4', paid_by: 'former' },
      billPayers: [],
      items: [item('lunch', '20.00', even('you', 'former'))],
      members: membersWithFormer,
      myParticipantId: 'you',
    })
    expect(result.people.map((p) => p.id)).toEqual(['you', 'former'])
    expect(result.people[1]).toMatchObject({ id: 'former', share: 10, paid: 20, net: 10 })
  })

  it('keeps a payer who no longer shares the bill', () => {
    const result = computeBillParts({
      bill: { id: 'b5', paid_by: 'luca' },
      billPayers: [],
      items: [item('coffee', '6.00', even('you', 'marta'))],
      members: MEMBERS,
      myParticipantId: 'you',
    })
    expect(result.people.map((p) => [p.id, p.share, p.paid, p.net, p.items.length])).toEqual([
      ['you', 3, 0, -3, 1],
      ['marta', 3, 0, -3, 1],
      ['luca', 0, 6, 6, 0],
    ])
  })
})
