import { useEffect, useRef, useState } from 'react'
import { fileToBase64, guessMediaType } from '../lib/receiptFile'
import { mediaKindFor } from '../lib/receipt-parsing/mediaKind'
import { renderPdfPageToImage } from '../lib/receipt-parsing/pdfText'
import { useEscapeKey } from '../lib/useEscapeKey'
import { CloseIcon, ExpandIcon, FileIcon } from './icons'

// The receipt being added, kept in view while the bill is filled in, and
// full screen on tap to read the small print. A PDF shows its first page;
// a text file, or a photo this browser can't display (some phones' own
// formats), shows its name instead.
export default function ReceiptPhoto({ file, compact = false }) {
  const [url, setUrl] = useState(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    let objectUrl = null
    setUrl(null)
    setFailed(false)
    const kind = mediaKindFor(guessMediaType(file))
    if (kind === 'image') {
      objectUrl = URL.createObjectURL(file)
      setUrl(objectUrl)
    } else if (kind === 'document') {
      renderFirstPage(file)
        .then((dataUrl) => !cancelled && setUrl(dataUrl))
        .catch(() => !cancelled && setFailed(true))
    } else {
      setFailed(true)
    }
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])

  if (failed) {
    return (
      <div className="photo-file">
        <FileIcon size={24} />
        <span className="photo-file-name">{file.name}</span>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        className={`photo-big ${compact ? 'is-compact' : ''}`}
        aria-label="View full photo"
        disabled={!url}
        onClick={() => setOpen(true)}
      >
        {url && <img src={url} alt="" onError={() => setFailed(true)} />}
        <span className="photo-round-btn photo-expand">
          <ExpandIcon size={18} />
        </span>
      </button>
      {open && url && <PhotoViewer url={url} onClose={() => setOpen(false)} />}
    </>
  )
}

async function renderFirstPage(file) {
  const { base64, mediaType } = await renderPdfPageToImage(await fileToBase64(file))
  return `data:${mediaType};base64,${base64}`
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
