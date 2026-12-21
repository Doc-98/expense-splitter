import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Settings from './Settings'

vi.mock('../supabaseClient', () => {
  const chain = new Proxy(
    {},
    { get: (_t, p) => (p === 'then' ? (res) => Promise.resolve({ data: null, error: null }).then(res) : () => chain) },
  )
  return { supabase: { from: () => chain, rpc: () => chain, auth: { signOut: () => Promise.resolve({}) } } }
})
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-me' }, displayName: 'Marco', setDisplayName: vi.fn() }),
}))
vi.mock('../context/CurrencyContext', () => ({
  useCurrency: () => ({ code: 'EUR', setCurrency: vi.fn() }),
  CURRENCIES: [{ code: 'EUR', symbol: '€', name: 'Euro' }],
}))
vi.mock('../components/SettingsNotificationsSection', () => ({ default: () => <div>notifications body</div> }))

// Other section bodies are stubbed, as in Settings.test.jsx (one of them imports a PWA virtual module).
vi.mock('../components/BudgetsSection', () => ({ default: () => <div /> }))
vi.mock('../components/ScanSettingsSection', () => ({ default: () => <div /> }))
vi.mock('../components/GuideSection', () => ({ default: () => <div /> }))
vi.mock('../components/AboutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsGroupsSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsLayoutSection', () => ({ default: () => <div /> }))
vi.mock('../components/SettingsUpdatesSection', () => ({ default: () => <div /> }))

describe('Settings notifications section', () => {
  it('deep-links with ?section=notifications', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?section=notifications']}>
        <Settings />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeInTheDocument()
    expect(await screen.findByText('notifications body')).toBeInTheDocument()
  })
})
