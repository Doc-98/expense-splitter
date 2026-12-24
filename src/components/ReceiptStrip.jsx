import { useEffect, useRef } from 'react'
import { useReceiptPreview } from '../lib/useReceiptPreview'
import { CheckIcon, CloseIcon, FileIcon } from './icons'

// Small pictures of several receipts in a row, scrolling sideways when they
// don't fit. Each entry: { id, file, label, name, done, current, onOpen,
// onRemove }. `name` is what a screen reader hears, `done` draws a tick,
// and with neither onOpen nor onRemove it's only a picture. `children` go
// at the end of the row.
export default function ReceiptStrip({ entries, children }) {
  return (
    <ul className="receipt-strip" aria-label="Receipts">
      {entries.map((entry) => (
        <StripEntry key={entry.id} {...entry} />
      ))}
      {children && <li className="strip-item">{children}</li>}
    </ul>
  )
}

function StripEntry({ file, label, name, done, current, disabled, onOpen, onRemove }) {
  const itemRef = useRef(null)
  useEffect(() => {
    if (current) itemRef.current.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [current])

  const picture = (
    <>
      <span className="strip-picture">
        <ReceiptThumb file={file} />
      </span>
      {done && (
        <span className="strip-mark is-done">
          <CheckIcon size={12} />
        </span>
      )}
      <span className="strip-label">{label}</span>
    </>
  )
  return (
    <li ref={itemRef} className={`strip-item ${current ? 'is-current' : ''} ${done ? 'is-done' : ''}`}>
      {onOpen ? (
        <button
          type="button"
          className="strip-open"
          aria-label={name}
          aria-current={current ? 'step' : undefined}
          disabled={disabled}
          onClick={onOpen}
        >
          {picture}
        </button>
      ) : (
        <span className="strip-open" role="img" aria-label={name}>
          {picture}
        </span>
      )}
      {onRemove && (
        <button type="button" className="strip-remove" aria-label={`Remove ${name.toLowerCase()}`} onClick={onRemove}>
          <span className="strip-mark">
            <CloseIcon size={12} />
          </span>
        </button>
      )}
    </li>
  )
}

export function ReceiptThumb({ file }) {
  const { url, failed, onError } = useReceiptPreview(file)
  if (failed) return <FileIcon size={20} />
  return url && <img src={url} alt="" onError={onError} />
}
