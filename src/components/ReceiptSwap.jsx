import { useFileDrop } from '../lib/fileDrop'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import PhotoSources from './PhotoSources'
import ReceiptPhoto from './ReceiptPhoto'
import { UploadIcon } from './icons'

// The receipt already added to a new bill. On a computer another one can be
// dropped on it to take its place (`canDrop`: not while it's being read, or
// offline); `canChoose` also shows the buttons for that. A file that can't
// be a receipt gets a message and leaves the good one where it is. `room`
// is how many can be chosen at once.
export default function ReceiptSwap({ file, compact, canDrop, canChoose, room, onFiles, onProblem }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  const { over, dropProps } = useFileDrop({ onFiles, onProblem, room: room === 1 ? undefined : room, disabled: !computer || !canDrop })

  return (
    <div className="receipt-swap" {...dropProps}>
      <ReceiptPhoto file={file} compact={compact} />
      {canChoose && <PhotoSources compact room={room} onFiles={onFiles} onProblem={onProblem} />}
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
