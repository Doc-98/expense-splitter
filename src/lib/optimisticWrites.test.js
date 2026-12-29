import { describe, expect, it, vi } from 'vitest'
import { createOptimisticWrites } from './optimisticWrites'

function setUp(start) {
  const write = createOptimisticWrites()
  const page = { ...start }
  const show = (patch) => Object.assign(page, patch)
  const change = (patch, send) => write('bill', { before: page, patch, show, send })
  return { page, change }
}
const ok = async () => {}
const fails = async () => {
  throw new Error('No connection')
}

describe('createOptimisticWrites', () => {
  it('shows a change before it is saved, and keeps it', async () => {
    const { page, change } = setUp({ note: 'A' })
    const saving = change({ note: 'B' }, ok)
    expect(page.note).toBe('B')
    expect(await saving).toEqual({ idle: true, error: undefined })
    expect(page.note).toBe('B')
  })

  it('puts back only what failed', async () => {
    const { page, change } = setUp({ note: 'A', title: 'Pizza' })
    const [note, title] = await Promise.all([change({ note: 'B' }, fails), change({ title: 'Pasta' }, ok)])
    expect(note.error.message).toBe('No connection')
    expect(title.error).toBeUndefined()
    expect(page).toEqual({ note: 'A', title: 'Pasta' })
  })

  it('leaves a newer change alone when an older one fails', async () => {
    const { page, change } = setUp({ note: 'A' })
    await Promise.all([change({ note: 'B' }, fails), change({ note: 'C' }, ok)])
    expect(page.note).toBe('C')
  })

  it('goes back to the last one saved, not to one that failed', async () => {
    const first = setUp({ note: 'A' })
    await Promise.all([first.change({ note: 'B' }, fails), first.change({ note: 'C' }, fails)])
    expect(first.page.note).toBe('A')
    const second = setUp({ note: 'A' })
    await Promise.all([second.change({ note: 'B' }, ok), second.change({ note: 'C' }, fails)])
    expect(second.page.note).toBe('B')
  })

  it('sends them one after another', async () => {
    const { change } = setUp({ note: 'A' })
    let release
    const second = vi.fn(ok)
    const first = change({ note: 'B' }, () => new Promise((resolve) => (release = resolve)))
    const last = change({ note: 'C' }, second)
    await Promise.resolve()
    expect(second).not.toHaveBeenCalled()
    release()
    await Promise.all([first, last])
    expect(second).toHaveBeenCalled()
  })
})
