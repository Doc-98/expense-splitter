import { useRef } from 'react'
import { RECEIPT_FILE_ACCEPT } from '../lib/receiptFile'
import { FileIcon, GalleryIcon, ScanIcon } from './icons'

// Camera, Gallery, File: three inputs because what opens depends on the
// input's own attributes. `capture` goes straight to the camera; images
// without it open the photo library; and anything beyond images makes
// phones drop their photo shortcuts, so files get their own.
const SOURCES = [
  { label: 'Camera', Icon: ScanIcon, accept: 'image/*', capture: 'environment' },
  { label: 'Gallery', Icon: GalleryIcon, accept: 'image/*' },
  { label: 'File', Icon: FileIcon, accept: RECEIPT_FILE_ACCEPT },
]

export default function PhotoSources({ onFile, compact = false }) {
  return (
    <div className={`photo-sources ${compact ? 'is-compact' : ''}`}>
      {SOURCES.map((source) => (
        <PhotoSource key={source.label} {...source} onFile={onFile} />
      ))}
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
