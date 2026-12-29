import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { noteBillChange, openReceipt } from '../lib/receiptQueue'
import { useQueueExit } from '../lib/useQueueExit'
import QueueStrip from './QueueStrip'
import ReceiptPhoto from './ReceiptPhoto'

// Around a saved bill's page while the receipts it was added with are still
// being worked through (lib/receiptQueue.js): all of them at the top, this
// bill's photo to check it against, and the way back. `total` is null until
// the bill has loaded; `busy` while the bar at the bottom is the bill's own.
export default function QueuedBill({ queued, title, total, busy = false, children }) {
  const { queue, receipt } = queued
  const navigate = useNavigate()
  const stayingRef = useQueueExit()
  const number = (id) => queue.receipts.findIndex((r) => r.id === id) + 1

  const billId = receipt.bill.id
  useEffect(() => {
    if (title && total !== null) noteBillChange(billId, { title, total })
  }, [billId, title, total])

  function back() {
    stayingRef.current = true
    navigate(queue.path, { replace: true, state: { queue: true } })
  }

  function open(next) {
    if (next.outcome === 'saved') {
      stayingRef.current = true
      navigate(`/groups/${next.bill.groupId}/bills/${next.bill.id}`, { replace: true })
      return
    }
    openReceipt(next.id)
    back()
  }

  return (
    <>
      <QueueStrip queue={queue} shownId={receipt.id} onOpen={open} />
      <div className="queued-bill">
        <div className="queued-bill-cols">
          <div className="queued-bill-photo">
            <ReceiptPhoto file={receipt.file} label={`Receipt ${number(receipt.id)}`} growing />
          </div>
          <div className="queued-bill-main">{children}</div>
        </div>
      </div>
      {!busy && (
        <div className="save-bar">
          <button type="button" className="btn-primary" onClick={back}>
            {queue.currentId ? `Back to receipt ${number(queue.currentId)}` : 'Back to your receipts'}
          </button>
        </div>
      )}
    </>
  )
}
