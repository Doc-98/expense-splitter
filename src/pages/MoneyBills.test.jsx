import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CurrencyProvider } from '../context/CurrencyProvider'
import MoneyBills from './MoneyBills'

const api = vi.hoisted(() => ({
  fetchBillsAndPeople: vi.fn(),
  turnIntoPayments: vi.fn(),
  turnIntoBills: vi.fn(),
  sayRealBills: vi.fn(),
  navigate: vi.fn(),
  online: { isOnline: true },
}))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/turnedBills', () => ({ ...api, asPayments: (ids) => ids.map((id) => ({ bill_id: id, payment_id: `pay-${id}` })) }))
vi.mock('../lib/onlineStatus', async (original) => ({ ...(await original()), useOnlineStatus: () => api.online }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'g' }),
  useNavigate: () => api.navigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const members = [
  { id: 'a', userId: 'user-me', name: 'Alice', active: true },
  { id: 'b', userId: 'user-b', name: 'Bob', active: true },
  { id: 'c', userId: null, name: 'Carol', active: false },
]
const bill = (id, title, from, to, amount, more) => ({
  id,
  title,
  created_at: `2026-03-0${id}T10:00:00Z`,
  paid_by: from,
  bill_payers: [],
  items: [{ total_price: amount, item_shares: [{ member_id: to, shares: 1 }] }],
  ...more,
})
const BILLS = [
  bill('1', 'Settle all balances', 'a', 'b', '20.00'),
  bill('2', 'Debt', 'b', 'a', '5.50'),
  bill('3', 'debt', 'a', 'c', '4.50'),
  bill('4', 'Loan', 'c', 'b', '30.00'),
  bill('5', 'Dinner', 'a', 'b', '99.00'),
]

async function open(bills = BILLS) {
  api.fetchBillsAndPeople.mockResolvedValue({ bills, members })
  const user = userEvent.setup()
  render(
    <CurrencyProvider>
      <MoneyBills />
    </CurrencyProvider>
  )
  return user
}
const button = (name) => screen.getByRole('button', { name })
const toggle = (name) => screen.getByRole('checkbox', { name })

beforeEach(() => {
  api.online = { isOnline: true }
  for (const name of ['turnIntoPayments', 'turnIntoBills', 'sayRealBills']) api[name].mockReset().mockResolvedValue()
  api.navigate.mockReset()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

describe('what it finds', () => {
  it('has Splitwise’s own on, the others off, and ordinary bills not at all', async () => {
    await open()
    expect(await screen.findByText('Surely payments')).toBeInTheDocument()
    expect(toggle('Turn Settle all balances into payments')).toBeChecked()
    expect(toggle('Turn Debt into payments')).not.toBeChecked()
    expect(screen.getByText('2 bills, €10.00')).toBeInTheDocument()
    expect(screen.queryByText('Dinner')).not.toBeInTheDocument()
    expect(document.querySelector('.money-total')).toHaveTextContent('€20.00')
    expect(button('Turn 1 into a payment')).toBeEnabled()
  })

  it('has a switch for each under its name', async () => {
    const user = await open()
    await user.click(await screen.findByRole('button', { name: /^Debt/ }))
    await user.click(toggle(/^Bob to you, €5\.50/))
    expect(toggle('Turn Debt into payments')).toBePartiallyChecked()
    expect(screen.getByText('2 bills, €10.00 · 1 on')).toBeInTheDocument()
    expect(document.querySelector('.money-total')).toHaveTextContent('€25.50')
    // Some of them on: a tap turns on the rest, another turns them all off.
    await user.click(toggle('Turn Debt into payments'))
    expect(toggle(/^You to Carol/)).toBeChecked()
    await user.click(toggle('Turn Debt into payments'))
    expect(toggle(/^Bob to you/)).not.toBeChecked()
  })

  it('says so when there is nothing', async () => {
    await open([BILLS[4], { ...BILLS[1], real_bill: true }])
    expect(await screen.findByText('Nothing looks like a payment')).toBeInTheDocument()
  })

  it('needs a connection', async () => {
    api.online = { isOnline: false }
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent(/offline/i)
    expect(api.fetchBillsAndPeople).not.toHaveBeenCalled()
  })
})

describe('turning them', () => {
  it('turns those that are on, and remembers the rest as real bills', async () => {
    const user = await open()
    await user.click(await screen.findByRole('checkbox', { name: 'Turn Loan into payments' }))
    await user.click(button('Turn 2 into payments'))
    expect(await screen.findByRole('heading', { name: '2 payments now' })).toBeInTheDocument()
    expect(screen.getByText(/€50\.00 no longer counts as spending.* The other 2 stay bills, and you won't be asked about them again\./)).toBeInTheDocument()
    expect(api.turnIntoPayments).toHaveBeenCalledWith('g', [
      { bill_id: '1', payment_id: 'pay-1' },
      { bill_id: '4', payment_id: 'pay-4' },
    ])
    expect(api.sayRealBills).toHaveBeenCalledWith('g', ['2', '3'])
    await user.click(button('See them in History'))
    expect(api.navigate).toHaveBeenCalledWith('/groups/g/history')
  })

  it('goes back to how it was, asking again', async () => {
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Turn 1 into a payment' }))
    await user.click(await screen.findByRole('button', { name: 'Turn it back into a bill' }))
    expect(await screen.findByText('Surely payments')).toBeInTheDocument()
    expect(api.turnIntoBills).toHaveBeenCalledWith('g', ['pay-1'])
    expect(api.sayRealBills).toHaveBeenLastCalledWith('g', ['2', '3', '4'], false)
    expect(button('Turn 1 into a payment')).toBeEnabled()
  })

  it('can say that none of them are', async () => {
    const user = await open([BILLS[1], BILLS[3]])
    await user.click(await screen.findByRole('button', { name: "They're all real bills" }))
    expect(await screen.findByRole('heading', { name: 'Bills they stay' })).toBeInTheDocument()
    expect(api.turnIntoPayments).not.toHaveBeenCalled()
    expect(api.sayRealBills).toHaveBeenCalledWith('g', ['2', '4'])
    await user.click(button('Ask me again'))
    expect(await screen.findByText('Could be payments')).toBeInTheDocument()
    expect(api.turnIntoBills).not.toHaveBeenCalled()
  })

  it('is still done when only the rest could not be remembered', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.sayRealBills.mockRejectedValue(new Error('no'))
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Turn 1 into a payment' }))
    expect(await screen.findByRole('heading', { name: '1 payment now' })).toBeInTheDocument()
  })
})

describe('when it goes wrong', () => {
  it('asks for the very same again after a lost answer', async () => {
    api.turnIntoPayments.mockRejectedValueOnce(new Error('Failed to fetch'))
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Turn 1 into a payment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again: nothing is turned twice.')
    await user.click(button('Turn 1 into a payment'))
    await screen.findByRole('heading', { name: '1 payment now' })
    expect(api.turnIntoPayments.mock.calls[1][1]).toBe(api.turnIntoPayments.mock.calls[0][1])
  })

  it('looks again when somebody has changed one', async () => {
    api.turnIntoPayments.mockRejectedValueOnce(Object.assign(new Error('Some of these have changed'), { code: 'P0001' }))
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Turn 1 into a payment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody has changed some of these meanwhile')
    await waitFor(() => expect(api.fetchBillsAndPeople).toHaveBeenCalledTimes(2))
  })

  it('says that nothing was turned when the database refused', async () => {
    api.turnIntoPayments.mockRejectedValueOnce(Object.assign(new Error('Group not found'), { code: 'P0001' }))
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Turn 1 into a payment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was turned: Group not found')
  })
})
