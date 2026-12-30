import { useRef } from 'react'
import { arcFrames, playMotion, useSidesMotion } from '../lib/playMotion'
import { PaymentAmount, PaymentNote, PersonFace } from './PaymentParts'
import { ArrowRightIcon, ChevronIcon } from './icons'

const EASE = 'cubic-bezier(.4,0,.2,1)'
const SPRING = 'cubic-bezier(.2,1.4,.4,1)'

// Record a payment, face to face: who paid on the left, who got it on the
// right, and the money between them.
export default function PaymentFaces({ form }) {
  const fromRef = useRef(null)
  const toRef = useRef(null)
  const turns = useRef(0)
  const arrowRef = useRef(null)

  useSidesMotion(form, {
    // They change places round the arrow, which turns.
    onSwap: () => {
      const apart = (toRef.current?.getBoundingClientRect().x ?? 0) - (fromRef.current?.getBoundingClientRect().x ?? 0)
      playMotion(fromRef.current, arcFrames(apart, 0, -26, 1.06), { duration: 460, easing: EASE })
      playMotion(toRef.current, arcFrames(-apart, 0, 26, 0.92), { duration: 460, easing: EASE })
      turns.current += 1
      if (arrowRef.current) arrowRef.current.style.transform = `rotate(${turns.current * 360}deg)`
    },
    onFill: (side) =>
      playMotion((side === 'from' ? fromRef : toRef).current?.firstChild, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none' }], {
        duration: 340,
        easing: SPRING,
      }),
  })

  return (
    <>
      <div className="pay-duel">
        <span className="pay-wire" aria-hidden="true" />
        <Side form={form} side="from" title="Paid" moves={fromRef} />
        <button
          type="button"
          className="pay-swap"
          aria-label="Swap who paid and who got it"
          disabled={!form.from && !form.to}
          onClick={form.onSwap}
        >
          <span ref={arrowRef}>
            <ArrowRightIcon size={20} />
          </span>
        </button>
        <Side form={form} side="to" title="Got it" moves={toRef} />
        {form.sent && (
          <span className="pay-toss" aria-hidden="true">
            <span className="pay-coin mono">{form.format(form.value)}</span>
          </span>
        )}
      </div>
      <PaymentAmount form={form} />
      <PaymentNote form={form} />
    </>
  )
}

function Side({ form, side, title, moves }) {
  const id = form[side]
  const person = form.personOf(id)
  const did = side === 'from' ? 'paid' : 'got it'
  return (
    <button
      type="button"
      className={`pay-side is-${side}`}
      aria-haspopup="dialog"
      aria-label={person ? `${form.nameOf(id)} ${did}. Change` : `Choose who ${did}`}
      onClick={() => form.onAsk(side)}
    >
      <span className="pay-side-title">{title}</span>
      <span className="pay-person" ref={moves}>
        <span className="pay-person-face">
          <PersonFace person={person} isOn={id !== '' && id === form.me} size={40} />
        </span>
        <span className="pay-person-name">
          <span>{person ? form.nameOf(id) : 'Choose'}</span>
          <ChevronIcon size={14} />
        </span>
      </span>
    </button>
  )
}
