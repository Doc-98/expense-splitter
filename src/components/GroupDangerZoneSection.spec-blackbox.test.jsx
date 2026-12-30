import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GroupDangerZoneSection from './GroupDangerZoneSection'

const { mockFetchGroupRole, mockFetchCategories, mockSnapshotAndRemoveMember, mockRpc, mockNavigate } = vi.hoisted(
  () => ({
    mockFetchGroupRole: vi.fn(),
    mockFetchCategories: vi.fn(),
    mockSnapshotAndRemoveMember: vi.fn(),
    mockRpc: vi.fn(),
    mockNavigate: vi.fn(),
  })
)

vi.mock('../lib/groupRole', () => ({ fetchGroupRole: mockFetchGroupRole }))
vi.mock('../lib/categories', () => ({ fetchCategories: mockFetchCategories }))
vi.mock('../lib/leaveGroup', () => ({ snapshotAndRemoveMember: mockSnapshotAndRemoveMember }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: mockRpc } }))
vi.mock('react-router-dom', () => ({
  useParams: () => ({ groupId: 'group-harbor' }),
  useNavigate: () => mockNavigate,
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-sora' } }) }))

const adminRole = () => ({
  name: 'Harbor House',
  isPersonal: false,
  adminId: 'mem-sora',
  myParticipantId: 'mem-sora',
  isAdmin: true,
})

const memberRole = () => ({
  name: 'Harbor House',
  isPersonal: false,
  adminId: 'mem-kenji',
  myParticipantId: 'mem-sora',
  isAdmin: false,
})

const personalRole = () => ({
  name: 'Personal',
  isPersonal: true,
  adminId: 'mem-sora',
  myParticipantId: 'mem-sora',
  isAdmin: true,
})

function panelFor(toggle) {
  const id = toggle.getAttribute('aria-controls')
  return id ? document.getElementById(id) : toggle.parentElement
}

function findHoldButton(scope) {
  return within(scope)
    .getAllByRole('button')
    .find((btn) => /hold/i.test(btn.textContent || ''))
}

function booleanValues(obj) {
  if (!obj || typeof obj !== 'object') return []
  return Object.values(obj).filter((v) => typeof v === 'boolean')
}

beforeEach(() => {
  localStorage.clear()
  mockFetchGroupRole.mockReset().mockResolvedValue(adminRole())
  mockFetchCategories.mockReset().mockResolvedValue([])
  mockSnapshotAndRemoveMember.mockReset().mockResolvedValue(undefined)
  mockRpc.mockReset().mockResolvedValue({ error: null })
  mockNavigate.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GroupDangerZoneSection (briefs 22 & 23)', () => {
  it('shows all three actions for shared-group admin, Leave only for member, Delete all bills only for Personal', async () => {
    const { unmount } = render(<GroupDangerZoneSection />)
    expect(await screen.findByRole('button', { name: 'Leave this group' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete all bills' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete this group' })).toBeInTheDocument()
    unmount()

    mockFetchGroupRole.mockResolvedValue(memberRole())
    const { unmount: unmountMember } = render(<GroupDangerZoneSection />)
    expect(await screen.findByRole('button', { name: 'Leave this group' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete all bills' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete this group' })).not.toBeInTheDocument()
    unmountMember()

    mockFetchGroupRole.mockResolvedValue(personalRole())
    render(<GroupDangerZoneSection />)
    expect(await screen.findByRole('button', { name: 'Delete all bills' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Leave this group' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete this group' })).not.toBeInTheDocument()
  })

  it('keeps only one danger item open at a time', async () => {
    const user = userEvent.setup()
    render(<GroupDangerZoneSection />)

    const leaveToggle = await screen.findByRole('button', { name: 'Leave this group' })
    const billsToggle = screen.getByRole('button', { name: 'Delete all bills' })

    await user.click(leaveToggle)
    expect(leaveToggle).toHaveAttribute('aria-expanded', 'true')
    expect(billsToggle).toHaveAttribute('aria-expanded', 'false')

    await user.click(billsToggle)
    expect(billsToggle).toHaveAttribute('aria-expanded', 'true')
    expect(leaveToggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('requires holding for 1.2s and shows reminder when released or slid off early', async () => {
    render(<GroupDangerZoneSection />)
    const leaveToggle = await screen.findByRole('button', { name: 'Leave this group' })

    vi.useFakeTimers()
    fireEvent.click(leaveToggle)
    const panel = panelFor(leaveToggle)
    const holdBtn = findHoldButton(panel)
    expect(holdBtn).toBeTruthy()

    // Non-primary button should not trigger
    fireEvent.pointerDown(holdBtn, { button: 2 })
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    fireEvent.pointerUp(holdBtn, { button: 2 })
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()

    // Released early
    fireEvent.pointerDown(holdBtn, { button: 0 })
    act(() => {
      vi.advanceTimersByTime(600)
    })
    fireEvent.pointerUp(holdBtn, { button: 0 })
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()
    expect(within(panel).getByText('Keep it pressed until it fills up.')).toBeInTheDocument()

    // Slid off early
    fireEvent.pointerDown(holdBtn, { button: 0 })
    act(() => {
      vi.advanceTimersByTime(1100)
    })
    fireEvent.pointerLeave(holdBtn)
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()
    expect(within(panel).getByText('Keep it pressed until it fills up.')).toBeInTheDocument()

    // Held full 1.2s
    fireEvent.pointerDown(holdBtn, { button: 0 })
    await act(async () => {
      vi.advanceTimersByTime(1200)
      await Promise.resolve()
    })
    expect(mockSnapshotAndRemoveMember).toHaveBeenCalledTimes(1)
  })

  it('asks yes/no for leaving on keyboard click (detail: 0) without requiring the group name', async () => {
    const user = userEvent.setup()
    render(<GroupDangerZoneSection />)

    const leaveToggle = await screen.findByRole('button', { name: 'Leave this group' })
    await user.click(leaveToggle)
    const holdBtn = findHoldButton(panelFor(leaveToggle))
    expect(holdBtn).toBeTruthy()

    fireEvent.click(holdBtn, { detail: 0 })
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: /Cancel/i }))
    expect(mockSnapshotAndRemoveMember).not.toHaveBeenCalled()

    fireEvent.click(holdBtn, { detail: 0 })
    const confirmDialog = await screen.findByRole('dialog')
    await user.click(within(confirmDialog).getByRole('button', { name: /Leave/i }))
    await waitFor(() => {
      expect(mockSnapshotAndRemoveMember).toHaveBeenCalledTimes(1)
    })
  })

  it('leaves "Also delete all settle-up (payment) records" unticked by default and deletes payments only when ticked', async () => {
    const user = userEvent.setup()
    render(<GroupDangerZoneSection />)

    const billsToggle = await screen.findByRole('button', { name: 'Delete all bills' })
    await user.click(billsToggle)
    const panel = panelFor(billsToggle)
    const paymentsCheckbox = within(panel).getByRole('checkbox', {
      name: /Also delete all settle-up \(payment\) records/i,
    })
    expect(paymentsCheckbox).not.toBeChecked()

    const holdBtn = findHoldButton(panel)
    fireEvent.click(holdBtn, { detail: 0 })

    let dialog = await screen.findByRole('dialog')
    const input = within(dialog).getByRole('textbox')
    const confirmBtn = within(dialog).getByRole('button', { name: /Delete/i })
    expect(confirmBtn).toBeDisabled()

    await user.type(input, 'Wrong Name')
    expect(confirmBtn).toBeDisabled()

    await user.clear(input)
    await user.type(input, 'Harbor House')
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledTimes(1)
    })
    const [firstFn, firstArgs] = mockRpc.mock.calls[0]
    expect(firstFn).toBe('delete_all_group_bills')
    expect(booleanValues(firstArgs).every((v) => v === false)).toBe(true)

    mockRpc.mockClear()
    await user.click(paymentsCheckbox)
    expect(paymentsCheckbox).toBeChecked()

    fireEvent.click(holdBtn, { detail: 0 })
    dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), 'Harbor House')
    await user.click(within(dialog).getByRole('button', { name: /Delete/i }))

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledTimes(1)
    })
    const [secondFn, secondArgs] = mockRpc.mock.calls[0]
    expect(secondFn).toBe('delete_all_group_bills')
    expect(booleanValues(secondArgs).some((v) => v === true)).toBe(true)
  })

  it('requires typing the group name when deleting the group from keyboard (detail: 0)', async () => {
    const user = userEvent.setup()
    render(<GroupDangerZoneSection />)

    const deleteToggle = await screen.findByRole('button', { name: 'Delete this group' })
    await user.click(deleteToggle)
    const holdBtn = findHoldButton(panelFor(deleteToggle))
    fireEvent.click(holdBtn, { detail: 0 })

    const dialog = await screen.findByRole('dialog')
    const confirmBtn = within(dialog).getByRole('button', { name: /Delete/i })
    expect(confirmBtn).toBeDisabled()

    await user.type(within(dialog).getByRole('textbox'), 'Harbor House')
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('delete_group', expect.anything())
    })
  })
})
