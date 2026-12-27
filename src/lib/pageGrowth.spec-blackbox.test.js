import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  billGrowsOn,
  growIntoBill,
  growsOn,
  isGrowingInto,
  shrinkIntoRow,
} from './pageGrowth'

const originalWidth = window.innerWidth
const originalMatchMedia = window.matchMedia
const originalStartViewTransition = document.startViewTransition

function setViewport(width, reducedMotion = false) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.matchMedia = vi.fn((query) => {
    const min = query.match(/min-width:\s*(\d+)px/)
    const max = query.match(/max-width:\s*(\d+)px/)
    const matches = query.includes('reduce')
      ? reducedMotion
      : min
        ? width >= Number(min[1])
        : max
          ? width <= Number(max[1])
          : false
    return {
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }
  })
}

function clickEvent(overrides = {}) {
  return {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    detail: 1,
    ...overrides,
  }
}

beforeEach(() => {
  setViewport(390, false)
  document.startViewTransition = vi.fn((cb) => {
    cb()
    return { ready: Promise.resolve(), finished: Promise.resolve(), updateCallbackDone: Promise.resolve() }
  })
})

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  window.matchMedia = originalMatchMedia
  document.startViewTransition = originalStartViewTransition
})

describe('growsOn and billGrowsOn', () => {
  it('allows animation on a plain phone click with View Transitions available', () => {
    expect(growsOn(clickEvent())).toBe(true)
    expect(billGrowsOn(clickEvent())).toBe(true)
  })

  it('skips animation for modifier keys, non-primary button, prevented events, and keyboard activation', () => {
    const cases = [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
      { button: 2 },
      { defaultPrevented: true },
      { detail: 0 },
    ]
    const failures = []
    for (const overrides of cases) {
      if (growsOn(clickEvent(overrides))) failures.push(`growsOn(${JSON.stringify(overrides)})`)
      if (billGrowsOn(clickEvent(overrides))) failures.push(`billGrowsOn(${JSON.stringify(overrides)})`)
    }
    expect(failures).toEqual([])
  })

  it('skips animation for reduced motion or browsers without View Transitions', () => {
    setViewport(390, true)
    expect(growsOn(clickEvent())).toBe(false)
    expect(billGrowsOn(clickEvent())).toBe(false)

    setViewport(390, false)
    delete document.startViewTransition
    expect(growsOn(clickEvent())).toBe(false)
    expect(billGrowsOn(clickEvent())).toBe(false)
  })

  it('does not animate opening a bill from 1024px wide and up', () => {
    setViewport(1023, false)
    expect(billGrowsOn(clickEvent())).toBe(true)
    setViewport(1024, false)
    expect(billGrowsOn(clickEvent())).toBe(false)
  })
})

describe('growIntoBill and shrinkIntoRow', () => {
  it('always calls changePage exactly once even without View Transitions or with reduced motion', () => {
    delete document.startViewTransition
    const onGrow = vi.fn()
    const onShrink = vi.fn()

    growIntoBill('bill-1', onGrow)
    shrinkIntoRow('bill-1', onShrink)

    expect(onGrow).toHaveBeenCalledTimes(1)
    expect(onShrink).toHaveBeenCalledTimes(1)
    expect(isGrowingInto('bill-1')).toBe(false)

    setViewport(390, true)
    document.startViewTransition = vi.fn((cb) => {
      cb()
      return { ready: Promise.resolve(), finished: Promise.resolve(), updateCallbackDone: Promise.resolve() }
    })
    const onReduced = vi.fn()
    growIntoBill('bill-2', onReduced)
    expect(onReduced).toHaveBeenCalledTimes(1)
  })

  it('tracks isGrowingInto only while the transition is active', async () => {
    let finish
    document.startViewTransition = vi.fn((cb) => {
      cb()
      return {
        ready: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
        finished: new Promise((resolve) => {
          finish = resolve
        }),
      }
    })
    const changePage = vi.fn()
    growIntoBill('bill-42', changePage)

    expect(changePage).toHaveBeenCalledTimes(1)
    expect(isGrowingInto('bill-42')).toBe(true)
    expect(isGrowingInto('bill-99')).toBe(false)

    finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(isGrowingInto('bill-42')).toBe(false)
  })
})
