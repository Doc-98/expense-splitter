import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Groups from './Groups'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { homeBalancesCache, HOME_BALANCES_KEY } from '../lib/homeBalances'

const { mockGroups, mockDetails, online } = vi.hoisted(() => ({
  mockGroups: vi.fn(),
  mockDetails: vi.fn(),
  online: { value: true },
}))

vi.mock('../supabaseClient', () => ({ supabase: { rpc: vi.fn() } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../lib/onlineStatus', async (original) => ({
  ...(await original()),
  useOnlineStatus: () => ({ isOnline: online.value }),
}))
vi.mock('../lib/groupsList', () => ({ fetchMyGroups: mockGroups, openPersonalGroup: vi.fn() }))
vi.mock('../lib/prefetchGroup', () => ({ warmUpTopGroups: vi.fn() }))
vi.mock('../lib/homeBalances', async (original) => ({ ...(await original()), fetchHomeDetails: mockDetails }))

const DETAILS = {
  byGroup: { g1: { cents: 1550, code: 'EUR' } },
  totals: [{ code: 'EUR', owed: 1550, owe: 0, left: 0 }],
  people: {},
  months: [],
}

function open() {
  const user = userEvent.setup({ delay: null })
  render(
    <MemoryRouter>
      <CurrencyProvider>
        <Groups />
      </CurrencyProvider>
    </MemoryRouter>
  )
  return user
}

beforeEach(() => {
  online.value = true
  groupsListCache.clear()
  homeBalancesCache.clear()
  mockGroups.mockReset().mockResolvedValue([{ id: 'g1', name: 'Flat 3B', currency_code: 'EUR' }])
  mockDetails.mockReset().mockResolvedValue(DETAILS)
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
})

describe('Groups create menu (black-box)', () => {
  it('removes the inline group text box and opens Create menu with New group and New bill', async () => {
    const user = open()
    await screen.findByRole('link', { name: /Flat 3B/ })
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    const fab = screen.getByRole('button', { name: 'Create' })
    expect(fab).toHaveAttribute('aria-expanded', 'false')
    await user.click(fab)

    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /^New group/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^New bill/ })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: /^New group/ }))
    expect(await screen.findByLabelText('Group name')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create group' })).toBeDisabled()
  })

  it('disables New group offline with "Needs a connection"', async () => {
    online.value = false
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, [{ id: 'g1', name: 'Flat 3B', currency_code: 'EUR' }])
    homeBalancesCache.set(HOME_BALANCES_KEY, DETAILS)
    const user = open()
    await screen.findByRole('link', { name: /Flat 3B/ })

    await user.click(screen.getByRole('button', { name: 'Create' }))
    const newGroup = screen.getByRole('button', { name: /^New group/ })
    expect(newGroup).toBeDisabled()
    expect(newGroup).toHaveTextContent('Needs a connection')
  })
})
