import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AccountStats from './AccountStats'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { accountStatsPayloadCache } from '../lib/statsPayloadCache'
import { setStatsPreferences } from '../lib/statsPreferences'

const { mockFrom, mockRpc, mockFetchThresholds } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchThresholds: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('../lib/thresholds', () => ({ fetchThresholds: mockFetchThresholds }))
vi.mock('react-router-dom', () => ({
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
      get: (_target, prop) => (prop === 'then' ? (resolve, reject) => Promise.resolve(result).then(resolve, reject) : () => chain),
    }
  )
  return chain
}

let serverPayload

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  mockFrom.mockReset().mockImplementation((table) => {
    if (table !== 'departure_snapshots') throw new Error(`unexpected table: ${table}`)
    return query({ data: null, error: null })
  })
  mockRpc.mockReset().mockImplementation(async (fn) => {
    if (fn !== 'get_account_stats') throw new Error(`unexpected rpc: ${fn}`)
    return { data: serverPayload, error: null }
  })
  mockFetchThresholds.mockReset().mockResolvedValue([])
  accountStatsPayloadCache.clear()
  localStorage.clear()
  setStatsPreferences({ defaultGranularity: 'month' })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
})

afterEach(() => {
  vi.useRealTimers()
})

function renderPage() {
  return render(
    <CurrencyProvider>
      <AccountStats />
    </CurrencyProvider>
  )
}

describe('AccountStats balance wording (motion-and-polish brief)', () => {
  it('uses words ("you owe" / "you\'re owed") instead of + / − signs for overall balances', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: 'home', name: 'Home', is_personal: true, currency_code: 'EUR', member_id: 'm1', balance: 2000 },
        { id: 'tokyo', name: 'Tokyo', is_personal: false, currency_code: 'JPY', member_id: 'm2', balance: -500000 },
      ],
      categories: [{ key: 'food', name: 'Food', color: 'teal' }],
      days: [
        { day: '2026-02-05', group_id: 'home', paid: 2500, consumed: 2500, categories: { food: 2500 } },
        { day: '2026-02-06', group_id: 'tokyo', paid: 100000, consumed: 50000, categories: { food: 50000 } },
      ],
      departed: [],
    }
    renderPage()

    expect(await screen.findByText('€20.00 EUR', { selector: '.stats-summary-value' })).toBeInTheDocument()
    expect(screen.getByText('¥5000.00 JPY', { selector: '.stats-summary-value' })).toBeInTheDocument()
    const summaryText = document.querySelector('.stats-summary').textContent
    expect(summaryText).toMatch(/you're owed/i)
    expect(summaryText).toMatch(/you owe/i)
    expect(summaryText).not.toMatch(/\+€20\.00/)
    expect(summaryText).not.toMatch(/−¥5000\.00/)
  })

  it('uses "all even" when the overall balance is zero', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: 'flat', name: 'Flat', is_personal: false, currency_code: 'EUR', member_id: 'm1', balance: 0 },
      ],
      categories: [{ key: 'food', name: 'Food', color: 'teal' }],
      days: [
        { day: '2026-02-05', group_id: 'flat', paid: 2500, consumed: 2500, categories: { food: 2500 } },
      ],
      departed: [],
    }
    renderPage()

    expect(await screen.findByText('€0.00', { selector: '.stats-summary-value' })).toBeInTheDocument()
    expect(document.querySelector('.stats-summary').textContent).toMatch(/all even/i)
  })
})
