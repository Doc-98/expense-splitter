// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const { mockStats } = vi.hoisted(() => ({ mockStats: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('./statsApi', () => ({ deviceTimeZone: () => 'Europe/Rome', fetchAccountStats: mockStats }))
vi.mock('./members', () => ({ fetchPeopleByGroup: async () => ({}) }))

import { fetchHomeDetails, homeBalances } from './homeBalances'

const group = (id, balance, extra) => ({ id, name: id, is_personal: false, currency_code: 'EUR', balance, ...extra })

describe('homeBalances', () => {
  it('adds up what goes each way, per group and in all', () => {
    const { byGroup, totals } = homeBalances({ groups: [group('a', 6235), group('b', -2750), group('c', 0)] })
    expect(byGroup).toEqual({ a: { cents: 6235, code: 'EUR' }, b: { cents: -2750, code: 'EUR' }, c: { cents: 0, code: 'EUR' } })
    expect(totals).toEqual([{ code: 'EUR', owed: 6235, owe: 2750, left: 0 }])
  })

  it('never adds two currencies together', () => {
    const { totals } = homeBalances({ groups: [group('a', 100), group('b', -500, { currency_code: 'JPY' })] })
    expect(totals).toEqual([
      { code: 'EUR', owed: 100, owe: 0, left: 0 },
      { code: 'JPY', owed: 0, owe: 500, left: 0 },
    ])
  })

  it('leaves out the personal space', () => {
    expect(homeBalances({ groups: [group('p', 900, { is_personal: true })] })).toEqual({ byGroup: {}, totals: [] })
  })

  it("counts a group you've left while its balance is open", () => {
    const { byGroup, totals } = homeBalances({
      groups: [group('a', 100)],
      departed: [
        { group_id: 'x', currency_code: 'EUR', balance: -40, balance_settled: false },
        { group_id: 'y', currency_code: 'EUR', balance: 900, balance_settled: true },
      ],
    })
    expect(Object.keys(byGroup)).toEqual(['a'])
    expect(totals).toEqual([{ code: 'EUR', owed: 100, owe: 40, left: 1 }])
  })

  it('has nothing to say without data', () => {
    expect(homeBalances(null)).toEqual({ byGroup: {}, totals: [] })
  })
})

describe('fetchHomeDetails', () => {
  it("lists the months you spent in, also in a group you've left", async () => {
    mockStats.mockResolvedValue({
      groups: [],
      days: [{ day: '2026-10-03', consumed: 500 }, { day: '2026-09-03', consumed: 0 }],
      departed: [{ group_id: 'x', balance: 0, balance_settled: true, days: [{ day: '2026-11-03', consumed: 700 }] }],
    })
    expect((await fetchHomeDetails([])).months).toEqual(['2026-10', '2026-11'])
  })
})
