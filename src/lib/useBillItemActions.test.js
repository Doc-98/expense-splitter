import { useRef, useState } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useBillItemActions } from './useBillItemActions'

const { updates, save, answer } = vi.hoisted(() => ({ updates: [], save: vi.fn(), answer: { data: [{ id: 'x' }], error: null } }))
vi.mock('./itemRenames', () => ({ saveRenames: save }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    from: () => ({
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

function useActions(billTitle = 'Lidl') {
  const [items, setItems] = useState(ITEMS)
  const actions = useBillItemActions({ groupId: 'g1', billId: 'b1', billTitle, items, setItems, setError, refreshItems, itemWritesPendingRef: useRef(new Map()), categories: [], defaultBuyerIds: [] })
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
