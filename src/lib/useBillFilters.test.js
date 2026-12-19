import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useBillFilters } from './useBillFilters'
import { groupFilterStateCache } from './groupFilterState'

const bill = (id, ...prices) => ({
  id,
  title: `Bill ${id}`,
  items: prices.map((p, i) => ({ id: `${id}-${i}`, name: 'item', total_price: p })),
})

function renderFilters(initialBills, { stickyFilters = false, groupId = 'g1' } = {}) {
  return renderHook(({ bills }) => useBillFilters({ groupId, bills, stickyFilters, isConfirming: false }), {
    initialProps: { bills: initialBills },
  })
}

afterEach(() => groupFilterStateCache.clear?.())

describe('useBillFilters — price range', () => {
  // The bug: the slider's top end was captured from the bills when they
  // first loaded. A new bill starts at 0, so its first item pushed it past
  // that stale top end and the list showed "No bills match these filters"
  // with nothing filtered.
  it('keeps a bill visible when its total grows past the first-loaded maximum', () => {
    const { result, rerender } = renderFilters([bill('a')])
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])

    rerender({ bills: [bill('a', 12.5)] })

    expect(result.current.filtersActive).toBe(false)
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])
    expect(result.current.priceSliderRange).toEqual([0, 13])
  })

  it('does the same after a remount restoring sticky filters', () => {
    const first = renderFilters([bill('a')], { stickyFilters: true, groupId: 'sticky' })
    first.unmount()

    const { result } = renderFilters([bill('a', 40)], { stickyFilters: true, groupId: 'sticky' })

    expect(result.current.filtersActive).toBe(false)
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])
  })

  it('keeps a top end someone narrowed on purpose when a pricier bill arrives', () => {
    const { result, rerender } = renderFilters([bill('a', 10), bill('b', 50)])
    act(() => result.current.setPriceMax(20))
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])

    rerender({ bills: [bill('a', 10), bill('b', 50), bill('c', 80)] })

    expect(result.current.filtersActive).toBe(true)
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])
  })

  it('dragging the top end back to the far right removes the upper limit', () => {
    const { result, rerender } = renderFilters([bill('a', 10), bill('b', 50)])
    act(() => result.current.setPriceMax(20))
    act(() => result.current.setPriceMax(50))
    expect(result.current.filtersActive).toBe(false)

    rerender({ bills: [bill('a', 10), bill('b', 50), bill('c', 80)] })

    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a', 'b', 'c'])
  })

  it('clearing filters removes the upper limit', () => {
    const { result, rerender } = renderFilters([bill('a', 10), bill('b', 50)])
    act(() => result.current.setPriceMax(20))
    act(() => result.current.clearFilters())

    rerender({ bills: [bill('a', 10), bill('b', 50), bill('c', 80)] })

    expect(result.current.filtersActive).toBe(false)
    expect(result.current.filteredBills).toHaveLength(3)
  })

  it('raising the bottom end is an active filter', () => {
    const { result } = renderFilters([bill('a', 10), bill('b', 50)])
    act(() => result.current.setPriceMin(20))

    expect(result.current.filtersActive).toBe(true)
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['b'])
  })

  it('keeps the slider range inside bounds that shrank under it', () => {
    const { result, rerender } = renderFilters([bill('a', 10), bill('b', 50)])
    act(() => result.current.setPriceMin(40))

    rerender({ bills: [bill('a', 10), bill('b', 20)] })

    expect(result.current.priceSliderRange).toEqual([20, 20])
    expect(result.current.filtersActive).toBe(true)
    expect(result.current.filteredBills).toEqual([])
  })

  it('restores a narrowed top end from sticky filters', () => {
    const first = renderFilters([bill('a', 10), bill('b', 50)], { stickyFilters: true, groupId: 'narrow' })
    act(() => first.result.current.setPriceMax(20))
    first.unmount()

    const { result } = renderFilters([bill('a', 10), bill('b', 50), bill('c', 80)], {
      stickyFilters: true,
      groupId: 'narrow',
    })

    expect(result.current.filtersActive).toBe(true)
    expect(result.current.filteredBills.map((b) => b.id)).toEqual(['a'])
  })
})
