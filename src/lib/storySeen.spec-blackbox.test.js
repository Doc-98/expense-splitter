import { beforeEach, describe, expect, it } from 'vitest'
import { clearStorySeen, lastStorySeen, rememberStorySeen } from './storySeen'

const KEY = 'spesa-month-story-seen'

beforeEach(() => {
  localStorage.clear()
})

describe('storySeen (motion-and-polish brief)', () => {
  it('stores seen month under spesa-month-story-seen and never moves backwards', () => {
    expect(lastStorySeen()).toBeNull()

    rememberStorySeen('2026-11')
    expect(lastStorySeen()).toBe('2026-11')
    expect(localStorage.getItem(KEY)).toBe('2026-11')

    rememberStorySeen('2026-10')
    expect(lastStorySeen()).toBe('2026-11')

    rememberStorySeen('2026-12')
    expect(lastStorySeen()).toBe('2026-12')
  })

  it('ignores invalid month keys', () => {
    rememberStorySeen('not-a-month')
    expect(lastStorySeen()).toBeNull()

    rememberStorySeen('2026-11')
    rememberStorySeen('2026-13')
    expect(lastStorySeen()).toBe('2026-11')
  })

  it('clears the stored month with clearStorySeen', () => {
    rememberStorySeen('2026-11')
    clearStorySeen()
    expect(lastStorySeen()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
