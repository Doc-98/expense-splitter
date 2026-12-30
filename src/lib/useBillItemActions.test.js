import { useRef, useState } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useBillItemActions } from './useBillItemActions'

const { updates, save, answer, others } = vi.hoisted(() => ({
  updates: [],
  save: vi.fn(),
  answer: { data: [{ id: 'x' }], error: null },
  others: { insert: vi.fn(), delete: vi.fn(), upsert: vi.fn() },
}))
vi.mock('./itemRenames', () => ({ saveRenames: save }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    from: () => ({
      ...others,
      update: (patch) => {
        const filters = {}
        const query = {
          eq: (column, value) => {
            filters[column] = value
            return query
          },
          select: () => query,
          then: (resolve) => {
            updates.push({ patch, filters })
            resolve(answer)
          },
        }
        return query
      },
    }),
  },
}))

const ITEMS = [
  { id: 'a', name: 'Pomodori ciliegini', printed_name: 'POMOD. CILIEG.', name_suggested: true },
  { id: 'b', name: 'Detersivo piatti', printed_name: 'DET PIATTI', name_suggested: true },
]
const setError = vi.fn()
const refreshItems = vi.fn()

function useActions(billTitle = 'Lidl', start = ITEMS) {
  const [items, setItems] = useState(start)
  const actions = useBillItemActions({ groupId: 'g1', billId: 'b1', billTitle, items, setItems, setError, refreshItems, itemWritesPendingRef: useRef(new Map()), deletingIdsRef: useRef(new Set()), categories: [], defaultBuyerIds: [] })
  return { items, ...actions }
}

beforeEach(() => {
  updates.length = 0
  answer.error = null
  answer.data = [{ id: 'x' }]
  vi.clearAllMocks()
})

it('keeps all suggested names at once, and remembers them', async () => {
  const { result } = renderHook(() => useActions())
  await act(() => result.current.keepNames(result.current.items))
  expect(result.current.items.map((it) => it.name_suggested)).toEqual([false, false])
  // Not over a name somebody else changed meanwhile.
  expect(updates[0]).toEqual({ patch: { name_suggested: false }, filters: { id: 'a', name: 'Pomodori ciliegini' } })
  expect(save).toHaveBeenCalledWith('g1', 'Lidl', ITEMS.map((it) => ({ ...it, name_suggested: false })))
})

it('puts the printed names back, and remembers that too', async () => {
  const { result } = renderHook(() => useActions())
  await act(() => result.current.putPrintedBack([ITEMS[1]]))
  expect(result.current.items.map((it) => it.name)).toEqual(['Pomodori ciliegini', 'Det piatti'])
  expect(save.mock.calls[0][2]).toEqual([{ ...ITEMS[1], name: 'Det piatti', name_suggested: false }])
})

it('remembers a name typed over a suggestion, but not a suggestion itself or one not saved', async () => {
  const { result } = renderHook(() => useActions())
  await act(() => result.current.suggestNames([{ item: ITEMS[0], name: 'Pomodorini' }]))
  expect(updates[0].patch).toEqual({ name: 'Pomodorini', name_suggested: true })
  expect(save).not.toHaveBeenCalled()
  await act(() => result.current.updateItem(ITEMS[1], { name: 'Sapone piatti', name_suggested: false }))
  expect(updates[1].patch).toEqual({ name: 'Sapone piatti', name_suggested: false })
  expect(save.mock.calls[0][2][0].name).toBe('Sapone piatti')
  save.mockClear()
  // Somebody else renamed it a moment ago: nothing was changed, nothing learned.
  answer.data = []
  await act(() => result.current.keepNames([ITEMS[1]]))
  expect(save).not.toHaveBeenCalled()
  // Or removed it while this one was typing.
  await act(() => result.current.updateItem(ITEMS[1], { name: 'Sapone', name_suggested: false }))
  expect(save).not.toHaveBeenCalled()
  answer.data = null
  answer.error = { message: 'nope' }
  await act(() => result.current.keepNames([ITEMS[0]]))
  await waitFor(() => expect(setError).toHaveBeenCalled())
  expect(save).not.toHaveBeenCalled()
})

it("learns nothing until the bill, and so its shop, has loaded", async () => {
  const { result } = renderHook(() => useActions(null))
  await act(() => result.current.keepNames([ITEMS[0]]))
  expect(updates).toHaveLength(1)
  expect(save).not.toHaveBeenCalled()
})

it('counts both of two taps made before the page catches up', async () => {
  const removed = { eq: () => removed, in: () => Promise.resolve({ error: null }) }
  others.delete.mockReturnValue(removed)
  others.upsert.mockResolvedValue({ error: null })
  const shared = [{ id: 'a', name: 'Milk', item_shares: ['m1', 'm2', 'm3'].map((member_id) => ({ member_id, shares: 1 })) }]
  const { result } = renderHook(() => useActions('Lidl', shared))
  const people = () => result.current.items[0].item_shares.map((s) => s.member_id)
  await act(async () => {
    const [item] = result.current.items
    result.current.setBuyers(item, ['m1', 'm3'])
    result.current.setBuyers(item, ['m1', 'm2'])
  })
  expect(people()).toEqual(['m1'])
  await waitFor(() => expect(refreshItems).toHaveBeenCalled())
  await act(async () => result.current.setBuyers(result.current.items[0], ['m1', 'm4']))
  expect(people()).toEqual(['m1', 'm4'])
})

it("removes nothing for a scan that's saved without an answer", async () => {
  others.insert.mockReturnValue({ select: () => Promise.resolve({ data: null, error: null }) })
  others.delete.mockReturnValue({ in: () => Promise.resolve({ error: null }) })
  const { result } = renderHook(() => useActions())
  const scanned = [{ name: 'Milk', unit_price: 1, quantity: 1, total_price: 1 }]
  let added
  await act(async () => (added = await result.current.addScannedItems(scanned, { replacing: [ITEMS[0]] })))
  expect(added).toBe(false)
  // Nothing may have taken their place, so they aren't even tried.
  expect(others.delete).not.toHaveBeenCalled()
  expect(setError).toHaveBeenCalledWith(expect.stringMatching(/nothing was removed/))
  expect(refreshItems).toHaveBeenCalled()
})

it('counts a tap made after an earlier one failed, while the next is still being saved', async () => {
  const answers = []
  const removed = { eq: () => removed, in: () => new Promise((resolve) => answers.push(resolve)) }
  others.delete.mockReturnValue(removed)
  const item = { id: 'a', name: 'Milk', item_shares: ['m1', 'm2', 'm3'].map((member_id) => ({ member_id, shares: 1 })) }
  const { result } = renderHook(() => useActions('Lidl', [item]))
  await act(async () => {
    result.current.setBuyers(item, ['m1', 'm3'])
    result.current.setBuyers(item, ['m1', 'm2'])
  })
  await act(async () => answers[0]({ error: { message: 'nope' } }))
  await act(async () => result.current.setBuyers(item, ['m2', 'm3']))
  expect(result.current.items[0].item_shares).toEqual([])
})
