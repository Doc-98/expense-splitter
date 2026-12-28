import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPageOpening, PAGE_OPENINGS, setPageOpening } from './pageOpening'

const STORAGE_KEY = 'spesa-page-opening'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('pageOpening (black-box)', () => {
  it('exposes the three documented page openings in order', () => {
    expect(PAGE_OPENINGS).toEqual(['along', 'sheet', 'side'])
  })

  it('defaults to "along" when nothing is stored', () => {
    expect(getPageOpening()).toBe('along')
  })

  it('stores and reads back each valid opening under spesa-page-opening', () => {
    for (const way of ['sheet', 'side', 'along']) {
      const kept = setPageOpening(way)
      expect(kept).toBe(way)
      expect(getPageOpening()).toBe(way)
      expect(localStorage.getItem(STORAGE_KEY)).toBe(way)
    }
  })

  it('treats an unknown stored value as "along"', () => {
    localStorage.setItem(STORAGE_KEY, 'spin')
    expect(getPageOpening()).toBe('along')

    localStorage.setItem(STORAGE_KEY, '')
    expect(getPageOpening()).toBe('along')

    localStorage.setItem(STORAGE_KEY, 'ALONG')
    expect(getPageOpening()).toBe('along')
  })

  it('falls back to "along" and returns "along" when setting an unknown value', () => {
    setPageOpening('sheet')
    const kept = setPageOpening('zoom')
    expect(kept).toBe('along')
    expect(getPageOpening()).toBe('along')
  })

  it('works in memory when localStorage throws on getItem and setItem', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    expect(() => getPageOpening()).not.toThrow()
    expect(getPageOpening()).toBe('along')

    expect(() => setPageOpening('side')).not.toThrow()
    expect(setPageOpening('side')).toBe('side')
    expect(getPageOpening()).toBe('side')
  })

  it('still works when global localStorage getter throws (unavailable)', async () => {
    vi.resetModules()
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('localStorage unavailable')
      },
    })
    try {
      const mod = await import('./pageOpening')
      expect(mod.getPageOpening()).toBe('along')
      expect(mod.setPageOpening('sheet')).toBe('sheet')
      expect(mod.getPageOpening()).toBe('sheet')
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })
})
