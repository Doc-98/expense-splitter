import { useRef } from 'react'
import { RECEIPT_FILE_ACCEPT } from '../lib/receiptFile'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import ChooseFileButton from './ChooseFileButton'
import ReceiptDropArea from './ReceiptDropArea'
import { FileIcon, GalleryIcon, ScanIcon } from './icons'

// Camera, Gallery, File: three inputs because what opens depends on the
// input's own attributes. `capture` goes straight to the camera; images
// without it open the photo library; and anything beyond images makes
// phones drop their photo shortcuts, so files get their own.
// On a computer all three would open the same picker, so there it's one
// button, with a place to drop the file until there is one. `compact` is
// for swapping a receipt already added (ReceiptSwap.jsx); on a computer
// `onProblem` then gets the message about a wrong file.
const SOURCES = [
  { label: 'Camera', Icon: ScanIcon, accept: 'image/*', capture: 'environment' },
  { label: 'Gallery', Icon: GalleryIcon, accept: 'image/*' },
  { label: 'File', Icon: FileIcon, accept: RECEIPT_FILE_ACCEPT },
]

export default function PhotoSources({ onFile, onProblem, compact = false }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  if (computer) {
    if (!compact) return <ReceiptDropArea onFile={onFile} />
    return (
      <ChooseFileButton onFile={onFile} onProblem={onProblem}>
        Choose another file
      </ChooseFileButton>
    )
  }
  const buttons = (
    <div className={`photo-sources ${compact ? 'is-compact' : ''}`}>
      {SOURCES.map((source) => (
        <PhotoSource key={source.label} {...source} onFile={onFile} />
      ))}
    </div>
  )
  if (compact) return buttons
  return (
    <div className="photo-empty">
      <p>Got the receipt? Scan it and the items fill in for you.</p>
      {buttons}
    </div>
  )
}

function PhotoSource({ label, Icon, accept, capture, onFile }) {
  const inputRef = useRef(null)
  function handleChange(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow choosing the same file again
    if (file) onFile(file)
  }
  return (
    <>
      <button type="button" onClick={() => inputRef.current.click()}>
        <Icon size={20} />
        {label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        capture={capture}
        onChange={handleChange}
        aria-label={`Receipt from ${label.toLowerCase()}`}
        hidden
      />
    </>
  )
}
