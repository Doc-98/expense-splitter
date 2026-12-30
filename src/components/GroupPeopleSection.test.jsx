import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupPeopleSection from './GroupPeopleSection'
import { groupRosterCache } from '../lib/groupRosterCache'


// A person's face, a button only when there's something to do for them.
const face = (name) => screen.queryByRole('button', { name: new RegExp(`^${name}`) })
const findFace = (name) => screen.findByRole('button', { name: new RegExp(`^${name}`) })
// What opens under a row of faces.
const opened = () => document.querySelector('.set-person-more [data-open]')

async function choose(user, name, action) {
  await user.click(await findFace(name))
  await user.click(within(opened()).getByRole('button', { name: action }))
}

// Answers the app's own confirm sheet (see useConfirm).
const answerSheet = (user, name) => user.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

// Same vi.hoisted() reasoning as GroupGeneralSection.test.jsx — vi.mock()
// factories are hoisted above ordinary variable declarations, so each
// mock function has to be created inside the hoisted block to be safely
// referenced both there and in the test bodies below.
const { mockFetchGroupRosterData, mockRpc, mockFetchCategories, mockSnapshotAndRemoveMember, mockSetMemberAvatar, search } =
  vi.hoisted(() => ({
    mockFetchGroupRosterData: vi.fn(),
    mockRpc: vi.fn(),
    mockFetchCategories: vi.fn(),
    mockSnapshotAndRemoveMember: vi.fn(),
    mockSetMemberAvatar: vi.fn(),
    search: { value: '' },
  }))

// Unlike GroupGeneralSection, this component never builds a Supabase query
// chain itself — every read/write goes through a lib function
// (fetchGroupRosterData, fetchCategories, snapshotAndRemoveMember) except
// the one direct supabase.rpc() call for admin transfer. So the mock
// boundary here is those lib functions, not supabaseClient's query
// builder — same idea README's "Running the tests" section already
// documents for the AI strategy modules, applied to a component.
vi.mock('../lib/prefetchGroupSettings', () => ({ fetchGroupRosterData: mockFetchGroupRosterData }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: mockSnapshotAndRemoveMember }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('../lib/members', () => ({
  setMemberAvatar: mockSetMemberAvatar,
  requestClaimLink: () => new Promise(() => {}),
}))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useSearchParams: () => [new URLSearchParams(search.value)],
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

// Reused across most tests, with only adminId varying — Marco ('user-me')
// is the signed-in account throughout; which member row adminId points at
// is what flips isAdmin. Guest Gary (userId: null) exercises the "guests
// excluded entirely" filter — GroupGuests.test.jsx has those — and Carol (active: false) exercises the Former
// members split.
function membersFixture() {
  return [
    { id: 'member-alice', userId: 'user-alice', name: 'Alice', isGuest: false, active: true },
    { id: 'member-me', userId: 'user-me', name: 'Marco', isGuest: false, active: true },
    { id: 'member-bob', userId: 'user-bob', name: 'Bob', isGuest: false, active: true },
    { id: 'member-carol', userId: 'user-carol', name: 'Carol', isGuest: false, active: false },
    { id: 'member-guest', userId: null, name: 'Guest Gary', isGuest: true, active: true },
  ]
}
function rosterAsAdmin() {
  return { name: 'Beach Trip', adminId: 'member-me', inviteCode: 'abc123', members: membersFixture() }
}
function rosterAsMember() {
  return { name: 'Beach Trip', adminId: 'member-alice', inviteCode: 'abc123', members: membersFixture() }
}

beforeEach(() => {
  search.value = ''
  mockFetchGroupRosterData.mockReset().mockResolvedValue(rosterAsMember())
  mockRpc.mockReset().mockResolvedValue({ error: null })
  mockFetchCategories.mockReset().mockResolvedValue([])
  mockSnapshotAndRemoveMember.mockReset().mockResolvedValue(undefined)
  mockSetMemberAvatar.mockReset().mockResolvedValue(undefined)
  // A previous test's load() would otherwise leave this group's roster
  // cached in the shared, module-level groupRosterCache — this component
  // seeds its initial state straight from that cache, so a later test
  // would start from stale state instead of that test's own fixture.
  groupRosterCache.clear()
})

describe('GroupPeopleSection', () => {
  it('counts the members apart from the guests', async () => {
    render(<GroupPeopleSection />)

    expect(await screen.findByText('Members (3)')).toBeInTheDocument() // Alice, Marco, Bob
    expect(screen.getByText('Guests, without an account (1)')).toBeInTheDocument()
    const members = document.querySelector('.set-people')
    expect(members).toHaveTextContent('Alice')
    expect(members).toHaveTextContent('Bob')
    expect(members).not.toHaveTextContent('Guest Gary')
  })

  it('says who is you and who is the admin', async () => {
    render(<GroupPeopleSection />) // Alice is the admin, Marco is "you"

    const personOf = (name) => screen.getByText(name).closest('.set-person')
    await screen.findByText('Alice')
    expect(personOf('Marco')).toHaveTextContent(/^MMarcoyou$/)
    expect(personOf('Alice')).toHaveTextContent(/admin$/)
    expect(personOf('Bob')).toHaveTextContent(/^BBob$/)
  })

  it('is there at once when the roster was fetched before', () => {
    groupRosterCache.set('group-1', rosterAsMember())
    mockFetchGroupRosterData.mockReturnValue(new Promise(() => {}))
    render(<GroupPeopleSection />)
    expect(screen.getByText('Alice')).toBeInTheDocument()
  })

  it('leaves only your own face to tap when you are not the admin, for its avatar', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupPeopleSection />)

    await user.click(await findFace('Marco'))
    expect(face('Alice')).not.toBeInTheDocument()
    expect(within(opened()).getByRole('button', { name: 'Bee' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make admin' })).not.toBeInTheDocument()
    expect(within(opened()).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
    expect(screen.getByText(/Only the group admin can remove other members/)).toBeInTheDocument()
  })

  it('gives the admin Make admin and Remove for the others, not for themselves', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    render(<GroupPeopleSection />)

    await user.click(await findFace('Alice'))
    expect(within(opened()).getByRole('button', { name: 'Make admin' })).toBeInTheDocument()
    expect(within(opened()).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    await user.click(face('Marco'))
    expect(face('Alice')).toHaveAttribute('aria-expanded', 'false')
    expect(within(opened()).queryByRole('button', { name: 'Make admin' })).not.toBeInTheDocument()
    expect(within(opened()).getByRole('button', { name: 'Bee' })).toBeInTheDocument()
    expect(screen.queryByText(/Only the group admin/)).not.toBeInTheDocument()
  })

  it('opens the avatars of whoever the link names', async () => {
    search.value = 'section=members&avatar=member-me'
    render(<GroupPeopleSection />)
    expect(await findFace('Marco')).toHaveAttribute('aria-expanded', 'true')
    expect(within(opened()).getByRole('button', { name: 'Bee' })).toBeInTheDocument()
  })

  it('lists a member who left under Former members, with nothing to do for them', async () => {
    render(<GroupPeopleSection />)
    expect(await screen.findByText('Former members')).toBeInTheDocument()
    expect(within(screen.getByText('Carol').closest('li')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('transfers admin on confirm, with the right ids, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Make admin')
    await answerSheet(user, 'Make admin')

    expect(mockRpc).toHaveBeenCalledWith('transfer_admin', {
      target_group_id: 'group-1',
      new_admin_id: 'member-bob',
    })
    await waitFor(() => expect(mockFetchGroupRosterData).toHaveBeenCalledTimes(2)) // initial load + reload
  })

  it('does not transfer admin when the sheet is cancelled', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Make admin')
    await answerSheet(user, 'Cancel')

    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('shows an error when the admin transfer fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    mockRpc.mockResolvedValue({ error: { message: 'transfer failed' } })
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Make admin')
    await answerSheet(user, 'Make admin')

    expect(await screen.findByText('transfer failed')).toBeInTheDocument()
  })

  it('removes a member on confirm — fetches categories, snapshots, then reloads', async () => {
    const user = userEvent.setup({ delay: null })
    const categories = [{ id: 'cat-1', name: 'Groceries' }]
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    mockFetchCategories.mockResolvedValue(categories)
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Remove')
    await answerSheet(user, 'Remove')

    expect(mockFetchCategories).toHaveBeenCalledWith('group-1')
    expect(mockSnapshotAndRemoveMember).toHaveBeenCalledWith({
      groupId: 'group-1',
      groupName: 'Beach Trip',
      member: rosterAsAdmin().members.find((m) => m.id === 'member-bob'),
      categories,
    })
    await waitFor(() => expect(mockFetchGroupRosterData).toHaveBeenCalledTimes(2))
  })

  it('does not remove a member when the sheet is cancelled', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Remove')
    await answerSheet(user, 'Cancel')

    expect(mockFetchCategories).not.toHaveBeenCalled()
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()
  })

  it('shows an error when removing a member fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockFetchGroupRosterData.mockResolvedValue(rosterAsAdmin())
    mockSnapshotAndRemoveMember.mockRejectedValue(new Error('could not remove member'))
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Remove')
    await answerSheet(user, 'Remove')

    expect(await screen.findByText('could not remove member')).toBeInTheDocument()
  })

  it('shows an error when the initial load fails', async () => {
    mockFetchGroupRosterData.mockRejectedValue(new Error('could not load members'))
    render(<GroupPeopleSection />)

    expect(await screen.findByText('could not load members')).toBeInTheDocument()
  })

  it("lets the admin change anyone's avatar, leaving out the ones already taken", async () => {
    const user = userEvent.setup({ delay: null })
    const roster = rosterAsAdmin()
    roster.members[0] = { ...roster.members[0], avatarIcon: 'cat', groupAvatarIcon: null, defaultAvatarIcon: 'cat' }
    mockFetchGroupRosterData.mockResolvedValue(roster)
    render(<GroupPeopleSection />)

    await choose(user, 'Bob', 'Change avatar')
    expect(within(opened()).queryByRole('button', { name: 'Cat' })).not.toBeInTheDocument() // Alice's
    await user.click(within(opened()).getByRole('button', { name: 'Duck' }))
    expect(mockSetMemberAvatar).toHaveBeenCalledWith('member-bob', 'duck', { asAdmin: true })
  })

  it('saves your own avatar, then folds away', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupPeopleSection />)
    await user.click(await findFace('Marco'))
    await user.click(within(opened()).getByRole('button', { name: 'Bee' }))
    expect(mockSetMemberAvatar).toHaveBeenCalledWith('member-me', 'bee', { asAdmin: false })
    await waitFor(() => expect(face('Marco')).toHaveAttribute('aria-expanded', 'false'))
  })

  it('puts the avatar back and says so when saving it fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockSetMemberAvatar.mockRejectedValue(new Error('offline'))
    render(<GroupPeopleSection />)
    await user.click(await findFace('Marco'))
    await user.click(within(opened()).getByRole('button', { name: 'Bee' }))
    expect(await screen.findByText("Couldn't change Marco's avatar: offline")).toBeInTheDocument()
    expect(groupRosterCache.get('group-1').members.find((m) => m.id === 'member-me').avatarIcon ?? null).toBeNull()
  })
})

describe('GroupPeopleSection, offline', () => {
  beforeEach(() => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false))
  afterEach(() => vi.restoreAllMocks())

  it('unfolds somebody and a guest to be seen, with nothing to change', async () => {
    groupRosterCache.set('group-1', rosterAsAdmin())
    const user = userEvent.setup()
    render(<GroupPeopleSection />)
    expect(screen.getByRole('button', { name: 'QR code' })).toBeEnabled()
    await user.click(await findFace('Alice'))
    for (const name of [/avatar/, 'Make admin', 'Remove'])
      expect(within(opened()).getByRole('button', { name })).toBeDisabled()
    const guest = screen.getByRole('button', { name: /^Guest Gary/ })
    await user.click(guest)
    expect(guest).toHaveAttribute('aria-expanded', 'true')
    expect(within(guest.closest('li')).getByRole('button', { name: 'Remove' })).toBeDisabled()
  })
})
