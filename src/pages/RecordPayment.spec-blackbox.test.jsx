import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecordPayment from './RecordPayment'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { InkContext } from '../context/InkContext'
import { groupViewCache } from '../lib/groupViewCache'
import { clearAllLruCaches } from '../lib/lruCache'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'

const { mockFrom, mockRpc, mockFetchAllGroupMembers, mockNavigate } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
  mockNavigate: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))
vi.mock('../lib/members', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAllGroupMembers: mockFetchAllGroupMembers,
}))
vi.mock('../context/AuthContext', async (importOriginal) => ({
  ...(await importOriginal()),
  useAuth: () => ({ user: { id: 'user-me' } }),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

const PAYMENT_LOOK_KEY = 'spesa-payment-look'

const MEMBERS = [
  { id: 'member-me', userId: 'user-me', name: 'Elena', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-luca', userId: 'user-luca', name: 'Luca', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-marta', userId: 'user-marta', name: 'Marta', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-sofia', userId: 'user-sofia', name: 'Sofia', avatarIcon: null, isGuest: false, active: true },
  { id: 'member-paolo', userId: 'user-paolo', name: 'Paolo', avatarIcon: null, isGuest: false, active: false },
]

function makeManyMembers(activeCount, departedCount = 0) {
  const names = [
    'Elena', 'Luca', 'Marta', 'Sofia', 'Marco', 'Nina',
    'Leo', 'Chiara', 'Matteo', 'Giulia', 'Davide', 'Sara', 'Tommaso', 'Anna',
  ]
  const active = Array.from({ length: activeCount }, (_, i) => ({
    id: i === 0 ? 'member-me' : `member-${i}`,
    userId: i === 0 ? 'user-me' : `user-${i}`,
    name: names[i] ?? `Member ${i}`,
    avatarIcon: null,
    isGuest: false,
    active: true,
  }))
  const departed = Array.from({ length: departedCount }, (_, i) => ({
    id: `member-left-${i}`,
    userId: `user-left-${i}`,
    name: names[activeCount + i] ?? `Former ${i}`,
    avatarIcon: null,
    isGuest: false,
    active: false,
  }))
  return [...active, ...departed]
}

const balances = (byId) => ({
  data: Object.entries(byId).map(([member_id, balance]) => ({ member_id, balance: String(balance) })),
  error: null,
})

function accessibleText(el) {
  if (!el) return ''
  const parts = []
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? ''
      if (t.trim()) parts.push(t)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    if (node.getAttribute('aria-hidden') === 'true') return
    for (const child of node.childNodes) walk(child)
  }
  walk(el)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function getStandingStatus() {
  return document.querySelector('p[role="status"]')
}

function mockReducedMotion(reduced = true) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
}

function dispatchPointer(target, type, init = {}) {
  const opts = {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'touch',
    isPrimary: (init.pointerId ?? 1) === 1,
  }
  const event =
    typeof PointerEvent === 'function'
      ? new PointerEvent(type, opts)
      : (() => {
          const ev = new MouseEvent(type, opts)
          Object.defineProperty(ev, 'pointerId', { value: opts.pointerId })
          Object.defineProperty(ev, 'pointerType', { value: opts.pointerType })
          Object.defineProperty(ev, 'isPrimary', { value: opts.isPrimary })
          return ev
        })()
  fireEvent(target, event)
}

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

let groupsSelectResult
let paymentsInsertHandler
let insertedRows
let spill

function renderPage() {
  return render(
    <CurrencyProvider>
      <InkContext.Provider value={{ covering: false, spill }}>
        <RecordPayment />
      </InkContext.Provider>
    </CurrencyProvider>
  )
}

function getAmountInput() {
  return screen.getByPlaceholderText('0.00')
}

function getSubmitButton() {
  return document.querySelector('form button[type="submit"]')
}

async function openDrawer(side) {
  const pattern =
    side === 'from'
      ? /(Choose who paid|paid\. Change)$/
      : /(Choose who got it|got it\. Change)$/
  await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: pattern }))
  return screen.findByRole('dialog', { name: side === 'from' ? 'Who paid?' : 'Who got it?' })
}

async function pickInDrawer(user, side, labelPattern) {
  const pattern =
    side === 'from'
      ? /(Choose who paid|paid\. Change)$/
      : /(Choose who got it|got it\. Change)$/
  await user.click(screen.getByRole('button', { name: pattern }))
  const dialog = await screen.findByRole('dialog', { name: side === 'from' ? 'Who paid?' : 'Who got it?' })
  await user.click(within(dialog).getByRole('button', { name: labelPattern }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

function getCirclePersonButton(name) {
  const group = screen.getByRole('group', { name: 'Who paid, then who got it' })
  return within(group).getByRole('button', { name: new RegExp(`^${name}\\b`) })
}

function getFromDisplay(look) {
  if (look === 'circle') {
    const heading = screen.getByRole('heading', { level: 2 })
    return heading.textContent ?? ''
  }
  const btn = screen.queryByRole('button', { name: /(Choose who paid|paid\. Change)$/ })
  return btn ? btn.getAttribute('aria-label') || btn.textContent || '' : ''
}

function getToDisplay(look) {
  if (look === 'circle') {
    const heading = screen.getByRole('heading', { level: 2 })
    return heading.textContent ?? ''
  }
  const btn = screen.queryByRole('button', { name: /(Choose who got it|got it\. Change)$/ })
  return btn ? btn.getAttribute('aria-label') || btn.textContent || '' : ''
}

async function pickPair(user, look, fromName, toName) {
  if (look === 'circle') {
    await user.click(getCirclePersonButton(fromName))
    await user.click(getCirclePersonButton(toName))
    return
  }
  await pickInDrawer(user, 'from', new RegExp(`^${fromName}\\b`))
  await pickInDrawer(user, 'to', new RegExp(`^${toName}\\b`))
}

function labelForMember(name) {
  return name === 'Elena' ? 'You' : name
}

function expectPairSelected(look, fromName, toName) {
  const fromLabel = labelForMember(fromName)
  const toLabel = labelForMember(toName)
  if (look === 'circle') {
    const heading = screen.getByRole('heading', { name: `${fromLabel} paid ${toLabel === 'You' ? 'you' : toLabel}` })
    expect(heading).toBeInTheDocument()
  } else {
    expect(screen.getByRole('button', { name: new RegExp(`^${fromLabel} paid\\. Change$`) })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(`^${toLabel} got it\\. Change$`) })).toBeInTheDocument()
  }
}

function expectOnlyFromSelected(look, fromName) {
  const fromLabel = labelForMember(fromName)
  if (look === 'circle') {
    expect(screen.getByRole('heading', { name: `${fromLabel} paid…` })).toBeInTheDocument()
  } else {
    expect(screen.getByRole('button', { name: new RegExp(`^${fromLabel} paid\\. Change$`) })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose who got it' })).toBeInTheDocument()
  }
}

function expectOnlyToSelected(look, toName) {
  const toLabel = labelForMember(toName)
  if (look === 'circle') {
    expect(
      screen.getByRole('heading', { name: toLabel === 'You' ? 'Who paid you?' : `Who paid ${toLabel}?` })
    ).toBeInTheDocument()
  } else {
    expect(screen.getByRole('button', { name: 'Choose who paid' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(`^${toLabel} got it\\. Change$`) })).toBeInTheDocument()
  }
}

beforeEach(() => {
  localStorage.clear()
  clearAllLruCaches()
  groupViewCache.clear()
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('user-me')
  clearOutboxMemoryState()
  setOnline(true)
  mockReducedMotion(true)

  groupsSelectResult = { data: { id: 'group-1', name: 'Amalfi Trip' }, error: null }
  insertedRows = []
  paymentsInsertHandler = (row) => {
    insertedRows.push(row)
    return Promise.resolve({ error: null })
  }
  mockFrom.mockReset().mockImplementation((table) => {
    if (table === 'groups') {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve(groupsSelectResult) }) }) }
    }
    if (table === 'payments') {
      return { insert: (row) => paymentsInsertHandler(row) }
    }
    throw new Error(`Unexpected table: ${table}`)
  })
  mockRpc.mockReset().mockResolvedValue({ data: [], error: null })
  mockFetchAllGroupMembers.mockReset().mockResolvedValue(MEMBERS)
  mockNavigate.mockReset()
  spill = vi.fn(({ onCovered }) => onCovered?.())
})

afterEach(() => {
  cleanup()
  clearOutboxMemoryState()
  clearAllLruCaches()
  groupViewCache.clear()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
  vi.restoreAllMocks()
})

describe.each(['faces', 'slip', 'circle'])('RecordPayment across looks — %s (brief points 1–11)', (look) => {
  beforeEach(() => {
    localStorage.setItem(PAYMENT_LOOK_KEY, look)
  })

  it('point 1: suggests single debt you owe, single debt owed to you, or only your side for multiple / none / departed', async () => {
    // You owe only Luca €44.15
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -44.15, 'member-luca': 44.15 }))
    let view = renderPage()
    await waitFor(() => expectPairSelected(look, 'Elena', 'Luca'))
    expect(getAmountInput()).toHaveValue('')
    expect(getSubmitButton()).toBeDisabled()
    view.unmount()

    // Nobody you owe; only Luca owes you
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': 20, 'member-luca': -20 }))
    view = renderPage()
    await waitFor(() => expectPairSelected(look, 'Luca', 'Elena'))
    view.unmount()

    // You owe Marta and Sofia -> your side filled, other empty
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -15, 'member-marta': 10, 'member-sofia': 5 }))
    view = renderPage()
    await waitFor(() => expectOnlyFromSelected(look, 'Elena'))
    view.unmount()

    // Nobody owes anything -> your side filled, other empty
    mockRpc.mockResolvedValueOnce(balances({}))
    view = renderPage()
    await waitFor(() => expectOnlyFromSelected(look, 'Elena'))
    view.unmount()

    // Only debt is to departed Paolo -> not suggested
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -30, 'member-paolo': 30 }))
    view = renderPage()
    await waitFor(() => expectOnlyFromSelected(look, 'Elena'))
  })

  it('point 2: late-arriving balances do not overwrite a side you picked or after you typed an amount', async () => {
    let resolveBalances
    mockRpc.mockReturnValue(new Promise((resolve) => { resolveBalances = resolve }))
    const user = userEvent.setup({ delay: null })
    const view = renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })

    if (look === 'circle') {
      await user.click(getCirclePersonButton('Marta'))
    } else {
      await pickInDrawer(user, 'from', /^Marta\b/)
    }

    await act(async () => {
      resolveBalances(balances({ 'member-me': -10, 'member-luca': 10 }))
    })
    expectOnlyFromSelected(look, 'Marta')
    view.unmount()

    // Also when amount is typed before balances arrive
    let resolveLate
    mockRpc.mockReturnValue(new Promise((resolve) => { resolveLate = resolve }))
    renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })
    await user.type(getAmountInput(), '12')
    await act(async () => {
      resolveLate(balances({ 'member-me': -10, 'member-luca': 10 }))
    })
    expect(getFromDisplay(look)).not.toMatch(/You paid/)
    expect(getToDisplay(look)).not.toMatch(/Luca/)
  })

  it('point 3: shows up to three real debt buttons biggest first with the right heading and fills both side and amount', async () => {
    // Luca, Marta, Sofia all owe you (three debts), you owe nobody -> "Paying you back?"
    mockRpc.mockResolvedValueOnce(
      balances({ 'member-me': 81.15, 'member-luca': -44.15, 'member-marta': -25, 'member-sofia': -12 })
    )
    const user = userEvent.setup({ delay: null })
    renderPage()

    await waitFor(() => expect(screen.getByText('Paying you back?')).toBeInTheDocument())
    const lucaDebt = screen.getByRole('button', { name: /Luca paid you.*€44\.15/ })
    const martaDebt = screen.getByRole('button', { name: /Marta paid you.*€25\.00/ })
    const sofiaDebt = screen.getByRole('button', { name: /Sofia paid you.*€12\.00/ })
    expect(lucaDebt.compareDocumentPosition(martaDebt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(martaDebt.compareDocumentPosition(sofiaDebt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(lucaDebt)
    expectPairSelected(look, 'Luca', 'Elena')
    expect(getAmountInput()).toHaveValue('44.15')
  })

  it('point 3: uses "Paying Marta back?" when someone else is receiving and "Paying back?" when recipient is empty', async () => {
    mockRpc.mockResolvedValueOnce(
      balances({ 'member-me': -15, 'member-marta': 10, 'member-sofia': 5 })
    )
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expect(screen.getByText('Paying back?')).toBeInTheDocument())

    if (look === 'circle') {
      await user.click(getCirclePersonButton('You'))
      expect(screen.getByText('Who paid whom?')).toBeInTheDocument()
      await user.click(getCirclePersonButton('Luca'))
      await user.click(getCirclePersonButton('Marta'))
      expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()
    } else {
      await user.click(screen.getByRole('button', { name: 'Swap who paid and who got it' }))
      expect(screen.getByText('Who paid?')).toBeInTheDocument()
      await pickInDrawer(user, 'to', /^Marta\b/)
      expect(screen.getByText('Paying Marta back?')).toBeInTheDocument()
    }
  })

  it('point 4 & edge cases: shows group standing line (or slip sum), overpayment, multi-debt, and nothing while unknown', async () => {
    let resolveBalances
    mockRpc.mockReturnValueOnce(new Promise((resolve) => { resolveBalances = resolve }))
    const user = userEvent.setup({ delay: null })
    const view = renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })
    await pickPair(user, look, 'Luca', 'You')

    if (look !== 'slip') {
      expect(accessibleText(getStandingStatus())).toBe('')
    }
    await act(async () => {
      resolveBalances(balances({ 'member-luca': -44.15, 'member-me': 44.15 }))
    })

    if (look !== 'slip') {
      await waitFor(() =>
        expect(accessibleText(getStandingStatus())).toBe('Luca owes €44.15 in total')
      )
      await user.type(getAmountInput(), '20')
      expect(accessibleText(getStandingStatus())).toBe('After this Luca will still owe €24.15')

      // Overpayment edge case: Luca owes €44.15 and pays €50.00
      await user.clear(getAmountInput())
      await user.type(getAmountInput(), '50')
      expect(accessibleText(getStandingStatus())).toBe('After this Luca will be owed €5.85')
      expect(getSubmitButton()).toBeEnabled()
    } else {
      expect(accessibleText(document.body)).toContain('Luca owes €44.15')
      await user.type(getAmountInput(), '20')
      expect(accessibleText(document.body)).toContain('-€20.00')
      expect(accessibleText(document.body)).toContain('Luca will owe €24.15')
    }
    view.unmount()

    // Multi-debt edge case: owe Marta €10 + Sofia €5, pay Sofia €5 -> still owe €10.00
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -15, 'member-marta': 10, 'member-sofia': 5 }))
    renderPage()
    await waitFor(() => expectOnlyFromSelected(look, 'Elena'))
    if (look === 'circle') {
      await user.click(getCirclePersonButton('Sofia'))
    } else {
      await pickInDrawer(user, 'to', /^Sofia\b/)
    }
    await user.type(getAmountInput(), '5')
    if (look !== 'slip') {
      expect(accessibleText(getStandingStatus())).toBe("After this you'll still owe €10.00")
    } else {
      expect(accessibleText(document.body)).toContain('You will owe €10.00')
    }
  })

  it('point 5: shows "All of it" only when payer owes recipient, fills amount, and hides once matched', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -44.15, 'member-luca': 44.15 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expectPairSelected(look, 'Elena', 'Luca'))

    const allBtn = await screen.findByRole('button', { name: /All of it.*€44\.15/ })
    await user.click(allBtn)
    expect(getAmountInput()).toHaveValue('44.15')
    expect(screen.queryByRole('button', { name: /All of it/ })).toBeNull()

    // Reverse direction: Luca does not owe you -> no "All of it"
    if (look === 'circle') {
      await user.click(getCirclePersonButton('Luca'))
      await user.click(getCirclePersonButton('You'))
    } else {
      await user.click(screen.getByRole('button', { name: 'Swap who paid and who got it' }))
    }
    expect(screen.queryByRole('button', { name: /All of it/ })).toBeNull()
  })

  it('points 6–7 & edge cases: accepts sums, rounds 0.005 to a cent or rejects, blocks €0/negative/NaN, updates button label', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': -20, 'member-luca': 20 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expectPairSelected(look, 'Elena', 'Luca'))

    expect(getSubmitButton()).toHaveTextContent('Record payment')
    expect(getSubmitButton()).toBeDisabled()

    for (const bad of ['0', '-5', 'abc']) {
      await user.clear(getAmountInput())
      await user.type(getAmountInput(), bad)
      expect(getSubmitButton()).toBeDisabled()
      expect(getSubmitButton()).toHaveTextContent('Record payment')
    }

    await user.clear(getAmountInput())
    await user.type(getAmountInput(), '10+5')
    expect(getSubmitButton()).toBeEnabled()
    expect(getSubmitButton()).toHaveTextContent('Record €15.00')

    // 0.005 is saved as a cent (0.01) or not at all
    await user.clear(getAmountInput())
    await user.type(getAmountInput(), '0.005')
    if (!getSubmitButton().disabled) {
      await user.click(getSubmitButton())
      await waitFor(() => expect(insertedRows).toHaveLength(1))
      expect(insertedRows[0].amount).toBe(0.01)
    }
  })

  it('points 7–9: saves once with exact row shape, shows "Recording…", handles failure, navigates with notice, ignores leave mid-save', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-luca': -20, 'member-me': 20 }))
    const user = userEvent.setup({ delay: null })
    let resolveInsert
    paymentsInsertHandler = (row) => {
      insertedRows.push(row)
      return new Promise((resolve) => { resolveInsert = resolve })
    }
    const { container } = renderPage()
    await waitFor(() => expectPairSelected(look, 'Luca', 'Elena'))
    await user.type(getAmountInput(), '20')
    expect(getSubmitButton()).toHaveTextContent('Record €20.00')

    const form = container.querySelector('form')
    fireEvent.submit(form)
    fireEvent.submit(form)

    await waitFor(() => expect(getSubmitButton()).toHaveTextContent('Recording…'))
    expect(getSubmitButton()).toBeDisabled()
    expect(insertedRows).toHaveLength(1)
    expect(insertedRows[0]).toEqual({
      group_id: 'group-1',
      from_member: 'member-luca',
      to_member: 'member-me',
      amount: 20,
      created_by: 'user-me',
    })

    // First attempt fails -> keeps values and shows message
    await act(async () => {
      resolveInsert({ error: { message: 'Database busy' } })
    })
    expect(await screen.findByText(/Database busy/)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(getAmountInput()).toHaveValue('20')

    // Second attempt succeeds
    paymentsInsertHandler = (row) => {
      insertedRows.push(row)
      return Promise.resolve({ error: null })
    }
    await user.click(getSubmitButton())
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', {
        replace: true,
        state: { notice: 'Payment recorded. Luca paid you €20.00.', confirmed: true },
      })
    )
  })

  it('point 9: leaving while saving does not navigate after the insert finishes', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-luca': -20, 'member-me': 20 }))
    let resolveInsert
    paymentsInsertHandler = (row) => {
      insertedRows.push(row)
      return new Promise((resolve) => { resolveInsert = resolve })
    }
    const user = userEvent.setup({ delay: null })
    const { unmount } = renderPage()
    await waitFor(() => expectPairSelected(look, 'Luca', 'Elena'))
    await user.type(getAmountInput(), '20')
    await user.click(getSubmitButton())
    await waitFor(() => expect(insertedRows).toHaveLength(1))

    unmount()
    await act(async () => {
      resolveInsert({ error: null })
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('point 10: offline button says "Save payment draft", saves to outbox, and uncached group disables form', async () => {
    setOnline(false)
    groupViewCache.set('group-1', {
      group: { id: 'group-1', name: 'Amalfi Trip' },
      allMembers: MEMBERS.slice(0, 2),
      settlement: [{ from: 'member-luca', to: 'member-me', amount: 20 }],
    })
    const user = userEvent.setup({ delay: null })
    const view = renderPage()
    await waitFor(() => expectPairSelected(look, 'Luca', 'Elena'))
    expect(getSubmitButton()).toHaveTextContent('Save payment draft')

    await user.type(getAmountInput(), '20')
    await user.click(getSubmitButton())
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/groups/group-1', {
        replace: true,
        state: { notice: 'Payment saved offline — will sync when you reconnect.', confirmed: true },
      })
    )
    const drafts = await readOutboxEntries('user-me')
    expect(drafts).toHaveLength(1)
    expect(drafts[0].payload).toMatchObject({ fromMember: 'member-luca', toMember: 'member-me', amount: 20 })
    expect(mockFrom).not.toHaveBeenCalled()
    view.unmount()

    // Uncached group -> disabled form
    groupViewCache.clear()
    renderPage()
    expect(getAmountInput()).toBeDisabled()
    expect(getSubmitButton()).toBeDisabled()
  })

  it('point 11: departed members appear only after "Show people who’ve left" and end with "(left)"', async () => {
    const user = userEvent.setup({ delay: null })
    renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })

    if (look === 'circle') {
      expect(screen.queryByRole('button', { name: /Paolo/ })).toBeNull()
      await user.click(await screen.findByRole('button', { name: /Show people who['’]ve left/ }))
      expect(screen.getByRole('button', { name: /Paolo.*\(left\)/ })).toBeInTheDocument()
    } else {
      let dialog = await openDrawer('to')
      expect(within(dialog).queryByRole('button', { name: /Paolo/ })).toBeNull()
      await user.click(within(dialog).getByRole('button', { name: /Show people who['’]ve left/ }))
      expect(within(dialog).getByRole('button', { name: /Paolo \(left\)/ })).toBeInTheDocument()
    }
  })
})

describe('RecordPayment — Face to face (brief points 12–14)', () => {
  beforeEach(() => {
    localStorage.setItem(PAYMENT_LOOK_KEY, 'faces')
  })

  it('points 12–13: drawer shows standings and marks the other side; picking the other side swaps both after close', async () => {
    mockRpc.mockResolvedValueOnce(
      balances({ 'member-me': 62.35, 'member-luca': -44.15, 'member-marta': 0, 'member-sofia': -18.2 })
    )
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expectOnlyToSelected('faces', 'Elena'))

    await pickInDrawer(user, 'from', /^Luca\b/)
    const fromDialog = await openDrawer('from')
    expect(within(fromDialog).getByRole('button', { name: /Luca.*owes €44\.15/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(fromDialog).getByRole('button', { name: /You.*getting it/ })).toBeInTheDocument()
    expect(within(fromDialog).getByRole('button', { name: /Marta.*even/ })).toBeInTheDocument()

    // Picking You (who is on the other side) swaps the two once drawer closes
    await user.click(within(fromDialog).getByRole('button', { name: /^You\b/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expectPairSelected('faces', 'Elena', 'Luca')

    // In "Who got it?", You (on the other side) says "paying"
    const toDialog = await openDrawer('to')
    expect(within(toDialog).getByRole('button', { name: /You.*paying/ })).toBeInTheDocument()
    expect(within(toDialog).getByRole('button', { name: /Luca.*owes €44\.15/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('point 14: swap button swaps both filled sides or one side, keeps amount, and disables when both empty', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-luca': -44.15, 'member-me': 44.15 }))
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expectPairSelected('faces', 'Luca', 'Elena'))

    await user.type(getAmountInput(), '15.50')
    const swapBtn = screen.getByRole('button', { name: 'Swap who paid and who got it' })
    expect(swapBtn).toBeEnabled()
    await user.click(swapBtn)
    expectPairSelected('faces', 'Elena', 'Luca')
    expect(getAmountInput()).toHaveValue('15.50')

    // Swap with one side empty
    let resolveLate
    cleanup()
    mockRpc.mockReturnValueOnce(new Promise((resolve) => { resolveLate = resolve }))
    renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })
    const emptySwap = screen.getByRole('button', { name: 'Swap who paid and who got it' })
    expect(emptySwap).toBeDisabled()

    await pickInDrawer(user, 'from', /^Marta\b/)
    expect(emptySwap).toBeEnabled()
    await user.click(emptySwap)
    expectOnlyToSelected('faces', 'Marta')
    resolveLate(balances({}))
  })
})

describe('RecordPayment — Slip (brief points 15–16)', () => {
  beforeEach(() => {
    localStorage.setItem(PAYMENT_LOOK_KEY, 'slip')
  })

  it('points 15–16: shows group name, today date, sentence, and receipt sum for debtor, creditor, and empty amount', async () => {
    mockRpc.mockResolvedValueOnce(balances({ 'member-luca': -44.15, 'member-me': 44.15 }))
    const user = userEvent.setup({ delay: null })
    const view = renderPage()
    await waitFor(() => expectPairSelected('slip', 'Luca', 'Elena'))

    const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const bodyText = accessibleText(document.body)
    expect(bodyText).toContain('Amalfi Trip')
    expect(bodyText).toContain('Luca paid you')
    expect(bodyText).toContain(today)
    expect(bodyText).toContain('Luca owes €44.15')
    expect(bodyText).toContain('–')

    await user.type(getAmountInput(), '20')
    expect(accessibleText(document.body)).toContain('This payment')
    expect(accessibleText(document.body)).toContain('-€20.00')
    expect(accessibleText(document.body)).toContain('Luca will owe €24.15')
    view.unmount()

    // Payer who is owed uses plus sign
    mockRpc.mockResolvedValueOnce(balances({ 'member-me': 10, 'member-luca': -10 }))
    renderPage()
    await waitFor(() => expectPairSelected('slip', 'Luca', 'Elena'))
    await user.click(screen.getByRole('button', { name: 'Swap who paid and who got it' }))
    await user.type(getAmountInput(), '5')
    const creditorText = accessibleText(document.body)
    expect(creditorText).toContain('You are owed €10.00')
    expect(creditorText).toContain('+€5.00')
    expect(creditorText).toContain('You will be owed €15.00')
  })

  it('point 15: shows "Who paid who" when both sides are empty', async () => {
    mockRpc.mockReturnValueOnce(new Promise(() => {}))
    renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })
    expect(accessibleText(document.body)).toMatch(/Who\s+paid\s+who/i)
  })
})

describe('RecordPayment — Circle (brief points 17–21)', () => {
  beforeEach(() => {
    localStorage.setItem(PAYMENT_LOOK_KEY, 'circle')
  })

  it('points 17–19: puts you first with compact balances and handles tap cycles and headings', async () => {
    mockRpc.mockResolvedValueOnce(
      balances({ 'member-me': 62.35, 'member-luca': -44.15, 'member-marta': 0, 'member-sofia': -18.2 })
    )
    const user = userEvent.setup({ delay: null })
    renderPage()
    await waitFor(() => expectOnlyToSelected('circle', 'Elena'))

    const group = screen.getByRole('group', { name: 'Who paid, then who got it' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons[0]).toHaveAccessibleName(/^You\b.*\+€62\.35/)
    expect(within(group).getByRole('button', { name: /^Luca\b.*-€44\.15/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /^Marta\b.*even/ })).toBeInTheDocument()

    // Tap You (the only one picked) -> clears to "Who paid?"
    await user.click(getCirclePersonButton('You'))
    expect(screen.getByRole('heading', { name: 'Who paid?' })).toBeInTheDocument()

    // First tap picks payer -> "Luca paid…"
    await user.click(getCirclePersonButton('Luca'))
    expect(screen.getByRole('heading', { name: 'Luca paid…' })).toBeInTheDocument()

    // Second tap picks recipient -> "Luca paid Marta"
    await user.click(getCirclePersonButton('Marta'))
    expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()

    // Third tap with both picked restarts with that person paying
    await user.click(getCirclePersonButton('Sofia'))
    expect(screen.getByRole('heading', { name: 'Sofia paid…' })).toBeInTheDocument()
  })

  it('point 20: drag picks both, drop outside changes nothing, second finger cancels first, cannot drag while saving', async () => {
    mockRpc.mockResolvedValueOnce(balances({}))
    const originalElementFromPoint = document.elementFromPoint
    let resolveInsert
    paymentsInsertHandler = (row) => {
      insertedRows.push(row)
      return new Promise((resolve) => { resolveInsert = resolve })
    }
    try {
      const user = userEvent.setup({ delay: null })
      renderPage()
      await waitFor(() => expectOnlyFromSelected('circle', 'Elena'))

      const lucaBtn = getCirclePersonButton('Luca')
      const martaBtn = getCirclePersonButton('Marta')
      const sofiaBtn = getCirclePersonButton('Sofia')
      const outside = document.body

      const makeRect = (cx, cy) => ({
        left: cx - 30, right: cx + 30, top: cy - 30, bottom: cy + 30,
        width: 60, height: 60, x: cx - 30, y: cy - 30, toJSON: () => {},
      })
      lucaBtn.getBoundingClientRect = () => makeRect(100, 100)
      martaBtn.getBoundingClientRect = () => makeRect(200, 200)
      sofiaBtn.getBoundingClientRect = () => makeRect(50, 50)

      document.elementFromPoint = (x, y) => {
        if (Math.abs(x - 100) <= 30 && Math.abs(y - 100) <= 30) return lucaBtn
        if (Math.abs(x - 200) <= 30 && Math.abs(y - 200) <= 30) return martaBtn
        if (Math.abs(x - 50) <= 30 && Math.abs(y - 50) <= 30) return sofiaBtn
        return outside
      }

      // Valid drag Luca -> Marta
      dispatchPointer(lucaBtn, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 100 })
      dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 200, clientY: 200 })
      dispatchPointer(window, 'pointerup', { pointerId: 1, clientX: 200, clientY: 200 })
      expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()

      // Drop outside changes nothing
      dispatchPointer(getCirclePersonButton('Sofia'), 'pointerdown', { pointerId: 1, clientX: 50, clientY: 50 })
      dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 900, clientY: 900 })
      dispatchPointer(window, 'pointerup', { pointerId: 1, clientX: 900, clientY: 900 })
      expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()

      // Second finger cancels first drag
      dispatchPointer(getCirclePersonButton('Sofia'), 'pointerdown', { pointerId: 1, clientX: 50, clientY: 50 })
      dispatchPointer(window, 'pointerdown', { pointerId: 2, clientX: 300, clientY: 300 })
      dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 200, clientY: 200 })
      dispatchPointer(window, 'pointerup', { pointerId: 1, clientX: 200, clientY: 200 })
      expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()

      // While saving, dragging does nothing
      await user.type(getAmountInput(), '10')
      await user.click(getSubmitButton())
      await waitFor(() => expect(getSubmitButton()).toHaveTextContent('Recording…'))
      dispatchPointer(getCirclePersonButton('Sofia'), 'pointerdown', { pointerId: 3, clientX: 50, clientY: 50 })
      dispatchPointer(window, 'pointermove', { pointerId: 3, clientX: 200, clientY: 200 })
      dispatchPointer(window, 'pointerup', { pointerId: 3, clientX: 200, clientY: 200 })
      expect(screen.getByRole('heading', { name: 'Luca paid Marta' })).toBeInTheDocument()

      await act(async () => {
        resolveInsert({ error: null })
      })
    } finally {
      document.elementFromPoint = originalElementFromPoint
    }
  })

  it('point 21: falls back to face to face with more than 12 people, including when showing departed members', async () => {
    mockFetchAllGroupMembers.mockResolvedValueOnce(makeManyMembers(13))
    const view = renderPage()
    await screen.findByRole('link', { name: 'Amalfi Trip' })
    expect(screen.queryByRole('group', { name: 'Who paid, then who got it' })).toBeNull()
    expect(screen.getByRole('button', { name: /(Choose who paid|paid\. Change)$/ })).toBeInTheDocument()
    view.unmount()

    // 12 active + 1 departed: starts as circle, switches to face to face when ticked
    mockFetchAllGroupMembers.mockResolvedValueOnce(makeManyMembers(12, 1))
    const user = userEvent.setup({ delay: null })
    renderPage()
    expect(await screen.findByRole('group', { name: 'Who paid, then who got it' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Show people who['’]ve left/ }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Who paid, then who got it' })).toBeNull())
    expect(screen.getByRole('button', { name: /(Choose who paid|paid\. Change)$/ })).toBeInTheDocument()
  })
})
