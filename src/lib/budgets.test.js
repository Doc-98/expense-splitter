// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { budgetRows, budgetTrackRecord, describeTrackRecord } from './budgets'
import { makeSpendForRangeFromPayload } from './statsPayload'

// get_account_stats' own-share days (cents), one per entry: [day, cents, key].
function payload(entries) {
  return {
    groups: [{ id: 'g' }],
    categories: [
      { key: 'groceries', name: 'Groceries', color: null },
      { key: 'going out', name: 'Going out', color: null },
    ],
    days: entries.map(([day, cents, key]) => ({ day, group_id: 'g', paid: cents, consumed: cents, categories: { [key]: cents } })),
    departed: [],
  }
}

const thresholds = [
  { category_name: 'Groceries', amount: 200 },
  { category_name: ' going out ', amount: 80 },
]

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 9, 15, 12)) // Thursday 15 October 2026
})
afterEach(() => vi.useRealTimers())

describe('budgetRows', () => {
  it('compares spend with each cap, in the period chosen, sorted by name', () => {
    const rows = budgetRows(thresholds, { groceries: { amount: 210 }, 'going out': { amount: 15 } }, 'month')
    expect(rows).toEqual([
      { key: 'going out', name: ' going out ', spent: 15, amount: 80, over: false },
      { key: 'groceries', name: 'Groceries', spent: 210, amount: 200, over: true },
    ])
  })

  it('shows a weekly cap as a quarter of the stored monthly one', () => {
    const [groceries] = budgetRows([thresholds[0]], { groceries: { amount: 50 } }, 'week')
    expect(groceries).toMatchObject({ amount: 50, over: false })
  })

  it('counts a category with no spending as zero', () => {
    expect(budgetRows([thresholds[0]], {}, 'month')[0]).toMatchObject({ spent: 0, over: false })
  })
})

describe('budgetTrackRecord', () => {
  const spendForRange = makeSpendForRangeFromPayload(
    payload([
      ['2026-10-03', 99900, 'groceries'], // this month: not part of the record
      ['2026-09-12', 25000, 'groceries'], // over
      ['2026-08-20', 15000, 'groceries'], // within
      ['2026-07-04', 12000, 'groceries'],
      ['2026-07-25', 12000, 'groceries'], // 240 in July: over
      ['2026-03-10', 90000, 'groceries'], // seven months ago: outside the record
      ['2026-06-01', 8100, 'going out'], // over the 80 cap
    ])
  )

  it('counts the past six months each budget went over, not this one', () => {
    expect(budgetTrackRecord(thresholds, spendForRange, 'month')).toEqual({ groceries: 2, 'going out': 1 })
  })

  it('works in weeks too', () => {
    // Weekly caps: groceries 50, going out 20. The past six weeks run from
    // Mon 31 Aug to Sun 11 Oct: the 12 Sep and 3 Oct bills are each over.
    expect(budgetTrackRecord(thresholds, spendForRange, 'week')).toEqual({ groceries: 2, 'going out': 0 })
  })
})

describe('describeTrackRecord', () => {
  it('says how often a budget went over', () => {
    expect(describeTrackRecord(2, 'month')).toBe('Over in 2 of the last 6 months')
    expect(describeTrackRecord(0, 'week')).toBe('Within budget all 6 weeks')
  })
})
