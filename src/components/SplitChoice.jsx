import { useEffect, useRef, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { prefersReducedMotion } from '../lib/reducedMotion'

const CARD_LEAVES_MS = 260

// How a bill is split: one total shared equally, or item by item. Asked
// once, with two cards; from then on it's a switch.

export function SplitQuestion({ onChoose }) {
  const { symbol } = useCurrency()
  const [chosen, setChosen] = useState(null)
  const onChooseRef = useRef(onChoose)
  useEffect(() => {
    onChooseRef.current = onChoose
  })
  useEffect(() => {
    if (!chosen) return
    const timer = setTimeout(() => onChooseRef.current(chosen), prefersReducedMotion() ? 0 : CARD_LEAVES_MS)
    return () => clearTimeout(timer)
  }, [chosen])
  const card = (how, picture, title, what, when) => (
    <button
      type="button"
      className={`split-card ${chosen === how ? 'is-chosen' : chosen ? 'is-leaving' : ''}`}
      aria-pressed={chosen === how}
      onClick={() => setChosen((current) => current ?? how)}
    >
      <span className="split-card-picture" aria-hidden="true">
        {picture}
      </span>
      <span className="split-card-words">
        <span className="split-card-title">{title}</span>
        <span>{what}</span> <span>{when}</span>
      </span>
    </button>
  )
  return (
    <section className="split-question" aria-labelledby="split-question-title">
      <h2 id="split-question-title">How do you want to split it?</h2>
      {card(
        'total',
        <>
          <b className="mono">{symbol}48</b>
          <span className="mini-bar">
            <i className="is-you">A</i>
            <i>M</i>
            <i>L</i>
          </span>
        </>,
        'Split the total',
        'One amount, shared equally.',
        'Rent, a taxi, a pizza night.'
      )}
      {card(
        'items',
        [['A', 'M'], ['L'], ['A', 'M', 'L']].map((who, i) => (
          <span key={i} className="mini-item">
            <i />
            {who.map((letter) => (
              <b key={letter} className={letter === 'A' ? 'is-you' : undefined}>
                {letter}
              </b>
            ))}
          </span>
        )),
        'Split by item',
        'Each item has its own people.',
        'Groceries, or when shares differ.'
      )}
    </section>
  )
}

// `alone`: nobody to split it with, so it's only about listing items or not.
export function SplitSwitch({ how, onChange, alone = false, disabled = false }) {
  return (
    <div className="split-switch" role="group" aria-label={alone ? 'How to enter it' : "How it's split"}>
      <span className={`split-switch-thumb ${how === 'items' ? 'is-second' : ''}`} aria-hidden="true" />
      {[
        ['total', alone ? 'One amount' : 'Split the total'],
        ['items', alone ? 'List the items' : 'Split by item'],
      ].map(([value, label]) => (
        <button key={value} type="button" aria-pressed={how === value} disabled={disabled} onClick={() => how !== value && onChange(value)}>
          {label}
        </button>
      ))}
    </div>
  )
}
