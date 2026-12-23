import { useEffect, useRef, useState } from 'react'
import { parseReceipt, listScanServices, preferredScanServiceId } from './receipt-parsing'
import { fileToBase64, guessMediaType } from './receiptFile'
import { setReceiptSettings } from './receiptSettings'

// The receipt on the new bill page: the chosen file and where reading it
// has got to.
//
//   phase  'none'     no file yet
//          'choose'   file chosen, picking who reads it
//          'reading'  a service is on it
//          'done'     items found
//          'failed'   it couldn't be read; the file stays for another try
//          'skipped'  "Type it in instead": the file is only there to look at
//
// `onItems(parsedItems)` gets what was found. `categories` are the chosen
// group's, offered to the service so it can sort the items.
export function useReceiptScan({ initial, categories, onItems }) {
  const [file, setFile] = useState(initial?.file ?? null)
  const [phase, setPhase] = useState(initial?.file ? initial.phase || 'choose' : 'none')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [found, setFound] = useState(initial?.found ?? null) // { count, name }
  const [pickedId, setPickedId] = useState(initial?.serviceId ?? null)

  const services = listScanServices(file ? guessMediaType(file) : undefined)
  const picked = services.find((s) => s.id === pickedId && s.ready && !s.problem)
  const serviceId = picked ? picked.id : preferredScanServiceId(services)
  const service = services.find((s) => s.id === serviceId) || null

  // Bumped whenever the scan under way stops mattering (another photo,
  // Stop, leaving the page), so its answer is ignored when it arrives.
  const runRef = useRef(0)
  useEffect(() => () => void (runRef.current += 1), [])

  // The group, and so its categories, can change while a service reads: what
  // it finds goes to the page as it is then, not as it was at the tap.
  const onItemsRef = useRef(onItems)
  useEffect(() => {
    onItemsRef.current = onItems
  })

  function chooseFile(next) {
    runRef.current += 1
    setFile(next)
    setError(null)
    setPhase('choose')
  }

  async function scan() {
    if (!file || !service) return
    const run = ++runRef.current
    const isCurrent = () => runRef.current === run
    setPhase('reading')
    setProgress(null)
    setError(null)
    setReceiptSettings({ lastScanStrategyId: service.id })
    try {
      const base64 = await fileToBase64(file)
      const { items } = await parseReceipt(
        base64,
        guessMediaType(file),
        (p) => isCurrent() && setProgress(Math.round(p * 100)),
        categories.map((c) => c.name),
        service.id
      )
      if (!isCurrent()) return
      if (!items?.length) {
        throw new Error(`${service.name} couldn't find any items. Try another service, or take a sharper photo.`)
      }
      onItemsRef.current(items)
      setFound({ count: items.length, name: service.name })
      setPhase('done')
    } catch (err) {
      if (!isCurrent()) return
      setError(err.message || 'Could not read that receipt.')
      setPhase('failed')
    }
  }

  function stop() {
    runRef.current += 1
    setPhase('choose')
  }

  return {
    file,
    phase,
    progress,
    error,
    found,
    services,
    service,
    chooseFile,
    selectService: setPickedId,
    scan,
    stop,
    scanAgain: () => setPhase('choose'),
    skip: () => {
      setError(null)
      setPhase(found ? 'done' : 'skipped')
    },
  }
}
