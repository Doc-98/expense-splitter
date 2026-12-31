import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'

const { auth, turnedApi } = vi.hoisted(() => ({
  auth: { listener: null, session: null },
  turnedApi: {
    fetchBillsAndPeople: vi.fn(),
    asPayments: vi.fn(),
    turnIntoPayments: vi.fn(),
    turnIntoBills: vi.fn(),
    sayRealBills: vi.fn(),
  },
}))

vi.mock('./supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  const chain = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'then') return (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej)
        if (prop === 'single' || prop === 'maybeSingle')
          return () =>
            Promise.resolve({
              data: { id: 'g1', name: 'Casa', currency_code: 'EUR', is_personal: false },
              error: null,
            })
        return () => chain
      },
    }
  )
  return {
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: auth.session }, error: null }),
        onAuthStateChange: (cb) => {
          auth.listener = cb
          return { data: { subscription: { unsubscribe: () => {} } } }
        },
      },
      from: () => chain,
      channel: () => channel,
      removeChannel: () => {},
    },
  }
})

vi.mock('./lib/turnedBills', () => turnedApi)
vi.mock('./components/PwaUpdater', () => ({ default: () => null }))
vi.mock('./components/InstallPrompt', () => ({ default: () => null }))
vi.mock('./components/AppHeader', () => ({ default: () => null }))
vi.mock('./pages/JoinGroup', () => ({ default: () => <p>Join page</p> }))
vi.mock('./pages/ClaimGuest', () => ({ default: () => <p>Claim page</p> }))
vi.mock('./pages/Groups', () => ({ default: () => <p>Groups page</p> }))
vi.mock('./pages/Settings', () => ({ default: () => null }))

const SESSION = { user: { id: 'user-me', email: 'alice@example.com' } }

const MEMBERS = [
  { id: 'm-me', userId: 'user-me', name: 'Alice', active: true },
  { id: 'm-marta', userId: 'user-marta', name: 'Marta', active: true },
  { id: 'm-luca', userId: 'user-luca', name: 'Luca', active: true },
]

const makeBill = (id, title, amount, from, to, created_at) => ({
  id,
  title,
  created_at,
  paid_by: from,
  bill_payers: [],
  items: [
    {
      id: `item-${id}`,
      total_price: amount.toFixed(2),
      item_shares: [{ member_id: to, shares: 1 }],
    },
  ],
})

const SURE_5 = [
  makeBill('s1', 'Settle all balances', 10.0, 'm-me', 'm-marta', '2026-01-10T10:00:00Z'),
  makeBill('s2', 'settle all balances', 15.0, 'm-marta', 'm-me', '2026-02-10T10:00:00Z'),
  makeBill('s3', 'Settle all balances', 20.5, 'm-me', 'm-marta', '2026-03-10T10:00:00Z'),
  makeBill('s4', 'SETTLE ALL BALANCES', 15.0, 'm-me', 'm-luca', '2026-04-10T10:00:00Z'),
  makeBill('s5', 'Settle all balances', 25.0, 'm-luca', 'm-marta', '2026-05-10T10:00:00Z'),
]

const SURE_3 = [
  makeBill('i1', 'Pareggia tutti i bilanci', 10.0, 'm-me', 'm-marta', '2026-06-01T10:00:00Z'),
  makeBill('i2', 'Pareggia tutti i bilanci', 20.0, 'm-marta', 'm-me', '2026-06-02T10:00:00Z'),
  makeBill('i3', 'pareggia tutti i bilanci', 30.0, 'm-me', 'm-luca', '2026-06-03T10:00:00Z'),
]

const MAYBE_2 = [
  makeBill('d1', 'Préstito', 12.0, 'm-me', 'm-marta', '2026-07-01T10:00:00Z'),
  makeBill('d2', 'prestito', 8.0, 'm-marta', 'm-me', '2026-07-05T10:00:00Z'),
]

let nextPayId = 1

function stubMotion(reduced = true) {
  vi.stubGlobal('matchMedia', (query) => ({
    matches: reduced && query.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  }))
}

async function openPage() {
  window.history.pushState({}, '', '/groups/g1/payments-among-bills')
  const user = userEvent.setup({ delay: null })
  render(<App />)
  await screen.findByRole('heading', { name: 'Payments among your bills' })
  return { user }
}

function getRowCheckbox(rowButtonOrText) {
  const row = rowButtonOrText.closest('li, [data-row], div')
  return within(row).getByRole('checkbox')
}

beforeEach(() => {
  localStorage.clear()
  stubMotion(true)
  nextPayId = 1
  auth.session = SESSION
  turnedApi.fetchBillsAndPeople.mockReset().mockResolvedValue({ bills: [], members: MEMBERS })
  turnedApi.asPayments.mockReset().mockImplementation((billIds) =>
    billIds.map((bill_id) => ({ bill_id, payment_id: `pay-${nextPayId++}` }))
  )
  turnedApi.turnIntoPayments.mockReset().mockResolvedValue()
  turnedApi.turnIntoBills.mockReset().mockResolvedValue()
  turnedApi.sayRealBills.mockReset().mockResolvedValue()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Payments among your bills page', () => {
  it('shows empty state when nothing looks like a payment', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: [makeBill('b1', 'Dinner', 40, 'm-me', 'm-marta', '2026-01-01T10:00:00Z')],
      members: MEMBERS,
    })
    await openPage()
    expect(await screen.findByText(/Nothing looks like a payment/i)).toBeInTheDocument()
  })

  it('shows summary card, Surely on and Could be off, merges case/accent names, and updates action label', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: [...SURE_5, ...SURE_3, ...MAYBE_2],
      members: MEMBERS,
    })
    const { user } = await openPage()

    expect(await screen.findByText(/Counted as spending by mistake/i)).toBeInTheDocument()
    expect(screen.getByText(/Nobody's balance changes/i)).toBeInTheDocument()
    expect(screen.getByText(/Surely payments/i)).toBeInTheDocument()
    expect(screen.getByText(/Could be payments/i)).toBeInTheDocument()

    // 5 surely (85.50) + 3 surely (60.00) = 145.50 on initially; 2 maybe off.
    expect(screen.getByText(/€145\.50/)).toBeInTheDocument()
    expect(screen.getByText(/5 bills, €85\.50/)).toBeInTheDocument()
    expect(screen.getByText(/3 bills, €60\.00/)).toBeInTheDocument()
    expect(screen.getByText(/2 bills, €20\.00/)).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Turn 8 into payments' })).toBeInTheDocument()

    // Unfold the Settle all balances row and verify oldest first + "You to Marta".
    const settleRow = screen.getByRole('button', { name: /Settle all balances/i })
    await user.click(settleRow)
    const settleSection = settleRow.closest('li')
    const unfolded = within(settleSection).getAllByText(/You to Marta/i)
    expect(unfolded.length).toBeGreaterThanOrEqual(2)
    const tenEl = within(settleSection).getByText('€10.00')
    const twentyFiveEl = within(settleSection).getByText('€25.00')
    // Oldest bill (€10.00) appears before newest (€25.00) in document order.
    expect(tenEl.compareDocumentPosition(twentyFiveEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('handles partial selection (some on, some off): halfway switch, "· 4 on", tap fills rest, tap again turns all off', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: SURE_5,
      members: MEMBERS,
    })
    const { user } = await openPage()

    const rowBtn = await screen.findByRole('button', { name: /Settle all balances/i })
    const rowSwitch = getRowCheckbox(rowBtn)
    expect(rowSwitch).toBeChecked()
    expect(rowSwitch.indeterminate).toBe(false)

    // Unfold and turn off the first bill so 4 of 5 remain on.
    await user.click(rowBtn)
    const billCheckboxes = screen.getAllByRole('checkbox').filter((cb) => cb !== rowSwitch)
    expect(billCheckboxes).toHaveLength(5)
    await user.click(billCheckboxes[0])

    expect(screen.getByText(/· 4 on/)).toBeInTheDocument()
    expect(rowSwitch.indeterminate || rowSwitch.getAttribute('aria-checked') === 'mixed').toBe(true)
    expect(screen.getByRole('button', { name: 'Turn 4 into payments' })).toBeInTheDocument()

    // Tapping the halfway row switch turns on the rest (5 of 5).
    await user.click(rowSwitch)
    expect(rowSwitch).toBeChecked()
    expect(rowSwitch.indeterminate).toBe(false)
    expect(screen.getByRole('button', { name: 'Turn 5 into payments' })).toBeInTheDocument()

    // Tapping once more turns all off (0 of 5).
    await user.click(rowSwitch)
    expect(rowSwitch).not.toBeChecked()
    expect(screen.getByRole('button', { name: "They're all real bills" })).toBeInTheDocument()
  })

  it('uses singular wording "Turn 1 into a payment" when exactly one bill is on', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: [SURE_5[0]],
      members: MEMBERS,
    })
    await openPage()
    expect(await screen.findByRole('button', { name: 'Turn 1 into a payment' })).toBeInTheDocument()
  })

  it('turns selected bills into payments, marks the rest real, and lets them go back restoring choice', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: [...SURE_3, ...MAYBE_2],
      members: MEMBERS,
    })
    const { user } = await openPage()

    await user.click(await screen.findByRole('button', { name: 'Turn 3 into payments' }))

    expect(await screen.findByText(/3 payments now/i)).toBeInTheDocument()
    expect(screen.getByText(/€60\.00/)).toBeInTheDocument()
    expect(screen.getByText(/won't be asked about them again/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /See them in History/i }) ??
        screen.getByRole('button', { name: /See them in History/i })
    ).toBeInTheDocument()

    expect(turnedApi.turnIntoPayments).toHaveBeenCalledExactlyOnceWith('g1', [
      { bill_id: 'i1', payment_id: 'pay-1' },
      { bill_id: 'i2', payment_id: 'pay-2' },
      { bill_id: 'i3', payment_id: 'pay-3' },
    ])
    expect(turnedApi.sayRealBills).toHaveBeenCalledWith('g1', expect.arrayContaining(['d1', 'd2']))

    await user.click(screen.getByRole('button', { name: /Turn them back into bills/i }))

    await waitFor(() => expect(turnedApi.turnIntoBills).toHaveBeenCalledWith('g1', ['pay-1', 'pay-2', 'pay-3']))
    expect(turnedApi.sayRealBills).toHaveBeenCalledWith('g1', expect.arrayContaining(['d1', 'd2']), false)
    // Back to the choice as it was: the 3 sure ones on again.
    expect(await screen.findByRole('button', { name: 'Turn 3 into payments' })).toBeInTheDocument()
  })

  it('marks all as real bills when none are on and offers "Ask me again"', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: MAYBE_2,
      members: MEMBERS,
    })
    const { user } = await openPage()

    await user.click(await screen.findByRole('button', { name: "They're all real bills" }))
    expect(turnedApi.turnIntoPayments).not.toHaveBeenCalled()
    expect(turnedApi.sayRealBills).toHaveBeenCalledWith('g1', expect.arrayContaining(['d1', 'd2']))

    expect(await screen.findByText(/Bills they stay/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /See the group/i }) ??
        screen.getByRole('button', { name: /See the group/i })
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Ask me again/i }))
    expect(turnedApi.sayRealBills).toHaveBeenCalledWith('g1', expect.arrayContaining(['d1', 'd2']), false)
    expect(await screen.findByRole('button', { name: "They're all real bills" })).toBeInTheDocument()
  })

  it('shows an alert and prevents turning when offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: SURE_3,
      members: MEMBERS,
    })
    await openPage()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    const button = screen.queryByRole('button', { name: /Turn 3 into payments/i })
    if (button) expect(button).toBeDisabled()
    expect(turnedApi.turnIntoPayments).not.toHaveBeenCalled()
  })

  it('retries with the exact same turning payload after a lost server answer', async () => {
    turnedApi.fetchBillsAndPeople.mockResolvedValue({
      bills: SURE_3,
      members: MEMBERS,
    })
    turnedApi.turnIntoPayments
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce()

    const { user } = await openPage()
    await user.click(await screen.findByRole('button', { name: 'Turn 3 into payments' }))

    expect(await screen.findByText(/Try again: nothing is turned twice/i)).toBeInTheDocument()
    const firstPayload = turnedApi.turnIntoPayments.mock.calls[0][1]

    await user.click(screen.getByRole('button', { name: /Try again|Turn 3 into payments/i }))
    expect(await screen.findByText(/3 payments now/i)).toBeInTheDocument()

    const secondPayload = turnedApi.turnIntoPayments.mock.calls[1][1]
    expect(secondPayload).toEqual(firstPayload)
  })

  it('refetches and informs the user when someone changed a bill meanwhile', async () => {
    const dbError = Object.assign(new Error('One of these bills changed'), { code: 'P0001' })
    turnedApi.fetchBillsAndPeople
      .mockResolvedValueOnce({ bills: SURE_3, members: MEMBERS })
      .mockResolvedValueOnce({ bills: SURE_3.slice(1), members: MEMBERS })
    turnedApi.turnIntoPayments.mockRejectedValueOnce(dbError)

    const { user } = await openPage()
    await user.click(await screen.findByRole('button', { name: 'Turn 3 into payments' }))

    await waitFor(() => expect(turnedApi.fetchBillsAndPeople).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/3 payments now/i)).not.toBeInTheDocument()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
