import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettingsLayoutSection from './SettingsLayoutSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
import { getSettingsLook } from '../lib/settingsLook'
import { getStatsPreferences, setStatsPreferences } from '../lib/statsPreferences'

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ mode: 'light', setMode: vi.fn() }) }))

beforeEach(() => localStorage.clear())

describe('"Bills you\'re not in"', () => {
  it('starts on Dash, and switching to Grey amount is remembered and previewed', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <CurrencyProvider>
        <SettingsLayoutSection />
      </CurrencyProvider>
    )
    const preview = screen.getByText('Concert tickets').closest('.set-live-bill')
    expect(screen.getByRole('button', { name: 'Dash' })).toHaveAttribute('aria-pressed', 'true')
    expect(preview).toHaveTextContent('–')

    await user.click(screen.getByRole('button', { name: 'Grey amount' }))
    expect(getGroupViewPreferences().uninvolvedBillDisplay).toBe('amount')
    expect(preview).toHaveTextContent('€124.00')
  })
})

describe('"Show your budgets on the stats pages"', () => {
  const renderSection = () =>
    render(
      <CurrencyProvider>
        <SettingsLayoutSection />
      </CurrencyProvider>
    )
  const toggle = () => screen.getByRole('checkbox', { name: 'Show your budgets on the stats pages' })

  it('is on to begin with, and switching it off is remembered and previewed', async () => {
    const user = userEvent.setup({ delay: null })
    renderSection()
    expect(toggle()).toBeChecked()

    await user.click(toggle())
    expect(getStatsPreferences().thresholdsPosition).toBe('hidden')
    // The picture turns to the stats page, with the budget folded away.
    const budget = () => screen.getByText('€84.00 of €120.00').closest('.set-fold')
    expect(budget()).not.toHaveAttribute('data-open')
    await user.click(toggle())
    expect(getStatsPreferences().thresholdsPosition).not.toBe('hidden')
    expect(budget()).toHaveAttribute('data-open')
  })

  it('takes a place saved before the stats had tabs as shown', () => {
    setStatsPreferences({ thresholdsPosition: 'bottom' })
    renderSection()
    expect(toggle()).toBeChecked()
  })
})

describe('"Settings pages"', () => {
  it('starts on Overview; another look is remembered, explained and told to the page', async () => {
    const user = userEvent.setup({ delay: null })
    const onLookChange = vi.fn()
    render(
      <CurrencyProvider>
        <SettingsLayoutSection onLookChange={onLookChange} />
      </CurrencyProvider>
    )
    const looks = within(screen.getByRole('group', { name: 'Settings pages' }))
    expect(looks.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(looks.getByRole('button', { name: 'Overview' }))
    expect(onLookChange).not.toHaveBeenCalled()

    await user.click(looks.getByRole('button', { name: 'Strip' }))
    expect(getSettingsLook()).toBe('strip')
    expect(onLookChange).toHaveBeenCalledExactlyOnceWith('strip')
    expect(looks.getByRole('button', { name: 'Strip' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('A row of names on top, to tap or swipe through.')).toBeInTheDocument()
  })
})
