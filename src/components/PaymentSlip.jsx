import { useEffect, useRef } from 'react'
import { balanceAfter, standing } from '../lib/payments'
import { arcFrames, playMotion, useSidesMotion } from '../lib/playMotion'
import { AllOfIt, PaymentAmount, PaymentQuestion } from './PaymentParts'
import ReceiptSlip from './ReceiptSlip'
import { SettleIcon } from './icons'

const EASE = 'cubic-bezier(.45,.05,.25,1)'

const placeOf = (element) => ({ x: element.offsetLeft, y: element.offsetTop })

// Record a payment as a slip that fills in: the sentence, the amount, and
// what it does to whoever paid.
export default function PaymentSlip({ form }) {
  const { from, to, value, balance, format, nameOf, personOf } = form
  const wordsRef = useRef(null)
  const placesRef = useRef([])
  const sumsRef = useRef(null)
  const arrowsRef = useRef(null)
  const turns = useRef(0)

  // Line by line, as if it had just been printed.
  function print(delay) {
    ;[...(sumsRef.current?.children ?? [])].forEach((line, i) =>
      playMotion(line, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], {
        duration: 300,
        delay: delay + i * 90,
        easing: 'ease-out',
        fill: 'backwards',
      })
    )
  }

  useSidesMotion(form, {
    // The names go round "paid" to each other's place.
    onSwap: () => {
      const words = [...wordsRef.current.children]
      const were = placesRef.current
      const [first, paid, last] = words.map((word, i) => {
        const now = placeOf(word)
        const was = were[words.length - 1 - i] ?? now
        return { x: was.x - now.x, y: was.y - now.y }
      })
      const options = { duration: 520, easing: EASE }
      playMotion(words[0], arcFrames(first.x, first.y, -34, 1.05), options)
      playMotion(words[1], arcFrames(paid.x, paid.y, 0), options)
      playMotion(words[2], arcFrames(last.x, last.y, 32, 0.9), options)
      turns.current += 1
      if (arrowsRef.current) arrowsRef.current.style.transform = `rotate(${turns.current * 180}deg)`
      print(220)
    },
    onFill: () => print(0),
  })
  // Where the words are now, for the next swap to start from.
  useEffect(() => {
    placesRef.current = [...wordsRef.current.children].map(placeOf)
  })

  const filled = form.fill?.to
  const printRef = useRef(print)
  useEffect(() => {
    if (filled) printRef.current(330)
  }, [filled])

  const word = (side) => {
    const id = form[side]
    const did = side === 'from' ? 'paid' : 'got it'
    return (
      <button
        type="button"
        className="pay-word"
        aria-haspopup="dialog"
        aria-label={personOf(id) ? `${nameOf(id)} ${did}. Change` : `Choose who ${did}`}
        onClick={() => form.onAsk(side)}
      >
        {id ? nameOf(id, side === 'to') : side === 'from' ? 'Who' : 'who'}
      </button>
    )
  }

  const known = from && balance !== null
  const who = { name: nameOf(from), isMe: from === form.me }
  const paying = value > 0
  const left = known && paying ? balanceAfter(balance, value) : balance

  return (
    <>
      <ReceiptSlip className="pay-slip">
        <div className="pay-slip-head mono">
          <span>{form.groupName}</span>
          <span>{new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        </div>
        <div className="pay-slip-who">
          <button
            type="button"
            className="pay-swap"
            aria-label="Swap who paid and who got it"
            disabled={!from && !to}
            onClick={form.onSwap}
          >
            <span ref={arrowsRef}>
              <SettleIcon size={20} />
            </span>
          </button>
          <p className="pay-sentence" ref={wordsRef}>
            {word('from')} <span>paid</span> {word('to')}
          </p>
        </div>
        <div className="pay-slip-amount">
          <span className="pay-slip-label">Amount</span>
          <PaymentAmount form={form} />
          {form.sent && (
            <span className="pay-stamp" aria-hidden="true">
              Paid
            </span>
          )}
        </div>
        <div className="pay-slip-all">
          <AllOfIt form={form} />
        </div>
        <div className="pay-sums mono" ref={sumsRef}>
          {known && (
            <p>
              <span>{standing(balance, who)}</span>
              <span>{format(Math.abs(balance))}</span>
            </p>
          )}
          <p>
            <span>This payment</span>
            <span>{paying ? `${known ? (balance < 0 ? '-' : '+') : ''}${format(value)}` : '–'}</span>
          </p>
          {known && (
            <p className="pay-sums-total" ref={form.noteRef} role="status" tabIndex={-1}>
              <span>{standing(left, { ...who, later: true })}</span>
              <span>{format(Math.abs(left))}</span>
            </p>
          )}
        </div>
      </ReceiptSlip>
      {(!from || !to) && <PaymentQuestion form={form} />}
    </>
  )
}
