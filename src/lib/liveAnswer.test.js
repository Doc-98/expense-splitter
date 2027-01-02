import { describe, expect, it, vi } from 'vitest'
import { createLiveAnswer } from './liveAnswer'

const later = () => {
  let settle
  const promise = new Promise((resolve, reject) => (settle = { resolve, reject }))
  return { promise, ...settle }
}
const add = (n) => (list) => [...list, n]
const tick = () => new Promise((resolve) => setTimeout(resolve))

async function start(first = []) {
  const shown = []
  const ask = vi.fn(async () => first)
  const live = createLiveAnswer({ ask, show: (answer, waiting) => shown.push([answer, waiting]) })
  await live.load()
  return { live, ask, last: () => shown.at(-1) }
}

describe('createLiveAnswer', () => {
  it('shows a change at once and keeps it once it is saved', async () => {
    const { live, last } = await start([1])
    const saving = later()
    const done = live.save(add(2), () => saving.promise)
    expect(last()).toEqual([[1, 2], 1])
    saving.resolve([1, 2])
    expect(await done).toBeNull()
    expect(last()).toEqual([[1, 2], 0])
  })

  it('takes a change back that could not be saved, and only that one', async () => {
    const { live, last } = await start([1])
    const first = live.save(add(2), async () => {
      throw new Error('no')
    })
    const second = live.save(add(3), async () => [1, 3])
    expect(last()[0]).toEqual([1, 2, 3])
    expect((await first).message).toBe('no')
    expect(await second).toBeNull()
    expect(last()).toEqual([[1, 3], 0])
  })

  it('saves one after another, and shows what others did in between', async () => {
    const { live, last } = await start([])
    const first = later()
    const send = vi.fn(async () => [1, 9, 2])
    const a = live.save(add(1), () => first.promise)
    const b = live.save(add(2), send)
    await tick()
    expect(send).not.toHaveBeenCalled()
    first.resolve([1, 9])
    await a
    expect(last()[0]).toEqual([1, 9, 2])
    await b
    expect(last()).toEqual([[1, 9, 2], 0])
  })

  it('never shows an answer that is older than what was saved', async () => {
    const { live, ask, last } = await start([])
    const old = later()
    ask.mockReturnValueOnce(old.promise)
    const loading = live.load()
    await live.save(add(1), async () => [1])
    ask.mockResolvedValue([1, 7])
    old.resolve([])
    await loading
    expect(last()[0]).toEqual([1, 7])
  })

  it('asks again once everything is saved, when an answer came in between', async () => {
    const { live, ask, last } = await start([])
    const saving = later()
    const done = live.save(add(1), () => saving.promise)
    ask.mockResolvedValue([1, 5])
    await live.load()
    expect(last()[0]).toEqual([1])
    saving.resolve([1])
    await done
    await tick()
    expect(last()).toEqual([[1, 5], 0])
  })

  it('has nothing to change when there is nothing', async () => {
    const { live, last } = await start(null)
    await live.save(add(1), async () => null)
    expect(last()).toEqual([null, 0])
  })
})
