import { beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { readReceipt } from './readReceipt'
import { useBillScan } from './useBillScan'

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
  const { result } = renderHook(() => useBillScan({ groupId: 'g1', title: 'Lidl', categories: CATEGORIES, onScanned }))
  await act(() => result.current.scan(file))
  expect(onScanned).toHaveBeenCalledWith([{ name: 'Milk' }], 1, true)
  expect(result.current).toMatchObject({ reading: null, problem: null })
  await expectPastGiven()
})

it('says why a receipt could not be read onto it', async () => {
  parse.mockRejectedValue(new Error('Too blurry'))
  const onScanned = vi.fn()
  const { result } = renderHook(() => useBillScan({ groupId: 'g1', title: 'Lidl', categories: CATEGORIES, onScanned }))
  await act(() => result.current.scan(file))
  expect(result.current).toMatchObject({ reading: null, problem: 'Too blurry' })
  expect(onScanned).not.toHaveBeenCalled()
})
