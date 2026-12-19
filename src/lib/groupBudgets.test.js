import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

import { groupBudgetRows, groupBudgetTrackRecord } from './groupBudgets'

const CATEGORIES = [
  { id: 'c-food', name: 'Groceries', color: '#4B5E99' },
  { id: 'c-eat', name: 'Eating out', color: '#C86D2D' },
]

describe('groupBudgetRows', () => {
  it('computes monthly and weekly group budget rows against total group spending, sorted by name', () => {
    const budgets = [
      { id: 'b1', group_id: 'g1', category_id: 'c-food', amount: '400.00' },
      { id: 'b2', group_id: 'g1', category_id: 'c-eat', amount: '120.00' },
      // Deleted/missing category is skipped cleanly
      { id: 'b3', group_id: 'g1', category_id: 'c-deleted', amount: '50.00' },
    ]
    const spend = { 'c-food': 450, 'c-eat': 80 }

    const monthly = groupBudgetRows(budgets, CATEGORIES, spend, 'month')
    expect(monthly.map((r) => r.name)).toEqual(['Eating out', 'Groceries'])
    expect(monthly[0]).toMatchObject({ key: 'c-eat', spent: 80, amount: 120, over: false })
    expect(monthly[1]).toMatchObject({ key: 'c-food', spent: 450, amount: 400, over: true })

    const weekly = groupBudgetRows(budgets, CATEGORIES, { 'c-food': 110, 'c-eat': 20 }, 'week')
    expect(weekly[0]).toMatchObject({ key: 'c-eat', spent: 20, amount: 30, over: false })
    expect(weekly[1]).toMatchObject({ key: 'c-food', spent: 110, amount: 100, over: true })
  })
})

describe('groupBudgetTrackRecord', () => {
  it('counts how many of the past periods exceeded the group budget', () => {
    const budgets = [{ id: 'b1', group_id: 'g1', category_id: 'c-food', amount: '200.00' }]
    let calls = 0
    const spendForRange = () => {
      calls++
      // Over in 2 of the 6 past months
      return { 'c-food': calls <= 2 ? 250 : 150 }
    }

    const record = groupBudgetTrackRecord(budgets, CATEGORIES, spendForRange, 'month', 6)
    expect(record).toHaveLength(1)
    expect(record[0]).toMatchObject({ key: 'c-food', name: 'Groceries', overCount: 2, periods: 6 })
  })
})
