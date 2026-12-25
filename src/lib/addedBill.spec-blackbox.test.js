import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { announceAddedBill, clearAddedBill, expireAddedBill, useAddedBill } from './addedBill'

beforeEach(() => {
  clearAddedBill()
})

afterEach(() => {
  clearAddedBill()
  vi.useRealTimers()
})

describe('addedBill (motion-and-polish brief)', () => {
  it('returns the announced bill only for its own group', () => {
    const bill = { id: 'bill-1', groupId: 'g-1', title: 'Dinner', total: '€42.00' }
    announceAddedBill(bill)

    const { result: matching } = renderHook(() => useAddedBill('g-1'))
    const { result: other } = renderHook(() => useAddedBill('g-2'))

    expect(matching.current).toMatchObject(bill)
    expect(other.current).toBeNull()
  })

  it('clears immediately with clearAddedBill', () => {
    announceAddedBill({ id: 'bill-1', groupId: 'g-1', title: 'Coffee', total: '€4.50' })
    const { result } = renderHook(() => useAddedBill('g-1'))
    expect(result.current).not.toBeNull()

    act(() => clearAddedBill())
    expect(result.current).toBeNull()
  })

  it('expires after the requested delay so leaving early does not re-announce later', () => {
    vi.useFakeTimers()
    announceAddedBill({ id: 'bill-1', groupId: 'g-1', title: 'Groceries', total: '€30.00' })
    const { result } = renderHook(() => useAddedBill('g-1'))
    expect(result.current).not.toBeNull()

    act(() => {
      expireAddedBill(3000)
      vi.advanceTimersByTime(2999)
    })
    expect(result.current).not.toBeNull()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBeNull()
  })
})
