import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupDangerZoneSection from './GroupDangerZoneSection'

// Same vi.hoisted() reasoning as GroupGeneralSection.test.jsx/
// GroupPeopleSection.test.jsx — vi.mock() factories are hoisted above
// ordinary variable declarations.
const { mockFetchGroupRole, mockFetchCategories, mockSnapshotAndRemoveMember, mockRpc, mockNavigate } = vi.hoisted(
  () => ({
    mockFetchGroupRole: vi.fn(),
    mockFetchCategories: vi.fn(),
    mockSnapshotAndRemoveMember: vi.fn(),
    mockRpc: vi.fn(),
    mockNavigate: vi.fn(),
  })
)

// "am I the admin here" goes through lib/groupRole.js's own combined
// query (see that file's comment for why) rather than supabase.from()
// chains this component builds itself — same lib-function mocking
// boundary as GroupPeopleSection.test.jsx, extended to cover a second
// lib module (leaveGroup/categories already mocked there too) plus
// groupRole here. supabase itself only needs `rpc` — both destructive
// actions this component owns directly (delete_all_group_bills,
// delete_group) go through it, but never a query chain.
vi.mock('../lib/groupRole', () => ({ fetchGroupRole: mockFetchGroupRole }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: mockSnapshotAndRemoveMember }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-1' }),
  useNavigate: () => mockNavigate,
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

const roleAsAdmin = () => ({
  name: 'Beach Trip',
  isPersonal: false,
  adminId: 'member-me',
  myParticipantId: 'member-me',
  isAdmin: true,
})
const roleAsMember = () => ({
  name: 'Beach Trip',
  isPersonal: false,
  adminId: 'member-alice',
  myParticipantId: 'member-me',
  isAdmin: false,
})
const roleAsPersonal = () => ({
  name: 'Personal',
  isPersonal: true,
  adminId: 'member-me',
  myParticipantId: 'member-me',
  isAdmin: true,
})

beforeEach(() => {
  mockFetchGroupRole.mockReset().mockResolvedValue(roleAsAdmin())
  mockFetchCategories.mockReset().mockResolvedValue([])
  mockSnapshotAndRemoveMember.mockReset().mockResolvedValue(undefined)
  mockRpc.mockReset().mockResolvedValue({ error: null })
  mockNavigate.mockReset()
})

const button = (name) => screen.getByRole('button', { name })
async function open(user, name) {
  await user.click(await screen.findByRole('button', { name }))
}
// A finger down on the button, for as long as that.
async function hold(name, ms = 1200) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.pointerDown(button(name), { button: 0 })
  await act(async () => vi.advanceTimersByTime(ms))
  fireEvent.pointerUp(document.querySelector('.set-hold.is-held') ?? document.body)
  vi.useRealTimers()
}
// Enter on the button, as with a keyboard or a screen reader.
async function press(user, name) {
  button(name).focus()
  await user.keyboard('{Enter}')
  return within(screen.getByRole('dialog'))
}

describe('GroupDangerZoneSection', () => {
  it('shows a loading state until the role fetch resolves', () => {
    mockFetchGroupRole.mockReturnValue(new Promise(() => {})) // never resolves this test
    render(<GroupDangerZoneSection />)
    expect(screen.getByText('Loading group settings…')).toBeInTheDocument()
  })

  it('bounces back to the groups list, with a notice, when the group has been deleted', async () => {
    mockFetchGroupRole.mockRejectedValue({
      code: 'PGRST116',
      message: 'JSON object requested, multiple (or no) rows returned',
    })
    render(<GroupDangerZoneSection />)
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/', { state: { notice: 'This group is no longer available.' } })
    )
  })

  it('has all three for the admin, folded away', async () => {
    render(<GroupDangerZoneSection />)
    for (const name of ['Leave this group', 'Delete all bills', 'Delete this group'])
      expect(await screen.findByRole('button', { name })).toHaveAttribute('aria-expanded', 'false')
  })

  it('has only leaving for the others, and says why', async () => {
    mockFetchGroupRole.mockResolvedValue(roleAsMember())
    render(<GroupDangerZoneSection />)
    expect(await screen.findByRole('button', { name: 'Leave this group' })).toBeInTheDocument()
    expect(screen.getByText('Only the group admin can delete all bills, or the group itself.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete all bills' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete this group' })).not.toBeInTheDocument()
  })

  it('has only deleting the bills for a personal space', async () => {
    mockFetchGroupRole.mockResolvedValue(roleAsPersonal())
    render(<GroupDangerZoneSection />)
    expect(await screen.findByRole('button', { name: 'Delete all bills' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Leave this group' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete this group' })).not.toBeInTheDocument()
  })

  it('opens one at a time', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Leave this group')
    await open(user, 'Delete this group')
    expect(button('Leave this group')).toHaveAttribute('aria-expanded', 'false')
    expect(button('Delete this group')).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves once held: your stats are kept first, then home', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Leave this group')
    await hold('Hold to leave')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(mockFetchCategories).toHaveBeenCalledWith('group-1')
    expect(mockSnapshotAndRemoveMember).toHaveBeenCalledWith({
      groupId: 'group-1',
      groupName: 'Beach Trip',
      member: { id: 'member-me', userId: 'user-me' },
      categories: [],
    })
  })

  it.each([
    ['Leave this group', 'Hold to leave'],
    ['Delete all bills', 'Hold to delete all bills'],
    ['Delete this group', 'Hold to delete the group'],
  ])('%s: does nothing when let go too early, or for a plain tap, and says how', async (name, holdName) => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, name)
    await hold(holdName, 1100)
    expect(screen.getAllByText('Keep it pressed until it fills up.')).toHaveLength(1)
    await user.click(button(holdName))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('says why when leaving fails, and can be held again', async () => {
    const user = userEvent.setup({ delay: null })
    mockSnapshotAndRemoveMember.mockRejectedValue(new Error('could not leave'))
    render(<GroupDangerZoneSection />)
    await open(user, 'Leave this group')
    await hold('Hold to leave')
    expect(await screen.findByText('could not leave')).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(button('Hold to leave')).toBeEnabled()
  })

  it.each([false, true])('deletes all bills once held (payments too: %s), and says it did', async (paymentsToo) => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete all bills')
    if (paymentsToo) await user.click(screen.getByRole('checkbox'))
    await hold('Hold to delete all bills')
    expect(await screen.findByText('Every bill in this group is deleted.')).toBeInTheDocument()
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('delete_all_group_bills', {
      target_group_id: 'group-1',
      delete_payments: paymentsToo,
    })
    expect(screen.getByRole('checkbox', { hidden: true })).not.toBeChecked()
  })

  it('says why when deleting the bills fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockRpc.mockResolvedValue({ error: { message: 'could not delete bills' } })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete all bills')
    await hold('Hold to delete all bills')
    expect(await screen.findByText('could not delete bills')).toBeInTheDocument()
    expect(screen.queryByText('Every bill in this group is deleted.')).not.toBeInTheDocument()
  })

  it('deletes the group once held, then home', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete this group')
    await hold('Hold to delete the group')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('delete_group', { target_group_id: 'group-1' })
  })

  it('stays when deleting the group fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockRpc.mockResolvedValue({ error: { message: 'could not delete group' } })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete this group')
    await hold('Hold to delete the group')
    expect(await screen.findByText('could not delete group')).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})

describe('without a finger or a mouse', () => {
  it('asks before leaving', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Leave this group')
    let sheet = await press(user, 'Hold to leave')
    await user.click(sheet.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()
    sheet = await press(user, 'Hold to leave')
    await user.click(sheet.getByRole('button', { name: 'Leave group' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
  })

  it("needs the group's exact name typed to delete all bills", async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete all bills')
    const sheet = await press(user, 'Hold to delete all bills')
    const confirm = sheet.getByRole('button', { name: 'Delete all bills' })
    await user.type(sheet.getByPlaceholderText('Beach Trip'), 'beach trip')
    expect(confirm).toBeDisabled()
    await user.clear(sheet.getByPlaceholderText('Beach Trip'))
    await user.type(sheet.getByPlaceholderText('Beach Trip'), 'Beach Trip')
    await user.click(sheet.getByRole('checkbox'))
    await user.click(confirm)
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('delete_all_group_bills', {
      target_group_id: 'group-1',
      delete_payments: true,
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('forgets about the payments when cancelled', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete all bills')
    const sheet = await press(user, 'Hold to delete all bills')
    await user.click(sheet.getByRole('checkbox'))
    await user.click(sheet.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('forgets about the payments when folded away', async () => {
    const user = userEvent.setup({ delay: null })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete all bills')
    await user.click(screen.getByRole('checkbox'))
    await open(user, 'Delete this group')
    await open(user, 'Delete all bills')
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('needs the name typed to delete the group, and stays open when it fails', async () => {
    const user = userEvent.setup({ delay: null })
    mockRpc.mockResolvedValueOnce({ error: { message: 'could not delete group' } })
    render(<GroupDangerZoneSection />)
    await open(user, 'Delete this group')
    const sheet = await press(user, 'Hold to delete the group')
    await user.type(sheet.getByPlaceholderText('Beach Trip'), 'Beach Trip')
    await user.click(sheet.getByRole('button', { name: 'Delete group' }))
    expect(await screen.findByText('could not delete group')).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
    await user.click(sheet.getByRole('button', { name: 'Delete group' }))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })
})
