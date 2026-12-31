// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: mockRpc,
  },
}))

import { asPayments, turnIntoPayments, turnIntoBills, sayRealBills } from './turnedBills'

beforeEach(() => {
  mockRpc.mockReset()
})

describe('asPayments', () => {
  it('returns an empty array for empty input', () => {
    expect(asPayments([])).toEqual([])
  })

  it('pairs each bill id with a distinct non-empty payment id', () => {
    const ids = ['b1', 'b2', 'b3', 'b4']
    const first = asPayments(ids)
    const second = asPayments(ids)

    expect(first).toHaveLength(ids.length)
    expect(first.map((entry) => entry.bill_id)).toEqual(ids)
    for (const entry of first) {
      expect(typeof entry.payment_id).toBe('string')
      expect(entry.payment_id.length).toBeGreaterThan(0)
    }

    const allPaymentIds = [...first, ...second].map((entry) => entry.payment_id)
    expect(new Set(allPaymentIds).size).toBe(allPaymentIds.length)
  })
})

describe('turnIntoPayments', () => {
  it('calls the turn_into_payments RPC with target_group_id and turning payload', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const turning = [
      { bill_id: 'b1', payment_id: 'p1' },
      { bill_id: 'b2', payment_id: 'p2' },
    ]
    await turnIntoPayments('g1', turning)
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('turn_into_payments', {
      target_group_id: 'g1',
      turning,
    })
  })

  it('throws an error keeping the database error code', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'One of the bills changed', code: 'P0001' },
    })
    await expect(turnIntoPayments('g1', [{ bill_id: 'b1', payment_id: 'p1' }])).rejects.toMatchObject({
      code: 'P0001',
    })
  })

  it('propagates a network rejection', async () => {
    mockRpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(turnIntoPayments('g1', [{ bill_id: 'b1', payment_id: 'p1' }])).rejects.toThrow('Failed to fetch')
  })
})

describe('turnIntoBills', () => {
  it('calls the turn_into_bills RPC with target_group_id and payment_ids payload', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    await turnIntoBills('g1', ['p1', 'p2'])
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('turn_into_bills', {
      target_group_id: 'g1',
      payment_ids: ['p1', 'p2'],
    })
  })

  it('throws an error keeping the database error code', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'Payment not found', code: '22023' },
    })
    await expect(turnIntoBills('g1', ['p1'])).rejects.toMatchObject({
      code: '22023',
    })
  })

  it('propagates a network rejection', async () => {
    mockRpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(turnIntoBills('g1', ['p1'])).rejects.toThrow('Failed to fetch')
  })
})

describe('sayRealBills', () => {
  it('is exported as a function accepting (groupId, billIds, real)', () => {
    // Backing table/RPC is not specified in docs/brief/payments-among-your-bills.md.
    expect(typeof sayRealBills).toBe('function')
  })
})
