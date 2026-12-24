// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFrom } = vi.hoisted(() => ({ mockFrom: vi.fn() }))
vi.mock('../supabaseClient', () => ({ supabase: { from: mockFrom } }))

import { fetchRenameRows, fetchRenames, saveRenames } from './itemRenames'
import { printedKey, shopKey } from './itemNames'

function makeChain(result) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    range: () => chain,
    in: () => chain,
    upsert: () => chain,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return chain
}

beforeEach(() => {
  mockFrom.mockReset()
})

describe('itemRenames (brief 19, edge cases)', () => {
  it('fetchRenameRows returns rows from item_renames and never rejects on error', async () => {
    const sample = [{ printed_key: printedKey('LATTE'), shop: shopKey('Lidl'), name: 'Latte Lidl' }]
    mockFrom.mockReturnValueOnce(makeChain({ data: sample, error: null }))
    expect(await fetchRenameRows('g1')).toEqual(sample)

    mockFrom.mockReturnValueOnce(makeChain({ data: null, error: { message: 'boom' } }))
    expect(await fetchRenameRows('g1')).toEqual([])

    mockFrom.mockImplementationOnce(() => {
      throw new Error('network down')
    })
    expect(await fetchRenameRows('g1')).toEqual([])
  })

  it('fetchRenames returns a Map preferring the current shop and never rejects', async () => {
    const k = printedKey('LATTE')
    mockFrom.mockReturnValueOnce(
      makeChain({
        data: [
          { printed_key: k, shop: shopKey('Conad'), name: 'Latte Conad' },
          { printed_key: k, shop: shopKey('Lidl'), name: 'Latte Lidl' },
        ],
        error: null,
      })
    )
    const map = await fetchRenames('g1', 'Lidl 12/12')
    expect(map).toBeInstanceOf(Map)
    expect(map.get(k)).toBe('Latte Lidl')

    mockFrom.mockReturnValueOnce(makeChain({ data: null, error: { message: 'fail' } }))
    const empty = await fetchRenames('g1', 'Lidl')
    expect(empty).toBeInstanceOf(Map)
    expect(empty.size).toBe(0)
  })

  it('saveRenames writes learnable rows to item_renames and skips non-learnable ones', async () => {
    let written
    mockFrom.mockImplementationOnce((table) => ({
      upsert: (rows) => {
        written = { table, rows }
        return Promise.resolve({ error: null })
      },
    }))
    await saveRenames('g1', 'Lidl 01/02', [
      { printed_name: 'POMOD. CILIEG.', name: 'Pomodori ciliegini' },
      { printed_name: 'REPARTO 1', name: 'Apples' },
      { printed_name: null, name: 'Typed' },
    ])
    expect(written.table).toBe('item_renames')
    expect(written.rows).toEqual([
      expect.objectContaining({
        group_id: 'g1',
        printed_key: printedKey('POMOD. CILIEG.'),
        shop: shopKey('Lidl 01/02'),
        name: 'Pomodori ciliegini',
      }),
    ])
  })

  it('saveRenames never rejects on Supabase error or thrown exception', async () => {
    mockFrom.mockReturnValueOnce({ upsert: () => Promise.resolve({ error: { message: 'rls' } }) })
    await expect(saveRenames('g1', 'Lidl', [{ printed_name: 'LATTE', name: 'Latte intero' }])).resolves.toBeUndefined()

    mockFrom.mockImplementationOnce(() => {
      throw new Error('offline')
    })
    await expect(saveRenames('g1', 'Lidl', [{ printed_name: 'LATTE', name: 'Latte intero' }])).resolves.toBeUndefined()
  })
})
