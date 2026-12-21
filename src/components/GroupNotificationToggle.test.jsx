import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import GroupNotificationToggle from './GroupNotificationToggle'

const mockUseAuth = vi.fn()
const mockUseOnlineStatus = vi.fn()
const mockFetchGroupMuted = vi.fn()
const mockSetGroupMuted = vi.fn()

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../lib/onlineStatus', () => ({
  OFFLINE_READ_ONLY_MESSAGE: "You're offline — reconnect to make changes.",
  useOnlineStatus: () => mockUseOnlineStatus(),
}))
vi.mock('../lib/pushNotifications', () => ({
  fetchGroupMuted: (...args) => mockFetchGroupMuted(...args),
  setGroupMuted: (...args) => mockSetGroupMuted(...args),
}))

describe('GroupNotificationToggle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({ user: { id: 'u1' } })
    mockUseOnlineStatus.mockReturnValue({ isOnline: true })
    mockFetchGroupMuted.mockResolvedValue(false)
    mockSetGroupMuted.mockImplementation((_sb, _u, _g, next) => Promise.resolve(next))
  })

  it('loads and toggles per-group mute state', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <GroupNotificationToggle groupId="g1" />
      </MemoryRouter>
    )

    const toggle = await screen.findByRole('checkbox', { name: 'Mute notifications for this group' })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).not.toBeChecked()

    await user.click(toggle)
    await waitFor(() => {
      expect(mockSetGroupMuted).toHaveBeenCalledWith(expect.anything(), 'u1', 'g1', true)
    })
    expect(toggle).toBeChecked()
    expect(screen.getByText(/Only affects your account — other members won.t see this\./)).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/settings?section=notifications')
    expect(document.querySelector('.switch')).not.toBeNull()
  })

  it('reflects a stored muted state and rolls back with an error when saving fails', async () => {
    const user = userEvent.setup()
    mockFetchGroupMuted.mockResolvedValue(true)
    mockSetGroupMuted.mockRejectedValue(new Error('permission denied'))
    render(
      <MemoryRouter>
        <GroupNotificationToggle groupId="g1" />
      </MemoryRouter>
    )

    const toggle = await screen.findByRole('checkbox', { name: 'Mute notifications for this group' })
    await waitFor(() => expect(toggle).toBeChecked())
    await user.click(toggle)
    await waitFor(() => expect(toggle).toBeChecked())
    expect(screen.getByRole('alert')).toHaveTextContent(/permission denied/i)
  })

  it('stays disabled while loading and after a failed load', async () => {
    let rejectFetch
    mockFetchGroupMuted.mockImplementation(
      () =>
        new Promise((_res, rej) => {
          rejectFetch = rej
        })
    )
    render(
      <MemoryRouter>
        <GroupNotificationToggle groupId="g1" />
      </MemoryRouter>
    )

    const toggle = screen.getByRole('checkbox', { name: 'Mute notifications for this group' })
    expect(toggle).toBeDisabled()

    rejectFetch(new Error('DB offline'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/DB offline/i)
    expect(toggle).toBeDisabled()
    expect(mockSetGroupMuted).not.toHaveBeenCalled()
  })

  it('disables toggle and shows offline message when offline', async () => {
    mockUseOnlineStatus.mockReturnValue({ isOnline: false })
    render(
      <MemoryRouter>
        <GroupNotificationToggle groupId="g1" />
      </MemoryRouter>
    )

    expect(screen.getByRole('checkbox', { name: 'Mute notifications for this group' })).toBeDisabled()
    expect(screen.getByText(/reconnect to make changes/i)).toBeInTheDocument()
  })
})
