import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTapRun, isSecretUnlocked, setSecretUnlocked } from './secretSettings'

const STORAGE_KEY = 'spesa-secret-settings'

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
  setSecretUnlocked(false)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('secretSettings storage', () => {
  it('is locked by default when nothing is stored', () => {
    expect(isSecretUnlocked()).toBe(false)
  })

  it('stores "on" when unlocked and removes the key when hidden', () => {
    setSecretUnlocked(true)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('on')
    expect(isSecretUnlocked()).toBe(true)

    setSecretUnlocked(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(isSecretUnlocked()).toBe(false)
  })

  it('treats any stored value other than "on" as locked', () => {
    for (const val of ['true', 'off', '1', '', 'ON']) {
      localStorage.setItem(STORAGE_KEY, val)
      expect(isSecretUnlocked()).toBe(false)
    }
  })

  it('keeps the section unlocked for the session without throwing when storage is blocked', () => {
    blockStorage()
    expect(() => isSecretUnlocked()).not.toThrow()
    expect(isSecretUnlocked()).toBe(false)

    expect(() => setSecretUnlocked(true)).not.toThrow()
    expect(isSecretUnlocked()).toBe(true)

    expect(() => setSecretUnlocked(false)).not.toThrow()
    expect(isSecretUnlocked()).toBe(false)
  })
})

describe('createTapRun', () => {
  it('returns true only on the 7th tap by default (6 taps do not unlock)', () => {
    let t = 0
    const tap = createTapRun(7, 1000, () => t)

    for (let i = 1; i <= 6; i++) {
      t += 200
      expect(tap(true)).toBe(false)
    }
    t += 200
    expect(tap(true)).toBe(true)

    // Further taps right after do not fire immediately again
    for (let i = 1; i <= 6; i++) {
      t += 200
      expect(tap(true)).toBe(false)
    }
  })

  it('treats taps exactly 1000ms apart as in a row', () => {
    let t = 1000
    const tap = createTapRun(7, 1000, () => t)

    for (let i = 1; i <= 6; i++) {
      expect(tap(true)).toBe(false)
      t += 1000
    }
    expect(tap(true)).toBe(true)
  })

  it('restarts the count when the gap exceeds 1000ms', () => {
    let t = 0
    const tap = createTapRun(7, 1000, () => t)

    for (let i = 1; i <= 6; i++) {
      t += 100
      expect(tap(true)).toBe(false)
    }
    // Pause just over 1 second: this tap becomes tap 1 of a fresh run
    t += 1001
    expect(tap(true)).toBe(false)

    for (let i = 2; i <= 6; i++) {
      t += 100
      expect(tap(true)).toBe(false)
    }
    t += 100
    expect(tap(true)).toBe(true)
  })

  it('restarts the count when a tap hits something else (hit = false)', () => {
    let t = 0
    const tap = createTapRun(7, 1000, () => t)

    for (let i = 1; i <= 5; i++) {
      t += 100
      expect(tap(true)).toBe(false)
    }
    t += 100
    expect(tap(false)).toBe(false)

    // Needs a full 7 consecutive hits again
    for (let i = 1; i <= 6; i++) {
      t += 100
      expect(tap(true)).toBe(false)
    }
    t += 100
    expect(tap(true)).toBe(true)
  })

  it('uses Date.now() by default so fake timers control the gap', () => {
    vi.useFakeTimers()
    const tap = createTapRun()

    for (let i = 1; i <= 5; i++) {
      expect(tap(true)).toBe(false)
      vi.advanceTimersByTime(500)
    }
    expect(tap(true)).toBe(false)
    // Gap > 1000ms resets
    vi.advanceTimersByTime(1001)
    expect(tap(true)).toBe(false)

    for (let i = 2; i <= 6; i++) {
      vi.advanceTimersByTime(1000)
      expect(tap(true)).toBe(false)
    }
    vi.advanceTimersByTime(1000)
    expect(tap(true)).toBe(true)
  })

  it('supports custom tap count and gap duration', () => {
    let t = 0
    const tap = createTapRun(3, 400, () => t)

    expect(tap(true)).toBe(false)
    t += 400
    expect(tap(true)).toBe(false)
    t += 401
    expect(tap(true)).toBe(false)
    t += 400
    expect(tap(true)).toBe(false)
    t += 400
    expect(tap(true)).toBe(true)
  })
})
