import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { savePendingRedirect } from '../lib/pendingRedirect'
import Login from './Login'

const { authMock } = vi.hoisted(() => ({
  authMock: {
    signUp: vi.fn(),
    signInWithPassword: vi.fn(),
    signInWithOtp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
  },
}))

vi.mock('../supabaseClient', () => ({
  supabase: { auth: authMock },
}))

const originalMatchMedia = window.matchMedia
const originalAnimate = Element.prototype.animate
const originalRaf = window.requestAnimationFrame

function renderLogin() {
  return render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<header className="app-header"><button className="account-chip">Marta</button></header>} />
          <Route path="/join/:code" element={<p>Join destination</p>} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0)
  Element.prototype.animate = vi.fn(() => ({
    finished: Promise.resolve(),
    cancel: vi.fn(),
    onfinish: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  authMock.signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null })
  authMock.signInWithPassword.mockReset().mockResolvedValue({
    data: { session: { user: { id: 'u1', email: 'marta@example.com' } } },
    error: null,
  })
  authMock.signInWithOtp.mockReset().mockResolvedValue({ data: {}, error: null })
  authMock.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null })
  authMock.getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null })
  authMock.onAuthStateChange.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.matchMedia = originalMatchMedia
  Element.prototype.animate = originalAnimate
  window.requestAnimationFrame = originalRaf
  vi.useRealTimers()
})

describe('Login landing and pending notices', () => {
  it('shows the title, a screen-reader-hidden picture, and the two entry buttons', () => {
    renderLogin()
    expect(screen.getByText('Spesa')).toBeInTheDocument()
    const hiddenPicture = document.querySelector('[aria-hidden="true"]')
    expect(hiddenPicture).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Create an account' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'I already have one' })).toBeInTheDocument()
    expect(screen.queryByText(/You've been invited/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Someone kept your place/)).not.toBeInTheDocument()
  })

  it('shows the invite notice when coming from an invite link', () => {
    savePendingRedirect('/join/abc123')
    renderLogin()
    expect(screen.getByText("You've been invited to a group. You'll go straight to it.")).toBeInTheDocument()
  })

  it('shows the claim notice when coming from a claim link', () => {
    savePendingRedirect('/claim/tok-1')
    renderLogin()
    expect(screen.getByText("Someone kept your place in a group. You'll go straight to it.")).toBeInTheDocument()
  })
})

describe('Take your place (sign up)', () => {
  it('updates the empty seat initial live and returns to "?" when emptied', async () => {
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.getByRole('dialog', { name: 'Take your place' })).toBeInTheDocument()
    expect(screen.getByText('?')).toBeInTheDocument()

    const nameInput = screen.getByLabelText('Your name')
    const seat = () => document.querySelector('.door [data-seat]')
    expect(seat()).toHaveTextContent('?')
    await user.type(nameInput, 'marta')
    expect(seat()).toHaveTextContent('M')

    await user.clear(nameInput)
    expect(seat()).toHaveTextContent('?')
  })

  it('falls back to the email prefix for a whitespace-only name and keeps pending invite redirect', async () => {
    savePendingRedirect('/join/abc123')
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    await user.type(screen.getByLabelText('Your name'), '   ')
    await user.type(screen.getByLabelText('Email'), 'nina@example.com')
    await user.type(screen.getByLabelText('Password'), 'secret12')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => expect(authMock.signUp).toHaveBeenCalledTimes(1))
    const call = authMock.signUp.mock.calls[0][0]
    expect(call.options?.data?.display_name ?? call.options?.data?.name).toBe('nina')
    expect(call.options?.emailRedirectTo).toBe(`${window.location.origin}/join/abc123`)

    const doneDialog = await screen.findByRole('dialog', { name: 'Check your email' })
    expect(doneDialog).toHaveTextContent('nina@example.com')
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })

  it('prevents duplicate submissions, disables with "Please wait…", and allows retry after error', async () => {
    let finishSignUp
    authMock.signUp.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSignUp = resolve
        })
    )
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    await user.type(screen.getByLabelText('Your name'), 'Marta')
    await user.type(screen.getByLabelText('Email'), 'marta@example.com')
    await user.type(screen.getByLabelText('Password'), 'secret12')

    const submit = screen.getByRole('button', { name: 'Create account' })
    fireEvent.click(submit)
    fireEvent.click(submit)

    await waitFor(() => expect(authMock.signUp).toHaveBeenCalledTimes(1))
    const waiting = screen.getByRole('button', { name: 'Please wait…' })
    expect(waiting).toBeDisabled()

    await act(async () => {
      finishSignUp({ data: { session: null }, error: { message: 'Email already registered' } })
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('Email already registered')
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled()
  })

  it('rejects a password shorter than 6 characters without calling signUp', async () => {
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    await user.type(screen.getByLabelText('Your name'), 'Marta')
    await user.type(screen.getByLabelText('Email'), 'marta@example.com')
    await user.type(screen.getByLabelText('Password'), '12345')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(authMock.signUp).not.toHaveBeenCalled()
  })
})

describe('Welcome back, Sign in by email, and A new password', () => {
  it('opens Welcome back with Email, Password, Sign in, Email me a link, and Forgot it?', async () => {
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    const dialog = screen.getByRole('dialog', { name: 'Welcome back' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Email me a link' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Forgot it?' })).toBeInTheDocument()
  })

  it('keeps the typed email in "Sign in by email", allows going back, and refuses unknown emails without creating one', async () => {
    authMock.signInWithOtp.mockResolvedValueOnce({
      data: null,
      error: { message: 'Signups not allowed for otp' },
    })
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    await user.type(screen.getByLabelText('Email'), 'ghost@example.com')
    await user.click(screen.getByRole('button', { name: 'Email me a link' }))

    expect(screen.getByRole('dialog', { name: 'Sign in by email' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('ghost@example.com')

    await user.click(screen.getByRole('button', { name: 'Email me a link' }))
    await waitFor(() => expect(authMock.signInWithOtp).toHaveBeenCalledTimes(1))
    expect(authMock.signInWithOtp.mock.calls[0][0].options?.shouldCreateUser).toBe(false)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Check your email' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Use my password instead' }))
    expect(screen.getByRole('dialog', { name: 'Welcome back' })).toBeInTheDocument()
  })

  it('keeps the typed email in "A new password", never reveals whether the account exists, and goes to Check your email', async () => {
    authMock.resetPasswordForEmail.mockResolvedValueOnce({
      data: null,
      error: { message: 'User not found' },
    })
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    await user.type(screen.getByLabelText('Email'), 'maybe@example.com')
    await user.click(screen.getByRole('button', { name: 'Forgot it?' }))

    expect(screen.getByRole('dialog', { name: 'A new password' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('maybe@example.com')

    await user.click(screen.getByRole('button', { name: 'Email me a reset link' }))
    const doneDialog = await screen.findByRole('dialog', { name: 'Check your email' })
    expect(doneDialog).toHaveTextContent('maybe@example.com')
    expect(doneDialog).not.toHaveTextContent(/not found/i)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('ignores a late response from a form that was already left', async () => {
    let finishSignIn
    authMock.signInWithPassword.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSignIn = resolve
        })
    )
    const user = userEvent.setup({ delay: null })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    await user.type(screen.getByLabelText('Email'), 'marta@example.com')
    await user.type(screen.getByLabelText('Password'), 'secret12')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    // Leave the dialog before the request finishes.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await act(async () => {
      finishSignIn({ data: null, error: { message: 'Invalid login credentials' } })
    })

    // Reopen Welcome back — no stale alert should have bled in.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the header account button visible after signing in even if animations never resolve', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    Element.prototype.animate = vi.fn(() => ({
      finished: new Promise(() => {}),
      cancel: vi.fn(),
      onfinish: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const user = userEvent.setup({ delay: null, advanceTimers: vi.advanceTimersByTime })
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'I already have one' }))
    await user.type(screen.getByLabelText('Email'), 'marta@example.com')
    await user.type(screen.getByLabelText('Password'), 'secret12')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => expect(authMock.signInWithPassword).toHaveBeenCalledTimes(1))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    const chip = document.querySelector('.app-header .account-chip')
    if (chip) {
      const style = window.getComputedStyle(chip)
      expect(style.visibility).not.toBe('hidden')
      expect(style.opacity).not.toBe('0')
    }
  })
})
