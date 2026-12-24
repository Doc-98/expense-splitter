// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { receiptMismatches } from './receiptTotal'

describe('receiptMismatches (brief 7)', () => {
  it('returns empty array when items match the printed total', () => {
    expect(
      receiptMismatches(
        [{ id: 'r1', total: 4.5 }],
        [
          { receiptId: 'r1', total_price: 1.5 },
          { receiptId: 'r1', total_price: 3.0 },
        ]
      )
    ).toEqual([])
  })

  it('handles floating-point sums like 0.1 + 0.2 without false mismatch', () => {
    expect(
      receiptMismatches(
        [{ id: 'r1', total: 0.3 }],
        [
          { receiptId: 'r1', total_price: 0.1 },
          { receiptId: 'r1', total_price: 0.2 },
        ]
      )
    ).toEqual([])
  })

  it('reports a mismatch with items sum and receipt total', () => {
    expect(
      receiptMismatches(
        [{ id: 'r1', total: 10.0 }],
        [
          { receiptId: 'r1', total_price: 4.25 },
          { receiptId: 'r1', total_price: 3.5 },
        ]
      )
    ).toEqual([{ id: 'r1', items: 7.75, receipt: 10 }])
  })

  it('accounts for negative discount items', () => {
    expect(
      receiptMismatches(
        [{ id: 'r1', total: 8.5 }],
        [
          { receiptId: 'r1', total_price: 10.0 },
          { receiptId: 'r1', total_price: -1.5 },
        ]
      )
    ).toEqual([])
  })

  it('skips receipts with no printed total (null or undefined)', () => {
    expect(
      receiptMismatches(
        [
          { id: 'r1', total: null },
          { id: 'r2', total: undefined },
        ],
        [
          { receiptId: 'r1', total_price: 5 },
          { receiptId: 'r2', total_price: 3 },
        ]
      )
    ).toEqual([])
  })

  it('checks each receipt independently on a multi-receipt bill', () => {
    expect(
      receiptMismatches(
        [
          { id: 'r1', total: 5.0 },
          { id: 'r2', total: 12.0 },
          { id: 'r3', total: null },
        ],
        [
          { receiptId: 'r1', total_price: 5.0 },
          { receiptId: 'r2', total_price: 10.0 },
          { receiptId: 'r3', total_price: 7.0 },
        ]
      )
    ).toEqual([{ id: 'r2', items: 10, receipt: 12 }])
  })

  it('reports mismatch when a receipt has a non-zero total and no items', () => {
    expect(receiptMismatches([{ id: 'r1', total: 6.5 }], [])).toEqual([{ id: 'r1', items: 0, receipt: 6.5 }])
  })

  it('returns empty array when there are no receipts', () => {
    expect(receiptMismatches([], [{ receiptId: 'r1', total_price: 5 }])).toEqual([])
  })
})
