// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { fetchAllRows } from './fetchAllRows'

// A fake supabase-style query builder over an in-memory table: each call to
// buildQuery() returns a fresh builder whose .range() resolves one page.
function makeBuilder(table, { withCount = true, failOnFrom = null, error = new Error('boom') } = {}) {
  const calls = []
  const buildQuery = vi.fn(() => ({
    range(from, to) {
      calls.push([from, to])
      if (failOnFrom === from) return Promise.resolve({ data: null, error, count: null })
      return Promise.resolve({
        data: table.slice(from, to + 1),
        error: null,
        count: withCount ? table.length : null,
      })
    },
  }))
  return { buildQuery, calls }
}

const rowsOf = (n) => Array.from({ length: n }, (_, i) => ({ id: i }))

describe('fetchAllRows with an exact count', () => {
  it('returns an empty list for an empty table with one request', async () => {
    const { buildQuery, calls } = makeBuilder([])
    expect(await fetchAllRows(buildQuery, 10)).toEqual([])
    expect(calls).toEqual([[0, 9]])
  })

  it('makes a single request when everything fits in one page', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(10))
    expect(await fetchAllRows(buildQuery, 10)).toHaveLength(10)
    expect(calls).toEqual([[0, 9]])
  })

  it('fetches the remaining pages and preserves order', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(25))
    const out = await fetchAllRows(buildQuery, 10)
    expect(out.map((r) => r.id)).toEqual(rowsOf(25).map((r) => r.id))
    expect(calls).toEqual([[0, 9], [10, 19], [20, 29]])
  })

  it('does not request an extra empty page on an exact multiple of the page size', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(20))
    expect(await fetchAllRows(buildQuery, 10)).toHaveLength(20)
    expect(calls).toEqual([[0, 9], [10, 19]])
  })

  it('uses a fresh query per page and the default page size of 500', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(501))
    expect(await fetchAllRows(buildQuery)).toHaveLength(501)
    expect(buildQuery).toHaveBeenCalledTimes(2)
    expect(calls).toEqual([[0, 499], [500, 999]])
  })

  it('throws the error from the first page', async () => {
    const err = new Error('first')
    const { buildQuery } = makeBuilder(rowsOf(30), { failOnFrom: 0, error: err })
    await expect(fetchAllRows(buildQuery, 10)).rejects.toBe(err)
  })

  it('throws the error from a later page instead of returning partial rows', async () => {
    const err = new Error('later')
    const { buildQuery } = makeBuilder(rowsOf(30), { failOnFrom: 20, error: err })
    await expect(fetchAllRows(buildQuery, 10)).rejects.toBe(err)
  })
})

describe('fetchAllRows without a count', () => {
  it('stops after a short first page', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(7), { withCount: false })
    expect(await fetchAllRows(buildQuery, 10)).toHaveLength(7)
    expect(calls).toEqual([[0, 9]])
  })

  it('pages sequentially until a short page', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(25), { withCount: false })
    expect(await fetchAllRows(buildQuery, 10)).toHaveLength(25)
    expect(calls).toEqual([[0, 9], [10, 19], [20, 29]])
  })

  it('terminates with one extra empty request on an exact multiple', async () => {
    const { buildQuery, calls } = makeBuilder(rowsOf(20), { withCount: false })
    expect(await fetchAllRows(buildQuery, 10)).toHaveLength(20)
    expect(calls).toEqual([[0, 9], [10, 19], [20, 29]])
  })

  it('handles an empty table', async () => {
    const { buildQuery } = makeBuilder([], { withCount: false })
    expect(await fetchAllRows(buildQuery, 10)).toEqual([])
  })

  it('propagates an error from a later page', async () => {
    const err = new Error('later')
    const { buildQuery } = makeBuilder(rowsOf(30), { withCount: false, failOnFrom: 10, error: err })
    await expect(fetchAllRows(buildQuery, 10)).rejects.toBe(err)
  })
})
