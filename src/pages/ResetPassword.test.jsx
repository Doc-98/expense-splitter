import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ResetPassword from './ResetPassword'

const { updateUser, auth } = vi.hoisted(() => ({ updateUser: vi.fn(), auth: { session: null } }))
vi.mock('../supabaseClient', () => ({ supabase: { auth: { updateUser } } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }))

function open() {
  render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<p>Home</p>} />
      </Routes>
    </MemoryRouter>
  )
  return userEvent.setup({ delay: null })
}
async function choose(user, first, second = first) {
  await user.type(screen.getByLabelText('New password'), first)
  await user.type(screen.getByLabelText('Confirm new password'), second)
  await user.click(screen.getByRole('button', { name: 'Set new password' }))
}

beforeEach(() => {
  auth.session = { user: { id: 'me' } }
  updateUser.mockReset().mockResolvedValue({ data: {}, error: null })
})

describe('choosing a new password', () => {
  it('sets it, then goes on to the app', async () => {
    const user = open()
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    await choose(user, 'secret12')
    expect(updateUser).toHaveBeenCalledExactlyOnceWith({ password: 'secret12' })
    expect(await screen.findByRole('status')).toHaveTextContent('Password updated')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Home')).toBeInTheDocument()
  })

  it('sets nothing when the two are different', async () => {
    await choose(open(), 'secret12', 'different')
    expect(screen.getByRole('alert')).toHaveTextContent("Passwords don't match.")
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('waits for the answer, and lets you try again after a refusal', async () => {
    let answer
    updateUser.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await choose(open(), 'secret12')
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    await act(async () => answer({ data: null, error: { message: 'Password is too weak' } }))
    expect(screen.getByRole('alert')).toHaveTextContent('Password is too weak')
    expect(screen.getByRole('button', { name: 'Set new password' })).toBeEnabled()
  })

  it('says when the link is no good', () => {
    auth.session = null
    open()
    expect(screen.getByRole('alert')).toHaveTextContent('This reset link is invalid or has expired')
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  })
})
