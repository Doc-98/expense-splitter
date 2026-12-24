import { useRef } from 'react'
import { RECEIPT_FILE_ACCEPT, pickReceiptFiles } from '../lib/receiptFile'
import { COMPUTER_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import ChooseFileButton from './ChooseFileButton'
import ReceiptDropArea from './ReceiptDropArea'
import { FileIcon, GalleryIcon, ScanIcon } from './icons'

// Camera, Gallery, File: three inputs because what opens depends on the
// input's own attributes. `capture` goes straight to the camera; images
// without it open the photo library; and anything beyond images makes
// phones drop their photo shortcuts, so files get their own. The camera
// takes one photo at a time, the others several files, up to `room`.
// On a computer all three would open the same picker, so there it's one
// button, with a place to drop the file until there is one. `compact` is
// for swapping a receipt already added (ReceiptSwap.jsx); `onProblem`
// gets a message about files that couldn't be added.
const SOURCES = [
  { label: 'Camera', Icon: ScanIcon, accept: 'image/*', capture: 'environment' },
  { label: 'Gallery', Icon: GalleryIcon, accept: 'image/*' },
  { label: 'File', Icon: FileIcon, accept: RECEIPT_FILE_ACCEPT },
]

export default function PhotoSources({ onFiles, onProblem, room, compact = false }) {
  const computer = useMediaQuery(COMPUTER_QUERY)
  if (computer) {
    if (!compact) return <ReceiptDropArea onFiles={onFiles} onProblem={onProblem} />
    return (
      <ChooseFileButton room={room} onFiles={onFiles} onProblem={onProblem}>
        Choose another file
      </ChooseFileButton>
    )
  }
  const buttons = <PhotoButtons compact={compact} room={room} onFiles={onFiles} onProblem={onProblem} />
  if (compact) return buttons
  return (
    <div className="photo-empty">
      <p>Got the receipt? Scan it and the items fill in for you.</p>
      {buttons}
    </div>
  )
}

export function PhotoButtons({ compact = false, room, onFiles, onProblem }) {
  function handleFiles(chosen) {
    const { files, problem } = pickReceiptFiles(chosen, { room, check: false })
    onProblem(problem)
    if (files.length) onFiles(files)
  }
  return (
    <div className={`photo-sources ${compact ? 'is-compact' : ''}`}>
      {SOURCES.map((source) => (
        <PhotoSource key={source.label} {...source} multiple={!source.capture && room !== 1} onFiles={handleFiles} />
      ))}
    </div>
  )
}

function PhotoSource({ label, Icon, accept, capture, multiple, onFiles }) {
  const inputRef = useRef(null)
  function handleChange(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = '' // allow choosing the same file again
    if (files.length) onFiles(files)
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
        multiple={multiple}
        onChange={handleChange}
        aria-label={`Receipt from ${label.toLowerCase()}`}
        hidden
      />
    </>
  )
}
