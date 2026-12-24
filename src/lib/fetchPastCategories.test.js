import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPastCategories } from './fetchPastCategories'

const db = vi.hoisted(() => ({ answer: null, calls: [] }))
vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    {
      get: (_target, method) =>
        method === 'then'
          ? (resolve, reject) => db.answer().then(resolve, reject)
          : (...args) => {
              db.calls.push([method, ...args])
              return chain
            },
    }
  )
  return { supabase: { from: () => chain } }
})

const CATEGORIES = [{ id: 'food', name: 'Groceries' }]

describe('fetchPastCategories', () => {
  beforeEach(() => {
    db.calls = []
    db.answer = async () => ({ data: [{ name: 'Milk', category_id: 'food', bills: { category_id: null } }], error: null })
  })
  afterEach(() => vi.useRealTimers())

  it("reads this group's items only", async () => {
    expect(await fetchPastCategories('g1', CATEGORIES)).toEqual([{ name: 'Milk', category: 'Groceries', sure: false }])
    expect(db.calls).toContainEqual(['eq', 'bills.group_id', 'g1'])
  })

  it('asks for nothing without a group or its categories', async () => {
    expect(await fetchPastCategories(null, CATEGORIES)).toEqual([])
    expect(await fetchPastCategories('g1', [])).toEqual([])
    expect(db.calls).toEqual([])
  })

  it('never holds up or fails a scan', async () => {
    db.answer = async () => ({ data: null, error: { message: 'no' } })
    expect(await fetchPastCategories('g1', CATEGORIES)).toEqual([])
    db.answer = () => Promise.reject(new Error('offline'))
    expect(await fetchPastCategories('g1', CATEGORIES)).toEqual([])
    vi.useFakeTimers()
    db.answer = () => new Promise(() => {})
    const slow = fetchPastCategories('g1', CATEGORIES)
    await vi.advanceTimersByTimeAsync(4000)
    expect(await slow).toEqual([])
  })
})
