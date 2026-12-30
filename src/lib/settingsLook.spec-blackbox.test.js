import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SETTINGS_LOOKS, getSettingsLook, setSettingsLook } from './settingsLook'

const STORAGE_KEY = 'spesa-settings-look'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
})

describe('settingsLook', () => {
  it('exposes the three layout values: list, strip, tiles', () => {
    const values = Array.isArray(SETTINGS_LOOKS)
      ? SETTINGS_LOOKS.map((entry) => (typeof entry === 'string' ? entry : entry.id ?? entry.value))
      : Object.values(SETTINGS_LOOKS)

    expect(values).toContain('list')
    expect(values).toContain('strip')
    expect(values).toContain('tiles')
    expect(values).toHaveLength(3)
  })

  it('defaults to Overview (list) when nothing is saved', () => {
    expect(getSettingsLook()).toBe('list')
  })

  it('persists each valid look under spesa-settings-look', () => {
    setSettingsLook('strip')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('strip')
    expect(getSettingsLook()).toBe('strip')

    setSettingsLook('tiles')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('tiles')
    expect(getSettingsLook()).toBe('tiles')

    setSettingsLook('list')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('list')
    expect(getSettingsLook()).toBe('list')
  })

  it('falls back to Overview (list) when an unknown value is saved', () => {
    localStorage.setItem(STORAGE_KEY, 'carousel')
    expect(getSettingsLook()).toBe('list')

    localStorage.setItem(STORAGE_KEY, '')
    expect(getSettingsLook()).toBe('list')
  })
})
