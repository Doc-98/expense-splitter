import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

// The script in index.html that sets the theme before the first paint. It has
// to give the same answer as ThemeProvider, which takes over from it.
const html = readFileSync('index.html', 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]

function themeFor({ stored, blocked, deviceDark }) {
  const storage = {
    getItem: () => {
      if (blocked) throw new Error('blocked')
      return stored ?? null
    },
  }
  new Function('localStorage', 'matchMedia', script)(storage, vi.fn(() => ({ matches: deviceDark })))
  return document.documentElement.getAttribute('data-theme')
}

afterEach(() => document.documentElement.removeAttribute('data-theme'))

it.each([
  [{ stored: 'dark', deviceDark: false }, 'dark'],
  [{ stored: 'light', deviceDark: true }, 'light'],
  [{ stored: 'system', deviceDark: true }, 'dark'],
  [{ deviceDark: true }, 'dark'],
  [{ deviceDark: false }, 'light'],
  [{ blocked: true, deviceDark: true }, 'dark'],
  [{ blocked: true, deviceDark: false }, 'light'],
])('%o opens in %s', (given, theme) => {
  expect(themeFor(given)).toBe(theme)
})
