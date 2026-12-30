import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getHistoryLook,
  getPaymentLook,
  HISTORY_LOOKS,
  PAYMENT_LOOKS,
  setHistoryLook,
  setPaymentLook,
} from './paymentLooks'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe.each([
  ['Record a payment', getPaymentLook, setPaymentLook, PAYMENT_LOOKS, 'faces', 'spesa-payment-look'],
  ['History', getHistoryLook, setHistoryLook, HISTORY_LOOKS, 'months', 'spesa-history-look'],
])('the look of %s', (_page, get, set, looks, first, key) => {
  it('starts on the default and remembers each choice', () => {
    expect(get()).toBe(first)
    for (const look of looks) {
      expect(set(look)).toBe(look)
      expect(get()).toBe(look)
      expect(localStorage.getItem(key)).toBe(look)
    }
  })

  it('takes anything it doesn’t know as the default', () => {
    localStorage.setItem(key, 'hologram')
    expect(get()).toBe(first)
    expect(set('hologram')).toBe(first)
  })

  it('keeps the choice until a refresh when the device won’t save it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    set(looks.at(-1))
    expect(get()).toBe(looks.at(-1))
    vi.restoreAllMocks()
    set(first)
    expect(get()).toBe(first)
  })
})
