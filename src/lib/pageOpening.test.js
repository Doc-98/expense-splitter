import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPageOpening, setPageOpening } from './pageOpening'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('how pages open', () => {
  it('is "along" until another is picked', () => {
    expect(getPageOpening()).toBe('along')
    expect(setPageOpening('sheet')).toBe('sheet')
    expect(getPageOpening()).toBe('sheet')
  })

  it('falls back to "along" for anything unknown', () => {
    localStorage.setItem('spesa-page-opening', 'bogus')
    expect(getPageOpening()).toBe('along')
    expect(setPageOpening('bogus')).toBe('along')
  })

  it('works without storage, until a refresh', () => {
    const refuse = () => {
      throw new DOMException('no', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
    expect(getPageOpening()).toBe('along')
    expect(setPageOpening('side')).toBe('side')
    expect(getPageOpening()).toBe('side')
    vi.restoreAllMocks()
    setPageOpening('sheet')
    localStorage.clear()
    expect(getPageOpening()).toBe('along')
  })
})
