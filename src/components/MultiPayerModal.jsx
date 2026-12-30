import { useState } from 'react'
import { parseNumber } from '../lib/parseNumber'
import { validatePayerDraft } from '../lib/payerDraft'
import { useCurrency } from '../context/CurrencyContext'
import { slideAway } from '../lib/slideAway'

// Everything here is draft state, local to this component — nothing is
// written to the database until Confirm is clicked and passes validation.
// Canceling (or clicking the backdrop) just unmounts this component with
// its draft discarded; the bill's actual saved payer split is completely
// untouched either way.
//
// Despite the name, this is really just "assign amounts to a subset of
// members that must sum to a total" — genuinely the same shape whether
// it's who fronted a bill (the original use) or who's consuming it and
// how much of it is theirs (the Splitwise import review step's "Split
// unevenly…"). `title` is the one thing that differs between call sites;
// everything else about the interaction is identical either way.
export default function MultiPayerModal({ title = 'Multiple payers', members, billTotal, currentPayers, onConfirm, onCancel }) {
  const { format } = useCurrency()
  const [draft, setDraft] = useState(() => {
    const map = {}
    for (const p of currentPayers) map[p.member_id] = String(p.amount)
    return map
  })

  function toggle(memberId) {
    setDraft((d) => {
      const next = { ...d }
      if (memberId in next) delete next[memberId]
      else next[memberId] = ''
      return next
    })
  }

  function setAmount(memberId, value) {
    setDraft((d) => ({ ...d, [memberId]: value }))
  }

  const { roundedEntered, roundedBillTotal, remaining, hasAnyPayer, isValid } = validatePayerDraft(draft, billTotal)

  function handleConfirm() {
    if (!isValid) return
    onConfirm(Object.entries(draft).map(([member_id, amount]) => ({ member_id, amount: parseNumber(amount) || 0 })))
  }

  return (
    <div className="modal-backdrop" ref={slideAway} onClick={onCancel}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {members.map((m) => (
          <label key={m.id} className="payer-row">
            <input type="checkbox" checked={m.id in draft} onChange={() => toggle(m.id)} aria-label={m.name} />
            <span>{m.name}</span>
            <input
              type="text"
              inputMode="decimal"
              disabled={!(m.id in draft)}
              value={draft[m.id] ?? ''}
              onChange={(e) => setAmount(m.id, e.target.value)}
              placeholder="0.00"
              aria-label={`${m.name}'s amount`}
            />
          </label>
        ))}

        <p className="payer-total-row">
          Entered: <span className="mono">{format(roundedEntered)}</span> / Bill total:{' '}
          <span className="mono">{format(roundedBillTotal)}</span>
        </p>
        {!hasAnyPayer && <p className="status-error">Select at least one person.</p>}
        {hasAnyPayer && (
          <p className={`payer-remaining ${remaining < 0 ? 'is-over' : ''}`} role="status">
            {remaining === 0 ? (
              'Adds up to the total.'
            ) : (
              <>
                <span className="mono">{format(Math.abs(remaining))}</span> {remaining > 0 ? 'left' : 'too much'}
              </>
            )}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={!isValid} onClick={handleConfirm}>
            Confirm
          </button>
        </div>
      </div>
    </div>
  )
}
