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
    await user.click(await screen.findByRole('button', { name: 'Group currency: € EUR' }))
    expect(screen.getByRole('button', { name: '€ EUR' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '¥ JPY' }))
    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith('set_group_currency', {
        target_group_id: 'group-1',
        new_currency_code: 'JPY',
      })
    )
    await waitFor(() => expect(getCachedGroupCurrency('group-1')).toBe('JPY'))
    expect(screen.getByRole('button', { name: 'Group currency: ¥ JPY' })).toBeInTheDocument()
  })

  it('puts the currency back and says why when it can’t be changed', async () => {
    const user = userEvent.setup({ delay: null })
    mockFrom.mockImplementation((table) =>
      query({
        data: table === 'groups' ? { name: 'Tokyo Trip', admin_id: 'm-admin', currency_code: 'EUR' } : { id: 'm-admin' },
        error: null,
      })
    )
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not now' } })
    render(<GroupGeneralSection />)
    await user.click(await screen.findByRole('button', { name: 'Group currency: € EUR' }))
    await user.click(screen.getByRole('button', { name: '¥ JPY' }))
    expect(await screen.findByText('not now')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Group currency: € EUR' })).toBeInTheDocument()
  })

  it('shows read-only currency for non-admin members', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'groups') return query({ data: { name: 'Tokyo Trip', admin_id: 'm-other', currency_code: 'JPY' }, error: null })
      if (table === 'group_members') return query({ data: { id: 'm-me' }, error: null })
      return query({ data: null, error: null })
    })

    render(<GroupGeneralSection />)
    expect(await screen.findByText(/¥ JPY/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Group currency/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Only the group admin can change the group currency/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'For you only' })).toBeInTheDocument()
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
    expect(screen.queryByRole('heading', { name: 'For you only' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Mute notifications for this group' })).not.toBeInTheDocument()
  })
})

describe('GroupGeneralSection name', () => {
  const asMember = (update) =>
    mockFrom.mockImplementation((table) =>
      table === 'groups'
        ? {
            select: () => query({ data: { name: 'Tokyo Trip', admin_id: 'm-other', currency_code: 'JPY' }, error: null }),
            update,
          }
        : query({ data: { id: 'm-me' }, error: null })
    )

  it('is changed by anyone, and the page hears about it', async () => {
    const user = userEvent.setup({ delay: null })
    const update = vi.fn(() => query({ error: null }))
    const onRenamed = vi.fn()
    asMember(update)
    render(<GroupGeneralSection onRenamed={onRenamed} />)
    const field = await screen.findByDisplayValue('Tokyo Trip')
    expect(screen.getByRole('button', { name: 'Save group name' })).toBeDisabled()
    await user.clear(field)
    await user.type(field, 'Kyoto Trip')
    await user.click(screen.getByRole('button', { name: 'Save group name' }))
    expect(update).toHaveBeenCalledWith({ name: 'Kyoto Trip' })
    await waitFor(() => expect(onRenamed).toHaveBeenCalledWith('Kyoto Trip'))
    expect(screen.getByRole('button', { name: 'Save group name' })).toBeDisabled()
  })

  it('says why, and keeps what was typed, when it can’t be saved', async () => {
    const user = userEvent.setup({ delay: null })
    const onRenamed = vi.fn()
    asMember(() => query({ error: { message: 'no connection' } }))
    render(<GroupGeneralSection onRenamed={onRenamed} />)
    const field = await screen.findByDisplayValue('Tokyo Trip')
    await user.type(field, ' 2{Enter}')
    expect(await screen.findByText('no connection')).toBeInTheDocument()
    expect(field).toHaveValue('Tokyo Trip 2')
    expect(onRenamed).not.toHaveBeenCalled()
  })
})
