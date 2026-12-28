import { useState } from 'react'
import { useFileDrop } from '../lib/fileDrop'
import { groupViewCache } from '../lib/groupViewCache'
import { GROUPS_LIST_CACHE_KEY, groupsListCache } from '../lib/groupsListCache'
import { useOnlineStatus } from '../lib/onlineStatus'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { usePageArrived } from '../lib/usePageArrived'
import { useStartBillFromReceipts } from '../lib/useStartBillFromReceipt'
import EmptyState from './EmptyState'
import { ReceiptIcon, UploadIcon } from './icons'

// The right side of a wide group page while no bill is open. All of it, not
// just the card, takes receipts dropped from the computer and starts a new
// bill in this group with them.
export default function NoBillOpen({ groupId }) {
  usePageArrived()
  const { isOnline } = useOnlineStatus()
  const canDrop = useMediaQuery(COMPUTER_QUERY) && isOnline
  const startFromReceipts = useStartBillFromReceipts(groupId)
  const [problem, setProblem] = useState(null)
  const { over, dropProps } = useFileDrop({ onFiles: startFromReceipts, onProblem: setProblem, disabled: !canDrop, room: Infinity })
  const knownGroup = groupViewCache.get(groupId)?.group || groupsListCache.get(GROUPS_LIST_CACHE_KEY)?.find((g) => g.id === groupId)
  const groupName = knownGroup?.name

  return (
    <div className="drop-pane" {...dropProps}>
      <div className="page">
        <EmptyState icon={ReceiptIcon} title="No bill open">
          {canDrop
            ? 'Pick a bill from the list, or drop a receipt here to start a new one.'
            : 'Pick a bill from the list to see and edit it here, or add a new one.'}
        </EmptyState>
        {problem && (
          <p className="status-error" role="alert">
            {problem}
          </p>
        )}
      </div>
      {over && (
        <div className="drop-zone">
          <span className="empty-card-icon">
            <UploadIcon size={24} />
          </span>
          <p className="empty-card-title">Drop it to start a new bill</p>
          {groupName && <p className="empty-card-text">In {groupName}</p>}
        </div>
      )}
    </div>
  )
}
