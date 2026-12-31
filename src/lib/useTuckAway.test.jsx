import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useTuckAway } from './useTuckAway'

const PAGE = 3000
function scrollTo(...places) {
  act(() => {
    for (const y of places) {
      vi.stubGlobal('scrollY', y)
      window.dispatchEvent(new Event('scroll'))
    }
  })
}

beforeEach(() => {
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(PAGE)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('goes while scrolling down, and comes back on the way up', () => {
  const { result } = renderHook(useTuckAway)
  expect(result.current).toBe(false)
  scrollTo(10, 60, 80)
  expect(result.current).toBe(true)
  scrollTo(300, 290)
  expect(result.current).toBe(true)
  scrollTo(270)
  expect(result.current).toBe(false)
  // A finger that trembles changes nothing.
  scrollTo(280, 272, 284)
  expect(result.current).toBe(false)
})

it('is there at the top and at the very end', () => {
  const { result } = renderHook(useTuckAway)
  scrollTo(100, 200, 400)
  expect(result.current).toBe(true)
  scrollTo(700, 1000, 1300, 1600, 1900, 2190)
  expect(result.current).toBe(false)
  scrollTo(2100, 1900, 1950)
  expect(result.current).toBe(true)
  scrollTo(1600, 1300, 1000, 700, 400, 100, -20)
  expect(result.current).toBe(false)
})

it('stays when the page is put back where it was', () => {
  const { result } = renderHook(useTuckAway)
  scrollTo(900)
  expect(result.current).toBe(false)
  scrollTo(1500)
  expect(result.current).toBe(false)
  scrollTo(1530)
  expect(result.current).toBe(true)
})
