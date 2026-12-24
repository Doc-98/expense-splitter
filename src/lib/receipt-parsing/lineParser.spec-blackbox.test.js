// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readReceiptLines } from './lineParser'

function line(...words) {
  return words.map((text, i) => ({ text, x: i * 10 }))
}

describe('readReceiptLines — discounts (brief 1)', () => {
  it('lowers the item above for a row with only a leading negative price', () => {
    const { items } = readReceiptLines([line('LATTE', '2,00'), line('-0,50')])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'LATTE', total_price: 1.5, quantity: 1 })
  })

  it('lowers the item above for a row with only a trailing-minus price', () => {
    const { items } = readReceiptLines([line('PANE', '3,00'), line('0,50-')])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'PANE', total_price: 2.5, quantity: 1 })
  })

  it('keeps a named discount as its own negative item', () => {
    const { items } = readReceiptLines([line('PASTA', '2,00'), line('SCONTO', '-0,50')])
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ name: 'PASTA', total_price: 2 })
    expect(items[1]).toMatchObject({ name: 'SCONTO', total_price: -0.5 })
  })

  it('turns a standalone negative price after a subtotal into a "Discount" item', () => {
    const { items } = readReceiptLines([
      line('PASTA', '2,00'),
      line('SUBTOTAL', '2,00'),
      line('-0,50'),
      line('TOTAL', '1,50'),
    ])
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ name: 'PASTA', total_price: 2 })
    expect(items[1]).toMatchObject({ name: 'Discount', total_price: -0.5 })
  })

  it('turns a standalone negative price after an Italian subtotal into a "Discount" item', () => {
    const { items, total } = readReceiptLines([
      line('LATTE', '4,00'),
      line('SUBTOTALE', '4,00'),
      line('1,00-'),
      line('TOTALE', '3,00'),
    ])
    expect(items).toEqual([
      expect.objectContaining({ name: 'LATTE', total_price: 4 }),
      expect.objectContaining({ name: 'Discount', total_price: -1 }),
    ])
    expect(total).toBe(3)
  })

  it('handles a standalone discount when there is no item above it', () => {
    const { items } = readReceiptLines([line('-0,50'), line('LATTE', '2,00')])
    expect(items.find((it) => it.total_price === -0.5)).toBeDefined()
    expect(items.find((it) => it.name === 'LATTE')).toMatchObject({ total_price: 2 })
  })
})

describe('readReceiptLines — quantities and line totals (brief 2–3)', () => {
  it('merges a following quantity row into the item above', () => {
    const { items } = readReceiptLines([line('LATTE'), line('2', 'x', '1,50', '3,00')])
    expect(items).toEqual([{ name: 'LATTE', quantity: 2, unit_price: 1.5, total_price: 3 }])
  })

  it('merges a compact "2x" quantity row into the item above', () => {
    const { items } = readReceiptLines([line('YOGURT'), line('2x', '1,25', '2,50')])
    expect(items).toEqual([{ name: 'YOGURT', quantity: 2, unit_price: 1.25, total_price: 2.5 }])
  })

  it('keeps the printed line total for 3-for-1.00 deals instead of rounding down to 0.99', () => {
    const { items } = readReceiptLines([line('MELA'), line('3', 'x', '0,33', '1,00')])
    expect(items).toHaveLength(1)
    expect(items[0].quantity).toBe(3)
    expect(items[0].total_price).toBe(1)
  })

  it('keeps the printed total on a single-line multi-quantity item', () => {
    const { items } = readReceiptLines([line('3x', 'KIWI', '0,33', '1,00')])
    expect(items).toHaveLength(1)
    expect(items[0].quantity).toBe(3)
    expect(items[0].total_price).toBe(1)
  })
})

describe('readReceiptLines — filtering and multilingual totals (brief 4–5)', () => {
  it.each([
    ['English', [line('BREAD', '2,50'), line('SUBTOTAL', '2,50'), line('TAX', '0,20'), line('TOTAL', '2,70'), line('CASH', '5,00'), line('CHANGE', '2,30')], 2.7],
    ['Italian', [line('PANE', '2,50'), line('IVA', '0,22'), line('TOTALE', '2,50'), line('CONTANTI', '5,00'), line('RESTO', '2,50')], 2.5],
    ['German', [line('BROT', '2,50'), line('ZWISCHENSUMME', '2,50'), line('MWST', '0,18'), line('SUMME', '2,50'), line('BAR', '5,00'), line('RÜCKGELD', '2,50')], 2.5],
    ['French', [line('PAIN', '2,50'), line('SOUS-TOTAL', '2,50'), line('TVA', '0,20'), line('TOTAL', '2,50'), line('ESPÈCES', '5,00'), line('RENDU', '2,50')], 2.5],
    ['Spanish', [line('PAN', '2,50'), line('SUBTOTAL', '2,50'), line('IVA', '0,21'), line('TOTAL', '2,50'), line('EFECTIVO', '5,00'), line('CAMBIO', '2,50')], 2.5],
  ])('filters totals, taxes, payments and change in %s and reads total', (_lang, lines, expectedTotal) => {
    const { items, total } = readReceiptLines(lines)
    expect(items).toHaveLength(1)
    expect(items[0].total_price).toBe(2.5)
    expect(total).toBe(expectedTotal)
  })

  it('keeps products whose names merely contain filtered words', () => {
    const { items } = readReceiptLines([
      line('Olives', '2,10'),
      line('Carta', 'forno', '1,99'),
      line('Cashews', '3,50'),
    ])
    expect(items.map((it) => it.name)).toEqual(['Olives', 'Carta forno', 'Cashews'])
  })

  it('keeps service, cover, delivery and tip lines', () => {
    const { items } = readReceiptLines([
      line('Coperto', '2,00'),
      line('Service', '3,00'),
      line('Delivery', '4,50'),
      line('Tip', '5,00'),
    ])
    expect(items.map((it) => it.name)).toEqual(['Coperto', 'Service', 'Delivery', 'Tip'])
  })

  it('returns total: null when the receipt has no total line', () => {
    const { items, total } = readReceiptLines([line('Coffee', '1,50'), line('Croissant', '1,20')])
    expect(items).toHaveLength(2)
    expect(total).toBeNull()
  })

  it('does not treat payment lines or change as the receipt total when no total line is present', () => {
    const { total } = readReceiptLines([line('Coffee', '1,50'), line('CASH', '10,00'), line('CHANGE', '8,50')])
    expect(total).toBeNull()
  })

  it('reads the total even when there are no items above it', () => {
    const { items, total } = readReceiptLines([line('TOTALE', '12,34')])
    expect(items).toEqual([])
    expect(total).toBe(12.34)
  })

  it('ignores non-item header lines and handles empty input', () => {
    expect(readReceiptLines([])).toEqual({ items: [], total: null })
  })
})
