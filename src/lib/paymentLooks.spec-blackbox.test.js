import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getHistoryLook,
  getPaymentLook,
  HISTORY_LOOKS,
  PAYMENT_LOOKS,
  setHistoryLook,
  setPaymentLook,
} from './paymentLooks'

const PAYMENT_KEY = 'spesa-payment-look'
const HISTORY_KEY = 'spesa-history-look'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('paymentLooks (brief point 33)', () => {
  it('exposes the supported look constants', () => {
    expect(PAYMENT_LOOKS.map((l) => (typeof l === 'string' ? l : l.id))).toEqual(['faces', 'slip', 'circle'])
    expect(HISTORY_LOOKS.map((l) => (typeof l === 'string' ? l : l.id))).toEqual(['months', 'roll'])
  })

  it('defaults to faces and months when nothing is stored', () => {
    expect(getPaymentLook()).toBe('faces')
    expect(getHistoryLook()).toBe('months')
  })

  it('persists and reads back valid looks from localStorage', () => {
    setPaymentLook('slip')
    expect(localStorage.getItem(PAYMENT_KEY)).toBe('slip')
    expect(getPaymentLook()).toBe('slip')

    setPaymentLook('circle')
    expect(localStorage.getItem(PAYMENT_KEY)).toBe('circle')
    expect(getPaymentLook()).toBe('circle')

    setHistoryLook('roll')
    expect(localStorage.getItem(HISTORY_KEY)).toBe('roll')
    expect(getHistoryLook()).toBe('roll')

    setHistoryLook('months')
    expect(localStorage.getItem(HISTORY_KEY)).toBe('months')
    expect(getHistoryLook()).toBe('months')
  })

  it('treats unknown stored values as the default', () => {
    localStorage.setItem(PAYMENT_KEY, 'unknown-look')
    localStorage.setItem(HISTORY_KEY, 'nonsense')
    expect(getPaymentLook()).toBe('faces')
    expect(getHistoryLook()).toBe('months')
  })

  it('does not throw when localStorage is blocked', () => {
    const refuse = () => {
      throw new DOMException('Blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)

    expect(getPaymentLook()).toBe('faces')
    expect(getHistoryLook()).toBe('months')
    expect(() => setPaymentLook('circle')).not.toThrow()
    expect(() => setHistoryLook('roll')).not.toThrow()
  })
})
