import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { announceAddedBill, clearAddedBill, expireAddedBill, useAddedBill } from './addedBill'

const bill = (id) => ({ id, groupId: 'g1', title: id, total: 5 })
const shown = () => renderHook(() => useAddedBill('g1')).result.current

describe('a bill just added', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    clearAddedBill()
    vi.useRealTimers()
  })

  it('is news once, even when its page is left before the time is up', () => {
    announceAddedBill(bill('a'))
    const { unmount } = renderHook(() => useAddedBill('g1'))
    expireAddedBill(6000)
    unmount()
    act(() => vi.advanceTimersByTime(6000))
    expect(shown()).toBeNull()
  })

  it('belongs to its own group only', () => {
    announceAddedBill(bill('a'))
    expect(renderHook(() => useAddedBill('g2')).result.current).toBeNull()
  })

  it('gives the next bill its own full time', () => {
    announceAddedBill(bill('a'))
    expireAddedBill(6000)
    vi.advanceTimersByTime(5000)
    announceAddedBill(bill('b'))
    expireAddedBill(6000)
    vi.advanceTimersByTime(5000)
    expect(shown()?.id).toBe('b')
  })
})
