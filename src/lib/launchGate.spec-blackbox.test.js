import { describe, expect, it } from 'vitest'
import { MAX_PAGE_WAIT_MS, holdLaunch, isPageLoading } from './launchGate'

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
