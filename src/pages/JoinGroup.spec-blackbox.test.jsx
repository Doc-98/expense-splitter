import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import JoinGroup from './JoinGroup'

const { mockRpc, mockFrom } = vi.hoisted(() => ({ mockRpc: vi.fn(), mockFrom: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc, from: mockFrom } }))

const originalMatchMedia = window.matchMedia
const originalAnimate = Element.prototype.animate
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

function setReducedMotion(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function makeChain(listResult, singleResult = listResult) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    is: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => Promise.resolve(singleResult),
    maybeSingle: () => Promise.resolve(singleResult),
    then: (onFulfilled, onRejected) => Promise.resolve(listResult).then(onFulfilled, onRejected),
  }
  return chain
}

function GroupDest() {
  const loc = useLocation()
  return (
    <div data-testid="group-dest">
      Group {loc.pathname}
      <div data-testid="group-state">{JSON.stringify(loc.state ?? null)}</div>
    </div>
  )
}

function renderJoin(code = 'abc123', { strict = false } = {}) {
  const tree = (
    <AuthContext.Provider
      value={{
        session: { user: { id: 'user-nina', email: 'nina@example.com' } },
        user: { id: 'user-nina', email: 'nina@example.com' },
        displayName: 'Nina',
        avatarIcon: null,
      }}
    >
      <MemoryRouter initialEntries={[`/join/${code}`]}>
        <Routes>
          <Route path="/join/:code" element={<JoinGroup />} />
          <Route path="/groups/:groupId" element={<GroupDest />} />
          <Route path="/" element={<div data-testid="home">Home</div>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  setOnline(true)
  setReducedMotion(false)
  Element.prototype.animate = vi.fn(() => ({
    finished: Promise.resolve(),
    cancel: vi.fn(),
    onfinish: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))

  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'join_group_by_code') {
      return { data: 'g1', error: null }
    }
    throw new Error(`unexpected rpc: ${fn}`)
  })

  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'group_members') {
      // single/maybeSingle (membership check) returns null; list select returns members.
      return makeChain(
        {
          data: [
            { id: 'm1', name: 'Marta', avatar_icon: null, user_id: 'u1', active: true },
            { id: 'm2', name: 'Luca', avatar_icon: null, user_id: 'u2', active: true },
            { id: 'm-nina', name: 'Nina', avatar_icon: null, user_id: 'user-nina', active: true },
          ],
          error: null,
        },
        { data: null, error: null }
      )
    }
    if (table === 'groups') {
      // Under RLS, a group you are not a member of yet is invisible.
      return makeChain({ data: [], error: null }, { data: null, error: null })
    }
    return makeChain({ data: [], error: null }, { data: null, error: null })
  })
})

afterEach(() => {
  document.body.innerHTML = ''
  window.matchMedia = originalMatchMedia
  Element.prototype.animate = originalAnimate
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('JoinGroup', () => {
  it('opens the group directly with no scene, no welcome, and no write when already a member', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return makeChain({ data: { id: 'g1', name: 'Household' }, error: null })
      if (table === 'group_members') {
        return makeChain({ data: { id: 'm-nina', group_id: 'g1', user_id: 'user-nina', active: true }, error: null })
      }
      return makeChain({ data: [], error: null })
    })

    renderJoin('abc123')
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
    expect(mockRpc).not.toHaveBeenCalledWith('join_group_by_code', expect.anything())
    expect(screen.queryByText("There's a place for you")).not.toBeInTheDocument()
    const state = JSON.parse(screen.getByTestId('group-state').textContent)
    expect(state?.welcome).toBeUndefined()
  })

  it('joins nothing and shows an error when it cannot tell whether you are already in the group', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'group_members') return makeChain({ data: null, error: { message: 'boom' } })
      if (table === 'groups') return makeChain({ data: null, error: { message: 'boom' } })
      return makeChain({ data: null, error: { message: 'boom' } })
    })

    renderJoin('abc123')
    expect(await screen.findByText("Couldn't join that group — try again.")).toBeInTheDocument()
    expect(mockRpc).not.toHaveBeenCalledWith('join_group_by_code', expect.anything())
  })

  it('shows the invalid invite message when the code matches nothing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Invalid invite code' } })
    renderJoin('badcode')
    expect(await screen.findByText("This invite link doesn't work")).toBeInTheDocument()
  })

  it('shows the offline message when offline', async () => {
    setOnline(false)
    renderJoin('abc123')
    expect(await screen.findByText("You're offline — reconnect to join this group.")).toBeInTheDocument()
  })

  it('joins only once under StrictMode, plays the scene, and opens after ~3.1s', async () => {
    renderJoin('abc123', { strict: true })
    expect(await screen.findByText("There's a place for you")).toBeInTheDocument()
    const joinCalls = mockRpc.mock.calls.filter(([fn]) => fn === 'join_group_by_code')
    expect(joinCalls).toHaveLength(1)
    expect(joinCalls[0][1]).toEqual({ invite: 'abc123' })
    expect(screen.getByText('Household')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.getByText("You're in")).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
  })

  it('shows singular "1 person" before joining and counts up once you arrive', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'group_members') {
        return makeChain(
          {
            data: [
              { id: 'm1', name: 'Marta', avatar_icon: null, user_id: 'u1', active: true },
              { id: 'm-nina', name: 'Nina', avatar_icon: null, user_id: 'user-nina', active: true },
            ],
            error: null,
          },
          { data: null, error: null }
        )
      }
      if (table === 'groups') return makeChain({ data: [], error: null }, { data: null, error: null })
      return makeChain({ data: [], error: null }, { data: null, error: null })
    })

    renderJoin('abc123')
    expect(await screen.findByText("There's a place for you")).toBeInTheDocument()
    expect(screen.getByText(/1 person\b/i)).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.getByText("You're in")).toBeInTheDocument()
    expect(screen.getByText(/2 people\b/i)).toBeInTheDocument()
  })

  it('counts joining as coming back when the response cannot tell whether you had left', async () => {
    mockRpc.mockResolvedValueOnce({ data: 'g1', error: null })
    renderJoin('abc123')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500)
    })
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
    const state = JSON.parse(screen.getByTestId('group-state').textContent)
    expect(state?.welcome?.back).toBe(true)
  })

  it('skips straight into the group on Enter, Space, Escape, or tap', async () => {
    for (const action of ['click', 'Enter', ' ', 'Escape']) {
      mockRpc.mockClear()
      const { unmount } = renderJoin('abc123')
      await screen.findByText("There's a place for you")

      if (action === 'click') {
        fireEvent.click(screen.getByText("There's a place for you"))
      } else {
        fireEvent.keyDown(window, { key: action })
      }
      await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
      unmount()
    }
  })

  it('waits for the launch cover to disappear before running the scene', async () => {
    const cover = document.createElement('div')
    cover.className = 'launch'
    document.body.appendChild(cover)

    renderJoin('abc123')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.queryByTestId('group-dest')).not.toBeInTheDocument()

    cover.remove()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500)
    })
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
  })

  it('opens at once with reduced motion or when the browser cannot animate', async () => {
    setReducedMotion(true)
    const { unmount } = renderJoin('abc123')
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
    unmount()

    setReducedMotion(false)
    Element.prototype.animate = undefined
    renderJoin('abc123')
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
  })

  it('still opens the group if joining succeeded but reading people fails', async () => {
    let membersReadCount = 0
    mockFrom.mockImplementation((table) => {
      if (table === 'group_members') {
        membersReadCount += 1
        if (membersReadCount === 1) return makeChain({ data: null, error: null })
        return makeChain({ data: null, error: { message: 'network blip' } })
      }
      if (table === 'groups') return makeChain({ data: [], error: null }, { data: null, error: null })
      return makeChain({ data: [], error: null })
    })

    renderJoin('abc123')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500)
    })
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
  })
})
