import { describe, expect, it } from 'vitest'
import { computeBillParts } from './billParts'

const MEMBERS = ['marta', 'you', 'luca', 'sofia'].map((id) => ({ id, name: id, active: true }))
const even = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const item = (id, total_price, item_shares) => ({ id, name: id, total_price, item_shares })

// The dinner from the approved mockup.
const DINNER = [
  item('octopus', '18.00', even('you', 'marta')),
  item('bacalhau', '32.00', even('you', 'marta', 'luca', 'sofia')),
  item('wine', '15.00', even('marta', 'luca', 'sofia')),
  item('lemonade', '3.50', even('you')),
  item('desserts', '12.00', even('luca', 'sofia')),
]
const parts = (over = {}) =>
  computeBillParts({
    bill: { id: 'b', paid_by: 'marta' },
    items: DINNER,
    members: MEMBERS,
    myParticipantId: 'you',
    ...over,
  })
const summary = ({ people }) => people.map((p) => [p.id, p.share, p.paid, p.net])

describe('computeBillParts', () => {
  it("gives each person's share, payment and difference, you first and the rest in group order", () => {
    const billPayers = [
      { member_id: 'marta', amount: '50.00' },
      { member_id: 'you', amount: '30.50' },
    ]
    expect(summary(parts({ billPayers }))).toEqual([
      ['you', 20.5, 30.5, 10],
      ['marta', 22, 50, 28],
      ['luca', 19, 0, -19],
      ['sofia', 19, 0, -19],
    ])
  })

  it('credits the whole bill to a single payer', () => {
    expect(summary(parts())[1]).toEqual(['marta', 22, 80.5, 58.5])
  })

  it("lists the items behind a share, with that person's part of each", () => {
    expect(parts().people[0].items).toEqual([
      { id: 'octopus', name: 'octopus', amount: 9, people: 2, even: true },
      { id: 'bacalhau', name: 'bacalhau', amount: 8, people: 4, even: true },
      { id: 'lemonade', name: 'lemonade', amount: 3.5, people: 1, even: true },
    ])
  })

  it('leaves out whoever neither paid nor shares anything, and keeps a payer with no share', () => {
    const { people } = parts({ items: [item('a', 10, even('you')), item('b', 6, even('you'))] })
    expect(people.map((p) => [p.id, p.share, p.net, p.items.length])).toEqual([
      ['you', 16, -16, 2],
      ['marta', 0, 16, 0],
    ])
  })

  it('keeps somebody who has left since on a bill they are part of', () => {
    const members = [...MEMBERS, { id: 'gone', name: 'gone', active: false }]
    expect(summary(parts({ members, bill: { id: 'b', paid_by: 'gone' }, items: [item('a', 20, even('you', 'gone'))] }))).toEqual([
      ['you', 10, 0, -10],
      ['gone', 10, 20, 10],
    ])
  })

  it('counts items nobody shares as unassigned, so everything still adds up', () => {
    const items = [...DINNER.slice(0, 4), item('desserts', 12, [])]
    const { people, unassigned } = parts({ items })
    expect(unassigned).toBe(12)
    expect(people.reduce((sum, p) => sum + p.share, 0) + unassigned).toBe(80.5)
  })

  it('divides by weight when shares are uneven, and says so', () => {
    const items = [
      item('a', 9, [
        { member_id: 'you', shares: '2' },
        { member_id: 'luca', shares: '1' },
      ]),
      item('b', 3, even('luca')),
    ]
    const { people } = parts({ items })
    expect(people.find((p) => p.id === 'you')).toMatchObject({ share: 6, items: [{ amount: 6, even: false }] })
    expect(people.find((p) => p.id === 'luca').share).toBe(6)
  })

  it('counts nothing that is set aside on an amount', () => {
    const amount = { ...item('amount', 30, even('you', 'luca')), set_aside: [{ total_price: 99, shares: even('sofia') }] }
    expect(parts({ items: [amount] })).toEqual(parts({ items: [item('amount', 30, even('you', 'luca'))] }))
  })

  it("rounds each share on its own when the amount doesn't divide", () => {
    const { people } = parts({ items: [item('taxi', 10, even('you', 'marta', 'luca'))] })
    expect(people.map((p) => p.share)).toEqual([3.33, 3.33, 3.33])
    const refund = parts({ items: [item('taxi', -10, even('you', 'marta', 'luca'))] })
    expect(refund.people.map((p) => p.share)).toEqual([-3.33, -3.33, -3.33])
  })

  it('leaves out someone ticked as a payer with €0', () => {
    const billPayers = [
      { member_id: 'marta', amount: '10.00' },
      { member_id: 'luca', amount: '0.00' },
    ]
    const { people } = parts({ billPayers, items: [item('a', 10, even('you', 'marta'))] })
    expect(people.map((p) => p.id)).toEqual(['you', 'marta'])
  })

  it('handles a refund, where the one who took the money in owes it back', () => {
    const items = [item('a', -10, even('you', 'marta')), item('b', -2, even('you', 'marta'))]
    expect(summary(parts({ items }))).toEqual([
      ['you', -6, 0, 6],
      ['marta', -6, -12, -6],
    ])
  })
})
