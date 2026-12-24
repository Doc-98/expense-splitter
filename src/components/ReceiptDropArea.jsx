import { useFileDrop } from '../lib/fileDrop'
import { MAX_RECEIPTS } from '../lib/receiptFile'
import ChooseFileButton from './ChooseFileButton'
import { ReceiptIcon, UploadIcon } from './icons'

// Where the receipts go on the new bill page on a computer: drop them here,
// or choose them. A phone gets the camera, gallery and file buttons instead
// (PhotoSources.jsx).
export default function ReceiptDropArea({ onFiles, onProblem }) {
  const { over, dropProps } = useFileDrop({ onFiles, onProblem })

  return (
    <div className={`photo-empty receipt-drop ${over ? 'is-over' : ''}`} {...dropProps}>
      <span className="empty-card-icon">{over ? <UploadIcon size={24} /> : <ReceiptIcon size={24} />}</span>
      {over ? (
        <p className="empty-card-title">Drop it to add the receipt</p>
      ) : (
        <>
          <p>Got the receipt? Drop it here and the items fill in for you.</p>
          <ChooseFileButton onFiles={onFiles} onProblem={onProblem}>
            Choose a file
          </ChooseFileButton>
          <p className="receipt-drop-hint">Photos, PDFs or text, up to {MAX_RECEIPTS}</p>
        </>
      )}
    </div>
  )
}
