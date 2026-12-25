// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

import { homeBalances } from './homeBalances'

describe('homeBalances (motion-and-polish brief)', () => {
  it('excludes personal groups from byGroup and totals', () => {
    const result = homeBalances({
      groups: [
        { id: 'me', name: 'Me', is_personal: true, currency_code: 'EUR', balance: 5000 },
        { id: 'flat', name: 'Flat', is_personal: false, currency_code: 'EUR', balance: 1200 },
      ],
      departed: [],
    })

    expect(result.byGroup).toEqual({
      flat: { cents: 1200, code: 'EUR' },
    })
    expect(result.byGroup.me).toBeUndefined()
    expect(result.totals).toEqual([{ code: 'EUR', owed: 1200, owe: 0, left: 0 }])
  })

  it('keeps owed and owe separate when balances go both ways in the same currency', () => {
    const result = homeBalances({
      groups: [
        { id: 'g1', name: 'Trip', is_personal: false, currency_code: 'EUR', balance: 2500 },
        { id: 'g2', name: 'Flat', is_personal: false, currency_code: 'EUR', balance: -1000 },
        { id: 'g3', name: 'Dinner', is_personal: false, currency_code: 'EUR', balance: 350 },
      ],
      departed: [],
    })

    expect(result.totals).toEqual([{ code: 'EUR', owed: 2850, owe: 1000, left: 0 }])
  })

  it('never mixes different currencies and produces one total entry per currency', () => {
    const result = homeBalances({
      groups: [
        { id: 'g1', name: 'Rome', is_personal: false, currency_code: 'EUR', balance: 1500 },
        { id: 'g2', name: 'Tokyo', is_personal: false, currency_code: 'JPY', balance: -5000 },
        { id: 'g3', name: 'NYC', is_personal: false, currency_code: 'USD', balance: 0 },
      ],
      departed: [],
    })

    expect(result.byGroup).toEqual({
      g1: { cents: 1500, code: 'EUR' },
      g2: { cents: -5000, code: 'JPY' },
      g3: { cents: 0, code: 'USD' },
    })

    const byCode = Object.fromEntries(result.totals.map((t) => [t.code, t]))
    expect(byCode.EUR).toEqual({ code: 'EUR', owed: 1500, owe: 0, left: 0 })
    expect(byCode.JPY).toEqual({ code: 'JPY', owed: 0, owe: 5000, left: 0 })
    expect(byCode.USD).toEqual({ code: 'USD', owed: 0, owe: 0, left: 0 })
  })

  it('includes open departed groups in totals and left count, and skips settled ones', () => {
    const result = homeBalances({
      groups: [{ id: 'flat', name: 'Flat', is_personal: false, currency_code: 'EUR', balance: 1000 }],
      departed: [
        { group_id: 'old-owed', currency_code: 'EUR', balance: 400, balance_settled: false },
        { group_id: 'old-owe', currency_code: 'EUR', balance: -250, balance_settled: false },
        { group_id: 'old-settled', currency_code: 'EUR', balance: -999, balance_settled: true },
        { group_id: 'old-zero', currency_code: 'EUR', balance: 0, balance_settled: false },
        { group_id: 'old-usd', currency_code: 'USD', balance: -600, balance_settled: false },
      ],
    })

    const byCode = Object.fromEntries(result.totals.map((t) => [t.code, t]))
    expect(byCode.EUR).toEqual({ code: 'EUR', owed: 1400, owe: 250, left: 2 })
    expect(byCode.USD).toEqual({ code: 'USD', owed: 0, owe: 600, left: 1 })
    expect(result.byGroup['old-owed']).toBeUndefined()
  })

  it('handles an empty or minimal payload cleanly', () => {
    expect(homeBalances({ groups: [], departed: [] })).toEqual({ byGroup: {}, totals: [] })
    expect(homeBalances({})).toEqual({ byGroup: {}, totals: [] })
    expect(homeBalances(null)).toEqual({ byGroup: {}, totals: [] })
  })
})
