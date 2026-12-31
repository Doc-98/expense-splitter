import { useEffect, useRef, useState } from 'react'
import { couldBeClearer } from '../lib/itemNames'
import { namingServiceName, suggestNames } from '../lib/receipt-parsing/suggestNames'
import { useEscapeKey } from '../lib/useEscapeKey'
import { slideAway } from '../lib/slideAway'
import { SuggestedIcon } from './icons'

// Above a bill's items: the names an AI suggested, to check together (each
// item's own sheet does it too, see ItemSheet). After Free OCR (`offer`), which reads
// names as printed, a button asks an AI service for clearer ones first.
//
// `onKeep(items)` and `onPrinted(items)` decide on names; `onSuggest([{ item,
// name }])` gets what the service came up with.
export default function ItemNames({ items, offer, onKeep, onPrinted, onSuggest, disabled = false }) {
  const [checking, setChecking] = useState(false)
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(() => new Set())
  const [message, setMessage] = useState(null)
  // Items can change, and the page close, while a service thinks.
  const latestRef = useRef(null)
  useEffect(() => {
    latestRef.current = { items, onSuggest }
    return () => {
      latestRef.current = null
    }
  })

  const suggested = items.filter((it) => it.name_suggested && it.printed_name)
  // Closed once the last one is decided, not waiting for the next.
  if (checking && !suggested.length) setChecking(false)
  const service = offer ? namingServiceName() : null
  const unclear = service ? items.filter((it) => !it.named && !it.asRead && !asked.has(it.id) && couldBeClearer(it)) : []

  async function ask() {
    setAsking(true)
    setMessage(null)
    try {
      const names = await suggestNames(unclear.map((it) => it.printed_name))
      if (!latestRef.current) return
      const byId = new Map(unclear.map((it, i) => [it.id, { before: it.name, name: names[i] }]))
      const found = latestRef.current.items.flatMap((item) => {
        const answer = byId.get(item.id)
        return answer?.name && answer.before === item.name ? [{ item, name: answer.name }] : []
      })
      setAsked((before) => new Set([...before, ...byId.keys()]))
      if (found.length) latestRef.current.onSuggest(found)
      else setMessage(`${service} had no clearer names for these.`)
    } catch (err) {
      setMessage(err.message || "Couldn't get clearer names.")
    } finally {
      setAsking(false)
    }
  }

  return (
    <>
      {suggested.length > 0 && (
        <div className="name-check">
          <SuggestedIcon size={18} />
          <span className="name-check-text" role="status">
            {suggested.length === 1 ? '1 name suggested' : `${suggested.length} names suggested`}
          </span>
          <button type="button" className="btn-primary" disabled={disabled} onClick={() => setChecking(true)}>
            Check
          </button>
        </div>
      )}
      {(unclear.length > 0 || asking) && (
        <div className="name-ask">
          <button type="button" className="btn-secondary" disabled={disabled || asking} onClick={ask}>
            <SuggestedIcon size={18} />
            {asking ? 'Finding clearer names…' : 'Make names readable'}
          </button>
          <p className="muted">Sends only the item names to {service}.</p>
        </div>
      )}
      {message && (
        <p className="muted name-ask-result" role="status">
          {message}
        </p>
      )}
      {checking && (
        <NamesSheet items={suggested} onKeep={onKeep} onPrinted={onPrinted} onClose={() => setChecking(false)} disabled={disabled} />
      )}
    </>
  )
}

function NamesSheet({ items, onKeep, onPrinted, onClose, disabled }) {
  useEscapeKey(onClose, true)
  const panelRef = useRef(null)
  // Back to Check, or to the list once that's gone with the last name.
  useEffect(() => {
    const before = document.activeElement
    return () => {
      const back = before?.isConnected && before !== document.body ? before : document.querySelector('.slip-item-row')
      back?.focus({ preventScroll: true, focusVisible: false })
    }
  }, [])
  // Deciding on one takes its buttons away, so back to the panel.
  useEffect(() => panelRef.current?.focus(), [items.length])

  return (
    <div className="sheet-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet-panel names-sheet" role="dialog" aria-modal="true" aria-labelledby="names-sheet-title" tabIndex={-1} ref={panelRef}>
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="names-sheet-title">Check the names</h2>
        <p>The next scan uses what you choose here.</p>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <span className="printed-name mono">{item.printed_name}</span>
              <span className="names-sheet-name">{item.name}</span>
              <NameChoice item={item} onKeep={() => onKeep([item])} onPrinted={() => onPrinted([item])} disabled={disabled} />
            </li>
          ))}
        </ul>
        <div className="names-sheet-actions">
          {items.length > 1 ? (
            <>
              <button type="button" className="btn-secondary" disabled={disabled} onClick={() => onPrinted(items)}>
                Use all printed
              </button>
              <button type="button" className="btn-primary" disabled={disabled} onClick={() => onKeep(items)}>
                Keep all
              </button>
            </>
          ) : (
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function NameChoice({ item, onKeep, onPrinted, disabled }) {
  return (
    <div className="name-choice">
      <button type="button" className="btn-secondary" disabled={disabled} onClick={onPrinted} aria-label={`Use printed: ${item.printed_name}`}>
        Use printed
      </button>
      <button type="button" className="btn-secondary" disabled={disabled} onClick={onKeep} aria-label={`Keep name: ${item.name}`}>
        Keep name
      </button>
    </div>
  )
}
