import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const { load } = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('../lib/pageChunks', () => ({ pageChunks: { settle: load } }))

import BackButton from './BackButton'
import PageLink from './PageLink'

let transitions
beforeEach(() => {
  transitions = 0
  load.mockReset().mockResolvedValue({})
  document.startViewTransition = (update) => {
    transitions += 1
    const updated = Promise.resolve(update())
    return { ready: Promise.reject(new Error('skipped')), finished: updated }
  }
})
afterEach(() => {
  cleanup()
  delete document.startViewTransition
})

const show = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<PageLink page="settle" to="/settle">Settle up</PageLink>} />
        <Route path="/settle" element={<BackButton page="settle" to="/" />} />
      </Routes>
    </MemoryRouter>
  )

describe('PageLink', () => {
  it('opens with a movement on a tap, once the page has its code, and closes with one', async () => {
    show()
    fireEvent.click(screen.getByText('Settle up'), { detail: 1 })
    fireEvent.click(await screen.findByRole('link', { name: 'Back' }), { detail: 1 })
    expect(load).toHaveBeenCalledOnce()
    expect(await screen.findByText('Settle up')).toBeInTheDocument()
    expect(transitions).toBe(2)
  })

  it('opens once on a double tap', async () => {
    let update
    document.startViewTransition = (callback) => {
      transitions += 1
      update = callback // the browser takes a moment to call it
      return { ready: Promise.reject(new Error('skipped')), finished: new Promise(() => {}) }
    }
    show()
    fireEvent.click(screen.getByText('Settle up'), { detail: 1 })
    fireEvent.click(screen.getByText('Settle up'), { detail: 2 })
    await waitFor(() => expect(transitions).toBe(1))
    await new Promise((resolve) => setTimeout(resolve))
    expect(transitions).toBe(1)
    act(() => void update())
    expect(await screen.findByRole('link', { name: 'Back' })).toBeInTheDocument()
  })

  it('stays an ordinary link to the page you are on', () => {
    window.history.replaceState(null, '', '/settle')
    show()
    fireEvent.click(screen.getByText('Settle up'), { detail: 1 })
    window.history.replaceState(null, '', '/')
    expect(load).not.toHaveBeenCalled()
  })

  it('just changes page from the keyboard', async () => {
    show()
    fireEvent.click(screen.getByText('Settle up'), { detail: 0 })
    fireEvent.click(await screen.findByRole('link', { name: 'Back' }), { detail: 0 })
    expect(await screen.findByText('Settle up')).toBeInTheDocument()
    expect(transitions).toBe(0)
  })

  it("just changes page when its code won't load", async () => {
    load.mockRejectedValue(new Error('offline'))
    show()
    fireEvent.click(screen.getByText('Settle up'), { detail: 1 })
    expect(await screen.findByRole('link', { name: 'Back' })).toBeInTheDocument()
    expect(transitions).toBe(0)
  })

  it('takes the place of a page that was opened directly', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/', '/settle']}>
        <Routes>
          <Route path="/" element={<p>Home</p>} />
          <Route path="/settle" element={<BackButton to="/" />} />
        </Routes>
      </MemoryRouter>
    )
    fireEvent.click(container.querySelector('a'), { detail: 0 })
    expect(await screen.findByText('Home')).toBeInTheDocument()
  })

  it('is still a link, for a new tab', () => {
    render(<MemoryRouter><BackButton to="/groups/g1" /></MemoryRouter>)
    const link = screen.getByRole('link', { name: 'Back' })
    expect(link).toHaveAttribute('href', '/groups/g1')
    // Not taken over (jsdom goes nowhere).
    expect(fireEvent.click(link, { detail: 1, ctrlKey: true })).toBe(true)
  })

  it('goes back with onClick where there is no fixed place to go to', () => {
    const goBack = vi.fn()
    render(
      <MemoryRouter>
        <BackButton page="settle" onClick={goBack} />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Back' }), { detail: 0 })
    expect(goBack).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }), { detail: 1 })
    expect(goBack).toHaveBeenCalledTimes(2)
  })
})
