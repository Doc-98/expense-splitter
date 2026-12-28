import { describe, expect, it } from 'vitest'
import { describePayment, describeSides } from './payments'

const MEMBERS = [
  { id: 'm-me', name: 'Alex' },
  { id: 'm-marta', name: 'Marta' },
  { id: 'm-bob', name: 'Bob' },
  { id: 'm-alice', name: 'Alice' },
]

describe('payments (black-box)', () => {
  describe('describeSides', () => {
    it('describes someone paying you as "<Name> paid you"', () => {
      expect(
        describeSides({
          from: 'm-marta',
          to: 'm-me',
          members: MEMBERS,
          myParticipantId: 'm-me',
        })
      ).toBe('Marta paid you')
    })

    it('describes you paying someone as "You paid <Name>"', () => {
      expect(
        describeSides({
          from: 'm-me',
          to: 'm-bob',
          members: MEMBERS,
          myParticipantId: 'm-me',
        })
      ).toBe('You paid Bob')
    })

    it('describes one other member paying another as "<From> paid <To>"', () => {
      expect(
        describeSides({
          from: 'm-alice',
          to: 'm-bob',
          members: MEMBERS,
          myParticipantId: 'm-me',
        })
      ).toBe('Alice paid Bob')
    })

    it('handles missing myParticipantId or unknown member IDs gracefully', () => {
      expect(
        describeSides({
          from: 'm-alice',
          to: 'm-bob',
          members: MEMBERS,
          myParticipantId: null,
        })
      ).toBe('Alice paid Bob')

      const unknownResult = describeSides({
        from: 'missing-1',
        to: 'missing-2',
        members: [],
        myParticipantId: 'm-me',
      })
      expect(typeof unknownResult).toBe('string')
      expect(unknownResult).toMatch(/paid/i)
    })
  })

  describe('describePayment', () => {
    const format = (amount) => `€${Number(amount).toFixed(2)}`

    it('formats the full payment description with who paid whom and the amount', () => {
      expect(
        describePayment({
          from: 'm-marta',
          to: 'm-me',
          members: MEMBERS,
          myParticipantId: 'm-me',
          amount: 18.2,
          format,
        })
      ).toBe('Marta paid you €18.20')
    })

    it('formats "You paid Bob" and "Alice paid Bob" with the formatter', () => {
      expect(
        describePayment({
          from: 'm-me',
          to: 'm-bob',
          members: MEMBERS,
          myParticipantId: 'm-me',
          amount: 5,
          format,
        })
      ).toBe('You paid Bob €5.00')

      expect(
        describePayment({
          from: 'm-alice',
          to: 'm-bob',
          members: MEMBERS,
          myParticipantId: 'm-me',
          amount: 42.5,
          format,
        })
      ).toBe('Alice paid Bob €42.50')
    })
  })
})
