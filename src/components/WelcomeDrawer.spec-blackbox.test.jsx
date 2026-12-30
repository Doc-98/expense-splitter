import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import WelcomeDrawer from './WelcomeDrawer'

const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))

const GROUP = { id: 'group-1', name: 'Household' }
const MEMBER = { id: 'member-nina', userId: 'user-nina' }
const CATEGORIES = [{ id: 'cat-food', name: 'Food' }]

function HomeProbe() {
  const loc = useLocation()
  return (
    <div data-testid="home">
      Home
      <span data-testid="home-state">{JSON.stringify(loc.state ?? null)}</span>
    </div>
  )
}

function renderWelcome(props = {}) {
  const onClose = props.onClose ?? vi.fn()
  const utils = render(
    <MemoryRouter initialEntries={['/groups/group-1']}>
      <Routes>
        <Route
          path="/groups/:groupId"
          element={
            <WelcomeDrawer
              group={GROUP}
              member={MEMBER}
              categories={CATEGORIES}
              names={['Marta', 'Luca']}
              back={false}
              onClose={onClose}
              {...props}
            />
          }
        />
        <Route path="/" element={<HomeProbe />} />
      </Routes>
    </MemoryRouter>
  )
  return { ...utils, onClose }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn === 'get_group_bills') return { data: [], error: null }
    if (fn === 'get_group_balances') return { data: [], error: null }
    if (fn === 'remove_group_member') return { data: null, error: null }
    throw new Error(`unexpected rpc: ${fn}`)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('WelcomeDrawer', () => {
  it('waits 850 ms before opening, and cancels cleanly if unmounted early', async () => {
    const { unmount } = renderWelcome()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800)
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the first-time welcome with names, three things to know, Look around, and the way out', async () => {
    const { onClose } = renderWelcome({ names: ['Marta', 'Luca'] })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    const dialog = screen.getByRole('dialog', { name: 'Welcome to Household' })
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveTextContent('With Marta and Luca.')
    expect(dialog.querySelectorAll('li').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByRole('button', { name: 'Not my group, take me out' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Look around' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('truncates long member lists to six names and "and 2 others"', async () => {
    renderWelcome({
      names: ['Marta', 'Luca', 'Nadia', 'Paolo', 'Elena', 'Sara', 'Davide', 'Chiara'],
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    const dialog = screen.getByRole('dialog', { name: 'Welcome to Household' })
    expect(dialog).toHaveTextContent(/Marta.*Luca.*Nadia.*Paolo.*Elena.*Sara.*and 2 others/)
    expect(dialog).not.toHaveTextContent('Davide')
  })

  it('locks the dialog while leaving, ignores double clicks, and goes home with confirmation', async () => {
    let finishRemove
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'get_group_bills') return { data: [], error: null }
      if (fn === 'get_group_balances') return { data: [], error: null }
      if (fn === 'remove_group_member') {
        return new Promise((resolve) => {
          finishRemove = resolve
        })
      }
      throw new Error(`unexpected rpc: ${fn}`)
    })

    const { onClose } = renderWelcome()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    const leaveBtn = screen.getByRole('button', { name: 'Not my group, take me out' })
    fireEvent.click(leaveBtn)
    fireEvent.click(leaveBtn)

    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('remove_group_member', expect.anything()))
    const removeCalls = mockRpc.mock.calls.filter(([fn]) => fn === 'remove_group_member')
    expect(removeCalls).toHaveLength(1)

    // Dialog cannot be closed while leaving is under way.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => {
      finishRemove({ data: null, error: null })
    })

    await waitFor(() => expect(screen.getByTestId('home')).toBeInTheDocument())
    expect(document.body.textContent).toMatch(/You're out of Household\./)
  })

  it('stays open and shows the reason when leaving fails', async () => {
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'get_group_bills') return { data: [], error: null }
      if (fn === 'get_group_balances') return { data: [], error: null }
      if (fn === 'remove_group_member') return { data: null, error: { message: 'Open debts remain' } }
      throw new Error(`unexpected rpc: ${fn}`)
    })

    renderWelcome()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Not my group, take me out' }))

    expect(await screen.findByText(/Open debts remain/)).toBeInTheDocument()
    expect(screen.queryByTestId('home')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Welcome to Household' })).toBeInTheDocument()
  })

  it('shows the shorter "Welcome back" dialog without the three things or way out when returning', async () => {
    const { onClose } = renderWelcome({ back: true })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900)
    })

    const dialog = screen.getByRole('dialog', { name: 'Welcome back to Household' })
    expect(dialog).toBeInTheDocument()
    expect(dialog.querySelectorAll('li')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Not my group, take me out' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Look around' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})
