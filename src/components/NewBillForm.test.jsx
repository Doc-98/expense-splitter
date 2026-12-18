import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import NewBillForm from './NewBillForm'

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({
  supabase: { from: mockFrom },
}))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const MEMBERS = [
  { id: 'member-1', userId: 'user-1', name: 'Alice', active: true, isGuest: false },
  { id: 'member-2', userId: 'user-2', name: 'Bob', active: true, isGuest: false },
]

function BillLanding() {
  const { groupId, billId } = useParams()
  return (
    <div data-testid="bill-landing">
      Bill {billId} in {groupId}
    </div>
  )
}

function renderForm({ onError = vi.fn(), groupId = 'group-1', members = MEMBERS } = {}) {
  render(
    <MemoryRouter initialEntries={[`/groups/${groupId}`]}>
      <Routes>
        <Route
          path="/groups/:groupId"
          element={
            <NewBillForm
              groupId={groupId}
              userId="user-1"
              myParticipantId="member-1"
              members={members}
              onError={onError}
            />
          }
        />
        <Route path="/groups/:groupId/bills/:billId" element={<BillLanding />} />
      </Routes>
    </MemoryRouter>
  )
  const input = screen.getByRole('textbox', { name: 'New bill' })
  const form = input.closest('form')
  const submitBtn = form.querySelector('button[type="submit"]')
  return { onError, input, form, submitBtn }
}

function mockBillsInsert(handler) {
  mockFrom.mockImplementation((table) => {
    if (table === 'bills') {
      return {
        insert: (payload) => ({
          select: () => ({
            single: () => handler(payload),
          }),
        }),
      }
    }
    return {
      insert: () => Promise.resolve({ data: null, error: null }),
    }
  })
}

beforeEach(() => {
  mockFrom.mockReset()
})

describe('NewBillForm', () => {
  it('navigates via React Router SPA (not window.location.href) after creating a bill', async () => {
    const user = userEvent.setup()
    const startHref = window.location.href
    const inserted = []

    mockBillsInsert(async (payload) => {
      inserted.push(payload)
      return { data: { id: 'bill-42' }, error: null }
    })

    const { input, submitBtn } = renderForm({ groupId: 'group-9' })
    await user.type(input, 'Weekend groceries')
    await user.click(submitBtn)

    expect(await screen.findByTestId('bill-landing')).toHaveTextContent('Bill bill-42 in group-9')
    expect(inserted).toHaveLength(1)
    // jsdom window.location.href must remain untouched when navigating inside MemoryRouter
    expect(window.location.href).toBe(startHref)
  })

  it('disables submit while in flight and ignores duplicate clicks', async () => {
    const user = userEvent.setup()
    const inflight = deferred()
    let insertCount = 0

    mockBillsInsert(() => {
      insertCount += 1
      return inflight.promise
    })

    const { input, submitBtn } = renderForm()
    await user.type(input, 'Dinner')
    await user.click(submitBtn)

    expect(insertCount).toBe(1)
    expect(submitBtn).toBeDisabled()

    // Second click while in flight must not fire a second insert
    await user.click(submitBtn)
    expect(insertCount).toBe(1)

    await act(async () => {
      inflight.resolve({ data: { id: 'bill-1' }, error: null })
    })
    expect(await screen.findByTestId('bill-landing')).toHaveTextContent('Bill bill-1 in group-1')
    expect(insertCount).toBe(1)
  })

  it('ignores double-Enter while bill creation is already in flight', async () => {
    const user = userEvent.setup()
    const inflight = deferred()
    let insertCount = 0

    mockBillsInsert(() => {
      insertCount += 1
      return inflight.promise
    })

    const { input } = renderForm()
    await user.type(input, 'Coffee{Enter}')
    expect(insertCount).toBe(1)

    await user.type(input, '{Enter}')
    expect(insertCount).toBe(1)

    await act(async () => {
      inflight.resolve({ data: { id: 'bill-2' }, error: null })
    })
    expect(await screen.findByTestId('bill-landing')).toHaveTextContent('Bill bill-2 in group-1')
    expect(insertCount).toBe(1)
  })

  it('reports error, stays on page, and re-enables submit so user can retry after a failure', async () => {
    const user = userEvent.setup()
    const firstAttempt = deferred()
    let attempt = 0

    mockBillsInsert(() => {
      attempt += 1
      if (attempt === 1) return firstAttempt.promise
      return Promise.resolve({ data: { id: 'bill-retry-ok' }, error: null })
    })

    const { input, submitBtn, onError } = renderForm()
    await user.type(input, 'Museum tickets')
    await user.click(submitBtn)
    expect(submitBtn).toBeDisabled()

    await act(async () => {
      firstAttempt.resolve({ data: null, error: { message: 'Connection lost' } })
    })

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Connection lost'))
    expect(screen.queryByTestId('bill-landing')).not.toBeInTheDocument()
    expect(submitBtn).toBeEnabled()

    // User can now retry and succeed
    await user.click(submitBtn)
    expect(await screen.findByTestId('bill-landing')).toHaveTextContent('Bill bill-retry-ok in group-1')
    expect(attempt).toBe(2)
  })

  it('does not submit when title is empty or whitespace-only', async () => {
    const user = userEvent.setup()
    let insertCount = 0
    mockBillsInsert(async () => {
      insertCount += 1
      return { data: { id: 'nope' }, error: null }
    })

    const { input, submitBtn } = renderForm()
    await user.type(input, '   {Enter}')
    if (!submitBtn.disabled) {
      await user.click(submitBtn)
    }

    expect(insertCount).toBe(0)
    expect(screen.queryByTestId('bill-landing')).not.toBeInTheDocument()
  })

  it('creates the bill with one item when an amount is typed, shared by the active members', async () => {
    const user = userEvent.setup()
    const calls = { bills: [], items: [], item_shares: [] }
    mockFrom.mockImplementation((table) => ({
      insert: (payload) => {
        calls[table].push(payload)
        const row = table === 'bills' ? { id: 'bill-7' } : { id: 'item-7' }
        return Object.assign(Promise.resolve({ error: null }), {
          select: () => ({ single: () => Promise.resolve({ data: row, error: null }) }),
        })
      },
    }))
    const members = [...MEMBERS, { id: 'member-3', userId: 'user-3', name: 'Cleo', active: false, isGuest: false }]

    const { input } = renderForm({ members })
    await user.type(input, 'Lidl')
    await user.type(screen.getByRole('textbox', { name: /Amount/ }), '12,50{Enter}')

    expect(await screen.findByTestId('bill-landing')).toHaveTextContent('Bill bill-7 in group-1')
    expect(calls.items).toEqual([{ bill_id: 'bill-7', name: 'Lidl', unit_price: 12.5, quantity: 1, total_price: 12.5 }])
    expect(calls.item_shares).toEqual([
      [
        { item_id: 'item-7', member_id: 'member-1', shares: 1 },
        { item_id: 'item-7', member_id: 'member-2', shares: 1 },
      ],
    ])
  })
})
