import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const PAYLOAD = {
  version: 1,
  time_zone: 'Europe/Rome',
  groups: [
    { id: 'flat', name: 'Flat', is_personal: false, member_id: 'me-in-flat', balance: -37783 },
    { id: 'me', name: 'Me', is_personal: true, member_id: 'me-in-me', balance: 0 },
  ],
  categories: [
    { key: 'groceries', name: 'Groceries', color: 'teal' },
    { key: 'rent', name: 'Rent', color: 'blue' },
    { key: 'uncategorized', name: 'Uncategorized', color: null },
  ],
  days: [
    { day: '2026-02-01', group_id: 'flat', paid: 3500, consumed: 1283, categories: { groceries: 283, uncategorized: 1000 } },
    { day: '2026-02-01', group_id: 'me', paid: 250, consumed: 250, categories: { groceries: 250 } },
    { day: '2026-03-01', group_id: 'flat', paid: 0, consumed: 45000, categories: { rent: 45000 } },
  ],
  departed: [
    {
      snapshot_id: 'snap-1',
      group_id: 'old',
      group_name: 'Old trip',
      left_at: '2026-02-20T10:00:00+00:00',
      balance: -1230,
      balance_settled: false,
      days: [
        { day: '2026-01-15', paid: 0, consumed: 400, categories: {} },
        { day: '2026-02-03', paid: 1250, consumed: 625, categories: { groceries: 625 } },
      ],
    },
  ],
}
const EMPTY_PERIOD_PAYLOAD = {
  version: 1,
  time_zone: 'UTC',
  groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'me-in-flat', balance: 0 }],
  categories: [{ key: 'groceries', name: 'Groceries', color: 'teal' }],
  days: [{ day: '2026-01-10', group_id: 'flat', paid: 1500, consumed: 1500, categories: { groceries: 1500 } }],
  departed: [],
}
let serverPayload
let clockMs = 1000
const originalMatchMedia = window.matchMedia
let perfSpy

function stubReducedMotion(matches = false) {
  window.matchMedia = vi.fn((q) => ({
    matches: matches && q.includes('reduce'),
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function makeRect(width = 350, height = 250) {
  return { left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) }
}

function stage() {
  return document.querySelector('.spending-stage')
}

function mockStageLayout() {
  const el = stage()
  el.getBoundingClientRect = () => makeRect(350, 250)
  for (const plot of document.querySelectorAll('.spending-plot')) {
    plot.getBoundingClientRect = () => makeRect(350, 160)
  }
  return el
}

function dispatchPointer(el, type, { clientX, clientY, pointerId, isPrimary, button, timeStamp }) {
  const ev = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(ev, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    pointerId: { value: pointerId },
    isPrimary: { value: isPrimary },
    button: { value: button },
    timeStamp: { value: timeStamp },
  })
  fireEvent(el, ev)
}

function swipe(el, startX, endX, { startY = 120, endY = 120, pointerId = 1, isPrimary = true, step = true, durationMs = 500 } = {}) {
  const startMs = clockMs
  const baseDateMs = Date.now()
  dispatchPointer(el, 'pointerdown', { clientX: startX, clientY: startY, pointerId, isPrimary, button: 0, timeStamp: clockMs })
  if (step) {
    clockMs = startMs + durationMs / 2
    vi.setSystemTime(new Date(baseDateMs + durationMs / 2))
    dispatchPointer(el, 'pointermove', { clientX: (startX + endX) / 2, clientY: (startY + endY) / 2, pointerId, isPrimary, button: 0, timeStamp: clockMs })
  }
  clockMs = startMs + durationMs
  vi.setSystemTime(new Date(baseDateMs + durationMs))
  dispatchPointer(el, 'pointermove', { clientX: endX, clientY: endY, pointerId, isPrimary, button: 0, timeStamp: clockMs })
  dispatchPointer(el, 'pointerup', { clientX: endX, clientY: endY, pointerId, isPrimary, button: 0, timeStamp: clockMs })
  clockMs += 500
  vi.setSystemTime(new Date(baseDateMs + durationMs + 500))
}

const amount = () => document.querySelector('.spending-ring-amount .visually-hidden')?.textContent
const label = () => document.querySelector('.spending-ring-label')?.textContent
const note = () => document.querySelector('.spending-ring-note')?.textContent
const caption = () => document.querySelector('.stats-caption')?.textContent
const categoryButton = (name) => screen.getByText(name, { selector: '.stats-row-name, .stats-row-name *' }).closest('button')
const dots = () => within(screen.getByRole('group', { name: 'Show spending as' }))

function openPeriod(kind, choice) {
  fireEvent.click(screen.getByRole('button', { name: /Change period$/ }))
  const dialog = screen.getByRole('dialog', { name: 'Show me' })
  if (kind) fireEvent.click(within(dialog).getByRole('button', { name: kind }))
  fireEvent.click(within(dialog).getByRole('button', { name: choice }))
}

beforeEach(() => {
  if (!document.getElementById('print-root')) {
    const printRoot = document.createElement('div')
    printRoot.id = 'print-root'
    document.body.appendChild(printRoot)
  }
  serverPayload = PAYLOAD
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
  stubReducedMotion(false)
  clockMs = 1000
  perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => clockMs)
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 1, 15, 12) })
})

afterEach(() => {
  perfSpy.mockRestore()
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
})

function renderPage() {
  return render(
    <CurrencyProvider>
      <AccountStats />
    </CurrencyProvider>
  )
}

describe('AccountStats — figure views and navigation', () => {
  it('opens on the ring with consistent figures across Ring, Columns, Running total, and Categories', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))

    expect(screen.getByRole('group', { name: 'Your share, by category' })).toBeInTheDocument()
    expect(label()).toBe('Your share')
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')
    expect(dots().getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-pressed', 'false')
    expect(dots().getByRole('button', { name: 'Running total' })).toHaveAttribute('aria-pressed', 'false')

    // Columns shows the same total.
    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(screen.getByRole('group', { name: 'Your share, by day' })).toBeInTheDocument()
    expect(amount()).toBe('€21.58')
    expect(label()).toBe('Your share')

    // Running total shows the cumulative total up to today and compares with January.
    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(screen.getByRole('group', { name: 'Your share, running total' })).toBeInTheDocument()
    expect(amount()).toBe('€21.58')
    expect(label()).toMatch(/^Your share by /)
    expect(note()).toMatch(/more than by /i)
  })

  it('cycles views via swipes, ignores short or vertical swipes, and ignores a second finger', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    const el = mockStageLayout()

    // Short slow swipe does nothing.
    swipe(el, 200, 160)
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')

    // Mostly vertical swipe does nothing.
    swipe(el, 200, 130, { startY: 40, endY: 220 })
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')

    // Second finger while first is down changes nothing.
    fireEvent.pointerDown(el, { clientX: 200, clientY: 120, pointerId: 1, isPrimary: true, button: 0 })
    fireEvent.pointerDown(el, { clientX: 100, clientY: 120, pointerId: 2, isPrimary: false, button: 0 })
    fireEvent.pointerMove(el, { clientX: 40, clientY: 120, pointerId: 2, isPrimary: false, button: 0 })
    fireEvent.pointerUp(el, { clientX: 40, clientY: 120, pointerId: 2, isPrimary: false, button: 0 })
    fireEvent.pointerUp(el, { clientX: 190, clientY: 120, pointerId: 1, isPrimary: true, button: 0 })
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')

    // Left swipe > 55px advances Ring -> Columns -> Running total -> Ring.
    swipe(el, 250, 150)
    expect(dots().getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-pressed', 'true')
    swipe(el, 250, 150)
    expect(dots().getByRole('button', { name: 'Running total' })).toHaveAttribute('aria-pressed', 'true')
    swipe(el, 250, 150)
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')

    // Right swipe > 55px wraps Ring -> Running total.
    swipe(el, 150, 250)
    expect(dots().getByRole('button', { name: 'Running total' })).toHaveAttribute('aria-pressed', 'true')

    // Quick flick > 12px and > 0.25px/ms wraps Running total -> Ring.
    swipe(el, 200, 180, { durationMs: 40 })
    expect(dots().getByRole('button', { name: 'Ring' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the pictures hidden from screen readers', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    for (const selector of ['.spending-ring-arc', '.spending-column', '.spending-plot']) {
      for (const node of document.querySelectorAll(selector)) {
        const hidden = node.closest('[aria-hidden="true"]')
        expect(hidden).not.toBeNull()
      }
    }
  })

  it('works cleanly when reduced motion is enabled', async () => {
    stubReducedMotion(true)
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(dots().getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-pressed', 'true')
    expect(amount()).toBe('€21.58')
  })
})

describe('AccountStats — picking categories, ring touches, and keyboard', () => {
  it('picks one or several categories, keeps them across pictures and periods, and clears via link', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))

    fireEvent.click(categoryButton('Groceries'))
    expect(categoryButton('Groceries')).toHaveAttribute('aria-pressed', 'true')
    expect(label()).toBe('Groceries')
    expect(amount()).toBe('€11.58')
    expect(note()).toBe('54% of your share')

    fireEvent.click(categoryButton('Uncategorized'))
    expect(label()).toBe('2 categories')
    expect(amount()).toBe('€21.58')
    expect(note()).toBe('100% of your share')

    // Persists across views.
    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(label()).toBe('2 categories')
    expect(amount()).toBe('€21.58')

    // Unpick Uncategorized so only Groceries stays picked across periods.
    fireEvent.click(categoryButton('Uncategorized'))
    expect(label()).toBe('Groceries')

    // Switch to January 2026 where Groceries has 0 spending: stays picked.
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }))
    await waitFor(() => expect(amount()).toBe('€0.00'))
    expect(label()).toBe('Groceries')

    fireEvent.click(screen.getByRole('button', { name: 'Show every category' }))
    await waitFor(() => expect(amount()).toBe('€4.00'))
    expect(label()).toBe('Your share')
  })

  it('picks slices by tapping the ring and clears all when tapping the hole', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    const el = mockStageLayout()

    // Ring is 244px centered in 350px width at top -> center (175, 122), top slice (Groceries, largest first) at (175, 14).
    swipe(el, 175, 175, { startY: 14, endY: 14, step: false })
    expect(label()).toBe('Groceries')
    expect(amount()).toBe('€11.58')

    // Tapping the same slice again lets go.
    swipe(el, 175, 175, { startY: 14, endY: 14, step: false })
    expect(label()).toBe('Your share')

    // Pick Groceries, then tap the center hole to clear all.
    swipe(el, 175, 175, { startY: 14, endY: 14, step: false })
    expect(label()).toBe('Groceries')
    swipe(el, 175, 175, { startY: 122, endY: 122, step: false })
    expect(label()).toBe('Your share')
  })

  it('reads days via keyboard on Columns and Running total and steps back with Escape', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    const el = stage()

    // On Ring, arrows change the period.
    fireEvent.keyDown(el, { key: 'ArrowLeft' })
    await waitFor(() => expect(amount()).toBe('€4.00'))
    fireEvent.keyDown(el, { key: 'ArrowRight' })
    await waitFor(() => expect(amount()).toBe('€21.58'))

    // Pick a category, switch to Columns, then ArrowLeft reads the last day.
    fireEvent.click(categoryButton('Groceries'))
    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    fireEvent.keyDown(el, { key: 'ArrowLeft' })
    await waitFor(() => expect(label()).toMatch(/^Groceries, /))
    expect(caption()).toBeTruthy()

    // First Escape clears the day, second Escape clears the picked category.
    fireEvent.keyDown(el, { key: 'Escape' })
    expect(label()).toBe('Groceries')
    fireEvent.keyDown(el, { key: 'Escape' })
    expect(label()).toBe('Your share')

    // On Running total, ArrowLeft moves through days and the link above Categories clears the day first.
    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    fireEvent.keyDown(el, { key: 'ArrowLeft' })
    await waitFor(() => expect(label()).toMatch(/^Your share by /))
    expect(screen.getByRole('button', { name: /Show all of February/i })).toBeInTheDocument()
  })

  it('shows fronted amount and overall balance in words under the figure', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    const pairText = document.querySelector('.stats-pair')?.textContent ?? ''
    expect(pairText).toMatch(/50\.00/)
    expect(pairText).toMatch(/390\.13/)
  })

  it('renders a departed group without saved categories cleanly in all three pictures', async () => {
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }))
    await waitFor(() => expect(amount()).toBe('€4.00'))

    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(amount()).toBe('€4.00')
    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(amount()).toBe('€4.00')
  })

  it('handles 29 February year comparison on AccountStats Running total', async () => {
    vi.setSystemTime(new Date(2024, 2, 10, 12))
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'm1', balance: 0 }],
      categories: [{ key: 'groceries', name: 'Groceries', color: 'teal' }],
      days: [
        { day: '2023-02-28', group_id: 'flat', paid: 1000, consumed: 1000, categories: { groceries: 1000 } },
        { day: '2023-03-01', group_id: 'flat', paid: 500, consumed: 500, categories: { groceries: 500 } },
        { day: '2024-02-29', group_id: 'flat', paid: 2000, consumed: 2000, categories: { groceries: 2000 } },
        { day: '2024-03-01', group_id: 'flat', paid: 1000, consumed: 1000, categories: { groceries: 1000 } },
      ],
      departed: [],
    }
    setStatsPreferences({ defaultGranularity: 'year' })
    renderPage()
    await waitFor(() => expect(amount()).toBe('€30.00'))

    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(amount()).toBe('€30.00')
    expect(note()).toMatch(/€15\.00 more than/i)
  })
})

describe('AccountStats — tabs, currencies, refunds, and empty state', () => {
  it('shows Months only for year or all time, hides Budgets when disabled, and falls back to first tab', async () => {
    mockFetchThresholds.mockResolvedValue([{ id: 't1', category_name: 'Groceries', amount: 50 }])
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))

    expect(screen.queryByRole('button', { name: 'Months' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Budgets' })).toBeInTheDocument()

    // Switch to Year, open Months, then switch back to Month -> Categories takes over.
    openPeriod('Year', '2026')
    fireEvent.click(screen.getByRole('button', { name: 'Months' }))
    fireEvent.click(screen.getByRole('button', { name: /Change period$/ }))
    const dialog = screen.getByRole('dialog', { name: 'Show me' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Month' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Feb' }))
    expect(screen.queryByRole('button', { name: 'Months' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Categories' })).toBeInTheDocument()
  })

  it('hides Budgets tab when thresholdsPosition is hidden in settings', async () => {
    mockFetchThresholds.mockResolvedValue([{ id: 't1', category_name: 'Groceries', amount: 50 }])
    setStatsPreferences({ defaultGranularity: 'month', thresholdsPosition: 'hidden' })
    renderPage()
    await waitFor(() => expect(amount()).toBe('€21.58'))

    expect(screen.queryByRole('button', { name: 'Budgets' })).not.toBeInTheDocument()
  })

  it('shows empty state cleanly across all three pictures', async () => {
    serverPayload = EMPTY_PERIOD_PAYLOAD
    renderPage()
    await waitFor(() => expect(screen.getByText('No spending in this period.')).toBeInTheDocument())

    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(screen.getByRole('group', { name: 'Your share, by day' })).toBeInTheDocument()

    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(screen.getByRole('group', { name: 'Your share, running total' })).toBeInTheDocument()
  })

  it('omits percentage over 100% when a negative refund category exists', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [{ id: 'flat', name: 'Flat', is_personal: false, member_id: 'm1', balance: 0 }],
      categories: [
        { key: 'groceries', name: 'Groceries', color: 'teal' },
        { key: 'refunds', name: 'Refunds', color: 'red' },
      ],
      days: [
        { day: '2026-02-05', group_id: 'flat', paid: 5000, consumed: 5000, categories: { groceries: 5000 } },
        { day: '2026-02-06', group_id: 'flat', paid: -2000, consumed: -2000, categories: { refunds: -2000 } },
      ],
      departed: [],
    }
    renderPage()
    await waitFor(() => expect(amount()).toBe('€30.00'))

    fireEvent.click(categoryButton('Groceries'))
    expect(amount()).toBe('€50.00')
    expect(note() ?? '').not.toMatch(/167%|166%/)
  })

  it('includes a bill dated ahead inside the month in the total and columns', async () => {
    serverPayload = {
      ...PAYLOAD,
      days: [
        ...PAYLOAD.days,
        { day: '2026-02-25', group_id: 'flat', paid: 1000, consumed: 1000, categories: { groceries: 1000 } },
      ],
    }
    renderPage()
    await waitFor(() => expect(amount()).toBe('€31.58'))

    fireEvent.click(dots().getByRole('button', { name: 'Columns' }))
    expect(amount()).toBe('€31.58')

    fireEvent.click(dots().getByRole('button', { name: 'Running total' }))
    expect(amount()).toBe('€31.58')
  })

  it('separates currencies and clears picked categories when switching currency', async () => {
    serverPayload = {
      version: 1,
      time_zone: 'UTC',
      groups: [
        { id: 'flat', name: 'Flat', is_personal: false, member_id: 'm1', balance: 0, currency_code: 'EUR' },
        { id: 'uk', name: 'UK Trip', is_personal: false, member_id: 'm2', balance: 0, currency_code: 'GBP' },
      ],
      categories: [
        { key: 'groceries', name: 'Groceries', color: 'teal' },
        { key: 'travel', name: 'Travel', color: 'blue' },
      ],
      days: [
        { day: '2026-02-01', group_id: 'flat', paid: 1000, consumed: 1000, categories: { groceries: 1000 } },
        { day: '2026-02-02', group_id: 'uk', paid: 2500, consumed: 2500, categories: { travel: 2500 } },
      ],
      departed: [],
    }
    renderPage()
    await waitFor(() => expect(amount()).toBe('€10.00'))

    fireEvent.click(categoryButton('Groceries'))
    expect(label()).toBe('Groceries')

    const gbpControl = screen.queryByRole('tab', { name: 'GBP' }) ?? screen.getByRole('button', { name: /GBP/ })
    fireEvent.click(gbpControl)
    await waitFor(() => expect(amount()).toBe('£25.00'))
    expect(label()).toBe('Your share')
  })
})
