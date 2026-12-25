import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import LaunchAnimation from './LaunchAnimation'

function mockReducedMotion(reduced) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
}

/**
 * Installs a controllable Element.prototype.animate stub.
 * Each call creates a handle with `finished`, `cancel`, `resolve`, `reject`.
 */
function installAnimateStub() {
  const calls = []
  const original = Element.prototype.animate
  Element.prototype.animate = function animate(keyframes, options) {
    let resolve
    let reject
    let settled = false
    const finished = new Promise((res, rej) => {
      resolve = (v) => {
        if (!settled) {
          settled = true
          res(v)
        }
      }
      reject = (e) => {
        if (!settled) {
          settled = true
          rej(e)
        }
      }
    })
    // Prevent unhandled rejection warnings when a test rejects on purpose
    finished.catch(() => {})
    const cancel = vi.fn(() => {
      if (!settled) {
        settled = true
        reject(new DOMException('Animation aborted', 'AbortError'))
      }
    })
    const entry = { el: this, keyframes, options, finished, cancel, resolve, reject, isSettled: () => settled }
    calls.push(entry)
    return { finished, cancel, play: vi.fn(), pause: vi.fn(), finish: () => resolve() }
  }

  return {
    calls,
    restore() {
      if (original === undefined) {
        delete Element.prototype.animate
      } else {
        Element.prototype.animate = original
      }
    },
    async finishAll(maxRounds = 12) {
      for (let round = 0; round < maxRounds; round++) {
        await act(async () => {
          let progressed = false
          for (const entry of calls) {
            const isInfinite = entry.options && entry.options.iterations === Infinity
            if (!entry.isSettled() && !isInfinite) {
              entry.resolve()
              progressed = true
            }
          }
          if (!progressed) {
            vi.advanceTimersByTime(1000)
          }
          await Promise.resolve()
          await Promise.resolve()
        })
      }
    },
    async rejectAll(err = new Error('boom')) {
      await act(async () => {
        for (const entry of calls) {
          if (!entry.isSettled()) entry.reject(err)
        }
        await Promise.resolve()
        await Promise.resolve()
      })
    },
  }
}

async function flush(ms = 2000, steps = 5) {
  for (let i = 0; i < steps; i++) {
    await act(async () => {
      vi.advanceTimersByTime(ms)
      await Promise.resolve()
      await Promise.resolve()
    })
  }
}

const getLaunch = () => document.body.querySelector('.launch')

let originalAnimate
let animateStub

beforeEach(() => {
  vi.useFakeTimers()
  originalAnimate = Element.prototype.animate
  mockReducedMotion(false)
  animateStub = null
})

afterEach(() => {
  cleanup()
  if (animateStub) animateStub.restore()
  else if (originalAnimate === undefined) delete Element.prototype.animate
  else Element.prototype.animate = originalAnimate
  document.body.querySelectorAll('.app-header-wordmark').forEach((el) => el.remove())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LaunchAnimation', () => {
  it('renders .launch into document.body with aria-hidden="true" and data-look matching look', () => {
    animateStub = installAnimateStub()
    const { container } = render(<LaunchAnimation look="split" onDone={vi.fn()} />)
    const cover = getLaunch()
    expect(cover).not.toBeNull()
    expect(container.querySelector('.launch')).toBeNull()
    expect(document.body.contains(cover)).toBe(true)
    expect(cover).toHaveAttribute('aria-hidden', 'true')
    expect(cover).toHaveAttribute('data-look', 'split')
  })

  it('plays "split" and calls onDone once when finished', async () => {
    animateStub = installAnimateStub()
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'split')
    expect(animateStub.calls.length).toBeGreaterThan(0)

    await animateStub.finishAll()
    await flush(1000, 3)

    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('plays "name" when no header wordmark is present and finishes once', async () => {
    animateStub = installAnimateStub()
    const onDone = vi.fn()
    render(<LaunchAnimation look="name" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'name')
    await act(async () => {
      vi.advanceTimersByTime(100)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(animateStub.calls.length).toBeGreaterThan(0)

    await animateStub.finishAll()
    await flush(1000, 3)

    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('plays "name" with a header wordmark and leaves the wordmark visible afterwards', async () => {
    animateStub = installAnimateStub()
    const wordmark = document.createElement('span')
    wordmark.className = 'app-header-wordmark'
    wordmark.textContent = 'Spesa'
    document.body.appendChild(wordmark)

    const onDone = vi.fn()
    render(<LaunchAnimation look="name" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'name')
    await animateStub.finishAll()
    await flush(1000, 3)

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(getComputedStyle(wordmark).visibility).not.toBe('hidden')
    expect(getComputedStyle(wordmark).opacity).not.toBe('0')
  })

  it('keeps the header wordmark visible when "name" is cancelled on unmount', async () => {
    animateStub = installAnimateStub()
    const wordmark = document.createElement('span')
    wordmark.className = 'app-header-wordmark'
    wordmark.textContent = 'Spesa'
    document.body.appendChild(wordmark)

    const onDone = vi.fn()
    const { unmount } = render(<LaunchAnimation look="name" isReady={() => false} onDone={onDone} />)

    await act(async () => {
      vi.advanceTimersByTime(500)
      await Promise.resolve()
    })
    unmount()

    expect(getComputedStyle(wordmark).visibility).not.toBe('hidden')
    expect(getComputedStyle(wordmark).opacity).not.toBe('0')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('uses data-look="still" when prefers-reduced-motion is on', async () => {
    animateStub = installAnimateStub()
    mockReducedMotion(true)
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'still')
    await animateStub.finishAll()
    await flush(1000, 3)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('uses data-look="still" for "name" when prefers-reduced-motion is on', async () => {
    animateStub = installAnimateStub()
    mockReducedMotion(true)
    const onDone = vi.fn()
    render(<LaunchAnimation look="name" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'still')
    await animateStub.finishAll()
    await flush(1000, 3)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('uses data-look="still" and still completes when Element.prototype.animate is unavailable', async () => {
    delete Element.prototype.animate
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'still')
    await flush(1000, 4)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('plays "still" when look="still" even with animation support and motion allowed', async () => {
    animateStub = installAnimateStub()
    const onDone = vi.fn()
    render(<LaunchAnimation look="still" onDone={onDone} />)

    expect(getLaunch()).toHaveAttribute('data-look', 'still')
    await animateStub.finishAll()
    await flush(1000, 3)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('waits indefinitely while isReady() returns false (no built-in 2.5s limit)', async () => {
    animateStub = installAnimateStub()
    let ready = false
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" isReady={() => ready} onDone={onDone} />)

    // Advance well past 2500ms while resolving any intro (non-infinite) animations
    await animateStub.finishAll(6)
    await flush(2000, 5)

    expect(getLaunch()).not.toBeNull()
    expect(onDone).not.toHaveBeenCalled()

    ready = true
    await animateStub.finishAll(12)
    await flush(1000, 4)

    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('waits indefinitely in "still" mode while isReady() returns false', async () => {
    delete Element.prototype.animate
    let ready = false
    const onDone = vi.fn()
    render(<LaunchAnimation look="still" isReady={() => ready} onDone={onDone} />)

    await flush(2000, 5)
    expect(getLaunch()).not.toBeNull()
    expect(onDone).not.toHaveBeenCalled()

    ready = true
    await flush(1000, 4)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('calls onDone even if an animation fails (rejects)', async () => {
    animateStub = installAnimateStub()
    const onDone = vi.fn()
    render(<LaunchAnimation look="split" isReady={() => true} onDone={onDone} />)

    await animateStub.rejectAll(new Error('Web Animation failed'))
    await flush(1000, 4)

    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('keeps the header wordmark visible if "name" animation fails', async () => {
    animateStub = installAnimateStub()
    const wordmark = document.createElement('span')
    wordmark.className = 'app-header-wordmark'
    wordmark.textContent = 'Spesa'
    document.body.appendChild(wordmark)

    const onDone = vi.fn()
    render(<LaunchAnimation look="name" isReady={() => true} onDone={onDone} />)

    await act(async () => {
      vi.advanceTimersByTime(100)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(animateStub.calls.length).toBeGreaterThan(0)
    await animateStub.rejectAll(new Error('Web Animation failed'))
    await flush(1000, 4)

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(getComputedStyle(wordmark).visibility).not.toBe('hidden')
    expect(getComputedStyle(wordmark).opacity).not.toBe('0')
  })

  it('cancels playing animations and does not call onDone when unmounted early', async () => {
    animateStub = installAnimateStub()
    const onDone = vi.fn()
    const { unmount } = render(<LaunchAnimation look="split" isReady={() => false} onDone={onDone} />)

    expect(animateStub.calls.length).toBeGreaterThan(0)
    unmount()

    expect(getLaunch()).toBeNull()
    expect(animateStub.calls.some((c) => c.cancel.mock.calls.length > 0)).toBe(true)
    await flush(1000, 3)
    expect(onDone).not.toHaveBeenCalled()
  })
})
