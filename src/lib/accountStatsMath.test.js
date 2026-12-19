// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { totalsByBill } from './accountStatsMath'

describe('totalsByBill', () => {
  it("sums each bill's items, reading money strings as numbers", () => {
    const totals = totalsByBill([
      { bill_id: 'a', total_price: '10.50' },
      { bill_id: 'b', total_price: '3' },
      { bill_id: 'a', total_price: '4.50' },
    ])
    expect(totals.get('a')).toBe(15)
    expect(totals.get('b')).toBe(3)
    expect(totals.get('missing')).toBeUndefined()
  })
})

