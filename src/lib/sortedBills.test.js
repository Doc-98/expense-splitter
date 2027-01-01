import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCategories, saveCategories } from './sortedBills'

const db = vi.hoisted(() => ({ asked: [], answer: null, changeListed: vi.fn() }))
vi.mock('./turnedBills', () => ({ AT_ONCE: 100, changeListed: db.changeListed }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => ({
      update(values) {
        const asked = { table, values }
        db.asked.push(asked)
        const query = {
          in: (_, ids) => ((asked.ids = ids), query),
          is: (column, value) => ((asked.only = [column, value]), query),
          eq: (column, value) => ((column === 'group_id' ? (asked.groupId = value) : (asked.only = [column, value])), query),
          select: async () => db.answer(asked),
        }
        return query
      },
    }),
  },
}))

const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => `b${from + i}`)
const allOf = ({ ids: asked }) => ({ data: asked.map((id) => ({ id })), error: null })

beforeEach(() => {
  db.asked = []
  db.answer = allOf
  db.changeListed.mockReset()
})

describe('saving what was sorted', () => {
  it('sets each category on its bills, in this group and only where there is none yet', async () => {
    const { done, failed, error } = await saveCategories('g', new Map([['food', ['b1', 'b2']], ['home', ['b3']]]))
    expect(db.asked).toEqual([
      { table: 'bills', groupId: 'g', values: { category_id: 'food' }, ids: ['b1', 'b2'], only: ['category_id', null] },
      { table: 'bills', groupId: 'g', values: { category_id: 'home' }, ids: ['b3'], only: ['category_id', null] },
    ])
    expect([...done]).toEqual([['food', ['b1', 'b2']], ['home', ['b3']]])
    expect(failed.size).toBe(0)
    expect(error).toBeNull()
  })

  it('goes in parts, and says which bills didn’t go through', async () => {
    db.answer = (asked) => (asked.ids.includes('b100') ? { data: null, error: { message: 'no' } } : allOf(asked))
    const { done, failed, error } = await saveCategories('g', new Map([['food', ids(150)]]))
    expect(db.asked.map((a) => a.ids.length)).toEqual([100, 50])
    expect(done.get('food')).toEqual(ids(100))
    expect([...failed]).toEqual(ids(50, 100))
    expect(error.message).toBe('no')
  })

  it('takes a lost connection as a part that failed', async () => {
    db.answer = () => Promise.reject(new TypeError('Failed to fetch'))
    const { done, failed, error } = await saveCategories('g', new Map([['food', ['b1']]]))
    expect(done.size).toBe(0)
    expect([...failed]).toEqual(['b1'])
    expect(error.message).toBe('Failed to fetch')
  })

  it('leaves out a bill somebody else sorted meanwhile, and keeps the list in step', async () => {
    db.answer = () => ({ data: [{ id: 'b1' }], error: null })
    const { done, failed } = await saveCategories('g', new Map([['food', ['b1', 'b2']]]))
    expect(done.get('food')).toEqual(['b1'])
    expect(failed.size).toBe(0)
    const [groupId, change] = db.changeListed.mock.calls[0]
    expect(groupId).toBe('g')
    expect(change([{ id: 'b1', category_id: null }, { id: 'b2', category_id: 'theirs' }])).toEqual([
      { id: 'b1', category_id: 'food' },
      { id: 'b2', category_id: 'theirs' },
    ])
  })
})

it('takes a category back only where it’s still the one saved', async () => {
  const { done } = await clearCategories('g', new Map([['food', ['b1']]]))
  expect(db.asked).toEqual([{ table: 'bills', groupId: 'g', values: { category_id: null }, ids: ['b1'], only: ['category_id', 'food'] }])
  expect(done.get('food')).toEqual(['b1'])
  expect(db.changeListed.mock.calls[0][1]([{ id: 'b1', category_id: 'food' }])).toEqual([{ id: 'b1', category_id: null }])
})
