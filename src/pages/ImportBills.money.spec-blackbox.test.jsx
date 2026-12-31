import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'

const { auth, importsApi, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  auth: { listener: null, session: null },
  importsApi: {
    fetchImportGroup: vi.fn(),
    fetchWhatsHere: vi.fn(),
    fetchLastImport: vi.fn(),
    addImport: vi.fn(),
    undoImport: vi.fn(),
  },
  mockFetchAllGroupMembers: vi.fn(),
}))

vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  const chain = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'then') return (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej)
        if (prop === 'single' || prop === 'maybeSingle')
          return () =>
            Promise.resolve({
              data: { id: 'g1', name: 'Casa', currency_code: 'EUR', is_personal: false, admin_id: 'm-alice' },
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

vi.mock('../lib/imports', () => importsApi)
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))
vi.mock('../components/PwaUpdater', () => ({ default: () => null }))
vi.mock('../components/InstallPrompt', () => ({ default: () => null }))
vi.mock('../components/AppHeader', () => ({ default: () => null }))
vi.mock('./JoinGroup', () => ({ default: () => <p>Join page</p> }))
vi.mock('./ClaimGuest', () => ({ default: () => <p>Claim page</p> }))
vi.mock('./Groups', () => ({ default: () => <p>Groups page</p> }))
vi.mock('./Settings', () => ({ default: () => null }))

const SESSION = { user: { id: 'user-me', email: 'alice@example.com' } }
const MEMBERS = [
  { id: 'm-alice', userId: 'user-me', name: 'Alice', avatarIcon: null, active: true },
  { id: 'm-bob', userId: 'user-bob', name: 'Bob', avatarIcon: null, active: true },
]

const MONEY_CSV = [
  'Date,Description,Category,Cost,Currency,Alice,Bob',
  '2026-05-01,Debt,General,20.00,EUR,20.00,-20.00',
  '2026-05-02,Loan,General,15.00,EUR,15.00,-15.00',
  '2026-05-03,Prestito,General,10.00,EUR,-10.00,10.00',
  '2026-05-04,Dinner,Food,30.00,EUR,15.00,-15.00',
  '2026-05-05,Total balance,,,EUR,40.00,-40.00',
].join('\n')

const SHARED_DEBT_CSV = [
  'Date,Description,Category,Cost,Currency,Alice,Bob',
  '2026-05-01,Debt,General,20.00,EUR,10.00,-10.00',
  '2026-05-02,Total balance,,,EUR,10.00,-10.00',
].join('\n')

async function uploadCsv(content) {
  window.history.pushState({}, '', '/groups/g1/import')
  const user = userEvent.setup({ delay: null })
  render(<App />)
  const input = await screen.findByLabelText('Splitwise file')
  const file = new File([content], 'export.csv', { type: 'text/csv' })
  await user.upload(input, file)
  await screen.findByRole('button', { name: /Balances/i })
  return { user }
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
  auth.session = SESSION
  importsApi.fetchImportGroup.mockReset().mockResolvedValue({ name: 'Casa', currency_code: 'EUR', admin_id: 'm-alice' })
  importsApi.fetchWhatsHere.mockReset().mockResolvedValue({ byKey: new Map(), bills: [], payments: [] })
  importsApi.fetchLastImport.mockReset().mockResolvedValue(null)
  importsApi.addImport.mockReset().mockResolvedValue()
  importsApi.undoImport.mockReset().mockResolvedValue()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Splitwise import — Money, not spending (point 20)', () => {
  it('lists matching bills under "Money, not spending", requires opening the drawer, and starts switches off', async () => {
    const { user } = await uploadCsv(MONEY_CSV)

    const line = await screen.findByRole('button', { name: /Money, not spending/i })
    expect(screen.getByRole('button', { name: 'Look at the 3' })).toBeInTheDocument()

    await user.click(line)
    const dialog = await screen.findByRole('dialog')
    for (const name of ['Debt', 'Loan', 'Prestito']) {
      const sw = within(dialog).getByRole('checkbox', { name: new RegExp(name, 'i') })
      expect(sw).not.toBeChecked()
    }
    expect(within(dialog).queryByRole('checkbox', { name: /Dinner/i })).not.toBeInTheDocument()
  })

  it('sends switched-on entries as new_payments from who paid to who owed instead of new_bills', async () => {
    const { user } = await uploadCsv(MONEY_CSV)

    await user.click(await screen.findByRole('button', { name: /Money, not spending/i }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('checkbox', { name: /Debt/i }))
    await user.click(within(dialog).getByRole('checkbox', { name: /Prestito/i }))
    await user.click(within(dialog).getByRole('button', { name: /Done|Close/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Look at the 3' })).not.toBeInTheDocument()

    const addBtn = screen.getByRole('button', { name: /Add/i })
    await user.click(addBtn)

    await waitFor(() => expect(importsApi.addImport).toHaveBeenCalledTimes(1))
    const req = importsApi.addImport.mock.calls[0][0]
    expect(req.target_group_id).toBe('g1')
    expect(req.new_payments).toHaveLength(2)
    expect(req.new_payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from_member: 'm-alice', to_member: 'm-bob', amount: 20 }),
        expect.objectContaining({ from_member: 'm-bob', to_member: 'm-alice', amount: 10 }),
      ])
    )
    expect(req.new_bills.map((b) => b.title).sort()).toEqual(['Dinner', 'Loan'])
  })

  it('does not list a money-named bill under "Money, not spending" when the payer shares it', async () => {
    await uploadCsv(SHARED_DEBT_CSV)
    await screen.findByText(/Balances/i)
    expect(screen.queryByText(/Money, not spending/i)).not.toBeInTheDocument()
  })
})
