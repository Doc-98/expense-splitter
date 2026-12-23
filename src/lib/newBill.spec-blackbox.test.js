// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { editItem, itemsFromScan, itemsTotal, saveNewBill } from './newBill'

describe('newBill helpers (black-box)', () => {
  const categories = [
    { id: 'cat-1', name: 'Groceries' },
    { id: 'cat-2', name: 'Household' },
  ]

  it('exports saveNewBill as a function', () => {
    expect(typeof saveNewBill).toBe('function')
  })

  describe('itemsFromScan', () => {
    it('matches categories case-insensitively and maps unknown categories to null', () => {
      const parsed = [
        { name: 'Milk', unit_price: 2.5, quantity: 2, category: 'groceries' },
        { name: 'Mystery', unit_price: 1.5, quantity: 1, category: 'Nonexistent' },
        { name: 'Bread', unit_price: 1.2, quantity: 1 },
      ]

      const items = itemsFromScan(parsed, categories)
      expect(items).toHaveLength(3)
      expect(items[0].name).toBe('Milk')
      expect(items[1].name).toBe('Mystery')
      expect(items[2].name).toBe('Bread')

      const catKey = ['category_id', 'categoryId'].find((k) => k in items[0])
      expect(catKey).toBeDefined()
      expect(items[0][catKey]).toBe('cat-1')
      expect(items[1][catKey]).toBeNull()
      expect(items[2][catKey]).toBeNull()
    })

    it('returns an empty array for an empty scan', () => {
      expect(itemsFromScan([], categories)).toEqual([])
    })

    it('preserves negative discount items', () => {
      const items = itemsFromScan([{ name: 'Coupon', unit_price: -0.5, quantity: 1 }], categories)
      expect(items).toHaveLength(1)
      expect(items[0].name).toBe('Coupon')
      expect(itemsTotal(items)).toBe(-0.5)
    })
  })

  describe('itemsTotal', () => {
    it('returns 0 for an empty list', () => {
      expect(itemsTotal([])).toBe(0)
    })

    it('sums quantity × unit price accurately and avoids floating-point drift', () => {
      const items = itemsFromScan(
        [
          { name: 'Milk', unit_price: 2.5, quantity: 2 },
          { name: 'Mystery', unit_price: 1.5, quantity: 1 },
        ],
        categories
      )
      expect(itemsTotal(items)).toBe(6.5)

      const cents = itemsFromScan(
        [
          { name: 'A', unit_price: 0.1, quantity: 1 },
          { name: 'B', unit_price: 0.2, quantity: 1 },
        ],
        categories
      )
      expect(itemsTotal(cents)).toBe(0.3)
    })

    it('subtracts negative discount items from the total', () => {
      const items = itemsFromScan(
        [
          { name: 'Steak', unit_price: 10, quantity: 1 },
          { name: 'Discount', unit_price: -1.25, quantity: 1 },
        ],
        categories
      )
      expect(itemsTotal(items)).toBe(8.75)
    })
  })

  describe('editItem', () => {
    it('updates name without mutating the original item', () => {
      const [item] = itemsFromScan([{ name: 'Milk', unit_price: 2.5, quantity: 2 }], categories)
      const snapshot = structuredClone(item)

      const edited = editItem(item, 'name', 'Oat milk')
      expect(edited.name).toBe('Oat milk')
      expect(item).toEqual(snapshot)
    })

    it('updates price and quantity without mutating the original item', () => {
      const [item] = itemsFromScan([{ name: 'Milk', unit_price: 2.5, quantity: 2 }], categories)
      const snapshot = structuredClone(item)

      const priceKey = ['unit_price', 'price', 'unitPrice'].find((k) => k in item)
      const qtyKey = ['quantity', 'qty'].find((k) => k in item)
      expect(priceKey).toBeDefined()
      expect(qtyKey).toBeDefined()

      const repriced = editItem(item, priceKey, '3.00')
      expect(itemsTotal([repriced])).toBe(6)
      expect(item).toEqual(snapshot)

      const requantified = editItem(item, qtyKey, '4')
      expect(itemsTotal([requantified])).toBe(10)
      expect(item).toEqual(snapshot)
    })
  })
})
