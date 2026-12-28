import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { BrowserRouter, useNavigate } from 'react-router-dom'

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

import { listenForBrowserMoves, movementBetween, useShownPage } from './browserMoves'

beforeAll(() => {
  listenForBrowserMoves()
})

beforeEach(() => {
  moves.canGrow.mockReset().mockReturnValue(true)
  moves.isChangingPage.mockReset().mockReturnValue(false)
  moves.closePage.mockReset()
  moves.openPage.mockReset()
  moves.shrinkIntoRow.mockReset()
  moves.growIntoBill.mockReset()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
})

describe('movementBetween (black-box)', () => {
  it('opens and closes a group from the home page', () => {
    expect(movementBetween('/', '/groups/g1')).toEqual({ direction: 'open', page: 'group', id: 'g1' })
    expect(movementBetween('/groups/g1', '/')).toEqual({ direction: 'close', page: 'group', id: 'g1' })
  })

  it('opens and closes Your stats from the home page', () => {
    expect(movementBetween('/', '/stats')).toEqual({ direction: 'open', page: 'your-stats' })
    expect(movementBetween('/stats', '/')).toEqual({ direction: 'close', page: 'your-stats' })
  })

  it('opens and closes every sub-page inside a group', () => {
    const subPages = [
      ['settle-up', 'settle'],
      ['record-payment', 'record'],
      ['history', 'history'],
      ['stats', 'stats'],
      ['settings', 'settings'],
    ]
    for (const [slug, page] of subPages) {
      expect(movementBetween('/groups/g1', `/groups/g1/${slug}`)).toEqual({
        direction: 'open',
        page,
      })
      expect(movementBetween(`/groups/g1/${slug}`, '/groups/g1')).toEqual({
        direction: 'close',
        page,
      })
    }
  })

  it('opens and closes bills inside a group, including forward into a bill and leaving a bill', () => {
    expect(movementBetween('/groups/g1', '/groups/g1/bills/b1')).toEqual({
      direction: 'open',
      page: 'bill',
      id: 'b1',
    })
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1')).toEqual({
      direction: 'close',
      page: 'bill',
      id: 'b1',
    })
  })

  it('opens the reached bill when moving from one bill to another in the same group', () => {
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1/bills/b2')).toEqual({
      direction: 'open',
      page: 'bill',
      id: 'b2',
    })
  })

  it('opens account settings from anywhere and closes back to anywhere', () => {
    for (const other of ['/', '/stats', '/groups/g1', '/groups/g1/stats', '/groups/g1/bills/b1']) {
      expect(movementBetween(other, '/settings')).toEqual({
        direction: 'open',
        page: 'your-settings',
      })
      expect(movementBetween('/settings', other)).toEqual({
        direction: 'close',
        page: 'your-settings',
      })
    }
  })

  it('returns null for the new bill route (bills/new)', () => {
    expect(movementBetween('/groups/g1', '/groups/g1/bills/new')).toBeNull()
    expect(movementBetween('/groups/g1/bills/new', '/groups/g1')).toBeNull()
    expect(movementBetween('/', '/bills/new')).toBeNull()
    expect(movementBetween('/groups/g1/bills/new', '/groups/g1/bills/b1')).toBeNull()
  })

  it('returns null for the same path', () => {
    expect(movementBetween('/', '/')).toBeNull()
    expect(movementBetween('/groups/g1', '/groups/g1')).toBeNull()
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1/bills/b1')).toBeNull()
    expect(movementBetween('/settings', '/settings')).toBeNull()
  })

  it('returns null for non-nested sibling pages or unrelated groups', () => {
    expect(movementBetween('/groups/g1', '/groups/g2')).toBeNull()
    expect(movementBetween('/groups/g1/stats', '/groups/g1/history')).toBeNull()
    expect(movementBetween('/groups/g1/settle-up', '/groups/g1/record-payment')).toBeNull()
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g2/bills/b2')).toBeNull()
    expect(movementBetween('/groups/g1/bills/b1', '/groups/g1/stats')).toBeNull()
    expect(movementBetween('/stats', '/groups/g1')).toBeNull()
  })

  it('returns null for unknown paths', () => {
    expect(movementBetween('/', '/unknown')).toBeNull()
    expect(movementBetween('/groups/g1', '/groups/g1/unknown')).toBeNull()
    expect(movementBetween('/groups/g1/bills/b1/extra', '/groups/g1')).toBeNull()
    expect(movementBetween('/about', '/')).toBeNull()
    expect(movementBetween('', '/')).toBeNull()
  })

  it('handles odd query strings, hashes, and trailing slashes without throwing', () => {
    expect(() => movementBetween('/groups/g1/', '/groups/g1/bills/b1?foo=bar#top')).not.toThrow()
    expect(movementBetween('/groups/g1/', '/groups/g1/')).toBeNull()
    expect(movementBetween('/groups/g1?tab=1', '/groups/g1?tab=2')).toBeNull()
    expect(movementBetween('/groups/g1#a', '/groups/g1#b')).toBeNull()
    expect(movementBetween('/groups/g1/', '/groups/g1/stats?range=month')).toEqual({
      direction: 'open',
      page: 'stats',
    })
  })
})

describe('listenForBrowserMoves + useShownPage (black-box)', () => {
  function ShownHost() {
    useShownPage()
    const navigate = useNavigate()
    return (
      <button type="button" onClick={() => navigate('/groups/g1')}>
        Go
      </button>
    )
  }

  function dispatchPopstate(path, extra = {}) {
    window.history.pushState(null, '', path)
    const event = new PopStateEvent('popstate')
    if ('hasUAVisualTransition' in extra) {
      Object.defineProperty(event, 'hasUAVisualTransition', { value: extra.hasUAVisualTransition })
    }
    act(() => {
      window.dispatchEvent(event)
    })
  }

  it('plays closePage when browser goes back from a group to home', () => {
    window.history.replaceState(null, '', '/groups/g1')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/')
    expect(moves.closePage).toHaveBeenCalledTimes(1)
    expect(moves.closePage.mock.calls[0][0]).toBe('group')
    expect(moves.closePage.mock.calls[0][2]).toBe('g1')
  })

  it('plays shrinkIntoRow when browser goes back from a bill to its group', () => {
    window.history.replaceState(null, '', '/groups/g1/bills/b1')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/groups/g1')
    expect(moves.shrinkIntoRow).toHaveBeenCalledTimes(1)
    expect(moves.shrinkIntoRow.mock.calls[0][0]).toBe('b1')
  })

  it('plays growIntoBill when browser moves forward into a bill', () => {
    window.history.replaceState(null, '', '/groups/g1')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/groups/g1/bills/b1')
    expect(moves.growIntoBill).toHaveBeenCalledTimes(1)
    expect(moves.growIntoBill.mock.calls[0][0]).toBe('b1')
  })

  it('plays openPage when browser moves forward from home to a group', () => {
    window.history.replaceState(null, '', '/')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/groups/g1')
    expect(moves.openPage).toHaveBeenCalledTimes(1)
    expect(moves.openPage.mock.calls[0][0]).toBe('group')
    expect(moves.openPage.mock.calls[0][2]).toBe('g1')
  })

  it('skips movement when popstate reports hasUAVisualTransition: true', () => {
    window.history.replaceState(null, '', '/groups/g1/bills/b1')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/groups/g1', { hasUAVisualTransition: true })
    expect(moves.shrinkIntoRow).not.toHaveBeenCalled()
    expect(moves.closePage).not.toHaveBeenCalled()
    expect(moves.openPage).not.toHaveBeenCalled()
    expect(moves.growIntoBill).not.toHaveBeenCalled()
  })

  it('skips movement when navigating to an unrelated/unknown path', () => {
    window.history.replaceState(null, '', '/groups/g1/stats')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/groups/g1/history')
    expect(moves.closePage).not.toHaveBeenCalled()
    expect(moves.openPage).not.toHaveBeenCalled()
    expect(moves.growIntoBill).not.toHaveBeenCalled()
    expect(moves.shrinkIntoRow).not.toHaveBeenCalled()
  })

  it('skips movement when canGrow() is false', () => {
    moves.canGrow.mockReturnValue(false)
    window.history.replaceState(null, '', '/groups/g1')
    render(
      <BrowserRouter>
        <ShownHost />
      </BrowserRouter>
    )

    dispatchPopstate('/')
    expect(moves.closePage).not.toHaveBeenCalled()
  })
})
