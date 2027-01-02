import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { usePicking } from '../lib/usePicking'
import { createFakePicking } from '../testing/fakePicking'
import BillPicking from './BillPicking'

const api = vi.hoisted(() => ({ fake: null, addGuest: null }))
vi.mock('../supabaseClient', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return { supabase: { rpc: (name, args) => api.fake.rpc(name, args), channel: () => channel, removeChannel: () => {} } }
})
vi.mock('../lib/members', () => ({ addGuest: (...args) => api.addGuest(...args) }))
vi.mock('qrcode', () => ({ toDataURL: async (url) => `data:image/png;base64,${btoa(url)}` }))

const MEMBERS = [
  { id: 'm-alice', userId: 'u1', name: 'Alice', active: true },
  { id: 'm-bob', userId: 'u2', name: 'Bob', active: true },
  { id: 'm-gina', name: 'Gina', active: true },
  { id: 'm-old', name: 'Old', active: false },
]
const shared = (...ids) => ids.map((member_id) => ({ member_id, shares: 1 }))
const ITEMS = [
  { id: 'bread', name: 'Bread', total_price: 3, quantity: 1, item_shares: shared('m-alice', 'm-bob') },
  { id: 'milk', name: 'Milk', total_price: 3, quantity: 1, item_shares: shared('m-alice', 'm-bob') },
  { id: 'off', name: 'Discount', total_price: -1, quantity: 1, item_shares: shared('m-alice', 'm-bob') },
]
const changed = vi.fn()
function Page({ canStart = true }) {
  const live = usePicking('b1', true)
  return (
    <BillPicking
      live={live}
      canStart={canStart}
      groupId="g1"
      billId="b1"
      billTitle="Market"
      members={MEMBERS}
      items={ITEMS}
      myId="m-alice"
      nameOf={(id) => (id === 'm-alice' ? 'You' : MEMBERS.find((m) => m.id === id).name)}
      disabled={false}
      onChanged={changed}
      onGuest={async () => {}}
    />
  )
}
function open(props) {
  render(<Page {...props} />, {
    wrapper: ({ children }) => (
      <CurrencyProvider>
        <MemoryRouter>{children}</MemoryRouter>
      </CurrencyProvider>
    ),
  })
  return userEvent.setup()
}
const checking = () => {
  api.fake.pickFor('m-bob', 'beer', 4)
  api.fake.finishFor('m-alice', 'm-bob', 'm-gina')
}

beforeEach(() => {
  api.fake = createFakePicking()
  api.addGuest = vi.fn(async (_, name) => ({ id: 'm-new', display_name: name }))
  changed.mockReset()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})

describe('letting everyone pick theirs', () => {
  it('starts with who shares the bill, and what was for everyone last time', async () => {
    api.fake.started = api.fake.now
    api.fake.now = null
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Let everyone pick theirs' }))
    const setup = within(screen.getByRole('dialog', { name: 'Let everyone pick theirs' }))
    expect(setup.getByRole('button', { name: /^You/ })).toHaveAttribute('aria-pressed', 'true')
    expect(setup.getByRole('button', { name: /^Gina/ })).toHaveAttribute('aria-pressed', 'false')
    expect(setup.queryByText('Old')).not.toBeInTheDocument()
    await waitFor(() => expect(setup.getByRole('checkbox', { name: /Milk/ })).toBeChecked())
    expect(setup.getByRole('checkbox', { name: /Discount/ })).toBeChecked()
    expect(setup.getByText('Nobody has to pick these. Ticked like last time.')).toBeInTheDocument()
    expect(setup.getByText('2 things for everyone, 1 to pick')).toBeInTheDocument()
    await user.click(setup.getByRole('button', { name: /^Gina/ }))
    await user.click(setup.getByRole('button', { name: 'Show the QR code' }))
    const code = within(await screen.findByRole('dialog', { name: 'Scan to pick your items' }))
    expect(api.fake.asked('start_picking')).toEqual([
      { target_bill_id: 'b1', person_ids: ['m-alice', 'm-bob', 'm-gina'], everyone_item_ids: ['milk', 'off'] },
    ])
    expect(atob((await code.findByRole('img', { name: /^QR code/ })).src.split(',')[1])).toBe(`${window.location.origin}/pick/${api.fake.now.link}`)
    expect(code.getByRole('link', { name: 'Pick mine' })).toHaveAttribute('href', '/groups/g1/bills/b1/pick')
    expect(changed).toHaveBeenCalled()
  })

  it('needs two people and something to pick', async () => {
    api.fake.now = null
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Let everyone pick theirs' }))
    expect(screen.getByRole('button', { name: /^Bob/ })).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Milk/ })).toBeChecked())
    await user.click(screen.getByRole('checkbox', { name: /Bread/ }))
    expect(screen.getByText('Leave at least one to pick')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show the QR code' })).toBeDisabled()
  })

  it('adds a guest while the code is up, and turns the link off after asking', async () => {
    const user = open()
    await user.click(await screen.findByRole('button', { name: /0 of 3 have picked/ }))
    const code = within(screen.getByRole('dialog', { name: 'Scan to pick your items' }))
    await user.click(code.getByRole('button', { name: 'Add a guest' }))
    await user.type(code.getByRole('textbox', { name: 'Guest’s name' }), ' Franco {Enter}')
    await waitFor(() => expect(code.getByText('Franco')).toBeInTheDocument())
    expect(api.addGuest).toHaveBeenCalledWith('g1', 'Franco')
    await user.click(code.getByRole('button', { name: 'Turn the link off' }))
    expect(api.fake.asked('stop_picking')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Turn it off' }))
    await waitFor(() => expect(api.fake.now.live).toBe(false))
  })

  it('has nothing to start on a bill without items to pick', async () => {
    api.fake.now = null
    open({ canStart: false })
    await waitFor(() => expect(api.fake.calls).toHaveLength(1))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('leaves the bill as it was when picking can’t be loaded', async () => {
    api.fake.fail = 'Could not find the function'
    open()
    await waitFor(() => expect(api.fake.calls).toHaveLength(1))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('what nobody picked', () => {
  it('asks about each thing, with only what is left of a counted one', async () => {
    checking()
    const user = open()
    expect(await screen.findByRole('heading', { name: 'Nobody picked these 3' })).toBeInTheDocument()
    expect(screen.getByText('Beer, 2 of 6')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Somebody had Bread' }))
    const who = within(screen.getByRole('group', { name: 'Who had Bread' }))
    await user.click(who.getByRole('button', { name: 'Gina' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByRole('heading', { name: 'Nobody picked these 2' })).toBeInTheDocument()
    expect(api.fake.asked('settle_left')).toEqual([{ target_bill_id: 'b1', item_ids: ['bread'], person_ids: ['m-gina'] }])
  })

  it('settles all of it at once', async () => {
    checking()
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'All 3 were for everyone' }))
    expect(await screen.findByText('Everything is settled')).toBeInTheDocument()
    expect(api.fake.asked('settle_left')).toEqual([{ target_bill_id: 'b1', item_ids: ['bread', 'beer', 'cheese'], person_ids: null }])
    expect(screen.queryByRole('button', { name: 'Let everyone pick theirs' })).not.toBeInTheDocument()
  })

  it('says whose items were picked without signing in, until they say it’s right', async () => {
    api.fake.now.people = api.fake.now.people.map((p) => ({ ...p, unsigned: p.account }))
    const user = open()
    expect(await screen.findByText('Bob\'s items were picked without signing in.')).toBeInTheDocument()
    expect(screen.getByText('Your items were picked without signing in.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'That’s right' }))
    await waitFor(() => expect(api.fake.asked('set_picking_done')).toEqual([{ target_bill_id: 'b1', person_id: 'm-alice', is_done: true }]))
  })
})
