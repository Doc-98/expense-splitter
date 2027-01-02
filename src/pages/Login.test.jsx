import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { savePendingRedirect } from '../lib/pendingRedirect'
import Login from './Login'

const auth = vi.hoisted(() => ({ signUp: vi.fn(), signInWithPassword: vi.fn(), signInWithOtp: vi.fn(), resetPasswordForEmail: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { auth } }))

const openForm = async (button) => {
  const user = userEvent.setup({ delay: null })
  render(<Login />, { wrapper: CurrencyProvider })
  await user.click(screen.getByRole('button', { name: button }))
  return { user, drawer: within(await screen.findByRole('dialog')) }
}

beforeEach(() => {
  for (const call of Object.values(auth)) call.mockReset().mockResolvedValue({ data: { session: null }, error: null })
})
afterEach(() => localStorage.clear())

describe('the sign-in page', () => {
  it('says why you are there when an invite or a claim link brought you', () => {
    savePendingRedirect('/join/abc')
    const { unmount } = render(<Login />, { wrapper: CurrencyProvider })
    expect(screen.getByText(/You've been invited to a group/)).toBeInTheDocument()
    unmount()
    savePendingRedirect('/claim/abc')
    const claiming = render(<Login />, { wrapper: CurrencyProvider })
    expect(screen.getByText(/kept your place in a group/)).toBeInTheDocument()
    claiming.unmount()
    savePendingRedirect('/pick/abc')
    render(<Login />, { wrapper: CurrencyProvider })
    expect(screen.getByText(/a bill to pick your items on/)).toBeInTheDocument()
  })

  it('puts you in the empty place as you type your name', async () => {
    const { user, drawer } = await openForm('Create an account')
    const seat = document.querySelector('[data-seat]')
    expect(seat).toHaveTextContent('?')
    expect(drawer.getByLabelText('Your name')).toHaveFocus()
    await user.type(drawer.getByLabelText('Your name'), 'marta')
    expect(seat).toHaveTextContent('M')
    expect(seat).toHaveClass('is-you')
    await user.clear(drawer.getByLabelText('Your name'))
    expect(seat).toHaveTextContent('?')
  })
})

describe('creating an account', () => {
  async function create({ name = 'Marta', email = 'marta@example.com' } = {}) {
    const { user, drawer } = await openForm('Create an account')
    await user.type(drawer.getByLabelText('Your name'), name)
    await user.type(drawer.getByLabelText('Email'), email)
    await user.type(drawer.getByLabelText('Password'), 'secret1')
    await user.click(drawer.getByRole('button', { name: 'Create account' }))
    return { user, drawer }
  }

  it('sends the name along and says to check the email', async () => {
    await create()
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'marta@example.com',
      password: 'secret1',
      options: { data: { display_name: 'Marta' }, emailRedirectTo: window.location.origin },
    })
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('We sent a link to marta@example.com. Open it and your account is ready.')
  })

  it('falls back to the email when the name is only spaces', async () => {
    await create({ name: '  ' })
    expect(auth.signUp.mock.calls[0][0].options.data.display_name).toBe('marta')
  })

  it('leads back to the invite from the email', async () => {
    savePendingRedirect('/join/abc')
    await create()
    expect(auth.signUp.mock.calls[0][0].options.emailRedirectTo).toBe(`${window.location.origin}/join/abc`)
    expect(await screen.findByRole('status')).toHaveTextContent('you go straight to your invite')
  })

  it('makes one account, even when pressed twice, and asks for six characters', async () => {
    auth.signUp.mockReturnValue(new Promise(() => {}))
    const { user, drawer } = await openForm('Create an account')
    await user.type(drawer.getByLabelText('Your name'), 'Marta')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    // The browser itself refuses fewer; jsdom doesn't.
    expect(drawer.getByLabelText('Password')).toHaveAttribute('minlength', '6')
    await user.type(drawer.getByLabelText('Password'), 'secret1')
    const button = drawer.getByRole('button', { name: 'Create account' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(auth.signUp).toHaveBeenCalledOnce()
  })

  it('says nothing about an email when it is ready at once', async () => {
    auth.signUp.mockResolvedValue({ data: { session: {} }, error: null })
    await create()
    await waitFor(() => expect(auth.signUp).toHaveBeenCalled())
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Please wait…' })).toBeDisabled()
  })

  it('shows what went wrong, and lets you try again', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { message: 'User already registered' } })
    const { drawer } = await create()
    expect(await drawer.findByRole('alert')).toHaveTextContent('User already registered')
    expect(drawer.getByRole('button', { name: 'Create account' })).toBeEnabled()
  })
})

describe('signing in', () => {
  it('uses the password, and shows a refusal', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { message: 'Invalid login credentials' } })
    const { user, drawer } = await openForm('I already have one')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.type(drawer.getByLabelText('Password'), 'secret1')
    await user.click(drawer.getByRole('button', { name: 'Sign in' }))
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'marta@example.com', password: 'secret1' })
    expect(await drawer.findByRole('alert')).toHaveTextContent('Invalid login credentials')
  })

  it('shows nothing of an answer that comes while the drawer closes', async () => {
    let answer
    auth.signInWithPassword.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { user, drawer } = await openForm('I already have one')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.type(drawer.getByLabelText('Password'), 'secret1{Enter}')
    await user.keyboard('{Escape}')
    await act(async () => answer({ data: {}, error: { message: 'Invalid login credentials' } }))
    expect(screen.queryByText('Invalid login credentials')).not.toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('.door-drawer')).toBeNull())
  })

  it('says so when the request never arrives', async () => {
    auth.signInWithPassword.mockRejectedValue(new Error('Failed to fetch'))
    const { user, drawer } = await openForm('I already have one')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.type(drawer.getByLabelText('Password'), 'secret1{Enter}')
    expect(await drawer.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })

  it('emails a link, only to an account there is, keeping the email you typed', async () => {
    const { user, drawer } = await openForm('I already have one')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.click(drawer.getByRole('button', { name: 'Email me a link' }))
    expect(drawer.getByLabelText('Email')).toHaveValue('marta@example.com')
    expect(drawer.getByLabelText('Email')).toHaveFocus()

    auth.signInWithOtp.mockResolvedValueOnce({ error: { message: 'Signups not allowed for otp' } })
    await user.click(drawer.getByRole('button', { name: 'Email me a link' }))
    expect(await drawer.findByRole('alert')).toHaveTextContent('No account found for that email.')
    expect(auth.signInWithOtp.mock.calls[0][0]).toEqual({
      email: 'marta@example.com',
      options: { emailRedirectTo: window.location.origin, shouldCreateUser: false },
    })

    await user.click(drawer.getByRole('button', { name: 'Email me a link' }))
    expect(await drawer.findByRole('status')).toHaveTextContent('We sent a link to marta@example.com')
  })

  it('emails a reset link, without saying whether there is an account', async () => {
    const { user, drawer } = await openForm('I already have one')
    await user.click(drawer.getByRole('button', { name: 'Forgot it?' }))
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.click(drawer.getByRole('button', { name: 'Email me a reset link' }))
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('marta@example.com', {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    expect(await drawer.findByRole('status')).toHaveTextContent('If marta@example.com has an account')
  })

  it('drops the answer to a form that was left in the meantime', async () => {
    let answer
    auth.signInWithPassword.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { user, drawer } = await openForm('I already have one')
    await user.type(drawer.getByLabelText('Email'), 'marta@example.com')
    await user.type(drawer.getByLabelText('Password'), 'secret1{Enter}')
    await user.click(drawer.getByRole('button', { name: 'Forgot it?' }))
    answer({ data: {}, error: { message: 'Invalid login credentials' } })
    await Promise.resolve()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Email me a reset link' })).toBeEnabled()
  })
})
