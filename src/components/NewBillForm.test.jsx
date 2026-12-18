import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NewBillForm from './NewBillForm'

const { mockFrom, mockNavigate } = vi.hoisted(() => ({ mockFrom: vi.fn(), mockNavigate: vi.fn() }))

vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom } }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))

// supabase.from(table).insert(row).select().single() → resolves to `result`;
// a bare .insert(rows) (item_shares) resolves straight away.
function chain(result) {
  const single = vi.fn(() => result)
  const insert = vi.fn(() => Object.assign(Promise.resolve({ error: null }), { select: () => ({ single }) }))
  return { insert }
}

const members = [
  { id: 'm1', active: true },
  { id: 'm2', active: false },
]

function renderForm(onError = vi.fn()) {
  render(<NewBillForm groupId="g1" userId="u1" myParticipantId="m1" members={members} onError={onError} />)
  return { onError }
}

describe('NewBillForm', () => {
  let tables
  beforeEach(() => {
    mockNavigate.mockReset()
    tables = {}
    mockFrom.mockReset().mockImplementation((table) => tables[table])
  })

  it('navigates in-app to the new bill instead of reloading the page', async () => {
    tables.bills = chain(Promise.resolve({ data: { id: 'b1' }, error: null }))
    const user = userEvent.setup()
    renderForm()
    await user.type(screen.getByLabelText('New bill'), 'Lidl{Enter}')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/groups/g1/bills/b1'))
    expect(tables.bills.insert).toHaveBeenCalledWith({ group_id: 'g1', title: 'Lidl', created_by: 'u1', paid_by: 'm1' })
    expect(screen.getByLabelText('New bill')).toHaveValue('')
  })

  it('creates the one-item fast path when an amount is typed, shared by active members', async () => {
    tables.bills = chain(Promise.resolve({ data: { id: 'b1' }, error: null }))
    tables.items = chain(Promise.resolve({ data: { id: 'i1' }, error: null }))
    tables.item_shares = { insert: vi.fn(() => Promise.resolve({ error: null })) }
    const user = userEvent.setup()
    renderForm()
    await user.type(screen.getByLabelText('New bill'), 'Lidl')
    await user.type(screen.getByLabelText(/Amount/), '12,50{Enter}')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/groups/g1/bills/b1'))
    expect(tables.items.insert).toHaveBeenCalledWith({
      bill_id: 'b1',
      name: 'Lidl',
      unit_price: 12.5,
      quantity: 1,
      total_price: 12.5,
    })
    expect(tables.item_shares.insert).toHaveBeenCalledWith([{ item_id: 'i1', member_id: 'm1', shares: 1 }])
  })

  it('creates only one bill when submitted twice while the first is still in flight', async () => {
    let resolveInsert
    tables.bills = chain(new Promise((r) => (resolveInsert = r)))
    const user = userEvent.setup()
    renderForm()
    await user.type(screen.getByLabelText('New bill'), 'Lidl{Enter}')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Add bill' })).toBeDisabled()
    resolveInsert({ data: { id: 'b1' }, error: null })
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1))
    expect(tables.bills.insert).toHaveBeenCalledTimes(1)
  })

  it('reports an error, keeps the title and lets you try again', async () => {
    tables.bills = chain(Promise.resolve({ data: null, error: { message: 'boom' } }))
    const user = userEvent.setup()
    const { onError } = renderForm()
    await user.type(screen.getByLabelText('New bill'), 'Lidl{Enter}')
    await waitFor(() => expect(onError).toHaveBeenCalledWith('boom'))
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(screen.getByLabelText('New bill')).toHaveValue('Lidl')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add bill' })).toBeEnabled())
  })
})
