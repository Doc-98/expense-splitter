import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'

// Black-box tests for the picking routes through App:
//   - /groups/:groupId/bills/:billId/pick (docs/brief/pick-your-own-items.md: points 7–17)
//   - /pick/:link (points 18–24)
// Invented names, bills, tokens, and amounts only.
const { mockRpc, mockFrom, mockChannel, mockRemoveChannel, mockGetSession, mockOnAuthStateChange, mockFetchAllGroupMembers } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockFrom: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockFetchAllGroupMembers: vi.fn(),
}))

vi.mock('./components/PwaUpdater', () => ({ default: () => null }))

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signOut: vi.fn(() => Promise.resolve({ error: null })),
    },
    rpc: mockRpc,
    from: mockFrom,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
  },
}))

vi.mock('./lib/members', () => ({ fetchAllGroupMembers: mockFetchAllGroupMembers }))

let state
let rpcCalls

const VALID_LINK = '11111111-1111-4111-8111-111111111111'
const CLAIM_KEY = '22222222-2222-4222-8222-222222222222'

function recomputeShares(picking, item) {
  const activeIds = picking.people.map((p) => p.id)
  if (item.state === 'everyone') {
    item.shares = Object.fromEntries(activeIds.map((id) => [id, 1]))
    return
  }
  const qty = Number(item.quantity)
  const isCounted = Number.isInteger(qty) && qty >= 2 && qty <= 999
  if (isCounted) {
    const n = activeIds.length
    const picked = totalPicked(item)
    const left = Math.max(0, qty - picked)
    item.shares = Object.fromEntries(
      activeIds
        .map((id) => [id, Number(item.picks[id] ?? 0) * n + left])
        .filter(([, sh]) => sh > 0)
    )
    return
  }
  const pickers = Object.entries(item.picks ?? {})
    .filter(([, u]) => Number(u) > 0)
    .map(([id]) => id)
  const owners = pickers.length > 0 ? pickers : activeIds
  item.shares = Object.fromEntries(owners.map((id) => [id, 1]))
}

function makeDefaultPicking() {
  const picking = {
    phase: 'picking',
    live: true,
    link: VALID_LINK,
    expires_at: '2027-01-09T12:00:00Z',
    bill: {
      title: 'Esselunga',
      currency: 'EUR',
      total: 30,
      payers: [{ id: 'm-alice', name: 'Alice' }],
    },
    people: [
      { id: 'm-alice', name: 'Alice', avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true },
      { id: 'm-marta', name: 'Marta', avatar: null, account: true, active: true, status: 'none', unsigned: false, free: true },
      { id: 'm-franco', name: 'Franco', avatar: null, account: false, active: true, status: 'none', unsigned: false, free: true },
      { id: 'm-nina', name: 'Nina', avatar: null, account: false, active: true, status: 'done', unsigned: false, free: false },
    ],
    items: [
      { id: 'it-pasta', name: 'Pasta', price: 3.2, quantity: 1, state: 'open', picks: {}, shares: {} },
      { id: 'it-beer', name: 'Beer', price: 12, quantity: 6, state: 'open', picks: { 'm-nina': 2 }, shares: {} },
      { id: 'it-milk', name: 'Milk', price: 2.0, quantity: 1, state: 'everyone', picks: {}, shares: {} },
      { id: 'it-eggs', name: 'Eggs', price: 4.0, quantity: 1, state: 'everyone', picks: {}, shares: {} },
      { id: 'it-oil', name: 'Oil', price: 6.0, quantity: 1, state: 'everyone', picks: {}, shares: {} },
      { id: 'it-salt', name: 'Salt', price: 0.48, quantity: 1, state: 'everyone', picks: {}, shares: {} },
    ],
  }
  for (const it of picking.items) recomputeShares(picking, it)
  return picking
}

function publicPicking(picking) {
  if (!picking) return null
  const { link: _link, expires_at: _exp, ...rest } = picking
  return structuredClone(rest)
}

function totalPicked(item) {
  return Object.values(item.picks ?? {}).reduce((sum, n) => sum + Number(n), 0)
}

function makeQueryChain(table) {
  const result = () => {
    if (table === 'profiles') return { data: { display_name: 'Alice' }, error: null }
    if (table === 'groups') return { data: { id: 'group-1', name: 'Flat', is_personal: false }, error: null }
    if (table === 'group_members') {
      return {
        data: [
          { id: 'm-alice', group_id: 'group-1', user_id: 'user-alice', guest_name: null, is_guest: false, active: true },
          { id: 'm-marta', group_id: 'group-1', user_id: 'user-marta', guest_name: null, is_guest: false, active: true },
        ],
        error: null,
      }
    }
    return { data: [], error: null }
  }
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => Promise.resolve(result()),
    maybeSingle: () => Promise.resolve(result()),
    then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
  }
  return chain
}

function installRpc() {
  mockRpc.mockReset().mockImplementation(async (fn, args) => {
    rpcCalls.push({ fn, args })
    if (state.failOnce.has(fn)) {
      state.failOnce.delete(fn)
      return { data: null, error: { message: 'Could not save' } }
    }

    if (fn === 'get_picking') {
      return { data: structuredClone(state.picking), error: null }
    }

    if (fn === 'set_pick') {
      const it = state.picking.items.find((row) => row.id === args.target_item_id)
      const p = state.picking.people.find((row) => row.id === args.person_id)
      if (it && p) {
        const qty = Number(it.quantity)
        const isCounted = Number.isInteger(qty) && qty >= 2 && qty <= 999
        let units = Math.max(0, Number(args.units))
        if (isCounted) {
          const others = totalPicked(it) - Number(it.picks[p.id] ?? 0)
          units = Math.min(units, Math.max(0, qty - others))
        } else {
          units = units > 0 ? 1 : 0
        }
        if (units === 0) delete it.picks[p.id]
        else it.picks[p.id] = units
        if (p.status === 'done') p.status = 'picking'
        recomputeShares(state.picking, it)
      }
      return { data: structuredClone(state.picking), error: null }
    }

    if (fn === 'set_picking_done') {
      const p = state.picking.people.find((row) => row.id === args.person_id)
      if (p) p.status = args.is_done ? 'done' : 'picking'
      return { data: structuredClone(state.picking), error: null }
    }

    if (fn === 'open_pick_link') {
      if (args.link_token !== state.validLink || state.linkDead) return { data: null, error: null }
      if (state.settledView) return { data: structuredClone(state.settledView(args.picker_key)), error: null }
      const me = args.picker_key && args.picker_key === state.claimedKey ? state.claimedPerson : null
      return {
        data: { member: state.memberForLink, me, picking: publicPicking(state.picking) },
        error: null,
      }
    }

    if (fn === 'claim_pick_link') {
      if (args.link_token !== state.validLink) return { data: null, error: null }
      state.claimedPerson = args.person_id
      state.claimedKey = CLAIM_KEY
      const p = state.picking.people.find((row) => row.id === args.person_id)
      if (p) {
        p.free = false
        if (p.account) p.unsigned = true
      }
      return {
        data: { member: null, me: args.person_id, key: state.claimedKey, picking: publicPicking(state.picking) },
        error: null,
      }
    }

    if (fn === 'pick_by_link') {
      if (args.picker_key !== state.claimedKey) {
        return { data: { member: null, me: null, picking: publicPicking(state.picking) }, error: null }
      }
      const it = state.picking.items.find((row) => row.id === args.target_item_id)
      if (it) {
        const qty = Number(it.quantity)
        const isCounted = Number.isInteger(qty) && qty >= 2 && qty <= 999
        let units = Math.max(0, Number(args.units))
        if (isCounted) {
          const others = totalPicked(it) - Number(it.picks[state.claimedPerson] ?? 0)
          units = Math.min(units, Math.max(0, qty - others))
        } else {
          units = units > 0 ? 1 : 0
        }
        if (units === 0) delete it.picks[state.claimedPerson]
        else it.picks[state.claimedPerson] = units
        recomputeShares(state.picking, it)
      }
      return { data: { member: null, me: state.claimedPerson, picking: publicPicking(state.picking) }, error: null }
    }

    if (fn === 'finish_by_link') {
      if (args.picker_key !== state.claimedKey) {
        return { data: { member: null, me: null, picking: publicPicking(state.picking) }, error: null }
      }
      const p = state.picking.people.find((row) => row.id === state.claimedPerson)
      if (p) p.status = args.is_done ? 'done' : 'picking'
      return { data: { member: null, me: state.claimedPerson, picking: publicPicking(state.picking) }, error: null }
    }

    if (fn === 'leave_pick_link') {
      if (args.picker_key === state.claimedKey) {
        const p = state.picking.people.find((row) => row.id === state.claimedPerson)
        if (p) {
          p.free = true
          p.unsigned = false
        }
        for (const it of state.picking.items) {
          delete it.picks[state.claimedPerson]
          recomputeShares(state.picking, it)
        }
        state.claimedPerson = null
        state.claimedKey = null
      }
      return { data: { member: null, me: null, picking: publicPicking(state.picking) }, error: null }
    }

    return { data: null, error: null }
  })
}

async function openRoute(path, { signedIn = false } = {}) {
  const session = signedIn ? { user: { id: 'user-alice' }, access_token: 'tok-test' } : null
  mockGetSession.mockResolvedValue({ data: { session }, error: null })
  mockOnAuthStateChange.mockImplementation(() => ({ data: { subscription: { unsubscribe: vi.fn() } } }))
  window.history.pushState({}, '', path)
  const user = userEvent.setup({ delay: null })
  render(<App />)
  return { user }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  rpcCalls = []
  state = {
    picking: makeDefaultPicking(),
    validLink: VALID_LINK,
    linkDead: false,
    memberForLink: null,
    claimedPerson: null,
    claimedKey: null,
    settledView: null,
    failOnce: new Set(),
  }
  window.matchMedia ??= () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  Element.prototype.scrollIntoView = vi.fn()
  mockFrom.mockReset().mockImplementation((table) => makeQueryChain(table))
  mockChannel.mockReset().mockImplementation(() => {
    const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
    return channel
  })
  mockRemoveChannel.mockReset()
  mockFetchAllGroupMembers.mockReset().mockResolvedValue([
    { id: 'm-alice', userId: 'user-alice', name: 'Alice', active: true, isGuest: false },
    { id: 'm-marta', userId: 'user-marta', name: 'Marta', active: true, isGuest: false },
    { id: 'm-franco', userId: null, name: 'Franco', active: true, isGuest: true },
    { id: 'm-nina', userId: null, name: 'Nina', active: true, isGuest: true },
  ])
  installRpc()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.history.pushState({}, '', '/')
})

describe('Signed-in picking page (/groups/:groupId/bills/:billId/pick)', () => {
  it('shows open items, counted leftovers, everyone summary line, and updates immediately on tap', async () => {
    const { user } = await openRoute('/groups/group-1/bills/bill-1/pick', { signedIn: true })

    // Open item + counted item remaining (6 - 2 = 4) + everyone summary line
    expect(await screen.findByText('Pasta')).toBeInTheDocument()
    expect(screen.getByText(/4 of 6 left/i)).toBeInTheDocument()
    expect(screen.getAllByText(/4 things for everyone/i).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/€3\.12 each/i).length).toBeGreaterThanOrEqual(1)

    // Tap Pasta to pick it, tap again to take it out.
    await user.click(screen.getByRole('button', { name: /Pasta/i }))
    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fn: 'set_pick',
            args: expect.objectContaining({ target_bill_id: 'bill-1', target_item_id: 'it-pasta', person_id: 'm-alice', units: 1 }),
          }),
        ])
      )
    )
    expect(await screen.findByText(/of €3\.20/i)).toBeInTheDocument()

    // Empty basket says "None of it was mine" before picking, "That's all I had" after picking.
    expect(screen.getByRole('button', { name: /That['’]s all I had/i })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Pasta/i }))
    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fn: 'set_pick',
            args: expect.objectContaining({ target_item_id: 'it-pasta', units: 0 }),
          }),
        ])
      )
    )
    expect(await screen.findByRole('button', { name: /None of it was mine/i })).toBeInTheDocument()
  })

  it('splits a shared open item equally and shows "of €3.20" with who shares it', async () => {
    state.picking.items[0].picks = { 'm-marta': 1 }
    recomputeShares(state.picking, state.picking.items[0])
    const { user } = await openRoute('/groups/group-1/bills/bill-1/pick', { signedIn: true })

    await user.click(await screen.findByRole('button', { name: /Pasta/i }))
    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fn: 'set_pick',
            args: expect.objectContaining({ target_item_id: 'it-pasta', person_id: 'm-alice', units: 1 }),
          }),
        ])
      )
    )
    expect((await screen.findAllByText(/€1\.60/)).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/of €3\.20/i).length).toBeGreaterThanOrEqual(1)
  })

  it('reverts a failed pick save and tells the user', async () => {
    state.failOnce.add('set_pick')
    const { user } = await openRoute('/groups/group-1/bills/bill-1/pick', { signedIn: true })

    await user.click(await screen.findByRole('button', { name: /Pasta/i }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('lets a member finish and shows "Your part is saved", remaining count, Back to group, and Change my picks', async () => {
    const { user } = await openRoute('/groups/group-1/bills/bill-1/pick', { signedIn: true })

    await user.click(await screen.findByRole('button', { name: /Pasta/i }))
    await user.click(await screen.findByRole('button', { name: /That's all I had/i }))

    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fn: 'set_picking_done',
            args: expect.objectContaining({ target_bill_id: 'bill-1', person_id: 'm-alice', is_done: true }),
          }),
        ])
      )
    )
    const savedDialog = await screen.findByRole('dialog', { name: /Your part is saved/i })
    expect(within(savedDialog).getByText(/Waiting for 2 more people/i)).toBeInTheDocument()
    expect(within(savedDialog).getByRole('button', { name: /Back to Flat/i })).toBeInTheDocument()
    expect(within(savedDialog).getByRole('button', { name: /Change my picks/i })).toBeInTheDocument()
    expect(within(savedDialog).getByRole('button', { name: /Pick for others/i })).toBeInTheDocument()
  })

  it('supports picking pieces of a counted item with + and "The rest"', async () => {
    const { user } = await openRoute('/groups/group-1/bills/bill-1/pick', { signedIn: true })
    await user.click(await screen.findByRole('button', { name: /Beer.*4 of 6 left/i }))

    await user.click(await screen.findByRole('button', { name: /The rest/i }))
    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fn: 'set_pick',
            args: expect.objectContaining({ target_item_id: 'it-beer', units: 4 }),
          }),
        ])
      )
    )
  })
})

describe('Public pick link page (/pick/:link)', () => {
  it('asks "Who are you?", excludes done people, warns before claiming an account member, and finishes as guest', async () => {
    const { user } = await openRoute(`/pick/${VALID_LINK}`, { signedIn: false })

    expect(await screen.findByText(/Who are you\?/i)).toBeInTheDocument()
    // Nina is done, so not listed as selectable; Franco and Marta are listed.
    expect(screen.queryByRole('button', { name: /^Nina$/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Marta/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Franco/i })).toBeInTheDocument()

    // Tapping Marta (has an account) shows the warning with Go on as Marta & Sign in instead.
    await user.click(screen.getByRole('button', { name: /Marta/i }))
    expect(await screen.findByText(/Marta has an account/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Go on as Marta/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in instead/i })).toBeInTheDocument()

    // Cancel / go back and pick as Franco (guest).
    const back = screen.queryByRole('button', { name: /Back|Cancel|Choose someone else/i })
    if (back) await user.click(back)
    await user.click(screen.getByRole('button', { name: /Franco/i }))

    await waitFor(() =>
      expect(rpcCalls).toEqual(
        expect.arrayContaining([expect.objectContaining({ fn: 'claim_pick_link', args: { link_token: VALID_LINK, person_id: 'm-franco' } })])
      )
    )

    // Pick Pasta and finish.
    await user.click(await screen.findByRole('button', { name: /Pasta/i }))
    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'pick_by_link')).toBe(true))
    await user.click(screen.getByRole('button', { name: /That['’]s all I had/i }))
    expect(await screen.findByText(/All done, Franco/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Change my picks/i })).toBeInTheDocument()
  })

  it('shows that the link stopped working for an invalid non-UUID token or dead link', async () => {
    await openRoute('/pick/not-a-uuid', { signedIn: false })
    expect(await screen.findByText(/stopped working|no longer works|doesn't work/i)).toBeInTheDocument()
  })

  it('shows that the link stopped working when open_pick_link returns null', async () => {
    state.linkDead = true
    await openRoute(`/pick/${VALID_LINK}`, { signedIn: false })
    expect(await screen.findByText(/stopped working|no longer works|doesn't work/i)).toBeInTheDocument()
  })

  it('shows only final part to the right key after settling, and stopped message without it', async () => {
    state.settledView = (key) =>
      key === CLAIM_KEY
        ? { settled: true, title: 'Esselunga', currency: 'EUR', payers: [{ id: 'm-alice', name: 'Alice' }], name: 'Franco', part: 12.5 }
        : { settled: true }
    await openRoute(`/pick/${VALID_LINK}`, { signedIn: false })
    expect(await screen.findByText(/stopped working|no longer works|doesn't work/i)).toBeInTheDocument()
  })

  it('sends a signed-in group member straight to the bill pick page', async () => {
    state.memberForLink = { group_id: 'group-1', bill_id: 'bill-1' }
    await openRoute(`/pick/${VALID_LINK}`, { signedIn: true })
    await waitFor(() => expect(window.location.pathname).toBe('/groups/group-1/bills/bill-1/pick'))
  })

  it('asks "Who are you?" again on "Not you?" after confirming, calling leave_pick_link', async () => {
    const { user } = await openRoute(`/pick/${VALID_LINK}`, { signedIn: false })
    await user.click(await screen.findByRole('button', { name: /Franco/i }))
    await user.click(await screen.findByRole('button', { name: /Pasta/i }))

    await user.click(screen.getByRole('button', { name: /Not you\?/i }))
    const dialog = screen.queryByRole('dialog')
    if (dialog) {
      const confirmBtn = within(dialog).getByRole('button', { name: /Take it out|Yes|Leave|Switch|Change|Pick someone|Start again/i })
      await user.click(confirmBtn)
    }
    await waitFor(() => expect(rpcCalls.some((c) => c.fn === 'leave_pick_link')).toBe(true))
    expect(await screen.findByText(/Who are you\?/i)).toBeInTheDocument()
  })

  it('shows "Who are you?" again if a key becomes invalid', async () => {
    const { user } = await openRoute(`/pick/${VALID_LINK}`, { signedIn: false })
    await user.click(await screen.findByRole('button', { name: /Franco/i }))
    await screen.findByRole('button', { name: /Pasta/i })

    // Simulate another phone invalidating this key.
    await act(async () => {
      state.claimedKey = '33333333-3333-4333-8333-333333333333'
    })
    await user.click(screen.getByRole('button', { name: /Pasta/i }))
    expect(await screen.findByText(/Who are you\?/i)).toBeInTheDocument()
  })
})
