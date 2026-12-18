import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider } from './ThemeProvider'
import { useTheme } from './ThemeContext'

// The browser/status bar colour comes from styles.css's --browser-bar for
// the theme actually shown; a stand-in stylesheet with the same shape.
const BAR_CSS = ':root { --browser-bar: #2A6253; } [data-theme="dark"] { --browser-bar: #111C17; }'

let style
let metas
let setMode
function Grab() {
  setMode = useTheme().setMode
  return null
}

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  style = document.createElement('style')
  style.textContent = BAR_CSS
  document.head.append(style)
  metas = ['(prefers-color-scheme: light)', '(prefers-color-scheme: dark)'].map((media, i) => {
    const m = document.createElement('meta')
    m.name = 'theme-color'
    m.media = media
    m.content = i ? '#111C17' : '#2A6253'
    document.head.append(m)
    return m
  })
})

afterEach(() => {
  style.remove()
  metas.forEach((m) => m.remove())
  document.documentElement.removeAttribute('data-theme')
})

describe('browser bar colour', () => {
  it('follows the theme shown, whatever the OS prefers', () => {
    render(
      <ThemeProvider>
        <Grab />
      </ThemeProvider>,
    )
    // OS is light (matchMedia false) and nothing is stored: light theme, green bar
    expect(metas.map((m) => m.content)).toEqual(['#2A6253', '#2A6253'])

    // An explicit Dark in Settings wins over the light OS
    act(() => setMode('dark'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(metas.map((m) => m.content)).toEqual(['#111C17', '#111C17'])

    act(() => setMode('light'))
    expect(metas.map((m) => m.content)).toEqual(['#2A6253', '#2A6253'])
  })
})

describe('ThemeProvider / useTheme memoization', () => {
  it('keeps context value and function references stable across unrelated parent re-renders', async () => {
    const snapshots = []

    function Consumer() {
      const ctx = useTheme()
      snapshots.push(ctx)
      return <span data-testid="theme">{String(ctx.theme ?? ctx.resolvedTheme ?? '')}</span>
    }

    function Harness() {
      const [tick, setTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender {tick}
          </button>
          <ThemeProvider>
            <Consumer />
          </ThemeProvider>
        </div>
      )
    }

    const user = userEvent.setup()
    render(<Harness />)
    const first = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const second = snapshots[snapshots.length - 1]

    await user.click(screen.getByRole('button', { name: /Rerender/ }))
    const third = snapshots[snapshots.length - 1]

    expect(second).toBe(first)
    expect(third).toBe(first)
    for (const [key, fn] of Object.entries(first)) {
      if (typeof fn === 'function') {
        expect(second[key]).toBe(fn)
        expect(third[key]).toBe(fn)
      }
    }
  })
})
