// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { receiptMismatches } from './receiptTotal'

const item = (total_price, receiptId) => ({ total_price, receiptId })

describe('receiptMismatches', () => {
  it('compares one receipt with everything on the bill, typed in or not', () => {
    const receipts = [{ id: 'a', total: 5 }]
    expect(receiptMismatches(receipts, [item(3, 'a')])).toEqual([{ id: 'a', items: 3, receipt: 5 }])
    expect(receiptMismatches(receipts, [item(3, 'a'), item(2)])).toEqual([])
    expect(receiptMismatches([{ id: 'a', total: 0.3 }], [item(0.1, 'a'), item(0.2, 'a')])).toEqual([])
  })

  it('counts discounts, and a receipt nothing was found on', () => {
    expect(receiptMismatches([{ id: 'a', total: 2.5 }], [item(3, 'a'), item(-0.5, 'a')])).toEqual([])
    expect(receiptMismatches([{ id: 'a', total: 5 }], [])).toEqual([{ id: 'a', items: 0, receipt: 5 }])
  })

  it('says nothing about a receipt with no total', () => {
    expect(receiptMismatches([{ id: 'a', total: null }, { id: 'b' }], [item(3, 'a')])).toEqual([])
  })

  it('names the receipt that is off among several, until the bill adds up', () => {
    const receipts = [{ id: 'a', total: 5 }, { id: 'b', total: 2 }]
    const items = [item(3, 'a'), item(2, 'b')]
    expect(receiptMismatches(receipts, items)).toEqual([{ id: 'a', items: 3, receipt: 5 }])
    expect(receiptMismatches(receipts, [...items, item(2)])).toEqual([])
  })

  it('takes one receipt in two photos as one', () => {
    const receipts = [{ id: 'a', total: null }, { id: 'b', total: 5 }]
    expect(receiptMismatches(receipts, [item(3, 'a'), item(2, 'b')])).toEqual([])
  })

  it('checks those with a total when another has none', () => {
    const receipts = [{ id: 'a', total: 5 }, { id: 'b', total: null }]
    expect(receiptMismatches(receipts, [item(3, 'a'), item(4, 'b')])).toEqual([{ id: 'a', items: 3, receipt: 5 }])
  })
})
