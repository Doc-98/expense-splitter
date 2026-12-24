import { useEffect, useRef, useState } from 'react'
import { preferredScanServiceId } from './receipt-parsing'
import { readReceipt, serviceName, servicesForFiles } from './readReceipt'
import { setReceiptSettings } from './receiptSettings'
import { generateUuid } from './uuid'

// `count`: items found in it, null until it has been read. `total`: the one
// printed on it, null if it wasn't found. `todo`: the next
// scan should read it. `error`: why the last one couldn't.
export function makeReceipt(file) {
  return { id: generateUuid(), file, count: null, total: null, todo: true, error: null }
}

// The receipts on the new bill page, all for one bill: the chosen files and
// where reading them has got to. (A bill for each is receiptQueue.js.)
//
//   phase  'none'     no file yet
//          'choose'   files chosen, picking who reads them
//          'reading'  a service is on them, one after another
//          'done'     items found, though maybe not in every one
//          'failed'   none could be read; the files stay for another try
//          'skipped'  "Type it in instead": the files are only there to look at
//
// `onItems(parsedItems, receiptId)` gets what was found in each.
// `groupId` and `categories` are the chosen group's, offered to the service so it can
// sort the items. `soFar`: what's been found in the one being read, to show
// meanwhile; what `onItems` gets replaces it.
export function useReceiptScan({ initial, groupId, categories, title, onItems }) {
  const [receipts, setReceipts] = useState(initial?.receipts ?? [])
  const [chosenPhase, setPhase] = useState(initial?.phase || 'choose')
  const [readingId, setReadingId] = useState(null)
  const [progress, setProgress] = useState(null)
  const [soFar, setSoFar] = useState([])
  const [error, setError] = useState(null)
  const [foundBy, setFoundBy] = useState(initial?.foundBy ?? null)
  const [pickedId, setPickedId] = useState(initial?.serviceId ?? null)
  const phase = receipts.length ? chosenPhase : 'none'

  const services = servicesForFiles(receipts.map((r) => r.file))
  const service = pickService(services, pickedId)

  // Aborted whenever the scan under way stops mattering (another photo, Stop,
  // leaving the page): the service is told to stop, and an answer that comes
  // anyway is ignored.
  const runRef = useRef(null)
  useEffect(() => () => runRef.current?.abort(), [])

  // The group, and so its categories, can change while a service reads: what
  // it finds goes to the page as it is then, not as it was at the tap.
  const latestRef = useRef({})
  useEffect(() => {
    latestRef.current = { onItems, groupId, categories, title }
  })

  function change(next) {
    runRef.current?.abort()
    setReceipts(next)
    setReadingId(null)
    setError(null)
    setPhase('choose')
  }

  async function read(chosen) {
    if (!service || !chosen.length) return
    runRef.current?.abort()
    const run = new AbortController()
    runRef.current = run
    const isCurrent = () => !run.signal.aborted
    setPhase('reading')
    setError(null)
    setReceiptSettings({ lastScanStrategyId: service.id })
    let anyRead = receipts.some((r) => r.count !== null && !chosen.includes(r))
    let problem = null
    for (const { id, file } of chosen) {
      setReadingId(id)
      setProgress(null)
      setSoFar([])
      try {
        const { items, total } = await readReceipt({
          file,
          serviceId: service.id,
          groupId: latestRef.current.groupId,
          categories: latestRef.current.categories,
          title: latestRef.current.title,
          onProgress: (p) => isCurrent() && setProgress(p),
          onItems: (found) => isCurrent() && setSoFar(found),
          signal: run.signal,
        })
        if (!isCurrent()) return
        latestRef.current.onItems(items, id)
        setReceipts((all) => all.map((r) => (r.id === id ? { ...r, count: items.length, total, todo: false, error: null } : r)))
        setFoundBy(service.id)
        anyRead = true
      } catch (err) {
        if (!isCurrent()) return
        const why = err.message || 'Could not read that receipt.'
        problem ??= why
        setReceipts((all) => all.map((r) => (r.id === id ? { ...r, error: why } : r)))
      }
    }
    setReadingId(null)
    setError(anyRead ? null : problem)
    setPhase(anyRead ? 'done' : 'failed')
  }

  const count = receipts.reduce((sum, r) => sum + (r.count || 0), 0)
  return {
    receipts,
    phase,
    readingId,
    progress,
    soFar,
    error,
    foundBy,
    found: count ? { count, name: serviceName(foundBy) } : null,
    services,
    service,
    replaceWith: (files) => change(files.map(makeReceipt)),
    add: (files) => change([...receipts, ...files.map(makeReceipt)]),
    remove: (id) => change(receipts.filter((r) => r.id !== id)),
    selectService: setPickedId,
    scan: () => read(receipts.filter((r) => r.todo)),
    readOne: (id) => read(receipts.filter((r) => r.id === id)),
    stop: () => {
      runRef.current?.abort()
      setReadingId(null)
      setPhase('choose')
    },
    scanAgain: () => {
      setReceipts((all) => all.map((r) => ({ ...r, todo: true })))
      setPhase('choose')
    },
    skip: () => {
      setError(null)
      setReceipts((all) => all.map((r) => ({ ...r, todo: r.count === null, error: r.count === null ? r.error : null })))
      setPhase(count ? 'done' : 'skipped')
    },
  }
}

// The service picked, as long as it can read these files, else the usual one.
export function pickService(services, pickedId) {
  const picked = services.find((s) => s.id === pickedId && s.ready && !s.problem)
  return picked || services.find((s) => s.id === preferredScanServiceId(services)) || null
}
