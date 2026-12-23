import { useState } from 'react'
import { useFileDrop } from '../lib/fileDrop'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import PhotoSources from './PhotoSources'
import ReceiptPhoto from './ReceiptPhoto'
import { UploadIcon } from './icons'

// The receipt already added to a new bill. On a computer another one can be
// dropped on it to take its place (`canDrop`: not while it's being read, or
// offline); `canChoose` also shows the buttons for that. A file that can't
// be a receipt gets a message and leaves the good one where it is.
export default function ReceiptSwap({ file, compact, canDrop, canChoose, onFile }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  const [problem, setProblem] = useState(null)
  const { over, dropProps } = useFileDrop({ onFile, onProblem: setProblem, disabled: !computer || !canDrop })
  if (problem && !canDrop) setProblem(null)

  return (
    <div className="receipt-swap" {...dropProps}>
      <ReceiptPhoto file={file} compact={compact} />
      {canChoose && <PhotoSources compact onFile={onFile} onProblem={setProblem} />}
      {problem && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
      {over && (
        <div className="drop-zone">
          <span className="empty-card-icon">
            <UploadIcon size={24} />
          </span>
          <p className="empty-card-title">Drop it to replace the receipt</p>
        </div>
      )}
    </div>
  )
}
