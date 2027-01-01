import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { clearAllLruCaches } from '../lib/lruCache'
import CategorizeBills from './CategorizeBills'

const api = vi.hoisted(() => ({
  fetchBillsAndPeople: vi.fn(),
  fetchCategories: vi.fn(),
  saveCategories: vi.fn(),
  clearCategories: vi.fn(),
  classifyTitles: vi.fn(),
  strategy: { id: 'ollama' },
  navigate: vi.fn(),
  online: { isOnline: true },
  group: 0,
}))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
vi.mock('../lib/turnedBills', () => ({ fetchBillsAndPeople: api.fetchBillsAndPeople }))
vi.mock('../lib/sortedBills', () => ({ saveCategories: api.saveCategories, clearCategories: api.clearCategories }))
vi.mock('../lib/categories', async (original) => ({ ...(await original()), fetchCategories: api.fetchCategories }))
vi.mock('../lib/billCategorization', () => ({ classifyTitles: api.classifyTitles, resolveClassifyStrategy: () => api.strategy }))
vi.mock('../lib/onlineStatus', async (original) => ({ ...(await original()), useOnlineStatus: () => api.online }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: `g${api.group}` }),
  useNavigate: () => api.navigate,
  Link: ({ to, children, onClick, ...props }) => (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) api.navigate(to)
        e.preventDefault()
      }}
      {...props}
    >
      {children}
    </a>
  ),
}))

const members = [
  { id: 'a', userId: 'user-me', name: 'Alice', active: true },
  { id: 'b', userId: 'user-b', name: 'Bob', active: true },
  { id: 'c', userId: null, name: 'Carol', active: true },
]
const CATEGORIES = ['Food', 'Home', 'Health'].map((name, i) => ({ id: name.toLowerCase(), name, color: '#534195', created_at: `2026-01-0${i + 1}` }))
let n = 0
const bill = (title, more) => {
  n += 1
  return {
    id: `${title}-${n}`,
    title,
    note: null,
    category_id: null,
    created_at: new Date(Date.UTC(2026, 11, 28) - n * 864e5).toISOString(),
    paid_by: 'a',
    bill_payers: [],
    items: [{ total_price: '10.00', item_shares: ['a', 'b', 'c'].map((member_id) => ({ member_id, shares: 1 })) }],
    ...more,
  }
}
const many = (count, title, more) => Array.from({ length: count }, () => bill(title, more))
const BILLS = () => {
  n = 0
  return [
    ...many(3, 'Amazon'),
    ...many(2, 'Corner'),
    bill('Lidl', { category_id: 'food' }),
    ...many(2, 'Lidl'),
    bill('Sofa', { note: 'Imported from Splitwise (Home)' }),
  ]
}

async function open({ bills = BILLS(), categories = CATEGORIES, same = false } = {}) {
  if (!same) api.group += 1 // what's left off is kept by group
  api.fetchBillsAndPeople.mockResolvedValue({ bills, members })
  api.fetchCategories.mockResolvedValue(categories)
  const user = userEvent.setup()
  const { unmount } = render(
    <CurrencyProvider>
      <CategorizeBills />
    </CurrencyProvider>
  )
  return { user, unmount }
}
const button = (name) => screen.getByRole('button', { name })
const grid = () => within(screen.getByRole('group', { name: /is$/ }))
const pick = (user, name) => user.click(grid().getByRole('button', { name }))
const current = () => within(screen.getByRole('group', { name: 'Names to sort' })).getByRole('button', { current: true })
const go = async (user, name) => user.click(await screen.findByRole('button', { name }))
const idsOf = (title, ...which) => which.map((i) => `${title}-${i}`)

beforeEach(() => {
  api.online = { isOnline: true }
  api.strategy = { id: 'ollama' }
  for (const fn of [api.navigate, api.classifyTitles]) fn.mockReset()
  const all = async (_, byCategory) => ({ done: new Map(byCategory), failed: new Set(), error: null })
  api.fetchCategories.mockReset()
  api.saveCategories.mockReset().mockImplementation(all)
  api.clearCategories.mockReset().mockImplementation(all)
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('one receipt at a time', () => {
  it('asks only about the names nothing is known about', async () => {
    await open()
    expect(await screen.findByRole('button', { name: 'Amazon, 3 bills, no category yet' })).toHaveAttribute('aria-current', 'true')
    expect(button('Corner, 2 bills, no category yet')).toBeInTheDocument()
    expect(screen.queryByText('Lidl')).not.toBeInTheDocument()
    expect(screen.getByText('3 bills, €30.00 in all')).toBeInTheDocument()
    expect(button('Leave them all without one')).toBeEnabled()
  })

  it('stamps the whole receipt, goes on to the next, and can undo it', async () => {
    const { user } = await open()
    await screen.findByText('Tap where it belongs')
    await pick(user, 'Home')
    expect(screen.getByRole('status')).toHaveTextContent('Amazon is in Home')
    expect(button('Go on, 1 without one')).toBeInTheDocument()
    await waitFor(() => expect(current()).toHaveAccessibleName(/^Corner/), { timeout: 2000 })
    await pick(user, 'Food')
    expect(button('Check and save')).toBeInTheDocument()
    await user.click(button('Undo'))
    expect(button('Corner, 2 bills, no category yet')).toBeInTheDocument()
    await user.click(button('Undo'))
    expect(button('Amazon, 3 bills, no category yet')).toHaveAttribute('aria-current', 'true')
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('takes the category off when it’s tapped again', async () => {
    const { user } = await open()
    await screen.findByText('Tap where it belongs')
    await pick(user, 'Home')
    await pick(user, 'Home')
    expect(screen.getByRole('status')).toHaveTextContent('Amazon has no category again')
    expect(button('Amazon, 3 bills, no category yet')).toHaveAttribute('aria-current', 'true')
  })

  it('tears some bills off to a receipt of their own', async () => {
    const { user } = await open()
    await go(user, 'Look at the 3 bills and pick some')
    expect(screen.getByRole('status')).toHaveTextContent('Tick the ones that go together')
    const rows = screen.getAllByRole('button', { name: /You paid, for everyone/ })
    expect(rows).toHaveLength(3)
    await user.click(rows[0])
    await user.click(rows[2])
    expect(screen.getByRole('status')).toHaveTextContent('Tap where these 2 belong')
    await pick(user, 'Health')
    expect(screen.getByRole('status')).toHaveTextContent('2 of Amazon are in Health')
    expect(button('Amazon, 2 bills, Health')).toBeInTheDocument()
    expect(button('Amazon, 1 bill, no category yet')).toHaveAttribute('aria-current', 'true')
  })

  it('goes back from the list with the arrow on it, and with the page’s own', async () => {
    const { user } = await open()
    await go(user, 'Look at the 3 bills and pick some')
    await user.click(screen.getAllByRole('button', { name: /You paid/ })[0])
    await user.click(button('Back to the whole receipt'))
    expect(screen.getByText('3 bills, €30.00 in all')).toBeInTheDocument()
    await user.click(button('Look at the 3 bills and pick some'))
    expect(screen.getAllByRole('button', { name: /You paid/ })[0]).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('link', { name: 'Back' }))
    expect(screen.getByText('3 bills, €30.00 in all')).toBeInTheDocument()
    expect(api.navigate).not.toHaveBeenCalled()
  })

  it('goes on where it was left, until the app is closed', async () => {
    const bills = BILLS()
    const { user, unmount } = await open({ bills })
    await screen.findByText('Tap where it belongs')
    await pick(user, 'Home')
    unmount()
    await open({ bills, same: true })
    expect(await screen.findByRole('button', { name: 'Amazon, 3 bills, Home' })).toBeInTheDocument()
    expect(current()).toHaveAccessibleName(/^Corner/)
  })
})

it('stays where it is when a name that had a category gets another', async () => {
  const { user } = await open()
  await screen.findByText('Tap where it belongs')
  await pick(user, 'Home')
  await waitFor(() => expect(current()).toHaveAccessibleName(/^Corner/), { timeout: 2000 })
  await user.click(button('Amazon, 3 bills, Home'))
  await pick(user, 'Health')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  expect(current()).toHaveAccessibleName('Amazon, 3 bills, Health')
})

it('forgets what wasn’t saved when somebody signs out', async () => {
  const { user, unmount } = await open()
  await screen.findByText('Tap where it belongs')
  await pick(user, 'Home')
  unmount()
  clearAllLruCaches()
  await open({ same: true })
  expect(await screen.findByRole('button', { name: 'Amazon, 3 bills, no category yet' })).toBeInTheDocument()
})

it('chooses and saves nothing offline', async () => {
  const { user, unmount } = await open()
  await screen.findByText('Tap where it belongs')
  await pick(user, 'Home')
  await user.click(button('Go on, 1 without one'))
  expect(button('Save 6 bills')).toBeEnabled()
  unmount()
  api.online = { isOnline: false }
  await open({ same: true })
  expect(screen.getByRole('alert')).toHaveTextContent(/offline/i)
  expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument()
})

describe('a name with many bills', () => {
  const bills = () => {
    n = 0
    return many(12, 'Market')
  }

  it('is unrolled at once, and ticked by month', async () => {
    const { user } = await open({ bills: bills() })
    await go(user, 'Look at the 12 bills and pick some')
    expect(button('Roll it back up')).toBeInTheDocument()
    const month = button('All of December 2026, 12 bills')
    await user.click(month)
    expect(month).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getAllByRole('button', { name: /You paid/ })[0])
    expect(month).toHaveAttribute('aria-pressed', 'mixed')
    await user.click(button('Choose where these 11 go'))
    expect(screen.getByRole('status')).toHaveTextContent('Tap where these 11 belong')
    // Rolled up, only the picked ones, with a way to the rest.
    expect(screen.getAllByRole('button', { name: /You paid/ })).toHaveLength(11)
    await user.click(button('Unroll all 12'))
    expect(button('Date')).toHaveFocus()
    await user.click(button('Who paid'))
    expect(button('All of You paid, 12 bills')).toHaveAttribute('aria-pressed', 'mixed')
  })

  it('unrolls when asked if there are fewer, with the rest of the page out of reach', async () => {
    n = 0
    const { user } = await open({ bills: many(6, 'Market') })
    const names = await screen.findByRole('group', { name: 'Names to sort' })
    await go(user, 'Look at the 6 bills and pick some')
    expect(names.closest('[inert]')).toBeNull()
    await user.click(button('Unroll all 6'))
    expect(names.closest('[inert]')).not.toBeNull()
    expect(screen.getByRole('group', { name: 'Market is' }).closest('[inert]')).not.toBeNull()
    await user.click(button('Roll it back up'))
    expect(names.closest('[inert]')).toBeNull()
  })
})

describe('asking AI', () => {
  it('sends only the names, and marks its guess for each', async () => {
    api.classifyTitles.mockResolvedValue(new Map([['Amazon', 'Home'], ['Corner', null]]))
    const { user } = await open()
    await go(user, 'Ask AI')
    await user.type(screen.getByLabelText(/Anything it should know/), 'Corner is a bar')
    await user.click(button('Ask'))
    expect(await screen.findByText("AI's guess: Home")).toBeInTheDocument()
    expect(api.classifyTitles).toHaveBeenCalledWith(['Amazon', 'Corner'], ['Food', 'Home', 'Health'], undefined, 'Corner is a bar')
    await pick(user, "Home, AI's guess")
    expect(button('Amazon, 3 bills, Home')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText("AI couldn't tell")).toBeInTheDocument(), { timeout: 2000 })
    // It may know with another hint.
    expect(await screen.findByRole('button', { name: 'Ask AI' }, { timeout: 2000 })).toBeEnabled()
  })

  it('offers it again for a name that wasn’t asked about, or got no answer', async () => {
    api.classifyTitles.mockResolvedValue(new Map())
    const { user } = await open()
    await screen.findByText('Tap where it belongs')
    await pick(user, 'Home')
    await waitFor(() => expect(current()).toHaveAccessibleName(/^Corner/), { timeout: 2000 })
    await user.click(button('Ask AI'))
    expect(screen.getByText(/for the one name/)).toBeInTheDocument()
    await user.click(button('Ask'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(button('Ask AI')).toBeInTheDocument()
    await user.click(button('Amazon, 3 bills, Home'))
    await pick(user, 'Home')
    expect(button('Ask AI')).toBeInTheDocument()
    expect(screen.queryByText("AI couldn't tell")).not.toBeInTheDocument()
  })

  it('says what went wrong, and lets you ask again', async () => {
    api.classifyTitles.mockRejectedValueOnce(new Error('Too many requests'))
    const { user } = await open()
    await go(user, 'Ask AI')
    await user.click(button('Ask'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')
    expect(button('Ask')).toBeEnabled()
  })

  it('shows where to set it up when it isn’t', async () => {
    api.strategy = null
    const { user } = await open()
    await go(user, 'Ask AI')
    expect(screen.getByRole('link', { name: 'Set it up' })).toHaveAttribute('href', '/scan-settings')
  })
})

describe('check and save', () => {
  async function atCheck(more) {
    const { user } = await open(more)
    await screen.findByText('Tap where it belongs')
    await pick(user, 'Home')
    await user.click(button('Go on, 1 without one'))
    return user
  }

  it('shows everything that would be saved, and why, before saving it', async () => {
    const user = await atCheck()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Check and save')
    expect(document.querySelector('.sort-count')).toHaveTextContent('of 8 bills sorted')
    expect(api.saveCategories).not.toHaveBeenCalled()
    await user.click(button(/^Food/))
    expect(screen.getByText('2 bills · As your other Lidl bills')).toBeInTheDocument()
    await user.click(button(/^Home1 name/))
    expect(screen.getByText('1 bill · Was Home on Splitwise')).toBeInTheDocument()
    await user.click(button('Save 6 bills'))
    const [groupId, byCategory] = api.saveCategories.mock.calls[0]
    expect(groupId).toBe(`g${api.group}`)
    expect(Object.fromEntries(byCategory)).toEqual({ home: [...idsOf('Amazon', 1, 2, 3), 'Sofa-9'], food: idsOf('Lidl', 7, 8) })
    expect(await screen.findByText('6 bills sorted')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(screen.getByText(/2 bills you left out stay without one/)).toBeInTheDocument()
    await user.click(button('See the stats'))
    expect(api.navigate).toHaveBeenCalledWith(`/groups/g${api.group}/stats`)
  })

  it('moves a whole name, or only the ticked bills, from a drawer', async () => {
    const user = await atCheck()
    await user.click(button('Amazon, 3 bills: Home. Change'))
    const drawer = within(screen.getByRole('dialog', { name: 'Amazon' }))
    await user.click(drawer.getAllByRole('button', { name: /You paid/ })[1])
    expect(drawer.getByRole('status')).toHaveTextContent('1 of 3 ticked: only that one moves')
    await user.click(drawer.getByRole('button', { name: 'Health' }))
    expect(await screen.findByRole('button', { name: 'Amazon, 1 bill: Health. Change' })).toBeInTheDocument()
    expect(screen.getByText('1 of Amazon is in Health')).toBeInTheDocument()
    await user.click(button('Choose a category for Corner'))
    await user.click(within(screen.getByRole('dialog', { name: 'Corner' })).getByRole('button', { name: 'Food' }))
    expect(await screen.findByRole('button', { name: 'Save 8 bills' })).toBeInTheDocument()
    await user.click(button('Undo'))
    expect(button('Save 6 bills')).toBeInTheDocument()
  })

  it('goes back to the receipts', async () => {
    const user = await atCheck()
    await user.click(screen.getByRole('link', { name: 'Back to the receipts' }))
    expect(button('Amazon, 3 bills, Home')).toBeInTheDocument()
    expect(api.navigate).not.toHaveBeenCalled()
  })

  it('takes it all back', async () => {
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    await user.click(await screen.findByRole('button', { name: 'Take it back' }))
    expect(api.clearCategories.mock.calls[0][1].get('home')).toEqual([...idsOf('Amazon', 1, 2, 3), 'Sofa-9'])
    expect(await screen.findByRole('button', { name: 'Save 6 bills' })).toBeInTheDocument()
  })

  it('keeps only what didn’t go through when some of it fails, and takes both parts back', async () => {
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['home', [...idsOf('Amazon', 1, 2, 3), 'Sofa-9']]]),
      failed: new Set(idsOf('Lidl', 7, 8)),
      error: new Error('No room'),
    })
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    expect(await screen.findByRole('alert')).toHaveTextContent("4 of 6 bills went through. Save again for the rest: No room")
    expect(screen.getByText("These aren't saved yet.")).toBeInTheDocument()
    await user.click(button('Save 2 bills'))
    expect(await screen.findByText('6 bills sorted')).toBeInTheDocument()
    await user.click(button('Take it back'))
    expect([...api.clearCategories.mock.calls[0][1].keys()]).toEqual(['home', 'food'])
    expect(await screen.findByRole('button', { name: 'Save 6 bills' })).toBeInTheDocument()
  })

  it('undoes a move made in a drawer without leaving ticks behind on the receipts', async () => {
    const user = await atCheck()
    await user.click(button('Amazon, 3 bills: Home. Change'))
    const drawer = within(screen.getByRole('dialog', { name: 'Amazon' }))
    await user.click(drawer.getAllByRole('button', { name: /You paid/ })[1])
    await user.click(drawer.getByRole('button', { name: 'Health' }))
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await user.click(screen.getByRole('link', { name: 'Back to the receipts' }))
    expect(screen.getByRole('status')).toHaveTextContent('Amazon is in Home')
    await user.click(button('Corner, 2 bills, no category yet'))
    await pick(user, 'Food')
    expect(button('Corner, 2 bills, Food')).toBeInTheDocument()
  })

  it('lets you finish, and take back what was saved, without the ones that failed', async () => {
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['food', idsOf('Lidl', 7, 8)], ['home', ['Sofa-9']]]),
      failed: new Set(idsOf('Amazon', 1, 2, 3)),
      error: new Error('No room'),
    })
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    await user.click(await screen.findByRole('button', { name: 'Amazon, 3 bills: Home. Change' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Amazon' })).getByRole('button', { name: 'Home' }))
    await user.click(await screen.findByRole('button', { name: 'Done, 3 bills saved' }))
    expect(screen.getByText('3 bills sorted')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(button('Take it back'))
    expect([...api.clearCategories.mock.calls[0][1].keys()]).toEqual(['food', 'home'])
  })

  it('says when a category was deleted meanwhile, and doesn’t offer it again', async () => {
    const user = await atCheck()
    api.fetchCategories.mockResolvedValue(CATEGORIES.filter((c) => c.id !== 'home'))
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['food', idsOf('Lidl', 7, 8)]]),
      failed: new Set([...idsOf('Amazon', 1, 2, 3), 'Sofa-9']),
      error: new Error('violates foreign key constraint'),
    })
    await user.click(button('Save 6 bills'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody deleted Home meanwhile, so what you put there has no category again.')
    await user.click(button('Choose a category for Sofa'))
    const drawer = within(screen.getByRole('dialog', { name: 'Sofa' }))
    expect(drawer.queryByRole('button', { name: 'Home' })).not.toBeInTheDocument()
    await user.click(drawer.getByRole('button', { name: 'Health' }))
    expect(await screen.findByRole('button', { name: 'Save 1 bill' })).toBeEnabled()
  })

  it('says all of it when a category was deleted and the rest failed too', async () => {
    const user = await atCheck()
    await user.click(button('Choose a category for Corner'))
    await user.click(within(screen.getByRole('dialog', { name: 'Corner' })).getByRole('button', { name: 'Health' }))
    api.fetchCategories.mockResolvedValue(CATEGORIES.filter((c) => c.id !== 'home'))
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['food', idsOf('Lidl', 7, 8)]]),
      failed: new Set([...idsOf('Amazon', 1, 2, 3), 'Sofa-9', ...idsOf('Corner', 4, 5)]),
      error: new Error('No room'),
    })
    await user.click(await screen.findByRole('button', { name: 'Save 8 bills' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Somebody deleted Home meanwhile, so what you put there has no category again. 2 of 8 bills went through. Save again for the rest: No room'
    )
    // What Splitwise had said is a question now, too.
    await user.click(screen.getByRole('link', { name: 'Back to the receipts' }))
    expect(button('Sofa, 1 bill, no category yet')).toBeInTheDocument()
  })

  it('leaves a name that had an answer without one when its category is tapped again', async () => {
    const user = await atCheck()
    await user.click(button(/^Food/))
    await user.click(button('Move Lidl'))
    await user.click(within(screen.getByRole('dialog', { name: 'Lidl' })).getByRole('button', { name: 'Food', pressed: true }))
    expect(await screen.findByRole('button', { name: 'Choose a category for Lidl' })).toBeInTheDocument()
    expect(screen.getByText('Lidl has no category again')).toBeInTheDocument()
    await user.click(button('Save 4 bills'))
    expect([...api.saveCategories.mock.calls[0][1].keys()]).toEqual(['home'])
  })

  it('goes back to what was chosen last, and without what others sorted, when it’s taken back', async () => {
    // Lidl goes through, Sofa is somebody else's by then, Amazon fails.
    api.saveCategories.mockResolvedValueOnce({
      done: new Map([['food', idsOf('Lidl', 7, 8)]]),
      failed: new Set(idsOf('Amazon', 1, 2, 3)),
      error: new Error('No room'),
    })
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    await user.click(await screen.findByRole('button', { name: 'Amazon, 3 bills: Home. Change' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Amazon' })).getByRole('button', { name: 'Health' }))
    await screen.findByRole('button', { name: 'Amazon, 3 bills: Health. Change' })
    await user.click(button('Save 3 bills'))
    expect(await screen.findByText('5 bills sorted')).toBeInTheDocument()
    await user.click(button('Take it back'))
    expect(await screen.findByRole('button', { name: 'Save 5 bills' })).toBeInTheDocument()
    expect(button('Amazon, 3 bills: Health. Change')).toBeInTheDocument()
  })

  it('can take the rest back when only some of that goes through', async () => {
    api.clearCategories.mockResolvedValueOnce({ done: new Map(), failed: new Set(idsOf('Lidl', 7, 8)), error: new Error('No room') })
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    await user.click(await screen.findByRole('button', { name: 'Take it back' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("2 bills couldn't be taken back: No room")
    expect(screen.queryByText(/already had one/)).not.toBeInTheDocument()
    await user.click(button('Take it back'))
    expect(api.clearCategories.mock.calls[1][1].get('food')).toEqual(idsOf('Lidl', 7, 8))
    expect(await screen.findByRole('button', { name: 'Save 6 bills' })).toBeInTheDocument()
  })

  it('says so when somebody else sorted some meanwhile', async () => {
    api.saveCategories.mockResolvedValueOnce({ done: new Map([['food', idsOf('Lidl', 7, 8)]]), failed: new Set(), error: null })
    const user = await atCheck()
    await user.click(button('Save 6 bills'))
    expect(await screen.findByText('2 bills sorted')).toBeInTheDocument()
    expect(screen.getByText(/4 bills already had one by then, and kept it/)).toBeInTheDocument()
  })

  it('comes first when there’s nothing to ask', async () => {
    await open({ bills: [bill('Lidl', { category_id: 'food' }), bill('Lidl')] })
    expect(await screen.findByRole('button', { name: 'Save 1 bill' })).toBeEnabled()
    expect(screen.queryByRole('link', { name: 'Back to the receipts' })).not.toBeInTheDocument()
  })
})

describe('with nothing to sort, or nothing to sort with', () => {
  it('says every bill has a category', async () => {
    await open({ bills: [bill('Lidl', { category_id: 'food' })] })
    expect(await screen.findByText('Every bill has a category')).toBeInTheDocument()
  })

  it('leads to the group’s categories when it has none', async () => {
    await open({ categories: [] })
    expect(await screen.findByText('No categories yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add some' })).toHaveAttribute('href', `/groups/g${api.group}/settings?section=categories`)
  })

  it('says why when it can’t load', async () => {
    const { unmount } = await open()
    unmount()
    api.fetchBillsAndPeople.mockRejectedValue(new Error('Nope'))
    api.group += 1
    render(
      <CurrencyProvider>
        <CategorizeBills />
      </CurrencyProvider>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this group's bills: Nope")
  })
})
