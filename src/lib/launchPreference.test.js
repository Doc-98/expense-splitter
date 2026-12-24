import { afterEach, expect, it, vi } from 'vitest'
import { getLaunchLook, setLaunchLook } from './launchPreference'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('is the split until something else is chosen', () => {
  expect(getLaunchLook()).toBe('split')
  setLaunchLook('name')
  expect(getLaunchLook()).toBe('name')
})

it('falls back to the split for an unknown or unreadable value', () => {
  localStorage.setItem('spesa-launch-look', 'fireworks')
  expect(getLaunchLook()).toBe('split')
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(getLaunchLook()).toBe('split')
})
