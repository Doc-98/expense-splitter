import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import PageLink from './PageLink'
import { isTravelling, pageArrived, travelEnded } from '../lib/pageGrowth'

let trips
let reducedMotion

function mockMatchMedia() {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') && reducedMotion,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function PathReadout() {
  const { pathname } = useLocation()
  return <div data-testid="path">{pathname}</div>
}

function renderLinks(initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <PathReadout />
      <PageLink to="/stats" page="stats">
        Your stats
      </PageLink>
      <PageLink to="/settings" page="settings">
        Settings
      </PageLink>
      <PageLink to={initialPath} page="home">
        Same page
      </PageLink>
      <Routes>
        <Route path="/" element={<div>Home</div>} />
        <Route path="/stats" element={<div>Stats</div>} />
        <Route path="/settings" element={<div>Settings</div>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  trips = []
  reducedMotion = false
  mockMatchMedia()
  document.startViewTransition = (update) => {
    const trip = { updated: update() }
    trip.finished = new Promise((resolve) => {
      trip.finish = resolve
    })
    trips.push(trip)
    return { ready: Promise.reject(new Error('skipped')), finished: trip.finished }
  }
})

afterEach(async () => {
  trips.forEach((t) => t.finish())
  await new Promise((resolve) => setTimeout(resolve))
  delete document.startViewTransition
  delete window.matchMedia
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('PageLink (black-box)', () => {
  it('renders a standard link pointing to `to`', () => {
    renderLinks('/')
    const link = screen.getByRole('link', { name: 'Your stats' })
    expect(link).toHaveAttribute('href', '/stats')
  })

  it('navigates directly without movement on modifier keys, middle click, or keyboard click (detail: 0)', () => {
    renderLinks('/')
    const link = screen.getByRole('link', { name: 'Your stats' })

    // Modifier clicks and middle click must not be intercepted
    for (const init of [
      { metaKey: true, button: 0 },
      { ctrlKey: true, button: 0 },
      { shiftKey: true, button: 0 },
      { altKey: true, button: 0 },
      { button: 1 },
    ]) {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...init })
      fireEvent(link, ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(trips).toHaveLength(0)

    // Keyboard activation (detail: 0) navigates directly without movement
    fireEvent.click(link, { button: 0, detail: 0 })
    expect(trips).toHaveLength(0)
    expect(screen.getByTestId('path')).toHaveTextContent('/stats')
  })

  it('navigates directly without movement when prefers-reduced-motion is set', () => {
    reducedMotion = true
    mockMatchMedia()
    renderLinks('/')

    fireEvent.click(screen.getByRole('link', { name: 'Your stats' }), { button: 0, detail: 1 })
    expect(trips).toHaveLength(0)
    expect(screen.getByTestId('path')).toHaveTextContent('/stats')
  })

  it('does not move when tapping a link to the page you are already on', async () => {
    renderLinks('/')
    fireEvent.click(screen.getByRole('link', { name: 'Same page' }), { button: 0, detail: 1 })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(trips).toHaveLength(0)
    expect(isTravelling()).toBe(false)
  })

  it('opens the page only once on a double tap', async () => {
    renderLinks('/')
    const link = screen.getByRole('link', { name: 'Your stats' })

    fireEvent.click(link, { button: 0, detail: 1 })
    fireEvent.click(link, { button: 0, detail: 1 })

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300))
    })
    expect(trips.length).toBeLessThanOrEqual(1)
    expect(screen.getByTestId('path')).toHaveTextContent('/stats')
    pageArrived()
    trips.forEach((t) => t.finish())
    await travelEnded()
  })
})
