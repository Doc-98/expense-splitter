import { expect, it } from 'vitest'
import { createSaveQueue } from './saveQueue'

it('saves one at a time, in order, and settles after them all, also when one fails', async () => {
  const saves = createSaveQueue()
  const done = []
  let failFirst
  const first = saves.run(() => new Promise((_resolve, reject) => (failFirst = reject)))
  const second = saves.run(async () => {
    done.push('second')
    return 'saved'
  })
  const settled = saves.settled().then(() => done.push('settled'))
  await new Promise((resolve) => setTimeout(resolve))
  expect(done).toEqual([])
  failFirst(new Error('no connection'))
  await expect(first).rejects.toThrow('no connection')
  expect(await second).toBe('saved')
  await settled
  expect(done).toEqual(['second', 'settled'])
})

it('starts at once with nothing waiting', () => {
  const started = []
  createSaveQueue().run(async () => started.push('now'))
  expect(started).toEqual(['now'])
})
