import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const { mockStats, mockPrices, online } = vi.hoisted(() => ({ mockStats: vi.fn(), mockPrices: vi.fn(), online: { value: true } }))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../lib/onlineStatus', () => ({ useOnlineStatus: () => ({ isOnline: online.value }) }))
vi.mock('../lib/statsApi', () => ({ deviceTimeZone: () => 'Europe/Rome', fetchAccountStats: mockStats }))
vi.mock('../lib/priceChange', async (original) => ({ ...(await original()), fetchPriceRows: mockPrices }))

import MonthStory from './MonthStory'
import { lastStorySeen } from '../lib/storySeen'

const PAYLOAD = {
  groups: [{ id: 'g1', name: 'Flat', currency_code: 'EUR', member_id: 'm1', balance: 0 }],
  categories: [{ key: 'groceries', name: 'Groceries', color: '#534195' }],
  departed: [],
  days: [
    { day: '2026-10-05', group_id: 'g1', paid: 0, consumed: 10000, categories: { groceries: 10000 } },
    { day: '2026-11-05', group_id: 'g1', paid: 20000, consumed: 7300, categories: { groceries: 7300 } },
  ],
}
const open = (month = '2026-11') =>
  render(
    <MemoryRouter initialEntries={['/stats', `/stats/month?m=${month}`]}>
      <Routes>
        <Route path="/stats" element={<p>Your stats</p>} />
        <Route path="/stats/month" element={<MonthStory />} />
      </Routes>
    </MemoryRouter>
  )
const next = (user) => user.click(screen.getByRole('button', { name: 'Next page' }))

beforeEach(() => {
  // Months are named, and compared, as of today.
  vi.setSystemTime(new Date('2026-12-19T12:00:00'))
  localStorage.clear()
  online.value = true
  mockStats.mockReset().mockResolvedValue(PAYLOAD)
  mockPrices.mockReset().mockResolvedValue([])
})
afterEach(() => vi.useRealTimers())

describe('Your month', () => {
  it('goes through the month, page by page, and back', async () => {
    const user = userEvent.setup()
    open()
    expect(await screen.findByRole('heading', { name: 'Your November' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Previous page' })).not.toBeInTheDocument()
    await waitFor(() => expect(lastStorySeen()).toBe('2026-11'))
    await next(user)
    expect(screen.getByRole('heading', { name: 'Your share came to' })).toBeInTheDocument()
    expect(screen.getByText('27% less than October')).toBeInTheDocument()
    await next(user)
    expect(screen.getByRole('heading', { name: 'Where it went' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(screen.getByRole('heading', { name: 'Your share came to' })).toBeInTheDocument()
  })

  it('has a page about a price only when one really changed', async () => {
    const at = (on) => new Date(`${on}T12:00:00`)
    mockPrices.mockResolvedValue([
      { name: 'Olive oil', unitPrice: 7.9, billId: 'a', at: at('2026-09-01') },
      { name: 'Olive oil', unitPrice: 7.9, billId: 'b', at: at('2026-10-01') },
      { name: 'Olive oil', unitPrice: 8.9, billId: 'c', at: at('2026-11-05') },
    ])
    open()
    await screen.findByRole('region', { name: 'Page 1 of 5' })
    await act(async () => {}) // it listens for keys only once it's on screen
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('heading', { name: 'Olive oil went up 13%' })).toBeInTheDocument()
  })

  it('ends on a summary you can start over from or close', async () => {
    const user = userEvent.setup()
    open()
    await screen.findByRole('region', { name: 'Page 1 of 4' })
    await act(async () => {}) // it listens for keys only once it's on screen
    for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
    expect(screen.getByText('You fronted').nextSibling).toHaveTextContent('€200.00')
    await user.click(screen.getByRole('button', { name: 'Watch it again' }))
    expect(screen.getByRole('heading', { name: 'Your November' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText('Your stats')).toBeInTheDocument()
  })

  it("doesn't count a month still going on as seen", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T12:00:00') })
    try {
      open()
      expect(await screen.findByText(/So far, in a few pages/)).toBeInTheDocument()
      expect(lastStorySeen()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('looks up prices for you, not for the whole group', async () => {
    open()
    await screen.findByRole('heading', { name: 'Your November' })
    await waitFor(() => expect(mockPrices).toHaveBeenCalledWith([{ id: 'g1', member_id: 'm1' }], '2026-11'))
  })

  it('says so when there is nothing to tell', async () => {
    open('2026-03')
    expect(await screen.findByText('Nothing spent in March')).toBeInTheDocument()
    expect(lastStorySeen()).toBeNull()
  })

  it('says why it is empty offline', () => {
    online.value = false
    open()
    expect(screen.getByText(/You're offline/)).toBeInTheDocument()
  })
})
