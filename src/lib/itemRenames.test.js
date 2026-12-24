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

it('waits for names still being saved before reading them', async () => {
  let saved
  db.answer = () => new Promise((resolve) => (saved = resolve))
  const saving = saveRenames('g1', 'Lidl', [ITEM])
  await saveRenames('g1', 'Lidl', []) // nothing to save, but the first still is
  const reading = fetchRenames('g1', 'Lidl')
  await new Promise((resolve) => setTimeout(resolve))
  expect(db.calls.map(([method]) => method)).toEqual(['upsert'])
  db.answer = async () => ({ data: [{ printed_key: 'fr rossa', shop: 'lidl', name: 'Frutti rossi' }], error: null })
  saved({ error: null })
  await saving
  expect((await reading).get('fr rossa')).toBe('Frutti rossi')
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
