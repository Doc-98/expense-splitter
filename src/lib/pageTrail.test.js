import { beforeEach, describe, expect, it, vi } from 'vitest'

let trail
const at = (idx, path) => {
  window.history.replaceState({ idx }, '')
  if (path) trail.rememberPage(path)
}
beforeEach(async () => {
  sessionStorage.clear()
  vi.resetModules()
  trail = await import('./pageTrail')
})

describe('stepsBackTo', () => {
  it('counts the steps to where the page was last on screen', () => {
    at(0, '/')
    at(1, '/groups/g1')
    at(2, '/groups/g1/bills/b1')
    at(3, '/groups/g1/bills/b2')
    expect(trail.stepsBackTo('/groups/g1')).toBe(2)
    expect(trail.stepsBackTo('/')).toBe(3)
    expect(trail.stepsBackTo('/groups/g2')).toBe(0)
  })

  it('looks behind this page only, also after going back', () => {
    at(0, '/')
    at(1, '/groups/g1')
    at(2, '/groups/g1/stats')
    at(1, '/groups/g1')
    expect(trail.stepsBackTo('/groups/g1/stats')).toBe(0)
    expect(trail.stepsBackTo('/groups/g1')).toBe(0)
    expect(trail.stepsBackTo('/')).toBe(1)
  })

  it('is still known after a refresh', async () => {
    at(0, '/')
    at(1, '/groups/g1')
    vi.resetModules()
    trail = await import('./pageTrail')
    expect(trail.stepsBackTo('/')).toBe(1)
  })

  it('knows of nothing on a page opened directly', () => {
    at(0, '/groups/g1/settle-up')
    expect(trail.stepsBackTo('/groups/g1')).toBe(0)
  })
})
