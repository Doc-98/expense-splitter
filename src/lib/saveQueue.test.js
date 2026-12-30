import { expect, it } from 'vitest'
import { createSaveQueue } from './saveQueue'

it('settles after every save, also one that failed', async () => {
  const saves = createSaveQueue()
  const done = []
  let finishFirst
  const first = saves.run(() => new Promise((resolve) => (finishFirst = resolve)))
  const second = saves.run(() => Promise.reject(new Error('no connection')))
  const settled = saves.settled().then(() => done.push('settled'))
  await expect(second).rejects.toThrow('no connection')
  expect(done).toEqual([])
  finishFirst('saved')
  expect(await first).toBe('saved')
  await settled
  expect(done).toEqual(['settled'])
})
