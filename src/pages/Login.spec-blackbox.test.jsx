// Black-box tests for docs/brief/offline-drafts-sync.md, B5.3 (one-time wiped-drafts notice).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import Login from './Login'

vi.mock('../supabaseClient', () => ({ supabase: { auth: {} } }))

const KEY = 'spesa-offline-wiped-notice'
const MESSAGE = 'You were signed out. Any unsynced offline drafts were cleared from this device.'

beforeEach(() => sessionStorage.clear())
afterEach(() => sessionStorage.clear())

describe('Login wiped-drafts notice', () => {
  it('shows the notice once when the flag is set', async () => {
    sessionStorage.setItem(KEY, '1')
    const first = render(<Login />)
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument()
    first.unmount()
    render(<Login />)
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('shows nothing without the flag', () => {
    render(<Login />)
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })
})
