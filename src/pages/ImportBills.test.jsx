import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ImportBills from './ImportBills'
import { CurrencyProvider } from '../context/CurrencyProvider'

const api = vi.hoisted(() => ({
  addImport: vi.fn(),
  undoImport: vi.fn(),
  fetchImportGroup: vi.fn(),
  fetchLastImport: vi.fn(),
  fetchWhatsHere: vi.fn(),
  fetchAllGroupMembers: vi.fn(),
  fetchCategories: vi.fn(),
  navigate: vi.fn(),
  online: { isOnline: true },
}))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/imports', () => api)
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: api.fetchAllGroupMembers }))
vi.mock('../lib/categories', () => ({ fetchCategories: api.fetchCategories }))
vi.mock('../lib/onlineStatus', async (original) => ({ ...(await original()), useOnlineStatus: () => api.online }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => api.navigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const MEMBERS = [
  { id: 'a', userId: 'user-me', name: 'Alice', avatarIcon: null, active: true },
  { id: 'b', userId: 'user-bob', name: 'Bob', avatarIcon: null, active: true },
  { id: 'd', userId: null, name: 'Dora', avatarIcon: null, active: false },
]
const CATEGORIES = [
  { id: 'eat', name: 'Eating out', color: '#c77510' },
  { id: 'fun', name: 'Fun', color: '#123456' },
]
const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol'
const DINNER = '2026-03-05,Dinner,Dining out,30,EUR,20,-10,-10'
const PAID = '2026-03-06,Bob paid Alice,Payment,10,EUR,-10,10,0'
const SIENA = '2026-03-07,Siena,General,240,EUR,40,40,-80'
const HAIRCUT = '2026-03-08,Haircut,General,22,EUR,0,0,0'
const CIRCUS = '2026-03-09,Travelling circus,Movies,12,EUR,6,-6,0'
const NOTHING = { byKey: new Map(), bills: [], payments: [] }

async function choose(user, ...rows) {
  const file = new File([[HEADER, ...rows].join('\n')], 'export.csv', { type: 'text/csv' })
  await user.upload(screen.getByLabelText('Splitwise file'), file)
}
async function start(...rows) {
  const user = userEvent.setup()
  render(
    <CurrencyProvider>
      <ImportBills />
    </CurrencyProvider>
  )
  if (rows.length > 0) {
    await choose(user, ...rows)
    await screen.findByText('From Splitwise, into')
  }
  return user
}
const button = (name) => screen.getByRole('button', { name })
const drawer = () => within(screen.getByRole('dialog'))

beforeEach(() => {
  api.online = { isOnline: true }
  api.addImport.mockReset().mockResolvedValue()
  api.undoImport.mockReset().mockResolvedValue()
  api.fetchImportGroup.mockReset().mockResolvedValue({ name: 'Household', currency_code: 'EUR', admin_id: 'b' })
  api.fetchLastImport.mockReset().mockResolvedValue(null)
  api.fetchWhatsHere.mockReset().mockResolvedValue(NOTHING)
  api.fetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  api.fetchCategories.mockReset().mockResolvedValue(CATEGORIES)
  api.navigate.mockReset()
  // Straight to the end of every movement.
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

describe('choosing the file', () => {
  it('says when it is no use, and stays where it is', async () => {
    const user = await start()
    await user.upload(screen.getByLabelText('Splitwise file'), new File(['a,b\n1,2'], 'x.csv', { type: 'text/csv' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("doesn't look like a Splitwise export")
    expect(button('Choose the file')).toBeEnabled()
  })

  it('says when it is all in another currency', async () => {
    api.fetchImportGroup.mockResolvedValue({ name: 'Household', currency_code: 'GBP', admin_id: 'b' })
    const user = await start()
    await choose(user, DINNER)
    expect(await screen.findByRole('alert')).toHaveTextContent('Everything in this file is in EUR, and this group counts in GBP.')
  })

  it('goes back to the start when the group cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.fetchWhatsHere.mockRejectedValue(new Error('Failed to fetch'))
    const user = await start()
    await choose(user, DINNER)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server")
    expect(button('Choose the file')).toBeEnabled()
  })

  it('waits for a connection', async () => {
    api.online = { isOnline: false }
    await start()
    expect(button('Choose the file')).toBeDisabled()
  })
})

describe('the receipt', () => {
  it('adds everything at once, with somebody new as a guest', async () => {
    const user = await start(DINNER, PAID, '2026-12-31,Total balance,,,EUR,10,0,-10')
    expect(screen.getByText('2 found, Carol joins as a guest')).toBeInTheDocument()
    expect(screen.getByText('Everybody matches Splitwise')).toBeInTheDocument()

    await user.click(button('Add 1 bill'))
    expect(await screen.findByText("They're in")).toBeInTheDocument()
    expect(screen.getByText(/1 bill and 1 payment are in Household. Everybody's balance is what Splitwise says./)).toBeInTheDocument()
    const [request] = api.addImport.mock.calls[0]
    expect(request).toMatchObject({ target_group_id: 'group-1', guests: [{ name: 'Carol' }] })
    expect([request.new_bills.length, request.new_payments.length]).toEqual([1, 1])

    await user.click(button('See the group'))
    expect(api.navigate).toHaveBeenCalledWith('/groups/group-1')
  })

  it('sends the very same request again when no answer came', async () => {
    api.addImport.mockRejectedValueOnce(new Error('Failed to fetch'))
    const user = await start(DINNER)
    await user.click(button('Add 1 bill'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again: nothing goes in twice.')
    await user.click(button('Add 1 bill'))
    await screen.findByText("They're in")
    expect(api.addImport.mock.calls[1][0]).toBe(api.addImport.mock.calls[0][0])
  })

  it('says that nothing went in when the database refused', async () => {
    api.addImport.mockRejectedValueOnce(Object.assign(new Error('A bill has to be paid and shared in full'), { code: 'P0001' }))
    const user = await start(DINNER)
    await user.click(button('Add 1 bill'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was added: A bill has to be paid and shared in full')
  })

  it('looks again when somebody has just brought some of it in, and keeps the answers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = await start(DINNER, HAIRCUT)
    await user.click(button('Look at that bill'))
    await user.click(drawer().getByRole('button', { name: /Bob/ }))
    await user.click(drawer().getByRole('button', { name: 'Done' }))
    const refused = Object.assign(new Error('Some of these are already here'), { code: 'P0001' })
    api.addImport.mockRejectedValue(refused)
    api.fetchWhatsHere.mockRejectedValueOnce(new Error('Failed to fetch'))
    await user.click(button('Add 2 bills'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the file again')

    // They made Carol a guest too, so she's who that is from now on.
    const carol = { id: 'c', userId: null, name: 'Carol', avatarIcon: null, active: true }
    api.fetchAllGroupMembers.mockResolvedValue([...MEMBERS, carol])
    api.fetchWhatsHere.mockResolvedValue({ ...NOTHING, bills: [{ title: 'Dinner', note: 'Imported from Splitwise', at: '2026-03-05T00:00:00Z', payer: 'a', total: 3000 }] })
    await user.click(button('Add 2 bills'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Somebody has just brought some of these in. Here's what's left."))
    expect(screen.getByText('Already here, left alone').parentElement).toHaveTextContent('1')
    api.addImport.mockReset().mockResolvedValue()
    await user.click(button('Add 1 bill'))
    await screen.findByText("They're in")
    expect(api.addImport.mock.calls[0][0]).toMatchObject({ guests: [], new_bills: [{ title: 'Haircut', paid_by: 'b' }] })
  })

  it('takes it all back from there', async () => {
    const user = await start(DINNER)
    await user.click(button('Add 1 bill'))
    await user.click(await screen.findByRole('button', { name: 'Take it all back' }))
    expect(await screen.findByText('Taken back. Household is as it was before.')).toBeInTheDocument()
    expect(api.undoImport).toHaveBeenCalledWith(api.addImport.mock.calls[0][0].new_import_id, 'group-1')
  })

  it('leads back to the group when it is all here already', async () => {
    const bill = { title: 'Dinner', note: 'Imported from Splitwise (Dining out)', at: '2026-03-05T00:00:00Z', payer: 'a', total: 3000 }
    api.fetchWhatsHere.mockResolvedValue({ ...NOTHING, bills: [bill] })
    const user = await start(DINNER)
    expect(screen.getByText('Already here, left alone').parentElement).toHaveTextContent('1')
    expect(screen.queryByText('Balances')).not.toBeInTheDocument()
    await user.click(button('Back to Household'))
    expect(api.addImport).not.toHaveBeenCalled()
    expect(api.navigate).toHaveBeenCalledWith('/groups/group-1')
  })

  it('says how much is in another currency, and what could not be read', async () => {
    const user = await start(DINNER, DINNER.replace('EUR', 'USD'), '2026-03-09,Odd,General,,EUR,0,0,0')
    expect(screen.getByText('In USD, left out').parentElement).toHaveTextContent('1')
    await user.click(button(/Couldn't be read/))
    expect(drawer().getByText('“Odd” has no amount.')).toBeInTheDocument()
  })
})

describe('who is who', () => {
  it('changes who a name is, and swaps with whoever had them', async () => {
    const user = await start(DINNER)
    await user.click(button(/3 people/))
    await user.click(drawer().getByRole('button', { name: 'Carol is a new guest. Change' }))
    expect(drawer().getByRole('heading', { name: 'Who is Carol?' })).toBeInTheDocument()
    await user.click(drawer().getByRole('button', { name: /^Dora/ }))
    expect(drawer().getByRole('button', { name: 'Carol is Dora. Change' })).toHaveFocus()

    await user.click(drawer().getByRole('button', { name: 'Bob is Bob. Change' }))
    await user.click(drawer().getByRole('button', { name: /^Dora/ }))
    expect(drawer().getByRole('button', { name: 'Bob is Dora. Change' })).toBeInTheDocument()
    expect(drawer().getByRole('button', { name: 'Carol is Bob. Change' })).toBeInTheDocument()

    await user.click(drawer().getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(button('Add 1 bill'))
    await screen.findByText("They're in")
    const [request] = api.addImport.mock.calls[0]
    expect(request.guests).toEqual([])
    expect(request.new_bills[0].shares.map((s) => s.member_id).sort()).toEqual(['a', 'b', 'd'])
  })
})

describe('bills the file is not clear on', () => {
  it('have to be looked at first, one after the other', async () => {
    const user = await start(SIENA, HAIRCUT, '2026-12-31,Total balance,,,EUR,40,40,-80')
    await user.click(button('Look at the 2'))
    expect(drawer().getByRole('heading', { name: 'Siena' })).toBeInTheDocument()
    expect(drawer().getByRole('button', { name: /Alice/ })).toHaveAttribute('aria-pressed', 'true')
    expect(drawer().getByText('Shared by Alice, Bob and Carol, €80.00 each')).toBeInTheDocument()
    await user.click(drawer().getByRole('button', { name: "That's right" }))

    expect(drawer().getByRole('heading', { name: 'Haircut' })).toBeInTheDocument()
    expect(drawer().getByRole('button', { name: 'Done' })).toBeDisabled()
    await user.click(drawer().getByRole('button', { name: /Bob/ }))
    await user.click(drawer().getByRole('button', { name: 'Done' }))

    await user.click(await screen.findByRole('button', { name: 'Add 2 bills' }))
    await screen.findByText("They're in")
    const [siena, haircut] = api.addImport.mock.calls[0][0].new_bills
    expect(siena).toMatchObject({ paid_by: null, payers: [{ amount: 120 }, { amount: 120 }] })
    expect(haircut).toMatchObject({ paid_by: 'b', shares: [{ member_id: 'b', amount: 22 }] })
  })

  it('say when a different answer puts the balances off, and lead back to it', async () => {
    const user = await start(DINNER, SIENA, '2026-12-31,Total balance,,,EUR,60,30,-90')
    await user.click(button('Look at that bill'))
    await user.click(drawer().getByRole('button', { name: /Bob/ }))
    expect(drawer().getByText("With this, the balances won't match Splitwise.")).toBeInTheDocument()
    await user.click(drawer().getByRole('button', { name: 'Use this' }))
    await waitFor(() => expect(button('Add them anyway')).toBeInTheDocument())

    await user.click(button(/Balances/))
    expect(drawer().getAllByText('€120.00 off')).toHaveLength(2)
    expect(drawer().getAllByLabelText('Same as Splitwise')).toHaveLength(1)
    await user.click(drawer().getByRole('button', { name: 'Look again' }))
    await user.click(drawer().getByRole('button', { name: 'Leave it out' }))
    expect(await screen.findByText('Looked at, 1 left out')).toBeInTheDocument()
    await user.click(button('Add them anyway'))
    await screen.findByText(/Some balances differ from Splitwise/)
    expect(api.addImport.mock.calls[0][0].new_bills).toHaveLength(1)
  })
})

describe('what may be here twice', () => {
  it('is left out, unless it is turned on', async () => {
    api.fetchWhatsHere.mockResolvedValue({ ...NOTHING, bills: [{ title: 'Dinner out', note: null, at: '2026-03-04T20:00:00', payer: 'a', total: 3000 }] })
    const user = await start(DINNER, DINNER.replace('Dinner', 'Lunch'))
    expect(button('Add 1 bill')).toBeInTheDocument()
    await user.click(button(/Maybe here twice/))
    expect(drawer().getByText(/Here as “Dinner out”/)).toBeInTheDocument()
    await user.click(drawer().getByRole('checkbox', { name: /Add Dinner/ }))
    await user.click(drawer().getByRole('button', { name: 'Done' }))
    expect(await screen.findByRole('button', { name: 'Add 2 bills' })).toBeInTheDocument()
  })
})

describe('categories', () => {
  const line = () => button(/^Categories/)
  const sent = () => api.addImport.mock.calls.at(-1)[0].new_bills.map((b) => [b.title, b.category_id])

  it('come along where the group has one like it, without being asked', async () => {
    const user = await start(DINNER, CIRCUS, '2026-03-10,Stuff,General,10,EUR,5,-5,0')
    expect(line()).toHaveTextContent('1 of 3 comes in sorted')
    await user.click(button('Add 3 bills'))
    await user.click(await screen.findByRole('button', { name: 'Sort the other 2' }))
    expect(sent()).toEqual([['Dinner', 'eat'], ['Travelling circus', null], ['Stuff', null]])
    expect(api.navigate).toHaveBeenCalledWith('/groups/group-1/categorize')
  })

  it('can be chosen, changed and taken away', async () => {
    const user = await start(DINNER, CIRCUS)
    await user.click(line())
    const names = () => drawer().getAllByRole('listitem').map((li) => within(li).getAllByRole('button')[0].getAttribute('aria-label'))
    expect(names()).toEqual(['Choose a category for Movies', 'Dining out is Eating out here. Change'])

    await user.click(drawer().getByRole('button', { name: 'Choose a category for Movies' }))
    await user.click(within(drawer().getByRole('group', { name: 'Movies is' })).getByRole('button', { name: 'Fun' }))
    const changed = await drawer().findByRole('button', { name: 'Movies is Fun here. Change' })
    await waitFor(() => expect(changed).toHaveFocus())
    expect(changed).toHaveAttribute('aria-expanded', 'false')

    await user.click(drawer().getByRole('button', { name: 'Dining out is Eating out here. Change' }))
    await user.click(within(drawer().getByRole('group', { name: 'Dining out is' })).getByRole('button', { name: 'Eating out', pressed: true }))
    await waitFor(() => expect(names()).toEqual(['Movies is Fun here. Change', 'Choose a category for Dining out']))
    await user.click(drawer().getByRole('button', { name: 'Done' }))

    await user.click(button('Add 2 bills'))
    await screen.findByText("They're in")
    expect(sent()).toEqual([['Dinner', null], ['Travelling circus', 'fun']])
  })

  it('leave nothing to sort when every bill has one', async () => {
    const user = await start(DINNER)
    expect(line()).toHaveTextContent('Comes in sorted')
    await user.click(button('Add 1 bill'))
    await screen.findByText("They're in")
    expect(screen.queryByRole('button', { name: /^Sort/ })).not.toBeInTheDocument()
  })

  it('say how many have none on Splitwise, and have no line when none has', async () => {
    const user = await start(DINNER, SIENA)
    expect(line()).toHaveTextContent('1 of 2 comes in sorted')
    await user.click(line())
    expect(drawer().getByText('1 bill has none on Splitwise. You can sort it afterwards.')).toBeInTheDocument()
  })

  it('are not mentioned when Splitwise has none', async () => {
    await start(SIENA)
    expect(screen.queryByRole('button', { name: /^Categories/ })).not.toBeInTheDocument()
  })
})

describe('the last time', () => {
  const LAST = { id: 'import-1', createdBy: 'user-me', at: '2026-12-30T10:00:00Z', bills: 412, payments: 23 }

  it('can be taken back later, once you are sure', async () => {
    api.fetchLastImport.mockResolvedValueOnce(LAST).mockResolvedValue(null)
    const user = await start()
    expect(await screen.findByText(/You brought in 412 bills and 23 payments/)).toBeInTheDocument()
    await user.click(button('Take them back'))
    await user.click(drawer().getByRole('button', { name: 'Cancel' }))
    expect(api.undoImport).not.toHaveBeenCalled()
    await user.click(button('Take them back'))
    await user.click(drawer().getByRole('button', { name: 'Take them back' }))
    expect(await screen.findByText('Taken back. Household is as it was before.')).toBeInTheDocument()
    expect(api.undoImport).toHaveBeenCalledWith('import-1', 'group-1')
    expect(screen.queryByText(/You brought in/)).not.toBeInTheDocument()
  })

  it('is for whoever did it, or the admin', async () => {
    api.fetchLastImport.mockResolvedValue({ ...LAST, createdBy: 'user-bob' })
    await start()
    await screen.findAllByText('Household')
    expect(screen.queryByRole('button', { name: 'Take them back' })).not.toBeInTheDocument()

    api.fetchImportGroup.mockResolvedValue({ name: 'Household', currency_code: 'EUR', admin_id: 'a' })
    await start()
    expect(await screen.findByText(/Somebody brought in 412 bills/)).toBeInTheDocument()
  })
})

describe('money, not spending', () => {
  const DEBT = '2026-03-05,Debt,General,30,EUR,30,-30,0'
  const AGAIN = '2026-03-09,debt,General,5,EUR,-5,5,0'
  const LOAN = '2026-03-10,Loan,General,12,EUR,12,0,-12'

  it('is looked at before anything is added, and stays bills when nobody turns it on', async () => {
    const user = await start(DINNER, DEBT, AGAIN, LOAN)
    expect(button(/Money, not spending/)).toHaveTextContent('3 bills could be payments')
    await user.click(button('Look at the 3'))
    expect(drawer().getByRole('checkbox', { name: /^Debt/ })).not.toBeChecked()
    await user.click(drawer().getByRole('button', { name: 'Done' }))
    expect(button(/Money, not spending/)).toHaveTextContent('All 3 stay bills')
    await user.click(await screen.findByRole('button', { name: 'Add 4 bills' }))
    await screen.findByText("They're in")
    expect(api.addImport.mock.calls[0][0].new_payments).toEqual([])
  })

  it('comes in as payments, one name at a time', async () => {
    const user = await start(DINNER, DEBT, AGAIN, LOAN)
    await user.click(button('Look at the 3'))
    await user.click(drawer().getByRole('checkbox', { name: /^Debt/ }))
    await user.click(drawer().getByRole('button', { name: 'Done' }))
    expect(button(/Money, not spending/)).toHaveTextContent('2 of 3 come in as payments')
    await user.click(await screen.findByRole('button', { name: 'Add 2 bills' }))
    expect(await screen.findByText(/2 bills and 2 payments are in Household/)).toBeInTheDocument()
    expect(api.addImport.mock.calls[0][0].new_payments).toMatchObject([
      { from_member: 'a', to_member: 'b', amount: 30 },
      { from_member: 'b', to_member: 'a', amount: 5 },
    ])
  })
})

describe('with movement', () => {
  it('counts the file first, then stamps the receipt before it is done', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const user = userEvent.setup()
    await start()
    await choose(user, DINNER)
    expect(await screen.findByText('entry in the file')).toBeInTheDocument()
    expect(screen.queryByText('From Splitwise, into')).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Add 1 bill' }, { timeout: 2500 }))
    await waitFor(() => expect(document.querySelector('.pay-stamp')).toBeInTheDocument())
    expect(screen.queryByText("They're in")).not.toBeInTheDocument()
    expect(await screen.findByText("They're in", {}, { timeout: 2500 })).toBeInTheDocument()
  })
})
