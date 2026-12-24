import { formatMoney } from '../lib/currency'
import ReceiptStrip from './ReceiptStrip'

// The receipts being turned into a bill each (lib/receiptQueue.js), at the
// top of the new bill page and of a bill saved from them. `shownId` is the
// one on screen. A bill saved offline has no page to open yet.
export default function QueueStrip({ queue, shownId, disabled, onOpen }) {
  const entries = queue.receipts.map((receipt, i) => {
    const current = receipt.id === shownId
    const { label, status } = describe(receipt, current, i + 1)
    const canOpen = !current && (receipt.outcome !== 'saved' || receipt.bill.id)
    return {
      id: receipt.id,
      file: receipt.file,
      label,
      name: [`Receipt ${i + 1}`, ...status].join(', '),
      done: receipt.outcome === 'saved',
      current,
      disabled: disabled || !canOpen,
      onOpen: () => onOpen(receipt),
    }
  })
  return <ReceiptStrip entries={entries} />
}

function describe({ outcome, bill, scan }, current, number) {
  if (outcome === 'saved') {
    const amount = formatMoney(bill.total, bill.currency)
    return { label: amount, status: [bill.title, 'saved', amount] }
  }
  if (current) return { label: 'Now', status: ['now'] }
  if (outcome === 'skipped') return { label: 'Skipped', status: ['skipped'] }
  if (scan.state === 'failed') return { label: 'Not read', status: ['not read'] }
  return { label: number, status: [] }
}
