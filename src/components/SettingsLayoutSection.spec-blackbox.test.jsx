import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettingsLayoutSection from './SettingsLayoutSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { ThemeProvider } from '../context/ThemeProvider'
import { getGroupViewPreferences, setGroupViewPreferences } from '../lib/groupViewPreferences'

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})

afterEach(() => {
  localStorage.clear()
})

describe('uninvolvedBillDisplay preference (black-box)', () => {
  it('defaults to dash when localStorage is empty', () => {
    expect(getGroupViewPreferences().uninvolvedBillDisplay).toBe('dash')
  })

  it('defaults to dash for legacy saved preferences without uninvolvedBillDisplay and keeps other choices', () => {
    setGroupViewPreferences({ showQuickStats: false, avatarSize: 'large', showLentBorrowedStatus: false })
    const key = localStorage.key(0)
    expect(key).toBeTruthy()
    const legacy = JSON.parse(localStorage.getItem(key))
    delete legacy.uninvolvedBillDisplay
    localStorage.setItem(key, JSON.stringify(legacy))

    expect(getGroupViewPreferences()).toMatchObject({
      uninvolvedBillDisplay: 'dash',
      showQuickStats: false,
      avatarSize: 'large',
      showLentBorrowedStatus: false,
    })
  })

  it('persists grey amount without disturbing other preferences', () => {
    setGroupViewPreferences({ showQuickStats: false })
    setGroupViewPreferences({ uninvolvedBillDisplay: 'amount' })
    expect(getGroupViewPreferences()).toMatchObject({
      showQuickStats: false,
      uninvolvedBillDisplay: 'amount',
    })
  })
})

describe('SettingsLayoutSection — Bills you are not in (black-box)', () => {
  it('shows Dash and Grey amount buttons, saves immediately, and updates the Concert tickets preview', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <ThemeProvider>
        <CurrencyProvider>
          <SettingsLayoutSection />
        </CurrencyProvider>
      </ThemeProvider>
    )

    expect(screen.getByText("Bills you're not in")).toBeInTheDocument()
    const dashBtn = screen.getByRole('button', { name: 'Dash' })
    const amountBtn = screen.getByRole('button', { name: 'Grey amount' })

    expect(dashBtn).toHaveAttribute('aria-pressed', 'true')
    expect(amountBtn).toHaveAttribute('aria-pressed', 'false')

    const preview = screen.getByText('Concert tickets').closest('li, div')
    expect(preview).toHaveTextContent('–')

    await user.click(amountBtn)
    expect(amountBtn).toHaveAttribute('aria-pressed', 'true')
    expect(dashBtn).toHaveAttribute('aria-pressed', 'false')
    expect(getGroupViewPreferences().uninvolvedBillDisplay).toBe('amount')
    expect(screen.getByText('Concert tickets').closest('li, div')).toHaveTextContent('€124.00')

    await user.click(dashBtn)
    expect(dashBtn).toHaveAttribute('aria-pressed', 'true')
    expect(getGroupViewPreferences().uninvolvedBillDisplay).toBe('dash')
    expect(screen.getByText('Concert tickets').closest('li, div')).toHaveTextContent('–')
  })
})
