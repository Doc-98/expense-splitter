import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettingsLayoutSection from './SettingsLayoutSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'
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
    const preview = screen.getByText('Concert tickets').closest('.card-list-item')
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
    expect(screen.getByText('€96.00')).toBeInTheDocument()

    await user.click(toggle())
    expect(getStatsPreferences().thresholdsPosition).toBe('hidden')
    expect(screen.queryByText('€96.00')).not.toBeInTheDocument()
    await user.click(toggle())
    expect(getStatsPreferences().thresholdsPosition).not.toBe('hidden')
  })

  it('takes a place saved before the stats had tabs as shown', () => {
    setStatsPreferences({ thresholdsPosition: 'bottom' })
    renderSection()
    expect(toggle()).toBeChecked()
  })
})
