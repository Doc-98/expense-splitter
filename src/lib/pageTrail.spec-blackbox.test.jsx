import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { BrowserRouter, useLocation } from 'react-router-dom'

const STORAGE_KEY = 'spesa-page-trail'

async function loadFreshTrail() {
  vi.resetModules()
  return import('./pageTrail')
}

function setHistoryIndex(idx) {
  window.history.replaceState(idx === undefined ? null : { idx }, '', window.location.pathname)
}

beforeEach(() => {
  sessionStorage.clear()
  window.history.replaceState({ idx: 0 }, '', '/')
})

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('pageTrail (black-box)', () => {
  it('returns 0 when the target page was never visited or opened directly', async () => {
    const { stepsBackTo, rememberPage } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/groups/g1')
    expect(stepsBackTo('/')).toBe(0)
    expect(stepsBackTo('/groups/g1')).toBe(0)
    expect(stepsBackTo('/stats')).toBe(0)
  })

  it('counts how many steps back a page was, including several pages back', async () => {
    const { rememberPage, stepsBackTo } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/')
    setHistoryIndex(1)
    rememberPage('/groups/g1')
    setHistoryIndex(2)
    rememberPage('/groups/g1/stats')
    setHistoryIndex(3)
    rememberPage('/groups/g1/bills/b1')

    expect(stepsBackTo('/groups/g1/stats')).toBe(1)
    expect(stepsBackTo('/groups/g1')).toBe(2)
    expect(stepsBackTo('/')).toBe(3)
  })

  it('returns the nearest matching page behind when the same page appears twice', async () => {
    const { rememberPage, stepsBackTo } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/groups/g1')
    setHistoryIndex(1)
    rememberPage('/groups/g1/stats')
    setHistoryIndex(2)
    rememberPage('/groups/g1')
    setHistoryIndex(3)
    rememberPage('/groups/g1/settings')

    expect(stepsBackTo('/groups/g1')).toBe(1)
    expect(stepsBackTo('/groups/g1/stats')).toBe(2)
  })

  it('prunes forward entries after going back and opening something else', async () => {
    const { rememberPage, stepsBackTo } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/')
    setHistoryIndex(1)
    rememberPage('/groups/g1')
    setHistoryIndex(2)
    rememberPage('/groups/g1/history')

    // Go back to idx 1 (/groups/g1) and navigate somewhere else at idx 2
    setHistoryIndex(1)
    rememberPage('/groups/g1')
    setHistoryIndex(2)
    rememberPage('/groups/g1/settings')

    expect(stepsBackTo('/groups/g1/history')).toBe(0)
    expect(stepsBackTo('/groups/g1')).toBe(1)
    expect(stepsBackTo('/')).toBe(2)

    // Going further forward to idx 3 must not match pruned history
    setHistoryIndex(3)
    rememberPage('/groups/g1/stats')
    expect(stepsBackTo('/groups/g1/history')).toBe(0)
    expect(stepsBackTo('/groups/g1/settings')).toBe(1)
    expect(stepsBackTo('/groups/g1')).toBe(2)
    expect(stepsBackTo('/')).toBe(3)
  })

  it('treats missing history.state.idx as 0', async () => {
    const { rememberPage, stepsBackTo } = await loadFreshTrail()
    setHistoryIndex(undefined)
    rememberPage('/')
    setHistoryIndex(1)
    rememberPage('/groups/g1')
    expect(stepsBackTo('/')).toBe(1)
  })

  it('persists the trail under spesa-page-trail across module reloads (refresh)', async () => {
    const first = await loadFreshTrail()
    setHistoryIndex(0)
    first.rememberPage('/')
    setHistoryIndex(1)
    first.rememberPage('/groups/g1')
    setHistoryIndex(2)
    first.rememberPage('/groups/g1/bills/b1')

    expect(sessionStorage.getItem(STORAGE_KEY)).toBeTruthy()

    // Simulate page refresh: reload module while history index and sessionStorage remain
    const reloaded = await loadFreshTrail()
    setHistoryIndex(2)
    expect(reloaded.stepsBackTo('/groups/g1')).toBe(1)
    expect(reloaded.stepsBackTo('/')).toBe(2)
  })

  it('keeps working when sessionStorage throws on getItem and setItem', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    const { rememberPage, stepsBackTo } = await loadFreshTrail()
    expect(() => {
      setHistoryIndex(0)
      rememberPage('/')
      setHistoryIndex(1)
      rememberPage('/groups/g1')
    }).not.toThrow()
    expect(stepsBackTo('/')).toBe(1)
  })

  it('keeps working when sessionStorage itself is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('sessionStorage unavailable')
      },
    })
    try {
      const { rememberPage, stepsBackTo } = await loadFreshTrail()
      setHistoryIndex(0)
      rememberPage('/')
      setHistoryIndex(1)
      rememberPage('/groups/g1')
      expect(stepsBackTo('/')).toBe(1)
    } finally {
      if (descriptor) Object.defineProperty(window, 'sessionStorage', descriptor)
    }
  })

  it('useStepBack steps back N entries when the target page is behind', async () => {
    const { rememberPage, useStepBack } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/')
    setHistoryIndex(1)
    rememberPage('/groups/g1')
    setHistoryIndex(2)
    rememberPage('/groups/g1/bills/b1')

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    const { result } = renderHook(() => useStepBack(), {
      wrapper: ({ children }) => <BrowserRouter>{children}</BrowserRouter>,
    })

    act(() => {
      result.current('/groups/g1')
    })
    expect(goSpy).toHaveBeenCalledWith(-1)

    goSpy.mockClear()
    act(() => {
      result.current('/')
    })
    expect(goSpy).toHaveBeenCalledWith(-2)
  })

  it('useStepBack replaces the current entry when the target page is not behind', async () => {
    const { rememberPage, useStepBack } = await loadFreshTrail()
    setHistoryIndex(0)
    rememberPage('/groups/g1/bills/b1')

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    const { result } = renderHook(
      () => ({ stepBack: useStepBack(), location: useLocation() }),
      { wrapper: ({ children }) => <BrowserRouter>{children}</BrowserRouter> }
    )

    act(() => {
      result.current.stepBack('/groups/g1')
    })
    expect(goSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalled()
    expect(result.current.location.pathname).toBe('/groups/g1')
  })
})
