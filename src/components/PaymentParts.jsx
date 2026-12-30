import { useEffect, useState } from 'react'
import { rollFrom } from '../lib/rollingAmounts'
import { useCurrency } from '../context/CurrencyContext'
import AmountInput from './AmountInput'
import AvatarGlyph from './AvatarGlyph'
import RollingAmount from './RollingAmount'
import { CheckIcon } from './icons'

// What the three looks of Record a payment share. `form` is what the page
// hands each of them (see RecordPayment.jsx).

export function PersonFace({ person, isOn = false, size, className = '' }) {
  if (!person) {
    return (
      <span className={`face is-empty ${className}`} aria-hidden="true">
        ?
      </span>
    )
  }
  return (
    <span className={`face ${isOn ? 'is-on' : ''} ${person.active ? '' : 'is-former'} ${className}`} aria-hidden="true">
      <AvatarGlyph iconId={person.avatarIcon} name={person.name} size={size} />
    </span>
  )
}

// The amount, and its digits rolling to the new one after "All of it".
export function PaymentAmount({ form }) {
  const { symbol } = useCurrency()
  // How many figures wide it is, for the slip to fit them in.
  const figures = symbol.length + (form.amount.length || 4)
  return (
    <div className={`pay-amount ${form.fill ? 'is-filling' : ''}`} style={{ '--figures': figures }}>
      <AmountInput value={form.amount} onChange={form.onAmount} maxLength={14} />
      {form.fill && <Filling key={form.fill.from} from={rollFrom(form.fill.from, form.fill.to)} to={form.fill.to} />}
    </div>
  )
}

function Filling({ from, to }) {
  const [text, setText] = useState(from)
  useEffect(() => setText(to), [to])
  return (
    <span className={`split-total mono pay-amount-filling ${to.length > 9 ? 'is-long' : ''}`} aria-hidden="true">
      <RollingAmount text={text} />
    </span>
  )
}

// "All of it": the whole of what one owes the other.
export function AllOfIt({ form }) {
  if (form.owed === null || (form.value === form.owed && !form.fill)) return null
  return (
    <button type="button" className={`pay-pill ${form.fill ? 'is-used' : ''}`} inert={Boolean(form.fill)} onClick={form.onTakeAll}>
      All of it <span className="mono">{form.format(form.owed)}</span>
    </button>
  )
}

// What's still to choose, with the likely answers as buttons.
export function PaymentQuestion({ form }) {
  const { from, to, me, candidates, nameOf, personOf } = form
  let question = 'Who paid whom?'
  if (candidates.length > 0) {
    if (from) question = 'Paying back?'
    else question = to === me ? 'Paying you back?' : `Paying ${nameOf(to)} back?`
  } else if (from || to) {
    question = from ? 'Who got it?' : 'Who paid?'
  }
  return (
    <div className="pay-question">
      <p>{question}</p>
      {candidates.length > 0 && (
        <div className="pay-pills">
          {candidates.map((debt, i) => {
            const id = from ? debt.to : debt.from
            return (
              <button
                key={id}
                type="button"
                className="pay-pill has-face"
                style={{ '--order': i }}
                aria-label={`${nameOf(debt.from)} paid ${nameOf(debt.to, true)} ${form.format(debt.amount)}`}
                onClick={() => form.onCandidate(debt)}
              >
                <PersonFace person={personOf(id)} isOn={id === me} size={16} />
                {nameOf(id)} <span className="mono">{form.format(debt.amount)}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Under the amount: what it changes for whoever is paying, and "All of it".
export function PaymentNote({ form }) {
  if (!form.from || !form.to) return <PaymentQuestion form={form} />
  return (
    <div className="pay-note">
      <p role="status" ref={form.noteRef} tabIndex={-1}>
        {form.note?.even && <CheckIcon size={16} />}
        {form.note?.text}
      </p>
      <AllOfIt form={form} />
    </div>
  )
}
