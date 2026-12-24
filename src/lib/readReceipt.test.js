import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { createElement } from 'react'
import ScanReceiptButton from '../components/ScanReceiptButton'
import { readReceipt } from './readReceipt'

const { parse, fetchPast, fetchNames } = vi.hoisted(() => ({ parse: vi.fn(), fetchPast: vi.fn(), fetchNames: vi.fn() }))
vi.mock('./receipt-parsing', async (original) => ({ ...(await original()), parseReceipt: parse }))
vi.mock('./fetchPastCategories', () => ({ fetchPastCategories: fetchPast }))
vi.mock('./itemRenames', () => ({ fetchRenames: fetchNames }))
vi.mock('./readablePhoto', () => ({ receiptData: async () => ({ base64: 'x', mediaType: 'image/png' }) }))

const PAST = [{ name: 'Milk', category: 'Food', sure: true }]
const RENAMES = new Map([['mlk', 'Milk']])
const CATEGORIES = [{ id: 'c1', name: 'Food' }]
const file = new File(['x'], 'a.png', { type: 'image/png' })

beforeEach(() => {
  vi.clearAllMocks()
  fetchPast.mockResolvedValue(PAST)
  fetchNames.mockResolvedValue(RENAMES)
  parse.mockResolvedValue({ items: [{ name: 'Milk' }], total: 1 })
})

async function expectPastGiven() {
  expect(fetchPast).toHaveBeenCalledWith('g1', CATEGORIES)
  const [, , , names, , live] = parse.mock.calls[0]
  expect(names).toEqual(['Food'])
  expect(await live.past).toBe(PAST)
  expect(fetchNames).toHaveBeenCalledWith('g1', 'Lidl')
  expect(await live.renames).toBe(RENAMES)
}

it("reads with what the group's items were filed under before", async () => {
  await readReceipt({ file, serviceId: 'spatial', groupId: 'g1', categories: CATEGORIES, title: 'Lidl', onProgress: () => {} })
  await expectPastGiven()
})

it('does so on a bill that exists too', async () => {
  const onScanned = vi.fn()
  const props = { scanning: false, setScanning: () => {}, onScanned, onError: () => {}, groupId: 'g1', categories: CATEGORIES, title: 'Lidl' }
  const { container } = render(createElement(MemoryRouter, null, createElement(ScanReceiptButton, props)))
  fireEvent.change(container.querySelector('input[type=file]'), { target: { files: [file] } })
  await waitFor(() => expect(onScanned).toHaveBeenCalled())
  await expectPastGiven()
})
