import { useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { leftItems, leftName, priceOfLeft } from '../lib/picking'
import { round2 } from '../lib/money'
import { CheckIcon, FlagIcon } from './icons'
import { PickFace } from './PickFaces'

// On the bill page, once nobody is picking any more: what nobody picked, to
// say who had it. `onSettle(itemIds, personIds)`, with null for everyone,
// resolves to what went wrong, or null.
export default function PickLeft({ picking, myId, disabled = false, onSettle }) {
  const { format } = useCurrency()
  // The item somebody had, and who.
  const [open, setOpen] = useState(null)
  const [who, setWho] = useState([])
  const [settling, setSettling] = useState([])
  const left = leftItems(picking)
  const busy = disabled || settling.length > 0

  async function settle(ids, people = null) {
    setSettling(ids)
    const error = await onSettle(ids, people)
    setSettling([])
    if (!error) setOpen(null)
  }

  return (
    <section className="pick-left">
      <h2>
        <FlagIcon size={18} />
        Nobody picked {left.length === 1 ? 'this one' : `these ${left.length}`}
      </h2>
      <p>Everyone shares {left.length === 1 ? 'it' : 'them'} until you say who had {left.length === 1 ? 'it' : 'them'}.</p>
      <ul>
        {left.map((item) => (
          <li key={item.id} className={settling.includes(item.id) ? 'is-settling' : ''}>
            <div className="pick-left-item">
              <span className="pick-words">
                <span className="pick-item">{leftName(item)}</span>
                <span className="pick-note">{format(round2(priceOfLeft(item) / picking.people.length))} each for now</span>
              </span>
              <span className="mono">{format(round2(priceOfLeft(item)))}</span>
            </div>
            {open === item.id ? (
              <div className="pick-left-who">
                <div className={`pick-people ${picking.people.length > 6 ? 'is-many' : ''}`} role="group" aria-label={`Who had ${item.name}`}>
                  {picking.people.map((p) => {
                    const on = who.includes(p.id)
                    return (
                      <button key={p.id} type="button" aria-pressed={on} disabled={busy} onClick={() => setWho(on ? who.filter((id) => id !== p.id) : [...who, p.id])}>
                        <PickFace person={p} on={on} />
                        <span className="pick-name">{p.id === myId ? 'You' : p.name}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="pick-pair">
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => setOpen(null)}>
                    Cancel
                  </button>
                  <button type="button" className="btn-primary" disabled={busy || !who.length} onClick={() => settle([item.id], who)}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <div className="pick-pair">
                <button type="button" className="btn-secondary" disabled={busy} aria-label={`${item.name} was for everyone`} onClick={() => settle([item.id])}>
                  For everyone
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  aria-label={`Somebody had ${item.name}`}
                  onClick={() => {
                    setWho([])
                    setOpen(item.id)
                  }}
                >
                  Somebody had it
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {left.length > 1 && (
        <button type="button" className="btn-primary" disabled={busy} onClick={() => settle(left.map((item) => item.id))}>
          {left.length === 2 ? 'Both' : `All ${left.length}`} were for everyone
        </button>
      )}
    </section>
  )
}

// In its place, right after the last one.
export function PickSettled() {
  return (
    <section className="pick-left is-settled" role="status">
      <span className="face is-on" aria-hidden="true">
        <CheckIcon size={16} />
      </span>
      <span>
        <strong>Everything is settled</strong>
        <span className="pick-note">The link has stopped working.</span>
      </span>
    </section>
  )
}
