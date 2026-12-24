import { useEffect, useState } from 'react'
import { serviceName, servicesForFiles } from './readReceipt'
import { replaceFile, scanReceipt, stopReading } from './receiptQueue'
import { pickService } from './useReceiptScan'

// One receipt of the queue, in the shape the new bill page gets from
// useReceiptScan. Null when the page isn't working through a queue.
//
// What was found is only handed to `onItems` once `ready`, when the group's
// categories are there to match against; until then it still counts as being
// read. `appliedRun` says which scan's items the page already has.
export function useQueuedReceipt({ receipt, ready, onItems }) {
  const [pickedId, setPickedId] = useState(receipt?.draft?.serviceId ?? null)
  const [appliedRun, setAppliedRun] = useState(receipt?.draft?.appliedRun ?? 0)
  const scan = receipt?.scan
  const pending = scan?.state === 'done' && scan.run !== appliedRun

  useEffect(() => {
    if (!pending || !ready) return
    onItems(scan.items, receipt.id)
    setAppliedRun(scan.run)
  }, [pending, ready, scan, receipt?.id, onItems])

  if (!receipt) return null
  const services = servicesForFiles([receipt.file])
  const service = pickService(services, pickedId ?? receipt.serviceId)
  const reading = pending || scan.state === 'waiting' || scan.state === 'reading'
  return {
    receipts: [{ ...receipt, total: receipt.found?.total ?? null }],
    phase: reading ? 'reading' : scan.state === 'typed' ? 'skipped' : scan.state,
    waiting: scan.state === 'waiting',
    readingId: receipt.id,
    progress: scan.progress,
    soFar: scan.state === 'waiting' ? [] : scan.soFar,
    error: scan.error,
    found: receipt.found && { count: receipt.found.count, name: serviceName(receipt.found.serviceId) },
    services,
    service,
    readBy: serviceName(receipt.serviceId),
    appliedRun,
    replaceWith: ([file]) => replaceFile(receipt.id, file),
    selectService: setPickedId,
    scan: () => scanReceipt(receipt.id, service.id),
    stop: () => stopReading(receipt.id),
    scanAgain: () => stopReading(receipt.id),
    skip: () => stopReading(receipt.id, receipt.found ? 'done' : 'typed'),
  }
}
