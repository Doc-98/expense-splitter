import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'

const moves = vi.hoisted(() => ({
  canGrow: vi.fn(),
  isChangingPage: vi.fn(),
  closePage: vi.fn(),
  openPage: vi.fn(),
  shrinkIntoRow: vi.fn(),
  growIntoBill: vi.fn(),
  growsOn: () => false,
}))
vi.mock('./pageGrowth', () => moves)

import BackButton from '../components/BackButton'
import { listenForBrowserMoves, movementBetween, useShownPage } from './browserMoves'

describe('movementBetween', () => {
  it('closes a page towards the one it is inside', () => {
    expect(movementBetween('/groups/g1/settle-up', '/groups/g1')).toEqual({ direction: 'close', page: 'settle', id: undefined })
    expect(movementBetween('/groups/g1', '/')).toEqual({ direction: 'close', page: 'group', id: 'g1' })
    expect(movementBetween('/stats', '/')).toEqual({ direction: 'close', page: 'your-stats', id: undefined })
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1')).toEqual({ direction: 'close', page: 'bill', id: 'b1' })
  })
  it('opens one again when back leads into it', () => {
    expect(movementBetween('/groups/g1', '/groups/g1/history')).toEqual({ direction: 'open', page: 'history', id: undefined })
    expect(movementBetween('/', '/groups/g1')).toEqual({ direction: 'open', page: 'group', id: 'g1' })
  })
  it('has the account settings open from, and close to, anywhere', () => {
    expect(movementBetween('/settings', '/groups/g1/stats')).toMatchObject({ direction: 'close', page: 'your-settings' })
    expect(movementBetween('/groups/g1', '/settings')).toMatchObject({ direction: 'open', page: 'your-settings' })
  })
  it('goes from one bill to another in the same group', () => {
    expect(movementBetween('/groups/g1/bills/b2', '/groups/g1/bills/b1')).toEqual({ direction: 'open', page: 'bill', id: 'b1' })
    expect(movementBetween('/groups/g1/bills/b2', '/groups/g2/bills/b1')).toBeNull()
  })
  it('leaves everything else alone', () => {
    expect(movementBetween('/groups/g1', '/groups/g1')).toBeNull()
    expect(movementBetween('/groups/g1/settle-up', '/groups/g2')).toBeNull()
    expect(movementBetween('/groups/g1/settle-up', '/')).toBeNull()
    expect(movementBetween('/groups/g1/bills/new', '/groups/g1')).toBeNull()
    expect(movementBetween('/groups/g1/import', '/groups/g1')).toBeNull()
    expect(movementBetween('/about', '/')).toBeNull()
  })
})

describe("the browser's own back", () => {
  let go
  // As in main.jsx, once and ahead of the router.
  let eventProps = {}
  beforeAll(() => {
    window.addEventListener('popstate', (e) => Object.defineProperties(e, eventProps))
    listenForBrowserMoves()
  })
  function Page() {
    useShownPage()
    go = useNavigate()
    const { pathname } = useLocation()
    return <><p>{pathname}</p><BackButton to="/groups/g1" /></>
  }
  const visit = async (path, options) => {
    act(() => void go(path, options))
    await screen.findByText(path)
  }
  beforeEach(async () => {
    vi.clearAllMocks()
    eventProps = {}
    moves.canGrow.mockReturnValue(true)
    moves.isChangingPage.mockReturnValue(false)
    window.history.replaceState(null, '', '/')
    render(<BrowserRouter><Page /></BrowserRouter>)
    await visit('/groups/g1')
  })
  afterEach(cleanup)
  const back = () => act(async () => window.history.back())

  it('starts the movement, which then changes the page, once', async () => {
    await back()
    await vi.waitFor(() => expect(moves.closePage).toHaveBeenCalled())
    expect(moves.closePage).toHaveBeenCalledExactlyOnceWith('group', expect.any(Function), 'g1')
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    act(() => moves.closePage.mock.calls[0][1]())
    expect(await screen.findByText('/')).toBeInTheDocument()
    expect(moves.closePage).toHaveBeenCalledOnce()
  })

  it.each([
    ['with less motion asked for', () => moves.canGrow.mockReturnValue(false)],
    ['when a back arrow is already doing it', () => moves.isChangingPage.mockReturnValue(true)],
  ])('just changes the page %s', async (_, set) => {
    set()
    await back()
    expect(await screen.findByText('/')).toBeInTheDocument()
    expect(moves.closePage).not.toHaveBeenCalled()
  })

  it('leads to the same page after the back arrow as without it', async () => {
    moves.canGrow.mockReturnValue(false)
    await visit('/groups/g1/settle-up')
    fireEvent.click(screen.getByRole('link', { name: 'Back' }))
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    await back()
    expect(await screen.findByText('/')).toBeInTheDocument()
  })

  it("leaves a swipe to the phone's own movement", async () => {
    await visit('/groups/g1/history')
    eventProps = { hasUAVisualTransition: { value: true } }
    await back()
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    expect(moves.closePage).not.toHaveBeenCalled()
  })
})
