import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTapRun, isSecretUnlocked, SECRET_TAP_GAP_MS, setSecretUnlocked } from './secretSettings'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('createTapRun', () => {
  function setup() {
    let time = 0
    const tap = createTapRun(7, SECRET_TAP_GAP_MS, () => time)
    return { tap, after: (ms) => (time += ms) }
  }

  it('is complete on the seventh tap, not before', () => {
    const { tap } = setup()
    const results = Array.from({ length: 7 }, () => tap(true))
    expect(results).toEqual([false, false, false, false, false, false, true])
  })

  it('starts over after a tap on something else', () => {
    const { tap } = setup()
    for (let i = 0; i < 6; i++) tap(true)
    tap(false)
    expect(tap(true)).toBe(false)
  })

  it('starts over after a long pause', () => {
    const { tap, after } = setup()
    for (let i = 0; i < 6; i++) tap(true)
    after(SECRET_TAP_GAP_MS + 1)
    expect(tap(true)).toBe(false)
  })
})

describe('the unlocked state', () => {
  it('is remembered, and can be undone', () => {
    expect(isSecretUnlocked()).toBe(false)
    setSecretUnlocked(true)
    expect(isSecretUnlocked()).toBe(true)
    setSecretUnlocked(false)
    expect(isSecretUnlocked()).toBe(false)
  })

  it('stays hidden when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(isSecretUnlocked()).toBe(false)
  })
})
