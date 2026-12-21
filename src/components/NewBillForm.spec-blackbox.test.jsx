// Black-box tests for docs/brief/offline-drafts-sync.md, B2.1 (offline NewBillForm).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NewBillForm from './NewBillForm'
import { createFakeIndexedDb } from '../testing/fakeIndexedDb'
import { readOutboxEntries, setActiveOfflineUser } from '../lib/offlineDb'
import { clearOutboxMemoryState } from '../lib/offlineOutbox'

const { client, mockNavigate } = vi.hoisted(() => ({
  client: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } },
  mockNavigate: vi.fn(),
}))
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))

const originalIndexedDb = globalThis.indexedDB
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
const MEMBERS = [
  { id: 'm1', name: 'Nina', active: true },
  { id: 'm2', name: 'Otto', active: true, isGuest: true },
  { id: 'm3', name: 'Pia', active: false },
]

beforeEach(() => {
  globalThis.indexedDB = createFakeIndexedDb()
  setActiveOfflineUser('u1')
  clearOutboxMemoryState()
  mockNavigate.mockReset()
  client.from.mockReset()
  client.rpc.mockReset()
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
})
afterEach(() => {
  clearOutboxMemoryState()
  globalThis.indexedDB = originalIndexedDb
  if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  else delete window.navigator.onLine
})

function renderForm(props = {}) {
  const onDraftSaved = vi.fn()
  const onError = vi.fn()
  const view = render(
    <NewBillForm
      groupId="g1"
      userId="u1"
      myParticipantId="m1"
      members={MEMBERS}
      onError={onError}
      onDraftSaved={onDraftSaved}
      {...props}
    />
  )
  return { ...view, onDraftSaved, onError }
}
const titleInput = () => screen.getByLabelText('New bill')
const amountInput = () => screen.getByLabelText(/^Amount/)
const submit = () => screen.getByRole('button', { name: 'Add bill' })
const field = (e, key) => e?.payload?.[key] ?? e?.[key]

async function fill(user, title, amount) {
  await user.type(titleInput(), title)
  if (amount) await user.type(amountInput(), amount)
}

describe('NewBillForm offline', () => {
  it('is enabled and says it saves offline', () => {
    renderForm()
    expect(titleInput()).toBeEnabled()
    expect(titleInput()).toHaveAttribute('placeholder', 'New bill (saved offline)')
  })

  it('saves a trimmed draft with payer = me and active members as buyers, without navigating', async () => {
    const user = userEvent.setup()
    const { onDraftSaved } = renderForm()
    await fill(user, '  Market  ', '10,006')
    await user.click(submit())
    await waitFor(() => expect(onDraftSaved).toHaveBeenCalledTimes(1))
    const [draft] = await readOutboxEntries('u1')
    expect(draft.status).toBe('pending')
    expect(draft.userId).toBe('u1')
    expect(field(draft, 'groupId')).toBe('g1')
    expect(field(draft, 'title')).toBe('Market')
    expect(field(draft, 'amount')).toBe(10.01)
    expect(field(draft, 'paidBy')).toBe('m1')
    expect(field(draft, 'buyerIds')).toEqual(['m1', 'm2'])
    expect(new Date(draft.createdAt).toISOString()).toBe(draft.createdAt)
    expect(onDraftSaved.mock.calls[0][0].id).toBe(draft.id)
    expect(titleInput()).toHaveValue('')
    expect(amountInput()).toHaveValue('')
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(client.from).not.toHaveBeenCalled()
  })

  it('saves a blank amount as null', async () => {
    const user = userEvent.setup()
    renderForm()
    await fill(user, 'Itemise later')
    await user.click(submit())
    await waitFor(async () => expect(await readOutboxEntries('u1')).toHaveLength(1))
    expect(field((await readOutboxEntries('u1'))[0], 'amount') ?? null).toBeNull()
  })

  it('accepts a negative amount (discount)', async () => {
    const user = userEvent.setup()
    renderForm()
    await fill(user, 'Refund', '-4,25')
    await user.click(submit())
    await waitFor(async () => expect(await readOutboxEntries('u1')).toHaveLength(1))
    expect(field((await readOutboxEntries('u1'))[0], 'amount')).toBe(-4.25)
  })

  it('shows an inline error for an unreadable amount and keeps what was typed', async () => {
    const user = userEvent.setup()
    const { container, onError, onDraftSaved } = renderForm()
    await fill(user, 'Market', '5+')
    await user.click(submit())
    await waitFor(() =>
      expect(container.querySelector('.status-error') !== null || onError.mock.calls.length > 0).toBe(true)
    )
    expect(await readOutboxEntries('u1')).toEqual([])
    expect(onDraftSaved).not.toHaveBeenCalled()
    expect(amountInput()).toHaveValue('5+')
    expect(titleInput()).toHaveValue('Market')
  })

  it('rejects a blank title', async () => {
    const user = userEvent.setup()
    const { container } = renderForm()
    await user.type(titleInput(), '   ')
    fireEvent.submit(container.querySelector('form'))
    await new Promise((r) => setTimeout(r, 30))
    expect(await readOutboxEntries('u1')).toEqual([])
  })

  it('double submit enqueues one draft', async () => {
    const user = userEvent.setup()
    const { container, onDraftSaved } = renderForm()
    await fill(user, 'Market')
    const form = container.querySelector('form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    await waitFor(() => expect(onDraftSaved).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(await readOutboxEntries('u1')).toHaveLength(1)
  })

  it('shows .status-error and keeps the input when the draft cannot be persisted', async () => {
    const user = userEvent.setup()
    const { container, onDraftSaved, onError } = renderForm()
    await fill(user, 'Market', '3')
    globalThis.indexedDB = undefined
    await user.click(submit())
    await waitFor(() =>
      expect(container.querySelector('.status-error') !== null || onError.mock.calls.length > 0).toBe(true)
    )
    expect(onDraftSaved).not.toHaveBeenCalled()
    expect(titleInput()).toHaveValue('Market')
    expect(amountInput()).toHaveValue('3')
  })

  it('stays disabled when the group is not cached', () => {
    renderForm({ myParticipantId: undefined, members: [] })
    expect(titleInput()).toBeDisabled()
    expect(submit()).toBeDisabled()
  })
})
