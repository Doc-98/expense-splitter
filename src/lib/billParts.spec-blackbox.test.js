// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { computeBillParts } from './billParts'

const MEMBERS = [
  { id: 'm-marta', name: 'Marta', active: true, avatarIcon: null },
  { id: 'm-luca', name: 'Luca', active: true, avatarIcon: null },
  { id: 'm-me', name: 'Alice', active: true, avatarIcon: null },
  { id: 'm-sofia', name: 'Sofia', active: true, avatarIcon: null },
  { id: 'm-extra', name: 'Omar', active: true, avatarIcon: null },
]

const shares = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))

const DINNER_ITEMS = [
  { id: 'i-oct', name: 'Octopus', total_price: 18, item_shares: shares('m-me', 'm-marta') },
  { id: 'i-bac', name: 'Bacalhau', total_price: 32, item_shares: shares('m-me', 'm-marta', 'm-luca', 'm-sofia') },
  { id: 'i-win', name: 'Wine', total_price: 15, item_shares: shares('m-marta', 'm-luca', 'm-sofia') },
  { id: 'i-lem', name: 'Lemonade', total_price: 3.5, item_shares: shares('m-me') },
  { id: 'i-des', name: 'Desserts', total_price: 12, item_shares: shares('m-luca', 'm-sofia') },
]

describe('computeBillParts (black-box)', () => {
  it('computes the Dinner €80.50 multi-payer example with You first, then members order, and omits uninvolved people', () => {
    const result = computeBillParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: 50 },
        { member_id: 'm-me', amount: 30.5 },
      ],
      items: DINNER_ITEMS,
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    expect(result.unassigned).toBe(0)
    expect(result.people.map((p) => p.id)).toEqual(['m-me', 'm-marta', 'm-luca', 'm-sofia'])
    expect(result.people[0].isYou).toBe(true)
    expect(result.people.slice(1).every((p) => !p.isYou)).toBe(true)

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-me']).toMatchObject({ share: 20.5, paid: 30.5, net: 10 })
    expect(byId['m-marta']).toMatchObject({ share: 22, paid: 50, net: 28 })
    expect(byId['m-luca']).toMatchObject({ share: 19, paid: 0, net: -19 })
    expect(byId['m-sofia']).toMatchObject({ share: 19, paid: 0, net: -19 })

    expect(byId['m-me'].items).toEqual([
      { id: 'i-oct', name: 'Octopus', amount: 9, people: 2, even: true },
      { id: 'i-bac', name: 'Bacalhau', amount: 8, people: 4, even: true },
      { id: 'i-lem', name: 'Lemonade', amount: 3.5, people: 1, even: true },
    ])
  })

  it('uses bill.paid_by for the whole bill when billPayers is empty', () => {
    const result = computeBillParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [],
      items: DINNER_ITEMS,
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-marta']).toMatchObject({ paid: 80.5, net: 58.5 })
    expect(byId['m-me']).toMatchObject({ paid: 0, net: -20.5 })
    expect(byId['m-luca']).toMatchObject({ paid: 0, net: -19 })
    expect(byId['m-sofia']).toMatchObject({ paid: 0, net: -19 })
  })

  it('tracks unassigned items without charging them to anyone', () => {
    const items = DINNER_ITEMS.map((item) => (item.id === 'i-des' ? { ...item, item_shares: [] } : item))
    const result = computeBillParts({
      bill: { id: 'b-1', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: 50 },
        { member_id: 'm-me', amount: 30.5 },
      ],
      items,
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(result.unassigned).toBe(12)
    expect(byId['m-luca']).toMatchObject({ share: 13, net: -13 })
    expect(byId['m-sofia']).toMatchObject({ share: 13, net: -13 })
  })

  it('handles uneven shares accurately and marks even as false', () => {
    const result = computeBillParts({
      bill: { id: 'b-2', paid_by: 'm-me' },
      billPayers: [],
      items: [
        {
          id: 'i-olives',
          name: 'Olives',
          total_price: 9,
          item_shares: [
            { member_id: 'm-me', shares: 2 },
            { member_id: 'm-luca', shares: 1 },
          ],
        },
      ],
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-me']).toMatchObject({ share: 6, paid: 9, net: 3 })
    expect(byId['m-luca']).toMatchObject({ share: 3, paid: 0, net: -3 })
    expect(byId['m-me'].items).toEqual([{ id: 'i-olives', name: 'Olives', amount: 6, people: 2, even: false }])
    expect(byId['m-luca'].items).toEqual([{ id: 'i-olives', name: 'Olives', amount: 3, people: 2, even: false }])
  })

  it('rounds indivisible splits to cents per person (€10.00 / 3 = €3.33 each)', () => {
    const result = computeBillParts({
      bill: { id: 'b-3', paid_by: 'm-me' },
      billPayers: [],
      items: [{ id: 'i-1', name: 'Taxi', total_price: 10, item_shares: shares('m-me', 'm-marta', 'm-luca') }],
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    for (const person of result.people) {
      expect(person.share).toBe(3.33)
    }
  })

  it('handles refunds (negative items and negative paid totals)', () => {
    const result = computeBillParts({
      bill: { id: 'b-4', paid_by: 'm-marta' },
      billPayers: [],
      items: [
        { id: 'i-r1', name: 'Return 1', total_price: -10, item_shares: shares('m-me', 'm-marta') },
        { id: 'i-r2', name: 'Return 2', total_price: -2, item_shares: shares('m-me', 'm-marta') },
      ],
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-me']).toMatchObject({ share: -6, paid: 0, net: 6 })
    expect(byId['m-marta']).toMatchObject({ share: -6, paid: -12, net: -6 })
  })

  it('accepts numeric strings for item prices, shares and billPayers amounts', () => {
    const result = computeBillParts({
      bill: { id: 'b-5', paid_by: 'm-marta' },
      billPayers: [
        { member_id: 'm-marta', amount: '50.00' },
        { member_id: 'm-me', amount: '30.50' },
      ],
      items: DINNER_ITEMS.map((item) => ({
        ...item,
        total_price: String(item.total_price),
        item_shares: item.item_shares.map((s) => ({ ...s, shares: String(s.shares) })),
      })),
      members: MEMBERS,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-me']).toMatchObject({ share: 20.5, paid: 30.5, net: 10 })
    expect(byId['m-marta']).toMatchObject({ share: 22, paid: 50, net: 28 })
  })

  it('includes departed members, payer with zero share, and even person (net 0)', () => {
    const members = [
      { id: 'm-me', name: 'Alice', active: true, avatarIcon: null },
      { id: 'm-gone', name: 'Former Friend', active: false, avatarIcon: null },
      { id: 'm-even', name: 'Clara', active: true, avatarIcon: null },
    ]
    const result = computeBillParts({
      bill: { id: 'b-6', paid_by: 'm-me' },
      billPayers: [
        { member_id: 'm-me', amount: 10 },
        { member_id: 'm-even', amount: 10 },
      ],
      items: [
        { id: 'i-a', name: 'Coffee', total_price: 10, item_shares: shares('m-gone') },
        { id: 'i-b', name: 'Pastry', total_price: 10, item_shares: shares('m-even') },
      ],
      members,
      myParticipantId: 'm-me',
    })

    const byId = Object.fromEntries(result.people.map((p) => [p.id, p]))
    expect(byId['m-me']).toMatchObject({ share: 0, paid: 10, net: 10, items: [] })
    expect(byId['m-gone']).toMatchObject({ share: 10, paid: 0, net: -10 })
    expect(byId['m-gone'].member.name).toBe('Former Friend')
    expect(byId['m-even']).toMatchObject({ share: 10, paid: 10, net: 0 })
  })
})
