import { describe, expect, it } from 'vitest'
import { computeSpendingTotals, computeDailyTotalsForUser } from './settlement'
import { computeMyCategorySpend } from './categoryStats'

const M_A = 'member-alice'
const M_B = 'member-bob'
const M_C = 'member-carol'
const CAT_GROCERIES = { id: 'cat-groceries', name: 'Groceries', color: 'teal' }

function makeSplitCase(price, memberIds, createdAt = '2026-02-01T12:00:00Z', categoryId = CAT_GROCERIES.id) {
  const billId = `bill-${createdAt}-${price}`
  const itemId = `item-${createdAt}-${price}`
  return {
    bills: [
      {
        id: billId,
        created_at: createdAt,
        paid_by: memberIds[0],
        category_id: categoryId,
        bill_payers: [],
      },
    ],
    items: [
      {
        id: itemId,
        bill_id: billId,
        total_price: price,
        category_id: categoryId,
      },
    ],
    itemShares: memberIds.map((user_id) => ({
      item_id: itemId,
      user_id,
      shares: 1,
    })),
  }
}

describe('Half-away-from-zero rounding (Behaviour changes #2 & #7)', () => {
  describe('computeSpendingTotals', () => {
    it('rounds €2.01 split 1:1 to €1.01 (half away from zero, not €1.00)', () => {
      const { bills, items, itemShares } = makeSplitCase(2.01, [M_A, M_B])
      const totals = computeSpendingTotals({ bills, items, itemShares })
      expect(totals[M_A].consumed).toBe(1.01)
      expect(totals[M_B].consumed).toBe(1.01)
    })

    it('rounds -€0.01 split 1:1 to -€0.01 (half away from zero, not €0.00)', () => {
      const { bills, items, itemShares } = makeSplitCase(-0.01, [M_A, M_B])
      const totals = computeSpendingTotals({ bills, items, itemShares })
      expect(totals[M_A].consumed).toBe(-0.01)
      expect(totals[M_B].consumed).toBe(-0.01)
    })

    it('rounds €0.01 split 1:1 to €0.01', () => {
      const { bills, items, itemShares } = makeSplitCase(0.01, [M_A, M_B])
      const totals = computeSpendingTotals({ bills, items, itemShares })
      expect(totals[M_A].consumed).toBe(0.01)
      expect(totals[M_B].consumed).toBe(0.01)
    })

    it('rounds €10.00 split 3 ways to €3.33', () => {
      const { bills, items, itemShares } = makeSplitCase(10, [M_A, M_B, M_C])
      const totals = computeSpendingTotals({ bills, items, itemShares })
      expect(totals[M_A].consumed).toBe(3.33)
      expect(totals[M_B].consumed).toBe(3.33)
      expect(totals[M_C].consumed).toBe(3.33)
    })
  })

  describe('computeDailyTotalsForUser', () => {
    it('rounds €2.01 split 1:1 to €1.01', () => {
      const { bills, items, itemShares } = makeSplitCase(2.01, [M_A, M_B])
      const daily = computeDailyTotalsForUser(M_A, {
        bills,
        items,
        itemShares,
        categories: [CAT_GROCERIES],
      })
      expect(daily['2026-02-01'].consumed).toBe(1.01)
    })

    it('rounds -€0.01 split 1:1 to -€0.01', () => {
      const { bills, items, itemShares } = makeSplitCase(-0.01, [M_A, M_B])
      const daily = computeDailyTotalsForUser(M_A, {
        bills,
        items,
        itemShares,
        categories: [CAT_GROCERIES],
      })
      expect(daily['2026-02-01'].consumed).toBe(-0.01)
    })

    it('rounds €0.01 split 1:1 to €0.01', () => {
      const { bills, items, itemShares } = makeSplitCase(0.01, [M_A, M_B])
      const daily = computeDailyTotalsForUser(M_A, {
        bills,
        items,
        itemShares,
        categories: [CAT_GROCERIES],
      })
      expect(daily['2026-02-01'].consumed).toBe(0.01)
    })

    it('rounds €10.00 split 3 ways to €3.33', () => {
      const { bills, items, itemShares } = makeSplitCase(10, [M_A, M_B, M_C])
      const daily = computeDailyTotalsForUser(M_A, {
        bills,
        items,
        itemShares,
        categories: [CAT_GROCERIES],
      })
      expect(daily['2026-02-01'].consumed).toBe(3.33)
    })

    it('sums unrounded portions within the same day (€6.67) vs per-day rounding across two days (€3.33 + €3.33 = €6.66)', () => {
      const sameDayBills = [
        { id: 'b1', created_at: '2026-02-01T10:00:00Z', paid_by: M_A, category_id: null, bill_payers: [] },
        { id: 'b2', created_at: '2026-02-01T14:00:00Z', paid_by: M_A, category_id: null, bill_payers: [] },
      ]
      const sameDayItems = [
        { id: 'i1', bill_id: 'b1', total_price: 10, category_id: null },
        { id: 'i2', bill_id: 'b2', total_price: 10, category_id: null },
      ]
      const sameDayShares = [
        { item_id: 'i1', user_id: M_A, shares: 1 },
        { item_id: 'i1', user_id: M_B, shares: 1 },
        { item_id: 'i1', user_id: M_C, shares: 1 },
        { item_id: 'i2', user_id: M_A, shares: 1 },
        { item_id: 'i2', user_id: M_B, shares: 1 },
        { item_id: 'i2', user_id: M_C, shares: 1 },
      ]
      const sameDayDaily = computeDailyTotalsForUser(M_A, {
        bills: sameDayBills,
        items: sameDayItems,
        itemShares: sameDayShares,
      })
      expect(sameDayDaily['2026-02-01'].consumed).toBe(6.67)

      const twoDayBills = [
        { id: 'b1', created_at: '2026-02-01T12:00:00Z', paid_by: M_A, category_id: null, bill_payers: [] },
        { id: 'b2', created_at: '2026-02-02T12:00:00Z', paid_by: M_A, category_id: null, bill_payers: [] },
      ]
      const twoDayDaily = computeDailyTotalsForUser(M_A, {
        bills: twoDayBills,
        items: sameDayItems,
        itemShares: sameDayShares,
      })
      expect(twoDayDaily['2026-02-01'].consumed).toBe(3.33)
      expect(twoDayDaily['2026-02-02'].consumed).toBe(3.33)
      expect(Math.round((twoDayDaily['2026-02-01'].consumed + twoDayDaily['2026-02-02'].consumed) * 100) / 100).toBe(6.66)
    })
  })

  describe('computeMyCategorySpend', () => {
    const categoryNameById = new Map([[CAT_GROCERIES.id, CAT_GROCERIES.name]])

    it('rounds €2.01 split 1:1 to €1.01', () => {
      const { bills, items, itemShares } = makeSplitCase(2.01, [M_A, M_B])
      const spend = computeMyCategorySpend({
        bills,
        items,
        itemShares,
        myParticipantIds: new Set([M_A]),
        categoryNameById,
      })
      expect(spend.groceries.amount).toBe(1.01)
    })

    it('rounds -€0.01 split 1:1 to -€0.01', () => {
      const { bills, items, itemShares } = makeSplitCase(-0.01, [M_A, M_B])
      const spend = computeMyCategorySpend({
        bills,
        items,
        itemShares,
        myParticipantIds: new Set([M_A]),
        categoryNameById,
      })
      expect(spend.groceries.amount).toBe(-0.01)
    })

    it('rounds €0.01 split 1:1 to €0.01', () => {
      const { bills, items, itemShares } = makeSplitCase(0.01, [M_A, M_B])
      const spend = computeMyCategorySpend({
        bills,
        items,
        itemShares,
        myParticipantIds: new Set([M_A]),
        categoryNameById,
      })
      expect(spend.groceries.amount).toBe(0.01)
    })

    it('rounds €10.00 split 3 ways to €3.33 and two on same day to €6.67', () => {
      const { bills, items, itemShares } = makeSplitCase(10, [M_A, M_B, M_C])
      const single = computeMyCategorySpend({
        bills,
        items,
        itemShares,
        myParticipantIds: new Set([M_A]),
        categoryNameById,
      })
      expect(single.groceries.amount).toBe(3.33)

      const twoBills = [
        { id: 'b1', created_at: '2026-02-01T10:00:00Z', paid_by: M_A, category_id: CAT_GROCERIES.id },
        { id: 'b2', created_at: '2026-02-01T14:00:00Z', paid_by: M_A, category_id: CAT_GROCERIES.id },
      ]
      const twoItems = [
        { id: 'i1', bill_id: 'b1', total_price: 10, category_id: CAT_GROCERIES.id },
        { id: 'i2', bill_id: 'b2', total_price: 10, category_id: CAT_GROCERIES.id },
      ]
      const twoShares = [
        { item_id: 'i1', user_id: M_A, shares: 1 },
        { item_id: 'i1', user_id: M_B, shares: 1 },
        { item_id: 'i1', user_id: M_C, shares: 1 },
        { item_id: 'i2', user_id: M_A, shares: 1 },
        { item_id: 'i2', user_id: M_B, shares: 1 },
        { item_id: 'i2', user_id: M_C, shares: 1 },
      ]
      const double = computeMyCategorySpend({
        bills: twoBills,
        items: twoItems,
        itemShares: twoShares,
        myParticipantIds: new Set([M_A]),
        categoryNameById,
      })
      expect(double.groceries.amount).toBe(6.67)
    })
  })
})
