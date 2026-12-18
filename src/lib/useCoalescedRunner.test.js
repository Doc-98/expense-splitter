import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCoalescedRunner } from './coalescedRunner'

describe('useCoalescedRunner resetKey', () => {
  it("starts the new key's task at once while the old key's is still running", async () => {
    const calls = []
    let finishOld
    const task = (key) => () => {
      calls.push(key)
      return key === 'A' ? new Promise((r) => (finishOld = r)) : Promise.resolve()
    }
    const { result, rerender } = renderHook(({ k }) => useCoalescedRunner(task(k), 300, k), { initialProps: { k: 'A' } })
    const runnerA = result.current
    act(() => runnerA.now())
    expect(calls).toEqual(['A'])

    rerender({ k: 'B' })
    expect(result.current).not.toBe(runnerA)
    await act(async () => result.current.now())
    expect(calls).toEqual(['A', 'B'])

    // The old runner is disposed: finishing its task triggers no re-run.
    act(() => runnerA.now())
    await act(async () => finishOld())
    expect(calls).toEqual(['A', 'B'])
  })

  it('keeps the same runner while the key stays the same', () => {
    const { result, rerender } = renderHook(({ k }) => useCoalescedRunner(() => {}, 300, k), { initialProps: { k: 'A' } })
    const first = result.current
    rerender({ k: 'A' })
    expect(result.current).toBe(first)
  })
})
