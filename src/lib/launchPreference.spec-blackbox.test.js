import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getLaunchLook, setLaunchLook, LAUNCH_LOOKS } from './launchPreference'

const STORAGE_KEY = 'spesa-launch-look'

function blockStorage() {
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse)
}

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('launchPreference', () => {
  it('exports LAUNCH_LOOKS with two looks', () => {
    expect(LAUNCH_LOOKS).toBeTruthy()
    expect(LAUNCH_LOOKS).toHaveLength(2)
  })

  it('defaults to "split" when nothing is stored', () => {
    expect(getLaunchLook()).toBe('split')
  })

  it('reads "split" and "name" from localStorage', () => {
    localStorage.setItem(STORAGE_KEY, 'split')
    expect(getLaunchLook()).toBe('split')

    localStorage.setItem(STORAGE_KEY, 'name')
    expect(getLaunchLook()).toBe('name')
  })

  it('falls back to "split" for any unknown stored value', () => {
    for (const bad of ['', 'fade', 'SPLIT', 'Name', 'still', 'null']) {
      localStorage.setItem(STORAGE_KEY, bad)
      expect(getLaunchLook()).toBe('split')
    }
  })

  it('saves and returns "name" or "split" under spesa-launch-look', () => {
    expect(setLaunchLook('name')).toBe('name')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('name')
    expect(getLaunchLook()).toBe('name')

    expect(setLaunchLook('split')).toBe('split')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('split')
    expect(getLaunchLook()).toBe('split')
  })

  it('saves and returns "split" when given an unknown look', () => {
    setLaunchLook('name')
    expect(setLaunchLook('unknown')).toBe('split')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('split')
    expect(getLaunchLook()).toBe('split')

    expect(setLaunchLook(undefined)).toBe('split')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('split')

    expect(setLaunchLook(null)).toBe('split')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('split')
  })

  it('does not throw and uses "split" when localStorage is blocked', () => {
    blockStorage()
    expect(() => getLaunchLook()).not.toThrow()
    expect(getLaunchLook()).toBe('split')
    expect(() => setLaunchLook('name')).not.toThrow()
    expect(() => setLaunchLook('bogus')).not.toThrow()
    expect(getLaunchLook()).toBe('split')
  })
})
