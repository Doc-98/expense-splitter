import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { StrictMode } from 'react'
import JoinGroup from './JoinGroup'

const db = vi.hoisted(() => ({ rpc: vi.fn(), mine: null, unread: null, snapshots: { data: [], error: null }, members: vi.fn(), canGrow: true }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    rpc: db.rpc,
    from: (table) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: db.mine, error: db.unread }),
        limit: async () => {
          if (table !== 'departure_snapshots') throw new Error(table)
          return db.snapshots
        },
      }
      return query
    },
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, displayName: 'Alex' }) }))
vi.mock('../lib/members', () => ({ fetchGroupMembers: db.members }))
vi.mock('../lib/pageGrowth', () => ({ canGrow: () => db.canGrow, enterGroup: (id, go) => go() }))

const person = (id, name, more) => ({ id, userId: id, name, active: true, avatarIcon: null, ...more })

function Group() {
  const { state } = useLocation()
  return <p>Group page {JSON.stringify(state)}</p>
}
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
async function open() {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/join/abc']}>
        <Routes>
          <Route path="/join/:code" element={<JoinGroup />} />
          <Route path="/groups/:id" element={<Group />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>
  )
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  db.mine = null
  db.unread = null
  db.canGrow = true
  db.snapshots = { data: [], error: null }
  db.rpc.mockReset().mockResolvedValue({ data: { id: 'g1', name: 'Household' }, error: null })
  db.members.mockReset().mockResolvedValue([person('me', 'Alex'), person('m', 'Marta'), person('l', 'Luca')])
})
afterEach(() => vi.useRealTimers())

describe('opening an invite link', () => {
  it('joins once, seats you, and opens the group by itself with a welcome', async () => {
    await open()
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('join_group_by_code', { invite: 'abc' })
    expect(screen.getByRole('heading', { name: "There's a place for you" })).toBeInTheDocument()
    expect(screen.getByText('Household')).toBeInTheDocument()
    expect(screen.getByText('2 people')).toBeInTheDocument()

    await settle(2000)
    expect(screen.getByRole('heading', { name: "You're in" })).toBeInTheDocument()
    expect(screen.getByText('3 people')).toBeInTheDocument()

    await settle(1200)
    expect(screen.getByText(/Group page/)).toHaveTextContent('{"welcome":{"names":["Marta","Luca"],"back":false}}')
  })

  it('counts one person as a person', async () => {
    db.members.mockResolvedValue([person('me', 'Alex'), person('m', 'Marta')])
    await open()
    expect(screen.getByText('1 person')).toBeInTheDocument()
    await settle(2000)
    expect(screen.getByText('2 people')).toBeInTheDocument()
  })

  it.each([
    ['a tap', () => fireEvent.click(document.body)],
    ['Enter', () => fireEvent.keyDown(document.body, { key: 'Enter' })],
    ['Space', () => fireEvent.keyDown(document.body, { key: ' ' })],
    ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
  ])('goes straight in with %s', async (_, press) => {
    await open()
    press()
    expect(screen.getByText(/Group page/)).toBeInTheDocument()
  })

  it.each([
    ['the launch animation', 'launch'],
    ['the sign-in page on its way out', 'door is-picture'],
  ])('waits for %s to be out of the way, and is not skipped under it', async (_, className) => {
    const cover = document.body.appendChild(Object.assign(document.createElement('div'), { className }))
    await open()
    await settle(5000)
    fireEvent.keyDown(document.body, { key: 'Enter' })
    fireEvent.click(document.body)
    expect(screen.getByText("There's a place for you")).toBeInTheDocument()
    cover.remove()
    await settle(3300)
    expect(screen.getByText(/Group page/)).toBeInTheDocument()
  })

  it('only opens the group for somebody already in it', async () => {
    db.mine = { id: 'g1', name: 'Household' }
    await open()
    expect(db.rpc).not.toHaveBeenCalled()
    expect(screen.getByText('Group page null')).toBeInTheDocument()
  })

  it('knows somebody who had left, and says less when it cannot tell', async () => {
    db.canGrow = false
    db.snapshots = { data: [{ id: 's' }], error: null }
    await open()
    expect(screen.getByText(/"back":true/)).toBeInTheDocument()
  })

  it('goes straight in, still welcomed, with less motion asked for', async () => {
    db.canGrow = false
    await open()
    expect(screen.getByText(/"names":\["Marta","Luca"\],"back":false/)).toBeInTheDocument()
  })

  it('opens the group when only the people could not be read', async () => {
    db.members.mockRejectedValue(new Error('network'))
    await open()
    expect(screen.getByText('Group page null')).toBeInTheDocument()
  })

  it('says when the link matches nothing, or joining failed', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'Invalid invite code' } })
    await open()
    expect(screen.getByText("This invite link doesn't work")).toBeInTheDocument()
  })

  it("joins nothing when it can't tell whether you're in it already", async () => {
    db.unread = { message: 'network' }
    await open()
    expect(db.rpc).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't join that group")
  })

  it('says to try again when joining failed', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't join that group")
  })
})
