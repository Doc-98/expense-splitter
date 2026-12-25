// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

import { findPriceChange } from './priceChange'

const d = (iso) => new Date(`${iso}T12:00:00Z`)

describe('findPriceChange (motion-and-polish brief)', () => {
  it('finds a certain price change when two earlier bills share the exact same price and change is 2-60%', () => {
    const rows = [
      { name: 'Whole Milk', unitPrice: 2.0, billId: 'b1', at: d('2026-09-01') },
      { name: '  whole   milk ', unitPrice: 2.0, billId: 'b2', at: d('2026-10-01') },
      { name: 'WHOLE MILK', unitPrice: 2.5, billId: 'b3', at: d('2026-11-10') },
    ]
    const found = findPriceChange(rows, '2026-11')
    expect(found).not.toBeNull()
    expect(found.name.toLowerCase()).toContain('milk')
    expect(found.from).toBe(2)
    expect(found.to).toBe(2.5)
    expect(found.percent).toBe(25)
  })

  it('returns null when fewer than two earlier bills exist or they belong to the same bill', () => {
    expect(
      findPriceChange(
        [
          { name: 'Coffee', unitPrice: 5.0, billId: 'b1', at: d('2026-10-01') },
          { name: 'Coffee', unitPrice: 6.0, billId: 'b2', at: d('2026-11-05') },
        ],
        '2026-11'
      )
    ).toBeNull()

    expect(
      findPriceChange(
        [
          { name: 'Coffee', unitPrice: 5.0, billId: 'b1', at: d('2026-10-01') },
          { name: 'Coffee', unitPrice: 5.0, billId: 'b1', at: d('2026-10-01') },
          { name: 'Coffee', unitPrice: 6.0, billId: 'b2', at: d('2026-11-05') },
        ],
        '2026-11'
      )
    ).toBeNull()
  })

  it('returns null when the two earlier bills have different prices (uncertain baseline)', () => {
    const rows = [
      { name: 'Pasta', unitPrice: 1.2, billId: 'b1', at: d('2026-09-01') },
      { name: 'Pasta', unitPrice: 1.4, billId: 'b2', at: d('2026-10-01') },
      { name: 'Pasta', unitPrice: 1.8, billId: 'b3', at: d('2026-11-05') },
    ]
    expect(findPriceChange(rows, '2026-11')).toBeNull()
  })

  it('rejects changes under 2% or over 60% and accepts the 2% and 60% boundaries', () => {
    const make = (from, to) => [
      { name: 'Bread', unitPrice: from, billId: 'b1', at: d('2026-09-01') },
      { name: 'Bread', unitPrice: from, billId: 'b2', at: d('2026-10-01') },
      { name: 'Bread', unitPrice: to, billId: 'b3', at: d('2026-11-05') },
    ]

    expect(findPriceChange(make(10, 10.1), '2026-11')).toBeNull() // 1%
    expect(findPriceChange(make(10, 10.2), '2026-11')).not.toBeNull() // 2%
    expect(findPriceChange(make(10, 16.0), '2026-11')).not.toBeNull() // 60%
    expect(findPriceChange(make(10, 16.1), '2026-11')).toBeNull() // 61%
  })

  it('returns null for empty rows or when no rows fall in the target month', () => {
    expect(findPriceChange([], '2026-11')).toBeNull()
    expect(
      findPriceChange(
        [
          { name: 'Milk', unitPrice: 2.0, billId: 'b1', at: d('2026-09-01') },
          { name: 'Milk', unitPrice: 2.0, billId: 'b2', at: d('2026-10-01') },
        ],
        '2026-11'
      )
    ).toBeNull()
  })
})
