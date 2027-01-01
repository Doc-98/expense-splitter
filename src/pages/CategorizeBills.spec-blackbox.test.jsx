import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { CurrencyProvider } from '../context/CurrencyProvider'
import CategorizeBills from './CategorizeBills'

const api = vi.hoisted(() => ({
  fetchBillsAndPeople: vi.fn(),
  fetchCategories: vi.fn(),
  saveCategories: vi.fn(),
  clearCategories: vi.fn(),
  classifyTitles: vi.fn(),
  resolveClassifyStrategy: vi.fn(),
  online: { isOnline: true },
}))

vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/turnedBills', () => ({ fetchBillsAndPeople: api.fetchBillsAndPeople }))
vi.mock('../lib/categories', () => ({ fetchCategories: api.fetchCategories }))
vi.mock('../lib/sortedBills', () => ({
  saveCategories: api.saveCategories,
  clearCategories: api.clearCategories,
}))
vi.mock('../lib/billCategorization', () => ({
  classifyTitles: api.classifyTitles,
  resolveClassifyStrategy: api.resolveClassifyStrategy,
}))
vi.mock('../lib/onlineStatus', async (original) => ({ ...(await original()), useOnlineStatus: () => api.online }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

const MEMBERS = [
  { id: 'm-a', userId: 'user-me', name: 'Alice', active: true },
  { id: 'm-b', userId: 'user-bob', name: 'Bob', active: true },
]
const CATEGORIES = [
  { id: 'c-home', name: 'Home', color: '#059669' },
  { id: 'c-health', name: 'Health', color: '#e11d48' },
  { id: 'c-groc', name: 'Groceries', color: '#d97706' },
  { id: 'c-eat', name: 'Eating out', color: '#2563eb' },
]

function makeBill(id, title, over = {}) {
  const total = over.total ?? 20
  const payer = over.paid_by ?? 'm-a'
  const items = over.items ?? [
    {
      id: `item-${id}`,
      total_price: total,
      category_id: null,
      item_shares: [
        { member_id: 'm-a', shares: 1 },
        { member_id: 'm-b', shares: 1 },
      ],
    },
  ]
  return {
    id,
    title,
    note: over.note ?? null,
    category_id: over.category_id ?? null,
    created_at: over.created_at ?? '2026-12-10T12:00:00Z',
    paid_by: payer,
    bill_payers: over.bill_payers ?? [],
    items,
  }
}

async function open(bills, categories = CATEGORIES) {
  api.fetchBillsAndPeople.mockResolvedValue({ bills, members: MEMBERS })
  api.fetchCategories.mockResolvedValue(categories)
  const user = userEvent.setup()
  const rendered = render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={['/groups/group-1/categorize']}>
        <Routes>
          <Route path="/groups/:groupId/categorize" element={<CategorizeBills />} />
          <Route path="/groups/:groupId/stats" element={<div>Stats page</div>} />
          <Route path="/groups/:groupId/settings" element={<div>Group settings page</div>} />
          <Route path="/scan-settings" element={<div>Scan settings page</div>} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>
  )
  return { user, ...rendered }
}

const drawer = () => within(screen.getByRole('dialog'))
const strip = () => within(screen.getByRole('group', { name: 'Names to sort' }))

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  api.online = { isOnline: true }
  api.fetchBillsAndPeople.mockReset()
  api.fetchCategories.mockReset()
  api.saveCategories.mockReset().mockImplementation(async (_g, byCat) => ({
    done: new Map([...byCat.entries()].map(([k, v]) => [k, [...v]])),
    failed: new Set(),
    error: null,
  }))
  api.clearCategories.mockReset().mockImplementation(async (_g, byCat) => ({
    done: new Map([...byCat.entries()].map(([k, v]) => [k, [...v]])),
    failed: new Set(),
    error: null,
  }))
  api.classifyTitles.mockReset().mockResolvedValue(new Map())
  api.resolveClassifyStrategy.mockReset().mockReturnValue({ id: 'claude', label: 'Claude' })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('empty and starting states', () => {
  it('shows "Every bill has a category" when no bill is missing one', async () => {
    await open([makeBill('b1', 'Coop', { category_id: 'c-groc' })])
    expect(await screen.findByText('Every bill has a category')).toBeInTheDocument()
    expect(screen.getByText('Sort into categories')).toBeInTheDocument()
  })

  it('shows "No categories yet" with a link to add some when the group has none', async () => {
    await open([makeBill('b1', 'Amazon')], [])
    expect(await screen.findByText('No categories yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add some' })).toBeInTheDocument()
  })

  it('starts straight at "Check and save" when every bill already has an answer', async () => {
    await open([
      makeBill('b1', 'Lidl', { category_id: 'c-groc' }),
      makeBill('b2', 'Lidl', { category_id: null }),
    ])
    expect(await screen.findByRole('heading', { name: 'Check and save' })).toBeInTheDocument()
    expect(screen.getByText('Nothing is saved yet.')).toBeInTheDocument()
    expect(screen.getByText(/As your other Lidl bills/i)).toBeInTheDocument()
  })
})

describe('gathering bills and answering order (points 1 and 2)', () => {
  it('merges names differing by case/whitespace and follows item -> Splitwise -> other bills order', async () => {
    const bills = [
      // Already sorted bills supplying historical names.
      makeBill('h1', 'Lidl', { category_id: 'c-groc' }),
      makeBill('h2', 'SplitShop', { category_id: 'c-home' }),
      makeBill('h3', 'SplitShop', { category_id: 'c-health' }), // disagreeing history!
      // Bill 1: items all share c-eat, note says Groceries, history says Home -> items win!
      makeBill('b1', 'CafeOne', {
        note: 'Imported from Splitwise (Groceries)',
        items: [
          { id: 'i1', total_price: 5, category_id: 'c-eat', item_shares: [{ member_id: 'm-a', shares: 1 }] },
          { id: 'i2', total_price: 5, category_id: 'c-eat', item_shares: [{ member_id: 'm-a', shares: 1 }] },
        ],
      }),
      makeBill('h4', 'CafeOne', { category_id: 'c-home' }),
      // Bill 2: mixed item categories, note says Furniture (matches nothing) or Dining out -> Splitwise wins!
      makeBill('b2', 'Trattoria', {
        note: 'Imported from Splitwise (Dining out)',
        items: [
          { id: 'i3', total_price: 5, category_id: 'c-eat', item_shares: [{ member_id: 'm-a', shares: 1 }] },
          { id: 'i4', total_price: 5, category_id: 'c-home', item_shares: [{ member_id: 'm-a', shares: 1 }] },
        ],
      }),
      makeBill('h5', 'Trattoria', { category_id: 'c-health' }),
      // Bill 3: same name as Lidl in different casing/whitespace -> answered by other Lidl bill.
      makeBill('b3', '  LIDL ', { category_id: null }),
      makeBill('b4', 'lidl', { category_id: null }),
      // Bill 4: disagreeing history, no item cat, General on Splitwise -> MUST be asked about!
      makeBill('b5', 'SplitShop', { note: 'Imported from Splitwise (General)' }),
      // Bill 5: same name normalized -> one receipt with 2 bills, asked about.
      makeBill('b6', 'Amazon', { note: 'Imported from Splitwise (General)' }),
      makeBill('b7', ' amazon '),
    ]

    const { user } = await open(bills)
    // Amazon (2 bills) has the most uncategorized asked bills, so it comes first!
    expect(await screen.findByRole('group', { name: 'Amazon is' })).toBeInTheDocument()
    const navButtons = strip().getAllByRole('button')
    expect(navButtons.map((b) => b.getAttribute('aria-label') || b.textContent)).toEqual([
      expect.stringContaining('Amazon, 2 bills, no category yet'),
      expect.stringContaining('SplitShop, 1 bill, no category yet'),
    ])
    expect(navButtons[0]).toHaveAttribute('aria-current')

    // Move straight to Check and save to verify the pre-answered ones landed in Sorted already.
    await user.click(screen.getByRole('button', { name: 'Leave them all without one' }))
    expect(await screen.findByRole('heading', { name: 'Check and save' })).toBeInTheDocument()
    expect(screen.getByText(/Sorted already/i)).toBeInTheDocument()
    expect(screen.getByText(/As your other Lidl bills/i)).toBeInTheDocument()
    expect(screen.getByText(/Was Dining out on Splitwise/i)).toBeInTheDocument()
    expect(screen.getByText(/Without a category/i)).toBeInTheDocument()
  })
})

describe('one receipt at a time, undo, and reduced motion (points 4 to 7)', () => {
  it('stamps a receipt, advances after about a second even with reduced motion, toggles off, and undoes step by step', async () => {
    const bills = [
      makeBill('a1', 'Amazon'),
      makeBill('a2', 'Amazon'),
      makeBill('a3', 'Amazon'),
      makeBill('p1', 'Pharmacy'),
    ]
    const { user } = await open(bills)

    // Starts on Amazon (3 bills > 1 bill).
    expect(await screen.findByRole('group', { name: 'Amazon is' })).toBeInTheDocument()
    expect(strip().getByRole('button', { name: 'Amazon, 3 bills, no category yet' })).toHaveAttribute('aria-current')

    // Stamp Amazon -> Home.
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Amazon is in Home')

    // Reduced motion is enabled in beforeEach, yet it MUST still auto-advance after ~1s!
    expect(await screen.findByRole('group', { name: 'Pharmacy is' }, { timeout: 2500 })).toBeInTheDocument()
    expect(strip().getByRole('button', { name: 'Amazon, 3 bills, Home' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go on, 1 without one' })).toBeInTheDocument()

    // Go back to Amazon and tap Home again to take it off.
    await user.click(strip().getByRole('button', { name: 'Amazon, 3 bills, Home' }))
    expect(await screen.findByRole('group', { name: 'Amazon is' })).toBeInTheDocument()
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Amazon has no category again')

    // Undo restores Amazon in Home, Undo again restores initial empty state.
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(strip().getByRole('button', { name: 'Amazon, 3 bills, Home' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(strip().getByRole('button', { name: 'Amazon, 3 bills, no category yet' })).toBeInTheDocument()
  })

  it('does not auto-advance when changing a receipt that already had a category', async () => {
    const bills = [makeBill('na1', 'Amazon'), makeBill('np1', 'Pharmacy')]
    const { user } = await open(bills)

    await user.click(within(await screen.findByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    await screen.findByRole('group', { name: 'Pharmacy is' }, { timeout: 2500 })

    // Return to Amazon (already Home) and re-stamp it Health.
    await user.click(strip().getByRole('button', { name: 'Amazon, 1 bill, Home' }))
    await user.click(within(await screen.findByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Health' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Amazon is in Health')

    // Wait >1.3s and verify we stay on Amazon.
    await new Promise((r) => setTimeout(r, 1300))
    expect(screen.getByRole('group', { name: 'Amazon is' })).toBeInTheDocument()
  })
})

describe('splitting a name across categories and unrolling (points 8 to 12)', () => {
  it('picks some bills, merges back when sent to same category, clears ticks on Back, and loses no bill', async () => {
    const bills = [
      makeBill('sp1', 'Amazon', { total: 10, created_at: '2026-12-01T12:00:00Z' }),
      makeBill('sp2', 'Amazon', { total: 20, created_at: '2026-12-02T12:00:00Z' }),
      makeBill('sp3', 'Amazon', { total: 30, created_at: '2026-12-03T12:00:00Z' }),
      makeBill('sp-solo', 'Bakery', { total: 5 }),
    ]
    const { user } = await open(bills)

    // Single-bill receipt must not offer picking some.
    await screen.findByRole('group', { name: 'Names to sort' })
    await user.click(strip().getByRole('button', { name: /Bakery/ }))
    expect(screen.queryByRole('button', { name: /Look at the .* and pick some/ })).not.toBeInTheDocument()

    // Back to Amazon (3 bills).
    await user.click(strip().getByRole('button', { name: /Amazon/ }))
    await user.click(await screen.findByRole('button', { name: 'Look at the 3 bills and pick some' }))

    // Receipt arrow clears ticks and returns to the whole receipt (without leaving the page).
    const firstBill = screen.getByRole('button', { name: /10\.00/ })
    await user.click(firstBill)
    expect(firstBill).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Back to the whole receipt' }))
    expect(await screen.findByRole('button', { name: 'Look at the 3 bills and pick some' })).toBeInTheDocument()

    // Page's own Back arrow also clears ticks and returns to the whole receipt (without leaving the page).
    await user.click(screen.getByRole('button', { name: 'Look at the 3 bills and pick some' }))
    await user.click(screen.getByRole('button', { name: /10\.00/ }))
    await user.click(screen.getByRole('link', { name: 'Back' }))
    expect(await screen.findByRole('button', { name: 'Look at the 3 bills and pick some' })).toBeInTheDocument()

    // Pick 2 bills and send them to Health.
    await user.click(screen.getByRole('button', { name: 'Look at the 3 bills and pick some' }))
    const b1 = screen.getByRole('button', { name: /10\.00/ })
    const b2 = screen.getByRole('button', { name: /20\.00/ })
    await user.click(b1)
    await user.click(b2)
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Health' }))
    expect(await screen.findByRole('status')).toHaveTextContent('2 of Amazon are in Health')

    // Put the remaining 1 Amazon bill into Health too: they should merge into ONE receipt of 3!
    const remAmazon = strip().getByRole('button', { name: /Amazon, 1 bill, no category yet/ })
    await user.click(remAmazon)
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Health' }))
    await waitFor(() => expect(strip().getByRole('button', { name: 'Amazon, 3 bills, Health' })).toBeInTheDocument())

    // Go to Check and save and verify all 3 unique bill IDs go into Health (none lost, none duplicated).
    await user.click(screen.getByRole('button', { name: 'Go on, 1 without one' }))
    await user.click(await screen.findByRole('button', { name: 'Save 3 bills' }))
    expect(api.saveCategories).toHaveBeenCalledTimes(1)
    const sentMap = api.saveCategories.mock.calls[0][1]
    expect([...sentMap.get('c-health')].sort()).toEqual(['sp1', 'sp2', 'sp3'])
  })

  it('offers "Unroll all N" for 5 to 10 bills, unrolls >10 at once, and supports mixed divider toggles', async () => {
    const bills = Array.from({ length: 12 }, (_, i) =>
      makeBill(`d${i}`, 'Shop', {
        total: (i + 1) * 5,
        created_at: `2026-12-${String(i + 1).padStart(2, '0')}T12:00:00Z`,
      })
    )
    const { user } = await open(bills)

    await user.click(await screen.findByRole('button', { name: 'Look at the 12 bills and pick some' }))
    // >10 is unrolled at once: strip and categories are away, sort buttons are visible.
    expect(screen.queryByRole('group', { name: 'Names to sort' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Date' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Amount' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Who paid' })).toBeInTheDocument()

    // Month divider starts false, becomes mixed after ticking 1 bill, true after clicking divider.
    const monthBtn = screen.getByRole('button', { name: 'All of December 2026, 12 bills' })
    expect(monthBtn).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: /5\.00/ }))
    expect(monthBtn).toHaveAttribute('aria-pressed', 'mixed')
    await user.click(monthBtn)
    expect(monthBtn).toHaveAttribute('aria-pressed', 'true')
    await user.click(monthBtn)
    expect(monthBtn).toHaveAttribute('aria-pressed', 'false')

    // Tick 2 bills and choose where they go.
    await user.click(screen.getByRole('button', { name: /5\.00/ }))
    await user.click(screen.getByRole('button', { name: /10\.00/ }))
    await user.click(screen.getByRole('button', { name: 'Choose where these 2 go' }))
    expect(await screen.findByRole('group', { name: 'Names to sort' })).toBeInTheDocument()
  })

  it('shows "Unroll all 6" for a 6-bill list and rolls back up', async () => {
    const bills = Array.from({ length: 6 }, (_, i) => makeBill(`s${i}`, 'Cafe', { total: 10 + i }))
    const { user } = await open(bills)
    await user.click(await screen.findByRole('button', { name: 'Look at the 6 bills and pick some' }))
    await user.click(screen.getByRole('button', { name: 'Unroll all 6' }))
    expect(screen.queryByRole('group', { name: 'Names to sort' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Roll it back up' }))
    expect(await screen.findByRole('group', { name: 'Names to sort' })).toBeInTheDocument()
  })
})

describe('asking AI (points 13 and 14)', () => {
  it('sends only unsorted names, category names, and the optional hint, and never auto-selects a guess', async () => {
    api.classifyTitles.mockResolvedValue(new Map([['Mystery', 'Home'], ['Unreadable', null]]))
    const bills = [
      makeBill('sorted-h', 'Lidl', { category_id: 'c-groc' }),
      makeBill('sorted-b', 'Lidl', { total: 99.5, created_at: '2026-11-11T12:00:00Z' }),
      makeBill('m1', 'Mystery', { total: 42.75, created_at: '2026-12-09T12:00:00Z', paid_by: 'm-b' }),
      makeBill('m2', 'Unreadable', { total: 17.25 }),
    ]
    const { user } = await open(bills)

    await user.click(await screen.findByRole('button', { name: 'Ask AI' }))
    await user.type(drawer().getByRole('textbox'), 'Home supplies')
    await user.click(drawer().getByRole('button', { name: 'Ask' }))

    await waitFor(() => expect(api.classifyTitles).toHaveBeenCalledTimes(1))
    const [names, catNames, _onProgress, hint] = api.classifyTitles.mock.calls[0]
    expect(names.sort()).toEqual(['Mystery', 'Unreadable'])
    expect(catNames).toEqual(['Home', 'Health', 'Groceries', 'Eating out'])
    expect(hint).toBe('Home supplies')
    // Privacy: no amounts, dates, or member names ever sent.
    const sentBlob = JSON.stringify([names, catNames, hint])
    expect(sentBlob).not.toMatch(/42\.75|17\.25|99\.5|2026-|Alice|Bob|Lidl/)

    // AI guess is only marked, never chosen automatically.
    expect(await screen.findByText(/AI's guess: Home/)).toBeInTheDocument()
    expect(strip().getByRole('button', { name: /Mystery, 1 bill, no category yet/ })).toBeInTheDocument()

    // Unreadable name says "AI couldn't tell" and can be asked about again.
    await user.click(strip().getByRole('button', { name: /Unreadable/ }))
    expect(await screen.findByText(/AI couldn't tell/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask AI' })).toBeEnabled()
  })

  it('says what went wrong in the drawer when AI returns no answers', async () => {
    api.classifyTitles.mockRejectedValueOnce(new Error('Provider unreachable'))
    const { user } = await open([makeBill('m1', 'Mystery')])
    await user.click(await screen.findByRole('button', { name: 'Ask AI' }))
    await user.click(drawer().getByRole('button', { name: 'Ask' }))
    expect(await drawer().findByText(/Provider unreachable|couldn't|wrong/i)).toBeInTheDocument()
  })

  it('leads to AI setup when no AI service is configured', async () => {
    api.resolveClassifyStrategy.mockReturnValue(null)
    const { user } = await open([makeBill('m1', 'Mystery')])
    const ask = await screen.findByRole('button', { name: 'Ask AI' })
    await user.click(ask)
    expect(api.classifyTitles).not.toHaveBeenCalled()
    expect(await screen.findByText(/Scan settings page|set.*up/i)).toBeInTheDocument()
  })
})

describe('Check and save, Undo/drawer interleaving, errors, persistence, offline (points 15 to 20)', () => {
  it('supports editing in Check and save drawer, saving, seeing stats, and taking back', async () => {
    const bills = [
      makeBill('cs1', 'Amazon', { total: 10 }),
      makeBill('cs2', 'Amazon', { total: 20 }),
      makeBill('cs3', 'Bakery', { total: 5 }),
    ]
    const { user } = await open(bills)

    // Go to Check and save without tagging anything.
    await user.click(await screen.findByRole('button', { name: 'Leave them all without one' }))
    expect(await screen.findByRole('heading', { name: 'Check and save' })).toBeInTheDocument()

    // Open Amazon drawer with none ticked -> whole name moves to Home.
    await user.click(screen.getByRole('button', { name: /Amazon/ }))
    await user.click(drawer().getByRole('button', { name: 'Home' }))
    expect(await screen.findByRole('button', { name: 'Save 2 bills' })).toBeInTheDocument()

    // Re-open Amazon drawer, tick 1 bill, move only that one to Health.
    await user.click(screen.getByRole('button', { name: /Amazon/ }))
    await user.click(drawer().getByRole('button', { name: /10\.00/ }))
    await user.click(drawer().getByRole('button', { name: 'Health' }))

    await user.click(await screen.findByRole('button', { name: 'Save 2 bills' }))
    expect(api.saveCategories).toHaveBeenCalledTimes(1)
    const saved = api.saveCategories.mock.calls[0][1]
    expect(saved.get('c-health')).toEqual(['cs1'])
    expect(saved.get('c-home')).toEqual(['cs2'])

    expect(await screen.findByText('2 bills sorted')).toBeInTheDocument()
    expect(screen.getByText('See the stats')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Take it back' }))
    expect(api.clearCategories).toHaveBeenCalledTimes(1)
    const cleared = api.clearCategories.mock.calls[0][1]
    expect(cleared.get('c-health')).toEqual(['cs1'])
    expect(cleared.get('c-home')).toEqual(['cs2'])
  })

  it('keeps the receipt in front consistent across Undo, Back arrow, and Check and save drawer', async () => {
    const bills = [
      makeBill('il1', 'Amazon', { total: 10 }),
      makeBill('il2', 'Amazon', { total: 20 }),
      makeBill('il3', 'Cafe', { total: 5 }),
    ]
    const { user } = await open(bills)

    // Pick 1 bill of Amazon, move to Home, then Back from picking isn't active, then Undo.
    await user.click(await screen.findByRole('button', { name: 'Look at the 2 bills and pick some' }))
    await user.click(screen.getByRole('button', { name: /10\.00/ }))
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    expect(await screen.findByRole('status')).toHaveTextContent('1 of Amazon')

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(strip().getByRole('button', { name: 'Amazon, 2 bills, no category yet' })).toBeInTheDocument())

    // Enter picking again (or close it if Undo kept it open), cancel with Back arrow, then stamp whole receipt -> Health.
    const pickAgain = screen.queryByRole('button', { name: 'Look at the 2 bills and pick some' })
    if (pickAgain) {
      await user.click(pickAgain)
      await user.click(screen.getByRole('button', { name: /10\.00/ }))
    }
    await user.click(screen.getByRole('button', { name: 'Back to the whole receipt' }))
    await user.click(within(screen.getByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Health' }))
    await screen.findByRole('group', { name: 'Cafe is' }, { timeout: 2500 })

    // Open Check and save, change Cafe in drawer, save, verify exact mapping.
    await user.click(screen.getByRole('button', { name: 'Go on, 1 without one' }))
    await user.click(await screen.findByRole('button', { name: /Cafe/ }))
    await user.click(drawer().getByRole('button', { name: 'Eating out' }))
    await user.click(await screen.findByRole('button', { name: 'Save 3 bills' }))
    const sent = api.saveCategories.mock.calls[0][1]
    expect([...sent.get('c-health')].sort()).toEqual(['il1', 'il2'])
    expect(sent.get('c-eat')).toEqual(['il3'])
    expect(sent.has('c-home')).toBe(false)
  })

  it('reports bills already sorted by someone else and handles partial save failures', async () => {
    api.saveCategories
      .mockResolvedValueOnce({
        done: new Map([['c-home', ['pf1']]]),
        failed: new Set(['c-health']),
        error: new Error('Temporary failure'),
      })
      .mockResolvedValueOnce({
        done: new Map([['c-health', ['pf2']]]),
        failed: new Set(),
        error: null,
      })

    const bills = [
      makeBill('pf1', 'ShopOne'),
      makeBill('pf2', 'ShopTwo'),
    ]
    const { user } = await open(bills)

    await user.click(within(await screen.findByRole('group', { name: 'ShopOne is' })).getByRole('button', { name: 'Home' }))
    await screen.findByRole('group', { name: 'ShopTwo is' }, { timeout: 2500 })
    await user.click(within(screen.getByRole('group', { name: 'ShopTwo is' })).getByRole('button', { name: 'Health' }))
    await user.click(await screen.findByRole('button', { name: 'Check and save' }))
    await user.click(await screen.findByRole('button', { name: 'Save 2 bills' }))

    // Alert says 1 went through, and remaining bill can be saved again.
    expect(await screen.findByRole('alert')).toHaveTextContent(/1/)
    await user.click(await screen.findByRole('button', { name: 'Save 1 bill' }))
    expect(await screen.findByText('1 bill sorted')).toBeInTheDocument()
  })

  it('tells the user when a bill was sorted by someone else meanwhile', async () => {
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['c-home', ['sm1']]]),
      failed: new Set(),
      error: null,
    })
    const { user } = await open([makeBill('sm1', 'Amazon'), makeBill('sm2', 'Amazon')])
    await user.click(within(await screen.findByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    await user.click(await screen.findByRole('button', { name: 'Check and save' }))
    await user.click(await screen.findByRole('button', { name: 'Save 2 bills' }))
    expect(await screen.findByText('1 bill sorted')).toBeInTheDocument()
    expect(screen.getByText(/already|someone|meanwhile/i)).toBeInTheDocument()
  })

  it('reports a deleted category and puts its bills back without one', async () => {
    api.saveCategories.mockResolvedValueOnce({
      done: new Map(),
      failed: new Set(['c-home']),
      error: Object.assign(new Error('foreign key violation'), { code: '23503' }),
    })
    const { user } = await open([makeBill('dc1', 'Amazon')])
    await user.click(within(await screen.findByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    await user.click(await screen.findByRole('button', { name: 'Check and save' }))
    await user.click(await screen.findByRole('button', { name: 'Save 1 bill' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Home/)
  })

  it('keeps unsaved choices when leaving the page and coming back', async () => {
    const bills = [makeBill('ps1', 'Amazon'), makeBill('ps2', 'Pharmacy')]
    const first = await open(bills)
    await first.user.click(within(await screen.findByRole('group', { name: 'Amazon is' })).getByRole('button', { name: 'Home' }))
    await screen.findByRole('group', { name: 'Pharmacy is' }, { timeout: 2500 })
    first.unmount()

    await open(bills)
    expect(await screen.findByRole('group', { name: 'Names to sort' })).toBeInTheDocument()
    expect(strip().getByRole('button', { name: 'Amazon, 1 bill, Home' })).toBeInTheDocument()
  })

  it('blocks choosing and saving offline with an alert', async () => {
    api.online = { isOnline: false }
    await open([makeBill('off1', 'Amazon')])
    expect(await screen.findByRole('alert')).toHaveTextContent(/offline/i)
    expect(screen.queryByRole('button', { name: /^Save / })).not.toBeInTheDocument()
  })
})
