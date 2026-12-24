import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addToQueue,
  clearQueue,
  getQueue,
  keepDraft,
  noteBillChange,
  openReceipt,
  settleReceipt,
  startQueue,
  stopReading,
} from './receiptQueue'

const { mockRead } = vi.hoisted(() => ({ mockRead: vi.fn() }))
vi.mock('./readReceipt', () => ({ readReceipt: mockRead }))

let answers
const settled = () => new Promise((resolve) => setTimeout(resolve))
const states = () => getQueue().receipts.map((r) => r.scan.state)
const outcomes = () => getQueue().receipts.map((r) => r.outcome)
const begin = (ids = ['a', 'b', 'c']) =>
  startQueue({ path: '/bills/new', userId: 'me', serviceId: 'spatial', carry: {}, receipts: ids.map((id) => ({ id, file: { name: id } })) })
const setOnline = (value) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)

beforeEach(() => {
  answers = {}
  mockRead.mockReset().mockImplementation(({ file }) => new Promise((resolve, reject) => (answers[file.name] = { resolve, reject })))
})
afterEach(() => {
  clearQueue()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('reading', () => {
  it('says which group it is for', () => {
    const categories = [{ id: 'c1', name: 'Food' }]
    startQueue({ path: '/bills/new', userId: 'me', serviceId: 'spatial', carry: {}, receipts: [{ id: 'a', file: { name: 'a' } }], group: { group: { id: 'g1' }, categories } })
    expect(mockRead.mock.calls[0][0]).toMatchObject({ groupId: 'g1', categories })
  })

  it('goes one at a time, and carries on after a failure', async () => {
    begin()
    expect(states()).toEqual(['reading', 'waiting', 'waiting'])
    answers.a.reject(new Error('Too dark'))
    await settled()
    expect(states()).toEqual(['failed', 'reading', 'waiting'])
    expect(getQueue().receipts[0].scan.error).toBe('Too dark')
    answers.b.resolve({ items: [{ name: 'Milk' }], total: 5 })
    await settled()
    expect(states()).toEqual(['failed', 'done', 'reading'])
    expect(getQueue().receipts[1].found).toEqual({ count: 1, total: 5, serviceId: 'spatial' })
  })

  it('keeps what is found so far, and stops the service with the reading', async () => {
    begin()
    const { onItems, signal } = mockRead.mock.calls[0][0]
    onItems([{ name: 'Milk' }])
    expect(getQueue().receipts[0].scan.soFar).toEqual([{ name: 'Milk' }])
    stopReading('a')
    expect(signal.aborted).toBe(true)
    onItems([{ name: 'Milk' }, { name: 'Bread' }])
    expect(getQueue().receipts[0].scan.soFar).toHaveLength(1)
    const second = mockRead.mock.calls[1][0].signal
    clearQueue()
    expect(second.aborted).toBe(true)
  })

  it('reads the open receipt before the others, and not a skipped one', async () => {
    begin(['a', 'b', 'c', 'd'])
    openReceipt('d')
    settleReceipt('b', 'skipped')
    answers.a.resolve({ items: [{}], total: 5 })
    await settled()
    expect(states()).toEqual(['done', 'waiting', 'waiting', 'reading'])
    answers.d.resolve({ items: [{}], total: 5 })
    await settled()
    expect(states()).toEqual(['done', 'waiting', 'reading', 'done'])
  })

  it('ignores the answer for one that was stopped, or after the queue is gone', async () => {
    begin()
    stopReading('a')
    expect(states()).toEqual(['choose', 'reading', 'waiting'])
    answers.a.resolve({ items: [{}], total: 5 })
    await settled()
    expect(states()).toEqual(['choose', 'reading', 'waiting'])
    clearQueue()
    answers.b.resolve({ items: [{}], total: 5 })
    await settled()
    expect(getQueue()).toBeNull()
    expect(mockRead).toHaveBeenCalledTimes(2)
  })

  it('stops reading one that is skipped, goes on to the next, and reads it if it comes back', async () => {
    begin(['a', 'b'])
    settleReceipt('a', 'skipped')
    expect(states()).toEqual(['waiting', 'reading'])
    answers.a.resolve({ items: [{}], total: 5 })
    await settled()
    expect(states()).toEqual(['waiting', 'reading'])
    answers.b.resolve({ items: [{}], total: 5 })
    await settled()
    expect(states()).toEqual(['waiting', 'done'])
    openReceipt('a')
    expect(states()).toEqual(['reading', 'done'])
  })

  it('waits for the connection to come back', async () => {
    begin()
    setOnline(false)
    answers.a.reject(new Error('Failed to fetch'))
    await settled()
    expect(states()).toEqual(['waiting', 'waiting', 'waiting'])
    setOnline(true)
    window.dispatchEvent(new Event('online'))
    expect(states()).toEqual(['reading', 'waiting', 'waiting'])
  })
})

describe('going through them', () => {
  it('moves to the next one open, then back to any left before it, then ends', () => {
    begin()
    openReceipt('b')
    settleReceipt('b', 'saved', { id: 'bill-b' })
    expect(getQueue().currentId).toBe('c')
    settleReceipt('c', 'skipped')
    expect(getQueue().currentId).toBe('a')
    settleReceipt('a', 'saved', { id: 'bill-a' })
    expect(getQueue().currentId).toBeNull()
    expect(outcomes()).toEqual(['saved', 'saved', 'skipped'])
  })

  it("doesn't move when one you've already left is saved, or bring back its draft", () => {
    begin()
    openReceipt('c')
    settleReceipt('a', 'saved', { id: 'bill-a' })
    expect(getQueue().currentId).toBe('c')
    keepDraft('a', { name: 'Old' })
    expect(getQueue().receipts[0].draft).toBeUndefined()
  })

  it('takes more at the end, and opens the first of them when it was finished', () => {
    begin(['a'])
    addToQueue([{ name: 'b' }])
    expect(getQueue().currentId).toBe('a')
    settleReceipt('a', 'skipped')
    settleReceipt(getQueue().currentId, 'skipped')
    addToQueue([{ name: 'c' }])
    expect(getQueue().receipts.at(-1).id).toBe(getQueue().currentId)
  })

  it('follows changes made on the saved bill', () => {
    begin()
    settleReceipt('a', 'saved', { id: 'bill-a', title: 'Shop', total: 5, currency: 'EUR' })
    noteBillChange('bill-a', { title: 'Shop', total: 7 })
    expect(getQueue().receipts[0].bill).toMatchObject({ total: 7, currency: 'EUR' })
    const before = getQueue()
    noteBillChange('bill-a', { title: 'Shop', total: 7 })
    noteBillChange('other', { total: 1 })
    expect(getQueue()).toBe(before)
  })
})
