import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import BackButton from './BackButton'
import { rememberPage } from '../lib/pageTrail'

function setIdx(idx, path) {
  window.history.replaceState({ idx }, '', path)
}

function PathReadout() {
  const { pathname } = useLocation()
  return <div data-testid="path">{pathname}</div>
}

beforeEach(() => {
  sessionStorage.clear()
  window.history.replaceState({ idx: 0 }, '', '/')
})

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('BackButton (black-box)', () => {
  it('renders a link named "Back" by default when given `to`', () => {
    render(
      <BrowserRouter>
        <BackButton to="/groups/g1" />
      </BrowserRouter>
    )
    const link = screen.getByRole('link', { name: 'Back' })
    expect(link).toHaveAttribute('href', '/groups/g1')
  })

  it('uses custom `label` for the link accessible name', () => {
    render(
      <BrowserRouter>
        <BackButton to="/groups/g1" label="Group" />
      </BrowserRouter>
    )
    const link = screen.getByRole('link', { name: 'Group' })
    expect(link).toHaveAttribute('href', '/groups/g1')
  })

  it('renders a button and calls onClick when given only `onClick`', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <BrowserRouter>
        <BackButton onClick={onClick} label="Close" />
      </BrowserRouter>
    )
    const btn = screen.getByRole('button', { name: 'Close' })
    await user.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('steps back in history (even several pages back) when `to` is behind', async () => {
    const user = userEvent.setup()
    setIdx(10, '/')
    rememberPage('/')
    setIdx(11, '/groups/g1')
    rememberPage('/groups/g1')
    setIdx(12, '/groups/g1/stats')
    rememberPage('/groups/g1/stats')
    setIdx(13, '/groups/g1/bills/b1')
    rememberPage('/groups/g1/bills/b1')

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {})

    render(
      <BrowserRouter>
        <BackButton to="/groups/g1" />
      </BrowserRouter>
    )

    await user.click(screen.getByRole('link', { name: 'Back' }))
    expect(goSpy).toHaveBeenCalledWith(-2)
  })

  it('replaces the current history entry when `to` is not behind (opened directly)', async () => {
    const user = userEvent.setup()
    setIdx(0, '/groups/g1/bills/b1')
    rememberPage('/groups/g1/bills/b1')

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    const replaceSpy = vi.spyOn(window.history, 'replaceState')

    render(
      <BrowserRouter>
        <PathReadout />
        <Routes>
          <Route path="/groups/g1/bills/b1" element={<BackButton to="/groups/g1" />} />
          <Route path="/groups/g1" element={<div>Group screen</div>} />
        </Routes>
      </BrowserRouter>
    )

    await user.click(screen.getByRole('link', { name: 'Back' }))
    expect(goSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalled()
    expect(screen.getByTestId('path')).toHaveTextContent('/groups/g1')
  })

  it('does not hijack modifier-key or middle-click new-tab navigation', () => {
    setIdx(0, '/')
    rememberPage('/')
    setIdx(1, '/groups/g1')
    rememberPage('/groups/g1')

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    const pushSpy = vi.spyOn(window.history, 'pushState')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')

    render(
      <BrowserRouter>
        <BackButton to="/" />
      </BrowserRouter>
    )

    const link = screen.getByRole('link', { name: 'Back' })
    for (const init of [
      { ctrlKey: true, button: 0 },
      { metaKey: true, button: 0 },
      { shiftKey: true, button: 0 },
      { altKey: true, button: 0 },
      { button: 1 },
    ]) {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ...init })
      fireEvent(link, ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(goSpy).not.toHaveBeenCalled()
    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
  })
})
