import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import ClaimGuest from './ClaimGuest'

const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))

const originalMatchMedia = window.matchMedia
const originalAnimate = Element.prototype.animate

function GroupDest() {
  const loc = useLocation()
  return (
    <div data-testid="group-dest">
      Group {loc.pathname}
      <div data-testid="group-state">{JSON.stringify(loc.state ?? null)}</div>
    </div>
  )
}

function renderClaim(token = 'tok-franco') {
  return render(
    <AuthContext.Provider
      value={{
        session: { user: { id: 'user-nina', email: 'nina@example.com' } },
        user: { id: 'user-nina', email: 'nina@example.com' },
        displayName: 'Nina',
        avatarIcon: null,
      }}
    >
      <MemoryRouter initialEntries={[`/claim/${token}`]}>
        <Routes>
          <Route path="/claim/:token" element={<ClaimGuest />} />
          <Route path="/groups/:groupId" element={<GroupDest />} />
          <Route path="/" element={<div data-testid="home">Home</div>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  Element.prototype.animate = vi.fn(() => ({
    finished: Promise.resolve(),
    cancel: vi.fn(),
    onfinish: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))

  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'get_claim_preview') {
      return {
        data: [{ group_id: 'g1', group_name: 'Household', guest_name: 'Franco' }],
        error: null,
      }
    }
    if (fn === 'get_claim_people') {
      return {
        data: [
          { name: 'Marta', avatar_icon: null },
          { name: 'Luca', avatar_icon: null },
        ],
        error: null,
      }
    }
    if (fn === 'claim_guest_profile') {
      return { data: { group_id: 'g1', guest_name: 'Franco' }, error: null }
    }
    throw new Error(`unexpected rpc: ${fn}`)
  })
})

afterEach(() => {
  window.matchMedia = originalMatchMedia
  Element.prototype.animate = originalAnimate
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ClaimGuest', () => {
  it('asks "Are you Franco?" with the group name and people without claiming until confirmed', async () => {
    renderClaim('tok-franco')
    expect(await screen.findByText('Are you Franco?')).toBeInTheDocument()
    expect(screen.getByText('Household')).toBeInTheDocument()
    expect(screen.getByText(/3 people/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Yes, I'm Franco" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "No, that's not me" })).toBeInTheDocument()
    expect(mockRpc).not.toHaveBeenCalledWith('claim_guest_profile', expect.anything())
  })

  it('goes home and claims nothing when clicking "No, that\'s not me"', async () => {
    renderClaim('tok-franco')
    fireEvent.click(await screen.findByRole('button', { name: "No, that's not me" }))
    await waitFor(() => expect(screen.getByTestId('home')).toBeInTheDocument())
    expect(mockRpc).not.toHaveBeenCalledWith('claim_guest_profile', expect.anything())
  })

  it('claims once even on double click, shows "It\'s yours", then opens the group with the claim message', async () => {
    renderClaim('tok-franco')
    const yesBtn = await screen.findByRole('button', { name: "Yes, I'm Franco" })
    fireEvent.click(yesBtn)
    fireEvent.click(yesBtn)

    expect(await screen.findByText("It's yours")).toBeInTheDocument()
    const claimCalls = mockRpc.mock.calls.filter(([fn]) => fn === 'claim_guest_profile')
    expect(claimCalls).toHaveLength(1)
    expect(claimCalls[0][1]).toEqual({ token: 'tok-franco' })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    await waitFor(() => expect(screen.getByTestId('group-dest')).toBeInTheDocument())
    expect(screen.getByTestId('group-state').textContent).toMatch(/Franco's bills are yours/)
  })

  it('shows the reason when a claim is refused', async () => {
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'get_claim_preview') {
        return { data: [{ group_id: 'g1', group_name: 'Household', guest_name: 'Franco' }], error: null }
      }
      if (fn === 'get_claim_people') return { data: [], error: null }
      if (fn === 'claim_guest_profile') return { data: null, error: { message: 'Already a member of this group' } }
      throw new Error(`unexpected rpc: ${fn}`)
    })

    renderClaim('tok-franco')
    fireEvent.click(await screen.findByRole('button', { name: "Yes, I'm Franco" }))
    expect(await screen.findByText(/Already a member of this group/)).toBeInTheDocument()
    expect(screen.queryByTestId('group-dest')).not.toBeInTheDocument()
  })

  it('shows the invalid/used message when the preview fails or returns nothing', async () => {
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'get_claim_preview') return { data: null, error: { message: 'invalid token' } }
      if (fn === 'get_claim_people') return { data: [], error: null }
      throw new Error(`unexpected rpc: ${fn}`)
    })

    renderClaim('tok-bad')
    expect(await screen.findByText('That claim link is invalid or has already been used.')).toBeInTheDocument()
  })

  it('still asks "Are you Franco?" without faces and count when get_claim_people fails', async () => {
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'get_claim_preview') {
        return { data: [{ group_id: 'g1', group_name: 'Household', guest_name: 'Franco' }], error: null }
      }
      if (fn === 'get_claim_people') return { data: null, error: { message: 'function not found' } }
      throw new Error(`unexpected rpc: ${fn}`)
    })

    renderClaim('tok-franco')
    expect(await screen.findByText('Are you Franco?')).toBeInTheDocument()
    expect(screen.getByText('Household')).toBeInTheDocument()
    expect(screen.queryByText(/people|person/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Yes, I'm Franco" })).toBeInTheDocument()
  })
})
