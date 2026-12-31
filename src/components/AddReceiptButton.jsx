import { useEffect, useRef, useState } from 'react'
import { RECEIPT_FILE_ACCEPT, pickReceiptFiles } from '../lib/receiptFile'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { useEscapeKey } from '../lib/useEscapeKey'
import { slideAway } from '../lib/slideAway'
import { PhotoButtons } from './PhotoSources'

// Adds more receipts to the ones already there: the file picker on a
// computer, a sheet with Camera, Gallery and File on a phone. `room` is how
// many more fit.
export default function AddReceiptButton({ className, label, room, disabled = false, onFiles, onProblem, children }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  const inputRef = useRef(null)
  const [choosing, setChoosing] = useState(false)

  function handleChange(e) {
    const chosen = Array.from(e.target.files || [])
    e.target.value = '' // allow choosing the same file again
    if (!chosen.length) return
    const { files, problem } = pickReceiptFiles(chosen, { room })
    onProblem(problem)
    if (files.length) onFiles(files)
  }

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup={computer ? undefined : 'dialog'}
        disabled={disabled}
        onClick={() => (computer ? inputRef.current.click() : setChoosing(true))}
      >
        {children}
      </button>
      {computer && (
        <input ref={inputRef} type="file" multiple={room > 1} accept={RECEIPT_FILE_ACCEPT} onChange={handleChange} aria-label="More receipt files" hidden />
      )}
      {choosing && (
        <AddReceiptsSheet
          room={room}
          onProblem={onProblem}
          onFiles={(files) => {
            setChoosing(false)
            onFiles(files)
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  )
}

function AddReceiptsSheet({ room, onFiles, onProblem, onClose }) {
  useEscapeKey(onClose, true)
  const panelRef = useRef(null)
  useEffect(() => {
    const opener = document.activeElement
    panelRef.current?.focus()
    return () => opener?.focus()
  }, [])
  return (
    <div className="sheet-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet-panel add-receipts" role="dialog" aria-modal="true" aria-labelledby="add-receipts-title" tabIndex={-1} ref={panelRef}>
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="add-receipts-title">{room > 1 ? 'Add receipts' : 'Add a receipt'}</h2>
        <PhotoButtons room={room} onFiles={onFiles} onProblem={onProblem} />
        <div className="sheet-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
