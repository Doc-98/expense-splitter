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
  openNewBill: vi.fn(),
  closeNewBill: vi.fn(),
  growsOn: () => false,
}))
vi.mock('./pageGrowth', () => moves)

import BackButton from '../components/BackButton'
import { listenForBrowserMoves, movementBetween, useShownPage } from './browserMoves'
import { useReturnWithNotice } from './pageTrail'

describe('movementBetween', () => {
  it('closes a page towards the one it is inside', () => {
    expect(movementBetween('/groups/g1/settle-up', '/groups/g1')).toEqual({ direction: 'close', page: 'settle', id: undefined })
    expect(movementBetween('/groups/g1', '/')).toEqual({ direction: 'close', page: 'group', id: 'g1' })
    expect(movementBetween('/stats', '/')).toEqual({ direction: 'close', page: 'your-stats', id: undefined })
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1')).toEqual({ direction: 'close', page: 'bill', id: 'b1' })
  })
  it('knows every page of a group', () => {
    for (const [address, page] of [['settle-up', 'settle'], ['record-payment', 'record'], ['history', 'history'], ['stats', 'stats'], ['settings', 'settings']])
      expect(movementBetween('/groups/g1', `/groups/g1/${address}`)).toMatchObject({ direction: 'open', page })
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
  it('takes a new bill back to where its + is', () => {
    expect(movementBetween('/groups/g1/bills/new', '/groups/g1')).toMatchObject({ direction: 'close', page: 'new-bill' })
    expect(movementBetween('/bills/new', '/')).toMatchObject({ direction: 'close', page: 'new-bill' })
    expect(movementBetween('/groups/g1', '/groups/g1/bills/new')).toMatchObject({ direction: 'open', page: 'new-bill' })
    expect(movementBetween('/bills/new', '/groups/g1')).toBeNull()
  })
  it('takes a new bill away when a bill shows in its place, beside the list', () => {
    expect(movementBetween('/groups/g1/bills/new', '/groups/g1/bills/b1')).toMatchObject({ direction: 'close', page: 'new-bill' })
  })
  it('leaves everything else alone', () => {
    expect(movementBetween('/groups/g1', '/groups/g1')).toBeNull()
    expect(movementBetween('/groups/g1/settle-up', '/groups/g2')).toBeNull()
    expect(movementBetween('/groups/g1/settle-up', '/')).toBeNull()
    expect(movementBetween('/groups/g1/import', '/groups/g1')).toBeNull()
    expect(movementBetween('/about', '/')).toBeNull()
  })
})

describe("the browser's own back", () => {
  let go
  let save
  // As in main.jsx, once and ahead of the router.
  let eventProps = {}
  beforeAll(() => {
    window.addEventListener('popstate', (e) => Object.defineProperties(e, eventProps))
    listenForBrowserMoves()
  })
  function Page() {
    useShownPage()
    go = useNavigate()
    save = useReturnWithNotice()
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

  it('has a bill shrink into its row, and grow again going forward', async () => {
    await visit('/groups/g1/bills/b1')
    await back()
    await vi.waitFor(() => expect(moves.shrinkIntoRow).toHaveBeenCalledExactlyOnceWith('b1', expect.any(Function)))
    act(() => moves.shrinkIntoRow.mock.calls[0][1]())
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    await act(async () => window.history.forward())
    await vi.waitFor(() => expect(moves.growIntoBill).toHaveBeenCalledExactlyOnceWith('b1', expect.any(Function)))
    act(() => moves.growIntoBill.mock.calls[0][1]())
    expect(await screen.findByText('/groups/g1/bills/b1')).toBeInTheDocument()
  })

  it('has a new bill go back into the +', async () => {
    await visit('/groups/g1/bills/new')
    await back()
    await vi.waitFor(() => expect(moves.closeNewBill).toHaveBeenCalledExactlyOnceWith(expect.any(Function)))
    act(() => moves.closeNewBill.mock.calls[0][0]())
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    await act(async () => window.history.forward())
    await vi.waitFor(() => expect(moves.openNewBill).toHaveBeenCalledOnce())
  })

  it.each([
    ['holds the old page still until it has been left', true],
    ['leaves the new page where it was put', false],
  ])('%s', async (_, waiting) => {
    window.scrollTo = vi.fn()
    window.scrollY = 300
    // Moving by the time the browser scrolls, or over already.
    moves.closePage.mockImplementationOnce(() => {
      moves.isChangingPage.mockReturnValue(waiting)
      window.scrollY = 0
    })
    await back()
    await vi.waitFor(() => expect(moves.closePage).toHaveBeenCalled())
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(window.scrollTo.mock.calls).toEqual(waiting ? [[0, 300]] : [])
    window.scrollY = 0
  })

  it('leaves out the step back after saving, which the ink covers', async () => {
    await visit('/groups/g1/record-payment')
    act(() => save('/groups/g1', 'Payment recorded.'))
    expect(await screen.findByText('/groups/g1')).toBeInTheDocument()
    expect(moves.closePage).not.toHaveBeenCalled()
    await back()
    await vi.waitFor(() => expect(moves.closePage).toHaveBeenCalledExactlyOnceWith('group', expect.any(Function), 'g1'))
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
