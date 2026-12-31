import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpc, updates, answer } = vi.hoisted(() => ({ rpc: vi.fn(), updates: [], answer: { error: null } }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc,
    from: (table) => ({
      update: (payload) => ({
        in: async (column, ids) => {
          updates.push({ table, payload, column, ids })
          return answer
        },
      }),
    }),
  },
}))

import { groupViewCache } from './groupViewCache'
import { asPayments, sayRealBills, turnIntoBills, turnIntoPayments } from './turnedBills'

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null })
  updates.length = 0
  answer.error = null
  groupViewCache.clear()
  groupViewCache.set('g', { group: { id: 'g' }, bills: [{ id: 'b1' }, { id: 'b2' }] })
})

describe('turning bills into payments', () => {
  it('names each payment itself, and takes the bills off the group’s list', async () => {
    const turning = asPayments(['b1'])
    expect(turning).toEqual([{ bill_id: 'b1', payment_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }])
    await turnIntoPayments('g', turning)
    expect(rpc).toHaveBeenCalledWith('turn_into_payments', { target_group_id: 'g', turning })
    expect(groupViewCache.get('g')).toEqual({ group: { id: 'g' }, bills: [{ id: 'b2' }] })
  })

  it('leaves the list alone when it did not happen', async () => {
    rpc.mockResolvedValue({ error: Object.assign(new Error('no'), { code: 'P0001' }) })
    await expect(turnIntoPayments('g', asPayments(['b1']))).rejects.toMatchObject({ message: 'no', code: 'P0001' })
    await expect(turnIntoBills('g', ['p1'])).rejects.toThrow('no')
    expect(groupViewCache.get('g').bills).toHaveLength(2)
  })
})

describe('sayRealBills', () => {
  it('remembers any number of them, a hundred at a time', async () => {
    await sayRealBills('g', ['b1', ...Array.from({ length: 149 }, (_, i) => `x${i}`)])
    expect(updates.map((u) => [u.table, u.payload, u.column, u.ids.length])).toEqual([
      ['bills', { real_bill: true }, 'id', 100],
      ['bills', { real_bill: true }, 'id', 50],
    ])
    expect(groupViewCache.get('g').bills).toEqual([{ id: 'b1', real_bill: true }, { id: 'b2' }])
  })

  it('has nothing to say about none', async () => {
    await sayRealBills('g', [])
    expect(updates).toEqual([])
  })
})
