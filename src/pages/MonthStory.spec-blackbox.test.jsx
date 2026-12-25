import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import MonthStory from './MonthStory'
import { clearStorySeen, lastStorySeen } from '../lib/storySeen'

const { mockFetchAccountStats, mockFetchPriceRows } = vi.hoisted(() => ({
  mockFetchAccountStats: vi.fn(),
  mockFetchPriceRows: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('../lib/statsApi', () => ({
  deviceTimeZone: () => 'UTC',
  fetchAccountStats: mockFetchAccountStats,
}))
vi.mock('../lib/priceChange', async () => {
  const actual = await vi.importActual('../lib/priceChange')
  return {
    ...actual,
    fetchPriceRows: mockFetchPriceRows,
  }
})

function makePayload(days) {
  return {
    version: 1,
    time_zone: 'UTC',
    groups: [
      { id: 'flat', name: 'Flat', is_personal: false, currency_code: 'EUR', member_id: 'm1', balance: 0 },
    ],
    categories: [
      { key: 'food', name: 'Food', color: 'teal' },
      { key: 'rent', name: 'Rent', color: 'blue' },
    ],
    days,
    departed: [],
  }
}

const COMPLETED_DAYS = [
  { day: '2026-10-10', group_id: 'flat', paid: 10000, consumed: 10000, categories: { food: 10000 } },
  { day: '2026-11-05', group_id: 'flat', paid: 50000, consumed: 20000, categories: { rent: 15000, food: 5000 } },
]

function renderStory(url = '/stats/month?m=2026-11') {
  return render(
    <MemoryRouter initialEntries={['/stats', url]} initialIndex={1}>
      <Routes>
        <Route path="/stats/month" element={<MonthStory />} />
        <Route path="*" element={<div data-testid="left-story">Closed</div>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  clearStorySeen()
  mockFetchAccountStats.mockReset().mockResolvedValue(makePayload(COMPLETED_DAYS))
  mockFetchPriceRows.mockReset().mockResolvedValue([])
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 3, 12) })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MonthStory page (motion-and-polish brief)', () => {
  it('renders 4 pages when there is no price change, uses share vs fronted, and marks the month seen', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderStory('/stats/month?m=2026-11')

    expect(await screen.findByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()
    expect(lastStorySeen()).toBe('2026-11')

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByRole('region', { name: 'Page 2 of 4' })).toBeInTheDocument()
    // Page 2 shows personal share (€200.00), not fronted (€500.00)
    expect(screen.getByRole('region', { name: 'Page 2 of 4' }).textContent).toContain('200.00')

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByRole('region', { name: 'Page 3 of 4' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    const lastPage = screen.getByRole('region', { name: 'Page 4 of 4' })
    expect(lastPage).toBeInTheDocument()
    expect(lastPage.textContent).toMatch(/You fronted/i)
    expect(lastPage.textContent).toContain('500.00')
    expect(screen.getByRole('button', { name: 'Watch it again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Watch it again' }))
    expect(screen.getByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()
  })

  it('adds a price change page (5 pages total) when a certain price change exists', async () => {
    mockFetchPriceRows.mockResolvedValue([
      { name: 'Whole Milk', unitPrice: 2.0, billId: 'b1', at: new Date('2026-09-01T12:00:00Z') },
      { name: 'whole milk', unitPrice: 2.0, billId: 'b2', at: new Date('2026-10-01T12:00:00Z') },
      { name: 'WHOLE MILK', unitPrice: 2.5, billId: 'b3', at: new Date('2026-11-12T12:00:00Z') },
    ])

    renderStory('/stats/month?m=2026-11')
    expect(await screen.findByRole('region', { name: 'Page 1 of 5' })).toBeInTheDocument()
  })

  it('shows "So far" and does not mark the ongoing month as seen', async () => {
    vi.setSystemTime(new Date(2026, 10, 15, 12)) // Nov 15, 2026
    renderStory('/stats/month?m=2026-11')

    expect(await screen.findByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()
    expect(document.body.textContent).toMatch(/so far/i)
    expect(lastStorySeen()).toBeNull()
  })

  it('supports keyboard ArrowRight, ArrowLeft, and Escape controls', async () => {
    renderStory('/stats/month?m=2026-11')
    expect(await screen.findByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('region', { name: 'Page 2 of 4' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByTestId('left-story')).toBeInTheDocument()
  })

  it('handles an empty month without crashing', async () => {
    mockFetchAccountStats.mockResolvedValue(makePayload([]))
    renderStory('/stats/month?m=2026-11')

    expect(await screen.findByRole('button', { name: /close|done|back/i })).toBeInTheDocument()
  })
})
