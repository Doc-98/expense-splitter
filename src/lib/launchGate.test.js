import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PAGE_WAIT_MS, holdLaunch, isPageLoading, onceUncovered } from './launchGate'

describe('launchGate', () => {
  it('exposes MAX_PAGE_WAIT_MS as 2500', () => {
    expect(MAX_PAGE_WAIT_MS).toBe(2500)
  })

  it('tracks a single hold and release', () => {
    expect(isPageLoading()).toBe(false)
    const release = holdLaunch()
    expect(isPageLoading()).toBe(true)
    release()
    expect(isPageLoading()).toBe(false)
  })

  it('stays loading until all concurrent holds are released', () => {
    const releaseA = holdLaunch()
    const releaseB = holdLaunch()
    const releaseC = holdLaunch()

    expect(isPageLoading()).toBe(true)
    releaseA()
    expect(isPageLoading()).toBe(true)
    releaseB()
    expect(isPageLoading()).toBe(true)
    releaseC()
    expect(isPageLoading()).toBe(false)
  })

  it('counts calling a release function twice as once', () => {
    const releaseA = holdLaunch()
    const releaseB = holdLaunch()

    releaseA()
    releaseA()
    expect(isPageLoading()).toBe(true)

    releaseB()
    expect(isPageLoading()).toBe(false)

    // Extra release calls must not push count negative
    releaseB()
    const releaseC = holdLaunch()
    expect(isPageLoading()).toBe(true)
    releaseC()
    expect(isPageLoading()).toBe(false)
  })
})

describe('onceUncovered', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })
  const cover = () => {
    document.body.innerHTML = '<div class="launch"></div>'
    return document.querySelector('.launch')
  }

  it('starts at once when nothing is over the page', () => {
    const start = vi.fn()
    onceUncovered(start)
    expect(start).toHaveBeenCalledOnce()
  })

  it('starts once when what is over the page has gone', () => {
    const over = cover()
    const start = vi.fn()
    onceUncovered(start)
    vi.advanceTimersByTime(1000)
    expect(start).not.toHaveBeenCalled()
    over.remove()
    vi.advanceTimersByTime(1000)
    expect(start).toHaveBeenCalledOnce()
  })

  it('never starts once it is called off', () => {
    const over = cover()
    const start = vi.fn()
    onceUncovered(start)()
    over.remove()
    vi.advanceTimersByTime(1000)
    expect(start).not.toHaveBeenCalled()
  })
})
