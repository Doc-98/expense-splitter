import { describe, expect, it, vi } from 'vitest'

vi.mock('../supabaseClient', () => ({ supabase: {} }))

import { mergeCategoriesByName } from './categories'

describe('mergeCategoriesByName (category hygiene)', () => {
  it("merges 'Groceries' and ' groceries ' into one entry", () => {
    const out = mergeCategoriesByName([
      { name: 'Groceries', color: '#111111' },
      { name: ' groceries ', color: '#222222' },
    ])
    expect(out).toHaveLength(1)
    expect(out[0].name).toBe('Groceries')
  })

  it('merges regardless of case or surrounding whitespace, in either order', () => {
    const out = mergeCategoriesByName([
      { name: '  GROCERIES', color: '#1' },
      { name: 'groceries ', color: '#2' },
      { name: 'Groceries', color: '#3' },
      { name: 'Rent', color: '#4' },
    ])
    expect(out.map((c) => c.name.trim().toLowerCase()).sort()).toEqual(['groceries', 'rent'])
  })

  it('keeps genuinely different names apart', () => {
    expect(
      mergeCategoriesByName([
        { name: 'Food', color: '#1' },
        { name: 'Food out', color: '#2' },
      ])
    ).toHaveLength(2)
  })
})
