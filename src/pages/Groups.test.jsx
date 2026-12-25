import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Groups from './Groups'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupsListCache } from '../lib/groupsListCache'
import { homeBalancesCache, HOME_BALANCES_KEY } from '../lib/homeBalances'

const { mockGroups, mockDetails } = vi.hoisted(() => ({ mockGroups: vi.fn(), mockDetails: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../lib/groupsList', () => ({ fetchMyGroups: mockGroups, openPersonalGroup: vi.fn() }))
vi.mock('../lib/prefetchGroup', () => ({ warmUpTopGroups: vi.fn() }))
vi.mock('../components/FloatingBillButtons', () => ({ default: () => null }))
vi.mock('../lib/homeBalances', async (original) => ({ ...(await original()), fetchHomeDetails: mockDetails }))

const DETAILS = {
  byGroup: { g1: { cents: 1550, code: 'EUR' } },
  totals: [{ code: 'EUR', owed: 1550, owe: 0, left: 0 }],
  people: {},
  months: [],
}
const open = () =>
  render(
    <MemoryRouter>
      <CurrencyProvider>
        <Groups />
      </CurrencyProvider>
    </MemoryRouter>
  )

beforeEach(() => {
  groupsListCache.clear()
  homeBalancesCache.clear()
  mockGroups.mockReset().mockResolvedValue([{ id: 'g1', name: 'Flat 3B', currency_code: 'EUR' }])
  mockDetails.mockReset().mockResolvedValue(DETAILS)
})

describe('Groups', () => {
  it('waits for the list when only the balances were saved from last time', async () => {
    homeBalancesCache.set(HOME_BALANCES_KEY, DETAILS)
    open()
    expect(await screen.findByRole('link', { name: /Flat 3B You're owed €15.50/ })).toBeInTheDocument()
  })

  it('shows the groups by name when the balances fail to load', async () => {
    mockDetails.mockRejectedValue(new Error('busy'))
    open()
    expect(await screen.findByRole('link', { name: 'Flat 3B' })).toBeInTheDocument()
  })
})
