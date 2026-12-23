import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SettingsLayoutSection from './SettingsLayoutSection'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { getGroupViewPreferences } from '../lib/groupViewPreferences'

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
