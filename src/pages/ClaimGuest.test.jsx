import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import ClaimGuest from './ClaimGuest'

const db = vi.hoisted(() => ({ rpc: vi.fn(), answers: {} }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: db.rpc } }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ displayName: 'Alex' }) }))
vi.mock('../lib/pageGrowth', () => ({ canGrow: () => true, enterGroup: (id, go) => go() }))

function Group() {
  const { state } = useLocation()
  return <p>Group page {state.notice}</p>
}
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
async function open() {
  render(
    <MemoryRouter initialEntries={['/claim/tok']}>
      <Routes>
        <Route path="/claim/:token" element={<ClaimGuest />} />
        <Route path="/groups/:id" element={<Group />} />
        <Route path="/" element={<p>Home page</p>} />
      </Routes>
    </MemoryRouter>
  )
  await settle()
}
const press = async (name) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const claims = () => db.rpc.mock.calls.filter(([fn]) => fn === 'claim_guest_profile')

beforeEach(() => {
  vi.useFakeTimers()
  db.answers = {
    get_claim_preview: { data: [{ guest_name: 'Franco', group_name: 'Household' }], error: null },
    get_claim_people: { data: [{ name: 'Marta', avatar_icon: null }, { name: 'Luca', avatar_icon: null }], error: null },
    claim_guest_profile: { data: { id: 'g1' }, error: null },
  }
  db.rpc.mockReset().mockImplementation(async (fn) => db.answers[fn])
})
afterEach(() => vi.useRealTimers())

describe('opening a claim link', () => {
  it('asks first, showing the place among the others', async () => {
    await open()
    expect(screen.getByRole('heading', { name: 'Are you Franco?' })).toBeInTheDocument()
    expect(screen.getByText('3 people')).toBeInTheDocument()
    expect(screen.getByText('Marta')).toBeInTheDocument()
    expect(screen.getByText('Also in it: Marta and Luca.')).toBeInTheDocument()
    await settle(10_000)
    expect(claims()).toHaveLength(0)
  })

  it('takes the place over, then opens the group and says so', async () => {
    await open()
    await press("Yes, I'm Franco")
    expect(claims()).toEqual([['claim_guest_profile', { token: 'tok' }]])
    expect(screen.getByRole('heading', { name: "It's yours" })).toBeInTheDocument()
    await settle(1800)
    expect(screen.getByText("Group page Franco's bills are yours")).toBeInTheDocument()
  })

  it('claims once, even when pressed twice at the same moment', async () => {
    await open()
    const yes = screen.getByRole('button', { name: "Yes, I'm Franco" })
    await act(async () => {
      yes.click()
      yes.click()
    })
    expect(claims()).toHaveLength(1)
    expect(screen.getByRole('heading', { name: "It's yours" })).toBeInTheDocument()
  })

  it('claims nothing when it is somebody else', async () => {
    await open()
    await press("No, that's not me")
    expect(screen.getByText('Home page')).toBeInTheDocument()
    expect(claims()).toHaveLength(0)
  })

  it.each([
    ['an error', async () => ({ data: null, error: { message: 'no function' } })],
    ['a failed request', async () => Promise.reject(new Error('network'))],
  ])('still asks when who is in the group comes back as %s', async (_, answer) => {
    db.rpc.mockImplementation(async (fn) => (fn === 'get_claim_people' ? answer() : db.answers[fn]))
    await open()
    expect(screen.getByRole('heading', { name: 'Are you Franco?' })).toBeInTheDocument()
    expect(screen.queryByText(/people/)).not.toBeInTheDocument()
  })

  it('says when the link has been used, or claiming is refused', async () => {
    db.answers.claim_guest_profile = { data: null, error: { message: 'You are already a member of this group.' } }
    await open()
    await press("Yes, I'm Franco")
    expect(screen.getByRole('alert')).toHaveTextContent('You are already a member of this group.')
  })

  it('says when the link is no good', async () => {
    db.answers.get_claim_preview = { data: [], error: null }
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('invalid or has already been used')
  })
})
