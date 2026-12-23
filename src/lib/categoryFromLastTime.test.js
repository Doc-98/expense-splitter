import { describe, expect, it } from 'vitest'
import { categoryFromLastTime } from './categoryFromLastTime'

const categories = [{ id: 'food' }, { id: 'fun' }]
const bill = (title, created_at, category_id, items = []) => ({ title, created_at, category_id, items })

describe('categoryFromLastTime', () => {
  it("uses the latest bill with the same name, whatever the list's order", () => {
    const bills = [bill('Lidl', '2026-01-01', 'fun'), bill('LIDL ', '2026-02-01', 'food'), bill('Lidl', '2025-01-01', 'fun')]
    expect(categoryFromLastTime(' lidl', bills, categories)).toBe('food')
  })

  it('needs the whole name to match', () => {
    expect(categoryFromLastTime('Lidl', [bill('Lidl - Tuesday', '2026-01-01', 'food')], categories)).toBeNull()
  })

  it('skips uncategorized bills and categories that no longer exist', () => {
    const bills = [bill('Lidl', '2026-03-01', null), bill('Lidl', '2026-02-01', 'gone'), bill('Lidl', '2026-01-01', 'food')]
    expect(categoryFromLastTime('Lidl', bills, categories)).toBe('food')
  })

  it("counts the items' category only when they all share it", () => {
    const items = (...ids) => ids.map((category_id) => ({ category_id }))
    expect(categoryFromLastTime('Lidl', [bill('Lidl', '2026-01-01', null, items('food', 'food'))], categories)).toBe('food')
    expect(categoryFromLastTime('Lidl', [bill('Lidl', '2026-01-01', null, items('food', 'fun'))], categories)).toBeNull()
    expect(categoryFromLastTime('Lidl', [bill('Lidl', '2026-01-01', null, items('food', null))], categories)).toBeNull()
  })

  it('is null before anything has loaded', () => {
    expect(categoryFromLastTime('Lidl', null, [])).toBeNull()
  })
})
