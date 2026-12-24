import { beforeEach, expect, it, vi } from 'vitest'
import { fetchRenames, saveRenames } from './itemRenames'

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

const ITEM = { name: 'Frutti rossi', printed_name: 'FR ROSSA' }

beforeEach(() => {
  db.calls = []
  db.answer = async () => ({ data: [{ printed_key: 'fr rossa', shop: '', name: 'Frutti rossi' }], error: null })
})

it("reads the group's own, and does without them when that fails", async () => {
  expect((await fetchRenames('g1', 'Lidl')).get('fr rossa')).toBe('Frutti rossi')
  expect(db.calls).toContainEqual(['eq', 'group_id', 'g1'])
  db.answer = async () => ({ data: null, error: { message: 'no such table' } })
  expect((await fetchRenames('g1', 'Lidl')).size).toBe(0)
  db.answer = () => Promise.reject(new Error('offline'))
  expect((await fetchRenames('g1', 'Lidl')).size).toBe(0)
  expect((await fetchRenames(null, 'Lidl')).size).toBe(0)
})

it('saves a rename over the earlier one, and never fails', async () => {
  await saveRenames('g1', 'Lidl', [ITEM])
  const [, rows, options] = db.calls.find(([method]) => method === 'upsert')
  expect(rows).toMatchObject([{ group_id: 'g1', printed_key: 'fr rossa', shop: 'lidl', name: 'Frutti rossi' }])
  expect(options.onConflict).toBe('group_id,printed_key,shop')
  db.answer = () => Promise.reject(new Error('offline'))
  await expect(saveRenames('g1', 'Lidl', [ITEM])).resolves.toBeUndefined()
  db.calls = []
  await saveRenames('g1', 'Lidl', [{ name: 'Typed in' }])
  expect(db.calls).toEqual([])
})
