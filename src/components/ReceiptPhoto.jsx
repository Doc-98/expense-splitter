import { useEffect, useRef, useState } from 'react'
import { useEscapeKey } from '../lib/useEscapeKey'
import { useReceiptPreview } from '../lib/useReceiptPreview'
import { CloseIcon, ExpandIcon, FileIcon } from './icons'

// The receipt being added, kept in view while the bill is filled in, and
// full screen on tap to read the small print. A PDF shows its first page;
// a text file, or a photo this browser can't display (some phones' own
// formats), shows its name instead.
//
// With a `label` it's one line, a small picture beside "Photo 2" and "View
// photo", and with `growing` that line becomes the big picture where
// there's room for it beside the items.
export default function ReceiptPhoto({ file, compact = false, label, growing = false }) {
  const { url, failed, onError } = useReceiptPreview(file)
  const [open, setOpen] = useState(false)

  if (failed) {
    return (
      <div className="photo-file">
        <FileIcon size={24} />
        <span className="photo-file-name">{label ? `${label}: ${file.name}` : file.name}</span>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        className={label ? `photo-row ${growing ? 'is-growing' : ''}` : `photo-big ${compact ? 'is-compact' : ''}`}
        aria-label={label ? `View ${label.toLowerCase()}` : 'View full photo'}
        disabled={!url}
        onClick={() => setOpen(true)}
      >
        {url && <img src={url} alt="" onError={onError} />}
        {label && (
          <>
            <span className="photo-row-label">{label}</span>
            <span className="photo-row-hint">View photo</span>
          </>
        )}
        <span className="photo-round-btn photo-expand">
          <ExpandIcon size={18} />
        </span>
      </button>
      {open && url && <PhotoViewer url={url} onClose={() => setOpen(false)} />}
    </>
  )
}

// Tapping the photo zooms in and out; zoomed in, it scrolls.
function PhotoViewer({ url, onClose }) {
  const [zoomed, setZoomed] = useState(false)
  const closeRef = useRef(null)
  useEscapeKey(onClose, true)
  useEffect(() => {
    const opener = document.activeElement
    closeRef.current?.focus()
    return () => opener?.focus()
  }, [])

  return (
    <div className="photo-viewer" role="dialog" aria-modal="true" aria-label="Receipt photo" data-own-keys>
      <button
        type="button"
        className={`photo-viewer-image ${zoomed ? 'is-zoomed' : ''}`}
        aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
        onClick={() => setZoomed((z) => !z)}
      >
        <img src={url} alt="Your receipt" />
      </button>
      <button type="button" className="photo-round-btn photo-viewer-close" aria-label="Close photo" ref={closeRef} onClick={onClose}>
        <CloseIcon size={20} />
      </button>
    </div>
  )
}
