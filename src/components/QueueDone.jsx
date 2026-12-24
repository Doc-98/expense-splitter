import { useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { formatMoney } from '../lib/currency'
import { openReceipt } from '../lib/receiptQueue'
import { useQueueExit } from '../lib/useQueueExit'
import { useSafeBack } from '../lib/useSafeBack'
import { ReceiptThumb } from './ReceiptStrip'
import { ChevronIcon, CloseIcon } from './icons'

// After the last receipt of a queue: what was saved, to open and correct,
// and what was skipped, to add after all.
export default function QueueDone({ queue }) {
  const navigate = useNavigate()
  const { groupId } = useParams()
  const leave = useSafeBack(groupId ? `/groups/${groupId}` : '/')
  const stayingRef = useQueueExit()
  const headingRef = useRef(null)
  useEffect(() => headingRef.current.focus(), [])

  const saved = queue.receipts.filter((r) => r.outcome === 'saved').length

  return (
    <div className="page new-bill">
      <header className="page-header">
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={leave}>
          <CloseIcon />
        </button>
        <h1 ref={headingRef} tabIndex={-1}>
          All done
        </h1>
      </header>
      <p className="queue-summary">
        {saved === 0
          ? 'No bills were saved.'
          : `${saved} ${saved === 1 ? 'bill' : 'bills'} saved. Tap one to change it.`}
      </p>
      <ul className="queue-list">
        {queue.receipts.map((receipt, i) => (
          <li key={receipt.id}>
            <DoneRow
              receipt={receipt}
              number={i + 1}
              onOpen={() => {
                stayingRef.current = true
                navigate(`/groups/${receipt.bill.groupId}/bills/${receipt.bill.id}`, { replace: true })
              }}
              onAdd={() => {
                stayingRef.current = true
                openReceipt(receipt.id)
              }}
            />
          </li>
        ))}
      </ul>
      <div className="save-bar">
        <button type="button" className="btn-primary" onClick={leave}>
          Done
        </button>
      </div>
    </div>
  )
}

function DoneRow({ receipt, number, onOpen, onAdd }) {
  const { bill, file } = receipt
  const saved = receipt.outcome === 'saved'
  const row = (
    <>
      <span className="queue-thumb">
        <ReceiptThumb file={file} />
      </span>
      <span className="queue-text">
        <strong>{saved ? bill.title : `Receipt ${number}`}</strong>{' '}
        <span>{!saved ? 'Skipped' : bill.id ? 'Saved' : 'Saved offline, will sync later'}</span>
      </span>{' '}
      {saved && <span className="mono">{formatMoney(bill.total, bill.currency)}</span>}
    </>
  )
  if (saved && bill.id) {
    return (
      <button type="button" className="queue-row" onClick={onOpen}>
        {row}
        <ChevronIcon size={16} />
      </button>
    )
  }
  return (
    <div className="queue-row">
      {row}
      {!saved && (
        <button type="button" className="btn-link" aria-label={`Add it now, receipt ${number}`} onClick={onAdd}>
          Add it now
        </button>
      )}
    </div>
  )
}
