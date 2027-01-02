import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CurrencyProvider } from '../context/CurrencyProvider'
import { peekPendingRedirect } from '../lib/pendingRedirect'
import { createFakePicking } from '../testing/fakePicking'
import PickByLink from './PickByLink'

const api = vi.hoisted(() => ({ fake: null, session: null }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: (name, args) => api.fake.rpc(name, args) } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ session: api.session, user: null }) }))
vi.mock('../lib/onlineStatus', () => ({ OFFLINE_READ_ONLY_MESSAGE: 'You’re offline', useOnlineStatus: () => ({ isOnline: true }) }))

const LINK = '00000000-0000-4000-8000-00000000000a'
const KEPT = `spesa-pick-${LINK}`
function open(link = LINK) {
  render(
    <CurrencyProvider>
      <MemoryRouter initialEntries={[`/pick/${link}`]}>
        <Routes>
          <Route path="/pick/:link" element={<PickByLink />} />
          <Route path="/login" element={<p>The sign-in page</p>} />
          <Route path="/groups/:groupId/bills/:billId/pick" element={<p>The group’s own page</p>} />
        </Routes>
      </MemoryRouter>
    </CurrencyProvider>
  )
  return userEvent.setup()
}
const card = (name) => screen.findByRole('button', { name: new RegExp(`^${name}`) })

beforeEach(() => {
  api.fake = createFakePicking()
  api.session = null
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})

describe('picking from a scanned code', () => {
  it('asks who you are, among those who can still pick', async () => {
    api.fake.now.people[1] = { ...api.fake.now.people[1], status: 'done', free: false }
    open()
    expect(await card('Gina')).toHaveTextContent('guest')
    expect(await card('Alice')).toHaveTextContent('has an account')
    expect(screen.queryByRole('button', { name: /^Bob/ })).not.toBeInTheDocument()
    expect(screen.getByText('Bob has already picked.')).toBeInTheDocument()
    expect(screen.getByText(/Ask Alice to add you as a guest/)).toBeInTheDocument()
  })

  it('goes from a guest’s name to the end, and says what they owe', async () => {
    const user = open()
    await user.click(await card('Gina'))
    await user.click(await card('Bread'))
    expect(api.fake.asked('pick_by_link')).toEqual([{ link_token: LINK, picker_key: 'key-1', target_item_id: 'bread', units: 1 }])
    await user.click(screen.getByRole('button', { name: 'That\'s all I had' }))
    expect(await screen.findByRole('heading', { name: 'All done, Gina' })).toBeInTheDocument()
    expect(screen.getByText('You owe Alice for Market')).toBeInTheDocument()
    expect(screen.getByText(/can still change a little while the others pick/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change my picks' }))
    expect(await card('Bread')).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem(KEPT)).toBe('key-1')
  })

  it('warns before picking as somebody with an account', async () => {
    const user = open()
    await user.click(await card('Bob'))
    expect(api.fake.asked('claim_pick_link')).toEqual([])
    const warning = within(screen.getByRole('dialog', { name: 'Bob has an account' }))
    expect(warning.getByText(/Bob gets a notification about it/)).toBeInTheDocument()
    await user.click(warning.getByRole('button', { name: 'Go on as Bob' }))
    expect(await screen.findByText('Bob', { selector: 'strong' })).toBeInTheDocument()
  })

  it('comes back to the bill after signing in instead', async () => {
    const user = open()
    await user.click(await card('Bob'))
    await user.click(screen.getByRole('button', { name: 'Sign in instead' }))
    expect(await screen.findByText('The sign-in page')).toBeInTheDocument()
    expect(peekPendingRedirect()).toBe(`/pick/${LINK}`)
  })

  it('knows this phone again', async () => {
    localStorage.setItem(KEPT, 'key-1')
    api.fake = createFakePicking({ me: 'm-gina' })
    open()
    expect(await screen.findByText('Gina', { selector: 'strong' })).toBeInTheDocument()
  })

  it('asks again when the name isn’t this phone’s any more', async () => {
    localStorage.setItem(KEPT, 'an-old-key')
    open()
    expect(await screen.findByText(/Somebody else is picking under that name now/)).toBeInTheDocument()
    expect(localStorage.getItem(KEPT)).toBeNull()
  })

  it('says so when somebody else was quicker', async () => {
    api.fake.taken = true
    const user = open()
    await user.click(await card('Gina'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody is already picking as Gina.')
    expect(await card('Gina')).toBeEnabled()
  })

  it('asks before taking out what was picked as somebody else', async () => {
    const user = open()
    await user.click(await card('Gina'))
    await user.click(await card('Bread'))
    await user.click(screen.getByRole('button', { name: 'Not you?' }))
    expect(api.fake.asked('leave_pick_link')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Take it out' }))
    expect(await screen.findByText('Who are you?')).toBeInTheDocument()
    expect(localStorage.getItem(KEPT)).toBeNull()
  })

  it('shows your part at the end, and nothing else of the bill', async () => {
    localStorage.setItem(KEPT, 'key-1')
    api.fake = createFakePicking({ me: 'm-gina' })
    api.fake.now.phase = 'settled'
    open()
    expect(await screen.findByRole('heading', { name: 'All done, Gina' })).toBeInTheDocument()
    expect(screen.getByText(/this is final/)).toBeInTheDocument()
    expect(screen.queryByText('Bread')).not.toBeInTheDocument()
  })

  it.each([['a link that was turned off', LINK], ['something that is no link', 'hello']])('says %s has stopped working', async (_, link) => {
    api.fake.dead = true
    open(link)
    expect(await screen.findByRole('heading', { name: 'This link has stopped working' })).toBeInTheDocument()
    expect(api.fake.calls).toHaveLength(link === LINK ? 1 : 0)
  })

  it('takes a signed-in member to the bill’s own page', async () => {
    api.session = { user: { id: 'u-alice' } }
    api.fake = createFakePicking({ member: { group_id: 'g1', bill_id: 'b1' } })
    open()
    expect(await screen.findByText('The group’s own page')).toBeInTheDocument()
  })

  it('waits to know who is signed in before asking', async () => {
    api.session = undefined
    open()
    await waitFor(() => expect(screen.getByText('Loading the bill…')).toBeInTheDocument())
    expect(api.fake.calls).toEqual([])
  })
})
