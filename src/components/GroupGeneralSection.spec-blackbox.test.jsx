import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import GroupGeneralSection from './GroupGeneralSection'
import { clearGroupCurrencyCache } from '../lib/groupCurrencyCache'

const db = vi.hoisted(() => ({ personal: false }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      const row =
        table === 'groups'
          ? { name: 'Tokyo Trip', admin_id: 'm-me', currency_code: 'EUR', is_personal: db.personal }
          : { id: 'm-me' }
      const chain = new Proxy(
        {},
        {
          get: (_t, p) =>
            p === 'then' ? (res) => Promise.resolve({ data: row, error: null }).then(res) : () => chain,
        },
      )
      return chain
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children }) => <a href={to}>{children}</a>,
}))
beforeEach(() => clearGroupCurrencyCache())

describe('GroupGeneralSection notifications', () => {
  it('shows the mute toggle under a Notifications heading on a shared group', async () => {
    db.personal = false
    render(<GroupGeneralSection isPersonal={false} />)
    expect(await screen.findByText('Mute notifications for this group')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
  })
  it('hides it on a personal space', async () => {
    db.personal = true
    render(<GroupGeneralSection isPersonal />)
    await screen.findByDisplayValue('Tokyo Trip').catch(() => {})
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByText('Mute notifications for this group')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Notifications' })).not.toBeInTheDocument()
  })
})
