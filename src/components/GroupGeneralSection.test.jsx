import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupGeneralSection from './GroupGeneralSection'
import { clearGroupCurrencyCache, getCachedGroupCurrency } from '../lib/groupCurrencyCache'

const { mockFrom, mockRpc, mockNavigate } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

function query(result) {
  const chain = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === 'then' ? (res, rej) => Promise.resolve(result).then(res, rej) : () => chain),
    }
  )
  return chain
}

beforeEach(() => {
  clearGroupCurrencyCache()
  mockFrom.mockReset()
  mockRpc.mockReset()
})

describe('GroupGeneralSection currency', () => {
  it('lets the group admin change the group currency via set_group_currency RPC', async () => {
    const user = userEvent.setup({ delay: null })
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return query({ data: { name: 'Tokyo Trip', admin_id: 'm-admin', currency_code: 'EUR' }, error: null })
      if (table === 'group_members') return query({ data: { id: 'm-admin' }, error: null })
      return query({ data: null, error: null })
    })
    mockRpc.mockResolvedValue({ data: 'JPY', error: null })

    render(<GroupGeneralSection />)
    const select = await screen.findByLabelText('Group currency')
    expect(select).toHaveValue('EUR')

    await user.selectOptions(select, 'JPY')
    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith('set_group_currency', {
        target_group_id: 'group-1',
        new_currency_code: 'JPY',
      })
    )
    await waitFor(() => expect(getCachedGroupCurrency('group-1')).toBe('JPY'))
  })

  it('shows read-only currency for non-admin members', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return query({ data: { name: 'Tokyo Trip', admin_id: 'm-other', currency_code: 'JPY' }, error: null })
      if (table === 'group_members') return query({ data: { id: 'm-me' }, error: null })
      return query({ data: null, error: null })
    })

    render(<GroupGeneralSection />)
    expect(await screen.findByText(/¥ JPY/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Group currency')).not.toBeInTheDocument()
    expect(screen.getByText(/Only the group admin can change the group currency/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Mute notifications for this group' })).toBeInTheDocument()
  })

  it('hides group mute toggle on personal space', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return query({ data: { name: 'Personal', admin_id: 'm-me', currency_code: 'EUR' }, error: null })
      if (table === 'group_members') return query({ data: { id: 'm-me' }, error: null })
      return query({ data: null, error: null })
    })

    render(<GroupGeneralSection isPersonal />)
    await screen.findByDisplayValue('Personal')
    expect(screen.queryByRole('heading', { name: 'Notifications' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Mute notifications for this group' })).not.toBeInTheDocument()
  })
})
