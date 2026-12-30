import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import ResetPassword from './ResetPassword'

const { authMock } = vi.hoisted(() => ({
  authMock: {
    getSession: vi.fn(),
    updateUser: vi.fn(),
    onAuthStateChange: vi.fn(),
  },
}))

vi.mock('../supabaseClient', () => ({
  supabase: { auth: authMock },
}))

function renderReset(session = { user: { id: 'u1', email: 'marta@example.com' } }) {
  return render(
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        displayName: session ? 'Marta' : '',
        avatarIcon: null,
      }}
    >
      <MemoryRouter initialEntries={['/reset-password']}>
        <ResetPassword />
      </MemoryRouter>
    </AuthContext.Provider>
  )
}

beforeEach(() => {
  authMock.getSession.mockReset().mockResolvedValue({
    data: { session: { user: { id: 'u1', email: 'marta@example.com' } } },
    error: null,
  })
  authMock.updateUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  authMock.onAuthStateChange.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
})

describe('ResetPassword', () => {
  it('shows "Choose a new password" with two password fields and "Set new password"', async () => {
    renderReset()
    expect(await screen.findByText('Choose a new password')).toBeInTheDocument()
    const passwordInputs = document.querySelectorAll('input[type="password"]')
    expect(passwordInputs).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Set new password' })).toBeInTheDocument()
  })

  it('says when the reset link is invalid (no session)', async () => {
    authMock.getSession.mockResolvedValueOnce({ data: { session: null }, error: null })
    renderReset(null)
    expect(await screen.findByText(/invalid|expired/i)).toBeInTheDocument()
  })

  it('rejects mismatched passwords without calling updateUser', async () => {
    const user = userEvent.setup({ delay: null })
    renderReset()
    await screen.findByText('Choose a new password')
    const [first, second] = document.querySelectorAll('input[type="password"]')
    await user.type(first, 'secret12')
    await user.type(second, 'different')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(authMock.updateUser).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('shows "Please wait…" while submitting and alerts on server error', async () => {
    let finishUpdate
    authMock.updateUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishUpdate = resolve
        })
    )
    const user = userEvent.setup({ delay: null })
    renderReset()
    await screen.findByText('Choose a new password')
    const [first, second] = document.querySelectorAll('input[type="password"]')
    await user.type(first, 'newpass12')
    await user.type(second, 'newpass12')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(screen.getByRole('button', { name: 'Please wait…' })).toBeDisabled()

    await act(async () => {
      finishUpdate({ data: null, error: { message: 'Password is too weak' } })
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('Password is too weak')
    expect(screen.getByRole('button', { name: 'Set new password' })).toBeEnabled()
  })
})
