import { useSyncExternalStore } from 'react'
import { isNavigatorOnline } from './onlineStatus'
import { readReceipt } from './readReceipt'
import { setReceiptSettings } from './receiptSettings'
import { generateUuid } from './uuid'

// Several receipts being turned into a bill each: which one the new bill
// page (pages/NewBill.jsx) is on, what's filled in on the others, and which
// bills are saved. It lives outside the page because it outlasts it: opening
// a saved bill to correct it is another page, and the receipts still waiting
// keep being read meanwhile. In memory only: closing the app loses the
// receipts not saved yet.
//
//   { id, path, userId, currentId, carry, receipts }
//
// `path`: the new bill page's address, where it can be picked up again.
// `currentId`: null once every receipt is saved or skipped. `carry`: group,
// payer and split for receipts not opened yet. Each receipt:
//
//   { id, file, serviceId, outcome, bill, draft, saving, saveError, scan, found }
//
// `outcome`: null, 'saved' (then `bill` is { id, groupId, title, total,
// currency }, id null for one saved offline) or 'skipped'. `draft`: what the
// page had filled in. `saving`: a save is on its way, even if its page was
// left; `saveError`: why the last one failed. `scan`: { state, run, items, soFar, progress, error }, where
// state is 'waiting', 'reading', 'done', 'failed', 'choose' (picking a
// service again) or 'typed' (typed in instead). `soFar`: the items found
// while it's being read.
let queue = null
let group = null // the one being filled in, as useNewBillGroup loaded it
let reading = null // the scan under way, { id, stopper }; dropped, its answer is ignored
const listeners = new Set()

function set(next) {
  queue = next
  listeners.forEach((listener) => listener())
}

function patch(id, change) {
  if (!queue?.receipts.some((r) => r.id === id)) return
  set({ ...queue, receipts: queue.receipts.map((r) => (r.id === id ? { ...r, ...change(r) } : r)) })
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getQueue() {
  return queue
}

export function useReceiptQueue() {
  return useSyncExternalStore(subscribe, getQueue)
}

// The queue a bill was saved from and its receipt there, for the bill page.
export function useQueuedBill(billId) {
  const current = useReceiptQueue()
  const receipt = billId && current?.receipts.find((r) => r.bill?.id === billId)
  return receipt ? { queue: current, receipt } : null
}

function newReceipt(file, serviceId, id = generateUuid()) {
  return {
    id,
    file,
    serviceId,
    outcome: null,
    bill: null,
    draft: null,
    saving: false,
    saveError: null,
    found: null,
    scan: { state: 'waiting', run: 0, items: null, soFar: [], progress: null, error: null },
  }
}

// `receipts`: [{ id, file }]. `draft`: what was already typed, for the first.
export function startQueue({ path, userId, receipts, serviceId, carry, group: loaded, draft }) {
  clearQueue()
  keepQueueGroup(loaded)
  setReceiptSettings({ lastScanStrategyId: serviceId })
  const list = receipts.map((r) => newReceipt(r.file, serviceId, r.id))
  list[0].draft = draft
  window.addEventListener('online', readNext)
  set({ id: generateUuid(), path, userId, currentId: list[0].id, carry, receipts: list })
  readNext()
}

function dropReading() {
  reading?.stopper.abort()
  reading = null
}

export function clearQueue() {
  dropReading()
  group = null
  window.removeEventListener('online', readNext)
  if (queue) set(null)
}

export function addToQueue(files) {
  if (!queue) return
  const serviceId = queue.receipts.at(-1).serviceId
  const added = files.map((file) => newReceipt(file, serviceId))
  set({ ...queue, currentId: queue.currentId ?? added[0].id, receipts: [...queue.receipts, ...added] })
  readNext()
}

// The group stays loaded from one receipt to the next, and its categories
// are offered to the scan service.
export function keepQueueGroup(loaded) {
  group = loaded
}

export function getQueueGroup() {
  return group
}

export function keepDraft(id, draft) {
  if (queue?.receipts.find((r) => r.id === id)?.outcome === 'saved') return
  patch(id, () => ({ draft }))
}

// The draft goes along, with the bill's id in it: whoever comes back to this
// receipt before the answer does can't save it as a second bill.
export function startSaving(id, draft) {
  patch(id, () => ({ draft, saving: true, saveError: null }))
}

export function failSaving(id, saveError) {
  patch(id, () => ({ saving: false, saveError }))
}

export function setCarry(carry) {
  if (queue) set({ ...queue, carry })
}

// Goes to a receipt that isn't saved; a skipped one is back in the line.
export function openReceipt(id) {
  patch(id, () => ({ outcome: null }))
  set({ ...queue, currentId: id })
  readNext()
}

// Saved or skipped: on to the next one still open, after this one first,
// then any left before it. If it was being read, that stops, so the next one
// doesn't wait for it; brought back, it's read again.
export function settleReceipt(id, outcome, bill = null) {
  if (!queue?.receipts.some((r) => r.id === id)) return
  patch(id, () => ({ outcome, bill, saving: false, saveError: null }))
  if (queue.currentId === id) {
    const at = queue.receipts.findIndex((r) => r.id === id)
    const next = [...queue.receipts.slice(at), ...queue.receipts.slice(0, at)].find((r) => !r.outcome)
    set({ ...queue, currentId: next?.id ?? null })
  }
  if (reading?.id === id) stopReading(id, 'waiting')
}

// A saved bill was changed on its own page.
export function noteBillChange(billId, change) {
  const receipt = queue?.receipts.find((r) => r.bill?.id === billId)
  if (!receipt || Object.keys(change).every((key) => receipt.bill[key] === change[key])) return
  patch(receipt.id, (r) => ({ bill: { ...r.bill, ...change } }))
}

// ---- Reading them, one at a time, the open one first

export function scanReceipt(id, serviceId) {
  setReceiptSettings({ lastScanStrategyId: serviceId })
  patch(id, (r) => ({ serviceId, scan: { ...r.scan, state: 'waiting', error: null } }))
  readNext()
}

export function replaceFile(id, file) {
  stopReading(id, 'choose', () => ({ file, found: null }))
}

// `state`: what the receipt's scan becomes, 'choose', 'typed' or 'waiting'.
export function stopReading(id, state = 'choose', more = () => ({})) {
  if (reading?.id === id) dropReading()
  patch(id, (r) => ({ ...more(r), scan: { ...r.scan, state, error: null } }))
  readNext()
}

async function readNext() {
  if (reading || !queue || !isNavigatorOnline()) return
  const waiting = queue.receipts.filter((r) => r.scan.state === 'waiting' && !r.outcome)
  const next = waiting.find((r) => r.id === queue.currentId) || waiting[0]
  if (!next) return
  const run = { id: next.id, stopper: new AbortController() }
  reading = run
  const isCurrent = () => reading === run
  const setScan = (change, more) => patch(next.id, (r) => ({ ...more, scan: { ...r.scan, ...change } }))
  setScan({ state: 'reading', progress: null, soFar: [] })
  try {
    const { items, total } = await readReceipt({
      file: next.file,
      serviceId: next.serviceId,
      groupId: group?.group?.id,
      categories: group?.categories || [],
      title: next.draft?.name,
      onProgress: (progress) => isCurrent() && setScan({ progress }),
      onItems: (soFar) => isCurrent() && setScan({ soFar }),
      signal: run.stopper.signal,
    })
    if (!isCurrent()) return
    setScan({ state: 'done', items, run: next.scan.run + 1 }, { found: { count: items.length, total, serviceId: next.serviceId } })
  } catch (err) {
    if (!isCurrent()) return
    // Lost the connection: it waits its turn again instead of failing.
    if (!isNavigatorOnline()) setScan({ state: 'waiting' })
    else setScan({ state: 'failed', error: err.message || 'Could not read that receipt.' })
  }
  reading = null
  readNext()
}
