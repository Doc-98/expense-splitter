import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearQueue, getQueue, settleReceipt, startQueue, useQueuedBill } from '../lib/receiptQueue'
import QueuedBill from './QueuedBill'

vi.mock('../lib/readReceipt', () => ({ readReceipt: () => new Promise(() => {}) }))

const bill = (id, title, total) => ({ id, groupId: 'g1', title, total, currency: 'EUR' })

function Bill({ total }) {
  const billId = useLocation().pathname.split('/').at(-1)
  const queued = useQueuedBill(billId)
  if (!queued) return <p>Plain bill</p>
  return (
    <QueuedBill queued={queued} title="Groceries" total={total}>
      <p>Items of {billId}</p>
    </QueuedBill>
  )
}
function NewBillPage() {
  return <p>New bill page, from the queue: {String(useLocation().state?.queue)}</p>
}
function Leave() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate('/groups/g1')}>
      Leave
    </button>
  )
}
const show = (total = 17.53) =>
  render(
    <MemoryRouter initialEntries={['/groups/g1/bills/b1']}>
      <Leave />
      <Routes>
        <Route path="/groups/g1/bills/new" element={<NewBillPage />} />
        <Route path="/groups/g1/bills/:id" element={<Bill total={total} />} />
        <Route path="/groups/g1" element={<p>Group</p>} />
      </Routes>
    </MemoryRouter>
  )

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo')
  URL.revokeObjectURL = vi.fn()
  startQueue({
    path: '/groups/g1/bills/new',
    userId: 'me',
    serviceId: 'spatial',
    carry: {},
    receipts: ['a', 'b', 'c'].map((id) => ({ id, file: new File(['x'], `${id}.jpg`, { type: 'image/jpeg' }) })),
  })
  settleReceipt('a', 'saved', bill('b1', 'Groceries', 17.53))
})
afterEach(clearQueue)

it('shows the photo and leads back to the receipt you were on', async () => {
  const user = userEvent.setup()
  show()
  expect(screen.getByText('Items of b1')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'View receipt 1' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Back to receipt 2' }))
  expect(screen.getByText('New bill page, from the queue: true')).toBeInTheDocument()
  expect(getQueue().currentId).toBe('b')
})

it('goes straight to another receipt, saved or not', async () => {
  settleReceipt('b', 'saved', bill('b2', 'Pharmacy', 5))
  const user = userEvent.setup()
  show()
  await user.click(screen.getByRole('button', { name: 'Receipt 2, Pharmacy, saved, €5.00' }))
  expect(screen.getByText('Items of b2')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Receipt 3' }))
  expect(screen.getByText(/New bill page/)).toBeInTheDocument()
})

it('keeps the total on the picture up to date', async () => {
  show(20)
  expect(await screen.findByRole('button', { name: 'Receipt 1, Groceries, saved, €20.00' })).toBeInTheDocument()
})

it('forgets the receipts when you leave after the last one, not before', async () => {
  const user = userEvent.setup()
  const page = show()
  await user.click(screen.getByRole('button', { name: 'Leave' }))
  expect(getQueue()).not.toBeNull()
  page.unmount()
  settleReceipt('b', 'skipped')
  settleReceipt('c', 'skipped')
  show()
  expect(screen.getByRole('button', { name: 'Back to your receipts' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Leave' }))
  await waitFor(() => expect(getQueue()).toBeNull())
})
