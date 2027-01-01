// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Stateful fake bills table that supports eq/in/is/select in any chain order
// and direct await on the builder.
const db = vi.hoisted(() => ({
  rows: [],
  failForCategory: null,
  failError: null,
  calls: [],
}))

function makeUpdateBuilder(payload) {
  const filters = []
  let wantSelect = false
  const builder = {
    eq(col, val) {
      filters.push((row) => row[col] === val)
      return builder
    },
    in(col, vals) {
      const set = new Set(vals)
      filters.push((row) => set.has(row[col]))
      return builder
    },
    is(col, val) {
      filters.push((row) => (val === null ? row[col] == null : row[col] === val))
      return builder
    },
    select() {
      wantSelect = true
      return builder
    },
    then(resolve, reject) {
      db.calls.push({ payload, wantSelect })
      const targetCat = payload?.category_id
      if (db.failForCategory !== null && db.failForCategory(targetCat, db.calls.length)) {
        return Promise.resolve({ data: null, error: db.failError }).then(resolve, reject)
      }
      const matched = []
      for (const row of db.rows) {
        if (filters.every((fn) => fn(row))) {
          Object.assign(row, payload)
          matched.push({ id: row.id })
        }
      }
      return Promise.resolve({ data: matched, error: null }).then(resolve, reject)
    },
  }
  return builder
}

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      if (table !== 'bills') throw new Error(`unexpected table: ${table}`)
      return {
        update: (payload) => makeUpdateBuilder(payload),
      }
    },
  },
}))

import { clearCategories, saveCategories } from './sortedBills'

beforeEach(() => {
  db.rows = [
    { id: 'b1', group_id: 'g1', category_id: null },
    { id: 'b2', group_id: 'g1', category_id: null },
    { id: 'b3', group_id: 'g1', category_id: 'cat-existing' },
    { id: 'b4', group_id: 'g2', category_id: null },
  ]
  db.failForCategory = null
  db.failError = null
  db.calls = []
})

describe('saveCategories', () => {
  it('sets category_id only on uncategorized bills in the target group', async () => {
    const byCategory = new Map([
      ['cat-home', ['b1', 'b3', 'b4']],
      ['cat-health', ['b2']],
    ])

    const result = await saveCategories('g1', byCategory)

    expect(result.error).toBeNull()
    expect(result.failed.size).toBe(0)
    expect(result.done.get('cat-home')).toEqual(['b1'])
    expect(result.done.get('cat-health')).toEqual(['b2'])

    // b3 kept someone else's category; b4 in another group was untouched.
    expect(db.rows.find((r) => r.id === 'b1').category_id).toBe('cat-home')
    expect(db.rows.find((r) => r.id === 'b2').category_id).toBe('cat-health')
    expect(db.rows.find((r) => r.id === 'b3').category_id).toBe('cat-existing')
    expect(db.rows.find((r) => r.id === 'b4').category_id).toBeNull()
  })

  it('returns empty results cleanly for an empty map', async () => {
    const result = await saveCategories('g1', new Map())
    expect(result.done.size).toBe(0)
    expect(result.failed.size).toBe(0)
    expect(result.error).toBeNull()
    expect(db.calls).toHaveLength(0)
  })

  it('never throws on partial failure and reports what went through separately', async () => {
    db.failError = Object.assign(new Error('network blip'), { code: '08006' })
    db.failForCategory = (catId) => catId === 'cat-health'

    const byCategory = new Map([
      ['cat-home', ['b1']],
      ['cat-health', ['b2']],
    ])

    const result = await saveCategories('g1', byCategory)

    expect(result.error).toBeTruthy()
    expect(result.done.get('cat-home')).toEqual(['b1'])
    expect(result.done.has('cat-health')).toBe(false)
    expect(result.failed.size).toBeGreaterThan(0)
    expect(db.rows.find((r) => r.id === 'b1').category_id).toBe('cat-home')
    expect(db.rows.find((r) => r.id === 'b2').category_id).toBeNull()
  })

  it('reports deleted-category errors without throwing and leaves those bills uncategorized', async () => {
    db.failError = Object.assign(new Error('foreign key violation'), { code: '23503' })
    db.failForCategory = (catId) => catId === 'cat-deleted'

    const result = await saveCategories('g1', new Map([['cat-deleted', ['b1']], ['cat-home', ['b2']]]))

    expect(result.error).toMatchObject({ code: '23503' })
    expect(result.done.get('cat-home')).toEqual(['b2'])
    expect(result.done.has('cat-deleted')).toBe(false)
    expect(result.failed.size).toBeGreaterThan(0)
    expect(db.rows.find((r) => r.id === 'b1').category_id).toBeNull()
  })

  it('handles more than 100 bills in a single category without dropping any', async () => {
    db.rows = Array.from({ length: 135 }, (_, i) => ({
      id: `bulk-${i}`,
      group_id: 'g1',
      category_id: null,
    }))
    const ids = db.rows.map((r) => r.id)

    const result = await saveCategories('g1', new Map([['cat-home', ids]]))

    expect(result.error).toBeNull()
    expect(result.failed.size).toBe(0)
    expect(result.done.get('cat-home')).toHaveLength(135)
    expect(db.rows.every((r) => r.category_id === 'cat-home')).toBe(true)
  })
})

describe('clearCategories', () => {
  beforeEach(() => {
    db.rows = [
      { id: 'b1', group_id: 'g1', category_id: 'cat-home' },
      { id: 'b2', group_id: 'g1', category_id: 'cat-changed-meanwhile' },
      { id: 'b3', group_id: 'g1', category_id: 'cat-health' },
      { id: 'b4', group_id: 'g2', category_id: 'cat-home' },
    ]
  })

  it('clears only bills that still carry the saved category in the target group', async () => {
    const result = await clearCategories(
      'g1',
      new Map([
        ['cat-home', ['b1', 'b2', 'b4']],
        ['cat-health', ['b3']],
      ])
    )

    expect(result.error).toBeNull()
    expect(result.failed.size).toBe(0)
    expect(result.done.get('cat-home')).toEqual(['b1'])
    expect(result.done.get('cat-health')).toEqual(['b3'])

    expect(db.rows.find((r) => r.id === 'b1').category_id).toBeNull()
    expect(db.rows.find((r) => r.id === 'b2').category_id).toBe('cat-changed-meanwhile')
    expect(db.rows.find((r) => r.id === 'b3').category_id).toBeNull()
    expect(db.rows.find((r) => r.id === 'b4').category_id).toBe('cat-home')
  })

  it('never throws on partial take-back failure and reports cleared vs failed', async () => {
    db.failError = Object.assign(new Error('timeout'), { code: '57014' })
    db.failForCategory = (_catId, callNumber) => callNumber === 2

    const result = await clearCategories(
      'g1',
      new Map([
        ['cat-home', ['b1']],
        ['cat-health', ['b3']],
      ])
    )

    expect(result.error).toBeTruthy()
    expect(result.done.get('cat-home')).toEqual(['b1'])
    expect(result.done.has('cat-health')).toBe(false)
    expect(result.failed.size).toBeGreaterThan(0)
    expect(db.rows.find((r) => r.id === 'b1').category_id).toBeNull()
    expect(db.rows.find((r) => r.id === 'b3').category_id).toBe('cat-health')
  })
})
