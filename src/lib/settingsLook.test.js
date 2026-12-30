import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getSettingsLook, setSettingsLook } from './settingsLook'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it('is the overview until another look is chosen, and remembers which', () => {
  expect(getSettingsLook()).toBe('list')
  expect(setSettingsLook('tiles')).toBe('tiles')
  expect(getSettingsLook()).toBe('tiles')
  expect(Object.values({ ...localStorage })).toEqual(['tiles'])
})

it('takes anything unknown as the overview', () => {
  setSettingsLook('strip')
  localStorage.setItem(Object.keys({ ...localStorage })[0], 'carousel')
  expect(getSettingsLook()).toBe('list')
  expect(setSettingsLook('carousel')).toBe('list')
})

it('lasts until a refresh when nothing can be stored', () => {
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('no', 'SecurityError')
  })
  setSettingsLook('strip')
  expect(getSettingsLook()).toBe('strip')
  spy.mockRestore()
  setSettingsLook('list')
  expect(getSettingsLook()).toBe('list')
})
