import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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
vi.mock('../lib/imports', () => ({
  addImport: api.addImport,
  undoImport: api.undoImport,
  fetchImportGroup: api.fetchImportGroup,
  fetchLastImport: api.fetchLastImport,
  fetchWhatsHere: api.fetchWhatsHere,
}))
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
]
const CATEGORIES = [
  { id: 'cat-eat', name: 'Eating out', color: '#e11d48' },
  { id: 'cat-trans', name: 'Transport', color: '#2563eb' },
  { id: 'cat-home', name: 'Household', color: '#059669' },
]
const HEADER = 'Date,Description,Category,Cost,Currency,Alice,Bob'
const NOTHING = { byKey: new Map(), bills: [], payments: [] }

async function start(...rows) {
  const user = userEvent.setup()
  render(
    <CurrencyProvider>
      <ImportBills />
    </CurrencyProvider>
  )
  const file = new File([[HEADER, ...rows].join('\n')], 'export.csv', { type: 'text/csv' })
  await user.upload(screen.getByLabelText('Splitwise file'), file)
  await screen.findByText('From Splitwise, into')
  return user
}

const button = (name) => screen.getByRole('button', { name })
const drawer = () => within(screen.getByRole('dialog'))

beforeEach(() => {
  api.online = { isOnline: true }
  api.addImport.mockReset().mockResolvedValue()
  api.undoImport.mockReset().mockResolvedValue()
  api.fetchImportGroup.mockReset().mockResolvedValue({ name: 'Flat', currency_code: 'EUR', admin_id: 'a' })
  api.fetchLastImport.mockReset().mockResolvedValue(null)
  api.fetchWhatsHere.mockReset().mockResolvedValue(NOTHING)
  api.fetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  api.fetchCategories.mockReset().mockResolvedValue(CATEGORIES)
  api.navigate.mockReset()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})

afterEach(() => vi.unstubAllGlobals())

describe('Splitwise categories on import', () => {
  it('hides the Categories line when bills have no category or only General', async () => {
    await start('2026-03-01,Soap,General,8,EUR,4,-4', '2026-03-02,Paper,,6,EUR,3,-3')
    expect(screen.queryByRole('button', { name: /Categories/ })).not.toBeInTheDocument()
  })

  it('shows Categories when the group itself has a General category', async () => {
    api.fetchCategories.mockResolvedValue([...CATEGORIES, { id: 'cat-gen', name: 'General', color: '#6b7280' }])
    await start('2026-03-01,Soap,General,8,EUR,4,-4')
    expect(button(/Categories/)).toHaveTextContent('All come in sorted')
  })

  it('summarizes how many bills come in sorted, including All and None states', async () => {
    const user1 = await start(
      '2026-03-01,Pasta,Dining out,30,EUR,15,-15',
      '2026-03-02,Bus,Bus/train,6,EUR,3,-3',
      '2026-03-03,Mystery,Food and drink - Other,12,EUR,6,-6'
    )
    expect(button(/Categories/)).toHaveTextContent('2 of 3 come in sorted')
    expect(user1).toBeTruthy()
  })

  it('says when none come in sorted yet', async () => {
    await start('2026-03-01,Mystery,Food and drink - Other,12,EUR,6,-6')
    expect(button(/Categories/)).toHaveTextContent('None come in sorted yet')
  })

  it('keeps drawer row order stable while picking, supports clearing, and sends chosen category_id', async () => {
    const user = await start(
      '2026-03-01,Mystery,Food and drink - Other,12,EUR,6,-6',
      '2026-03-02,Bistro 1,Dining out,20,EUR,10,-10',
      '2026-03-03,Bistro 2,Dining out,24,EUR,12,-12',
      '2026-03-04,Soap,General,8,EUR,4,-4',
      '2026-03-05,Tape,,4,EUR,2,-2'
    )

    await user.click(button(/Categories/))
    expect(drawer().getByText('2 bills have none on Splitwise. You can sort those by name afterwards.')).toBeInTheDocument()

    // Unmatched row starts first, before matched "Dining out" (2 bills).
    const rowsBefore = drawer()
      .getAllByRole('button')
      .map((el) => el.textContent)
      .filter((t) => t === 'Choose' || t === 'Eating out')
    expect(rowsBefore).toEqual(['Choose', 'Eating out'])

    // Pick "Household" for the unmatched row; row must stay in its position while drawer is open.
    await user.click(drawer().getByRole('button', { name: 'Choose' }))
    await user.click(drawer().getByRole('button', { name: 'Household' }))
    const rowsAfterPick = drawer()
      .getAllByRole('button')
      .map((el) => el.textContent)
      .filter((t) => t === 'Household' || t === 'Eating out')
    expect(rowsAfterPick).toEqual(['Household', 'Eating out'])

    // Clear "Dining out" by picking its current category again.
    await user.click(drawer().getByRole('button', { name: 'Eating out' }))
    await user.click(drawer().getAllByRole('button', { name: 'Eating out' }).at(-1))
    expect(drawer().getByRole('button', { name: 'Choose' })).toBeInTheDocument()

    await user.click(drawer().getByRole('button', { name: 'Done' }))
    await user.click(await screen.findByRole('button', { name: 'Add 5 bills' }))
    await screen.findByText("They're in")

    const sent = api.addImport.mock.calls[0][0].new_bills
    const byTitle = Object.fromEntries(sent.map((b) => [b.title, b.category_id]))
    expect(byTitle).toEqual({
      Mystery: 'cat-home',
      'Bistro 1': null,
      'Bistro 2': null,
      Soap: null,
      Tape: null,
    })
  })

  it('shows "Sort the other N" after import only when some bills are sorted and some are not', async () => {
    const user = await start(
      '2026-03-01,Bistro,Dining out,20,EUR,10,-10',
      '2026-03-02,Soap,General,8,EUR,4,-4',
      '2026-03-03,Tape,,4,EUR,2,-2'
    )
    await user.click(button('Add 3 bills'))
    expect(await screen.findByText("They're in")).toBeInTheDocument()
    expect(button('Sort the other 2')).toBeInTheDocument()
  })

  it('hides "Sort by category" when every imported bill is already sorted', async () => {
    const user = await start('2026-03-01,Bistro,Dining out,20,EUR,10,-10')
    await user.click(button('Add 1 bill'))
    expect(await screen.findByText("They're in")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Sort/i })).not.toBeInTheDocument()
  })

  it('shows "Sort by category" when no imported bill has a category', async () => {
    const user = await start('2026-03-01,Soap,General,8,EUR,4,-4')
    await user.click(button('Add 1 bill'))
    expect(await screen.findByText("They're in")).toBeInTheDocument()
    expect(button('Sort by category')).toBeInTheDocument()
  })
})
