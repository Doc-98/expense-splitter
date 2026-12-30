import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupPeopleSection from './GroupPeopleSection'
import { groupRosterCache } from '../lib/groupRosterCache'

// The guests in Group settings > People, through the section they're in.
const m = vi.hoisted(() => ({
  fetchRoster: vi.fn(),
  setMemberAvatar: vi.fn(),
  addGuest: vi.fn(),
  setGuestActive: vi.fn(),
  renameGuest: vi.fn(),
  requestClaimLink: vi.fn(),
  deleteGuestPermanently: vi.fn(),
  search: { value: '' },
}))

vi.mock('../lib/prefetchGroupSettings', () => ({ fetchGroupRosterData: m.fetchRoster }))
vi.mock('../lib/members', () => ({
  setMemberAvatar: m.setMemberAvatar,
  addGuest: m.addGuest,
  setGuestActive: m.setGuestActive,
  renameGuest: m.renameGuest,
  requestClaimLink: m.requestClaimLink,
  deleteGuestPermanently: m.deleteGuestPermanently,
}))
vi.mock('../lib/categories', () => ({ fetchCategories: vi.fn() }))
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: vi.fn() } }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useSearchParams: () => [new URLSearchParams(m.search.value)],
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

const roster = ({ adminId = 'member-other' } = {}) => ({
  name: 'Food split',
  adminId,
  inviteCode: 'abc',
  members: [
    { id: 'member-me', userId: 'user-me', name: 'Marco', isGuest: false, active: true, avatarIcon: 'cat' },
    { id: 'member-other', userId: 'user-x', name: 'Bruno', isGuest: false, active: true, avatarIcon: null },
    { id: 'g1', userId: null, name: 'Anna', isGuest: true, active: true, avatarIcon: null, groupAvatarIcon: null },
    { id: 'g2', userId: null, name: 'Andrea', isGuest: true, active: true, avatarIcon: null, groupAvatarIcon: null },
    { id: 'g3', userId: null, name: 'Piero', isGuest: true, active: false, avatarIcon: null, groupAvatarIcon: null },
  ],
})

beforeEach(() => {
  groupRosterCache.clear()
  m.search.value = ''
  m.fetchRoster.mockReset().mockResolvedValue(roster())
  for (const action of ['setMemberAvatar', 'addGuest', 'setGuestActive', 'renameGuest', 'deleteGuestPermanently'])
    m[action].mockReset().mockResolvedValue(undefined)
  m.requestClaimLink.mockReset().mockResolvedValue('token-1')
})
afterEach(() => {
  delete navigator.share
  delete navigator.clipboard
})

const setup = () => userEvent.setup({ delay: null })
const line = (name) => screen.findByRole('button', { name })
const of = (name) => within(screen.getByRole('button', { name }).closest('li'))
async function open(user, name) {
  await user.click(await line(name))
  return of(name)
}

describe('a guest', () => {
  it('unfolds with a tap, one at a time', async () => {
    const user = setup()
    render(<GroupPeopleSection />)
    await open(user, 'Anna')
    expect(await line('Anna')).toHaveAttribute('aria-expanded', 'true')
    await open(user, 'Andrea')
    expect(await line('Anna')).toHaveAttribute('aria-expanded', 'false')
  })

  it('gets another name', async () => {
    const user = setup()
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    expect(anna.getByRole('button', { name: "Save Anna's name" })).toBeDisabled()
    await user.clear(anna.getByLabelText('Name'))
    await user.type(anna.getByLabelText('Name'), ' Annina {Enter}')
    expect(m.renameGuest).toHaveBeenCalledWith('g1', 'Annina')
    await waitFor(() => expect(m.fetchRoster).toHaveBeenCalledTimes(2))
  })

  it('gets an avatar nobody else has', async () => {
    const user = setup()
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    await user.click(anna.getByRole('button', { name: 'Change avatar' }))
    expect(anna.queryByRole('button', { name: 'Cat' })).not.toBeInTheDocument() // Marco's
    await user.click(anna.getByRole('button', { name: 'Duck' }))
    expect(m.setMemberAvatar).toHaveBeenCalledWith('g1', 'duck', { asAdmin: false })
    expect(groupRosterCache.get('group-1').members.find((g) => g.id === 'g1').avatarIcon).toBe('duck')
  })

  it('is open on their avatars from a link that names them', async () => {
    m.search.value = 'section=guests&avatar=g2'
    render(<GroupPeopleSection />)
    expect(await line('Andrea')).toHaveAttribute('aria-expanded', 'true')
    expect(of('Andrea').getByRole('button', { name: 'Change avatar' })).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(of('Andrea').getByRole('button', { name: 'Send their claim link' })).toBeEnabled())
  })

  it('is archived with Remove, and comes back with Restore', async () => {
    const user = setup()
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    await user.click(anna.getByRole('button', { name: 'Remove' }))
    expect(m.setGuestActive).toHaveBeenCalledWith('g1', false)
    await user.click(screen.getByRole('button', { name: 'Restore Piero' }))
    expect(m.setGuestActive).toHaveBeenCalledWith('g3', true)
  })

  it('says so when a change fails', async () => {
    const user = setup()
    m.setGuestActive.mockRejectedValue(new Error('no connection'))
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    await user.click(anna.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('no connection')).toBeInTheDocument()
  })
})

describe('their claim link', () => {
  const send = (guest) => guest.getByRole('button', { name: 'Send their claim link' })

  it('is asked for once when they unfold, and can be sent when it is there', async () => {
    const user = setup()
    let arrives
    m.requestClaimLink.mockReturnValue(new Promise((resolve) => (arrives = resolve)))
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    expect(send(anna)).toBeDisabled()
    arrives('token-1')
    await waitFor(() => expect(send(anna)).toBeEnabled())
    await user.click(send(anna))
    expect(share).toHaveBeenCalledWith({
      title: 'Claim your history in Food split',
      text: `${window.location.origin}/claim/token-1`,
    })
    await user.click(await line('Anna'))
    await user.click(await line('Anna'))
    expect(m.requestClaimLink).toHaveBeenCalledOnce()
  })

  it('is copied where there is no share menu, saying whose it is', async () => {
    const user = setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    await waitFor(() => expect(send(anna)).toBeEnabled())
    await user.click(send(anna))
    expect(await screen.findByText('Claim link for Anna copied. Send it to them directly.')).toBeInTheDocument()
  })

  it('is written out when it can be neither shared nor copied', async () => {
    const user = setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    })
    render(<GroupPeopleSection />)
    const anna = await open(user, 'Anna')
    await waitFor(() => expect(send(anna)).toBeEnabled())
    await user.click(send(anna))
    expect(await screen.findByText(/The link is: .*\/claim\/token-1/)).toBeInTheDocument()
  })

  it('says so when it could not be prepared', async () => {
    const user = setup()
    m.requestClaimLink.mockRejectedValue(new Error('nope'))
    render(<GroupPeopleSection />)
    await open(user, 'Anna')
    expect(await screen.findByText(/Couldn't prepare a claim link/)).toBeInTheDocument()
  })
})

describe('adding a guest', () => {
  it('adds the name without its spaces and empties the field', async () => {
    const user = setup()
    render(<GroupPeopleSection />)
    const field = await screen.findByLabelText('Name of the new guest')
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    await user.type(field, '  Zoe ')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(m.addGuest).toHaveBeenCalledWith('group-1', 'Zoe')
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('keeps the name when it fails', async () => {
    const user = setup()
    m.addGuest.mockRejectedValue(new Error('no connection'))
    render(<GroupPeopleSection />)
    const field = await screen.findByLabelText('Name of the new guest')
    await user.type(field, 'Zoe{Enter}')
    expect(await screen.findByText('no connection')).toBeInTheDocument()
    expect(field).toHaveValue('Zoe')
  })
})

describe('deleting an archived guest for good', () => {
  it('is only for the admin', async () => {
    render(<GroupPeopleSection />)
    await screen.findByText('Piero')
    expect(screen.queryByRole('button', { name: 'Delete Piero permanently' })).not.toBeInTheDocument()
  })

  it('needs their name typed, and says why when the database refuses', async () => {
    const user = setup()
    m.fetchRoster.mockResolvedValue(roster({ adminId: 'member-me' }))
    m.deleteGuestPermanently.mockRejectedValueOnce(new Error('Still on a bill'))
    render(<GroupPeopleSection />)
    await user.click(await screen.findByRole('button', { name: 'Delete Piero permanently' }))
    const sheet = within(screen.getByRole('dialog'))
    const confirm = sheet.getByRole('button', { name: 'Delete permanently' })
    expect(confirm).toBeDisabled()
    await user.type(sheet.getByRole('textbox'), 'Piero')
    await user.click(confirm)
    expect(await sheet.findByText('Still on a bill')).toBeInTheDocument()
    await user.click(confirm)
    expect(m.deleteGuestPermanently).toHaveBeenLastCalledWith('g3')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
