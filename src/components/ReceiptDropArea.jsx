import { useState } from 'react'
import { useFileDrop } from '../lib/fileDrop'
import ChooseFileButton from './ChooseFileButton'
import { ReceiptIcon, UploadIcon } from './icons'

// Where the receipt goes on the new bill page on a computer: drop it here,
// or choose it. A phone gets the camera, gallery and file buttons instead
// (PhotoSources.jsx).
export default function ReceiptDropArea({ onFile }) {
  const [problem, setProblem] = useState(null)
  const { over, dropProps } = useFileDrop({ onFile, onProblem: setProblem })

  return (
    <>
      <div className={`photo-empty receipt-drop ${over ? 'is-over' : ''}`} {...dropProps}>
        <span className="empty-card-icon">{over ? <UploadIcon size={24} /> : <ReceiptIcon size={24} />}</span>
        {over ? (
          <p className="empty-card-title">Drop it to add the receipt</p>
        ) : (
          <>
            <p>Got the receipt? Drop it here and the items fill in for you.</p>
            <ChooseFileButton onFile={onFile} onProblem={setProblem}>
              Choose a file
            </ChooseFileButton>
            <p className="receipt-drop-hint">Photo, PDF or text</p>
          </>
        )}
      </div>
      {problem && !over && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}
