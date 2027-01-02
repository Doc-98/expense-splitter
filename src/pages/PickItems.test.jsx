import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { createFakePicking } from '../testing/fakePicking'
import PickItems from './PickItems'

const api = vi.hoisted(() => ({ fake: null, changed: null, online: true }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: (name, args) => api.fake.rpc(name, args),
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { name: 'Trip' }, error: null }) }) }) }),
    channel: () => {
      const channel = {
        on: (_, __, tell) => {
          api.changed = tell
          return channel
        },
        subscribe: () => channel,
      }
      return channel
    },
    removeChannel: () => {},
  },
}))
vi.mock('../lib/members', () => ({ fetchAllGroupMembers: async () => [{ id: 'm-alice', userId: 'u-alice', name: 'Alice', active: true }] }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }))
vi.mock('../lib/onlineStatus', () => ({
  OFFLINE_READ_ONLY_MESSAGE: 'You’re offline',
  useOnlineStatus: () => ({ isOnline: api.online }),
}))

function open() {
  render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={['/groups/g1/bills/b1/pick']}>
        <Routes>
          <Route path="/groups/:groupId/bills/:billId/pick" element={<PickItems />} />
          <Route path="/groups/:groupId/bills/:billId" element={<p>The bill</p>} />
          <Route path="/groups/:groupId" element={<p>The group</p>} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>
  )
  return userEvent.setup()
}
const line = (name) => screen.findByRole('button', { name: new RegExp(`^${name}`) })
const basket = (name = 'Your basket') => within(screen.getByRole('region', { name }))

beforeEach(() => {
  api.fake = createFakePicking()
  api.online = true
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})

describe('picking in the group', () => {
  it('puts what you tap in your basket, and takes it out again', async () => {
    const user = open()
    await user.click(await line('Bread'))
    expect(await line('Bread')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(basket().getByText('1 thing, saved')).toBeInTheDocument())
    expect(api.fake.asked('set_pick')).toEqual([{ target_bill_id: 'b1', target_item_id: 'bread', person_id: 'm-alice', units: 1 }])
    await user.click(await line('Bread'))
    await waitFor(() => expect(basket().getByText('nothing yet')).toBeInTheDocument())
    expect(api.fake.asked('set_pick').at(-1).units).toBe(0)
  })

  it('says what a shared thing costs you out of its price, and who has it too', async () => {
    api.fake.pickFor('m-bob', 'bread')
    const user = open()
    await user.click(await line('Bread'))
    expect(await line('Bread')).toHaveTextContent(/with Bob.*of €3\.00/)
    await user.click(await line('Cheese'))
    expect(await line('Cheese')).not.toHaveTextContent('of €')
  })

  it('counts pieces, up to what is left', async () => {
    api.fake.pickFor('m-bob', 'beer', 4)
    const user = open()
    await user.click(await line('Beer'))
    expect(screen.getByText('1 of 6 left')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'One more Beer' }))
    expect(screen.getByText('all taken')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'One more Beer' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'The rest' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'One Beer less' }))
    await user.click(screen.getByRole('button', { name: 'The rest' }))
    await waitFor(() => expect(api.fake.now.items[1].picks).toEqual({ 'm-bob': 4, 'm-alice': 2 }))
  })

  it('opens the basket, with a way out for each thing', async () => {
    api.fake.pickFor('m-alice', 'bread')
    api.fake.pickFor('m-bob', 'bread')
    const user = open()
    await user.click(await screen.findByRole('button', { name: /^Your basket/ }))
    expect(basket().getByText('shared with Bob')).toBeInTheDocument()
    expect(basket().getByText('1 thing for everyone: Milk. €1.00 each.')).toBeInTheDocument()
    await user.click(basket().getByRole('button', { name: 'Take Bread out' }))
    await waitFor(() => expect(api.fake.now.items[0].picks).toEqual({ 'm-bob': 1 }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: /^Your basket/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('takes back what could not be saved, and says so', async () => {
    const user = open()
    await line('Bread')
    api.fake.fail = 'The database said no'
    await user.click(await line('Bread'))
    expect(await screen.findByRole('alert')).toHaveTextContent('The database said no')
    expect(await line('Bread')).toHaveAttribute('aria-pressed', 'false')
  })

  it('says it is saved, who is missing, and goes back to the group', async () => {
    const user = open()
    await user.click(await line('Bread'))
    await user.click(screen.getByRole('button', { name: 'That\'s all I had' }))
    const saved = within(await screen.findByRole('dialog', { name: 'Your part is saved' }))
    expect(saved.getByText('Market, 1 thing and what\'s for everyone')).toBeInTheDocument()
    expect(saved.getByText('Waiting for 2 more people')).toBeInTheDocument()
    await user.click(await saved.findByRole('button', { name: 'Back to Trip' }))
    expect(await screen.findByText('The group')).toBeInTheDocument()
  })

  it('opens on that when you were done already, and lets you change it', async () => {
    api.fake.finishFor('m-alice')
    const user = open()
    await user.click(within(await screen.findByRole('dialog', { name: 'Your part is saved' })).getByRole('button', { name: 'Change my picks' }))
    expect(await screen.findByRole('button', { name: 'None of it was mine' })).toBeEnabled()
    await waitFor(() => expect(api.fake.now.people[0].status).toBe('picking'))
  })

  it('picks for somebody else, then asks for yours', async () => {
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Pick for Gina' }))
    expect(screen.getByText('Tap what Gina had')).toBeInTheDocument()
    await user.click(await line('Cheese'))
    expect(api.fake.asked('set_pick')[0]).toMatchObject({ person_id: 'm-gina', target_item_id: 'cheese' })
    await user.click(screen.getByRole('button', { name: 'That\'s all Gina had' }))
    const saved = within(await screen.findByRole('dialog', { name: 'Gina\'s part is saved' }))
    await user.click(saved.getByRole('button', { name: 'Now pick yours' }))
    expect(await screen.findByText('Tap what you had')).toBeInTheDocument()
  })

  it('shows what others pick meanwhile', async () => {
    open()
    await line('Cheese')
    api.fake.pickFor('m-bob', 'cheese')
    api.changed()
    expect(await line('Cheese Bob')).toBeInTheDocument()
  })

  it('goes to the bill when there is nothing to pick any more', async () => {
    api.fake.now = { ...api.fake.now, phase: 'settled', live: false }
    open()
    expect(await screen.findByText('The bill')).toBeInTheDocument()
  })

  it('can only be looked at when it settles while you are here', async () => {
    api.fake.pickFor('m-bob', 'bread')
    api.fake.pickFor('m-bob', 'beer', 6)
    api.fake.pickFor('m-bob', 'cheese')
    api.fake.finishFor('m-bob', 'm-gina')
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'None of it was mine' }))
    const saved = within(await screen.findByRole('dialog', { name: 'Your part is saved' }))
    expect(saved.getByText('Nothing is left to check.')).toBeInTheDocument()
    expect(saved.queryByRole('button', { name: 'Change my picks' })).not.toBeInTheDocument()
  })

  it('says you are offline instead of pretending', async () => {
    api.online = false
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('You\'re offline')
  })
})
