import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'

let trail
const at = (idx, path) => {
  window.history.replaceState({ idx }, '')
  if (path) trail.rememberPage(path)
}
afterEach(() => vi.restoreAllMocks())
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

  it('finds the nearest of two', () => {
    at(0, '/groups/g1')
    at(1, '/groups/g1/stats')
    at(2, '/groups/g1')
    at(3, '/groups/g1/settings')
    expect(trail.stepsBackTo('/groups/g1')).toBe(1)
  })

  it('still knows the page in between after going forward over it', () => {
    at(0, '/')
    at(1, '/groups/g1')
    at(2, '/groups/g1/bills/b1')
    at(0, '/')
    at(2, '/groups/g1/bills/b1')
    expect(trail.stepsBackTo('/groups/g1')).toBe(1)
  })

  it('forgets what was further on once something else is opened', () => {
    at(0, '/')
    at(1, '/groups/g1')
    at(2, '/groups/g1/history')
    at(1, '/groups/g1')
    at(2, '/groups/g1/settings')
    at(3, '/groups/g1/stats')
    expect(trail.stepsBackTo('/groups/g1/history')).toBe(0)
    expect(trail.stepsBackTo('/groups/g1')).toBe(2)
  })

  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError')
    })
    at(0, '/')
    at(1, '/groups/g1')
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

describe('in the app', () => {
  let app
  function Page() {
    const location = useLocation()
    trail.rememberPage(location.pathname)
    app = { go: useNavigate(), back: trail.useStepBack(), save: trail.useReturnWithNotice() }
    return <p>{[location.pathname, location.state?.notice].filter(Boolean).join(' ')}</p>
  }
  const start = (path) => {
    window.history.replaceState(null, '', path)
    render(<BrowserRouter><Page /></BrowserRouter>)
  }
  const visit = (path) => act(async () => app.go(path))
  beforeEach(() => {
    window.scrollTo = vi.fn()
  })
  afterEach(cleanup)

  it('the arrow goes back over the pages in between', async () => {
    start('/')
    const first = window.history.state.idx
    await visit('/groups/g1')
    await visit('/groups/g1/bills/b1')
    await visit('/groups/g1/bills/b2')
    await act(async () => app.back('/groups/g1'))
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    expect(window.history.state.idx).toBe(first + 1)
  })

  it('the arrow takes the place of a page opened directly', async () => {
    start('/groups/g1/bills/b1')
    const { idx } = window.history.state
    await act(async () => app.back('/groups/g1'))
    expect(screen.getByText('/groups/g1')).toBeInTheDocument()
    expect(window.history.state.idx).toBe(idx)
  })

  it('saving goes back to the group with its notice, at the top, and the group is there once', async () => {
    start('/')
    await visit('/groups/g1')
    await visit('/groups/g1/record-payment')
    act(() => app.save('/groups/g1', 'Payment recorded.'))
    // The ink is over it: no movement for this step.
    expect(trail.isReturningUnseen()).toBe(true)
    expect(await screen.findByText('/groups/g1 Payment recorded.')).toBeInTheDocument()
    expect(trail.isReturningUnseen()).toBe(false)
    await vi.waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 0))
    await act(async () => window.history.back())
    expect(await screen.findByText('/')).toBeInTheDocument()
  })

  it('saving on a form opened directly puts the group in its place', async () => {
    start('/groups/g1/record-payment')
    const { idx } = window.history.state
    await act(async () => app.save('/groups/g1', 'Payment recorded.'))
    expect(screen.getByText('/groups/g1 Payment recorded.')).toBeInTheDocument()
    expect(window.history.state.idx).toBe(idx)
    expect(trail.isReturningUnseen()).toBe(false)
  })
})
