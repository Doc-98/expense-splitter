import { useEffect, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { AMOUNT_INPUT_PATTERN } from '../lib/parseNumber'
import { onePayer, payerAmounts, payerGap, payerHint, payersAreValid } from '../lib/payerSplit'
import { prefersReducedMotion } from '../lib/reducedMotion'
import AvatarGlyph from './AvatarGlyph'
import Drawer from './Drawer'
import { GroupsNavIcon } from './icons'

// The circle fills in before the drawer goes.
const PICKED_MS = 190

const columnsFor = (n) => (n === 5 || n === 6 ? 3 : Math.min(n, 4))

// "Who paid?": everyone's face, and a tap picks one. With more than one,
// each gets an amount under the name (lib/payerSplit.js). `onChange` gets the
// choice as the drawer closes, however it's closed, unless the amounts don't
// add up yet.
export default function PayerDrawer({ members, nameOf, choice: before, total, onChange, onClose }) {
  const { format, symbol } = useCurrency()
  const [choice, setChoice] = useState(before)
  const [several, setSeveral] = useState(before.ids.length > 1)
  const people = members.filter((m) => m.active || before.ids.includes(m.id))
  const { ids, typed } = choice
  const amounts = payerAmounts(choice, total)
  const gap = payerGap(choice, total)
  const fits = gap === 0 && payersAreValid(choice)

  const [picked, setPicked] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!picked) return
    const timer = setTimeout(() => setDone(true), prefersReducedMotion() ? 0 : PICKED_MS)
    return () => clearTimeout(timer)
  }, [picked])

  function tap(id) {
    if (!several) {
      setChoice(onePayer(id))
      setPicked(true)
      return
    }
    if (!ids.includes(id)) {
      // In the group's order, whoever is tapped first.
      setChoice({ ids: people.map((m) => m.id).filter((p) => p === id || ids.includes(p)), typed })
    } else if (ids.length > 1) {
      setChoice({ ids: ids.filter((p) => p !== id), typed: without(typed, id) })
    }
  }

  function swapSeveral() {
    setPicked(false)
    if (several) setChoice(onePayer(ids[0]))
    setSeveral(!several)
  }

  function finish() {
    if (choice !== before && fits) onChange(ids.length > 1 ? choice : onePayer(ids[0]))
    onClose()
  }

  return (
    <Drawer title="Who paid?" className="payer-drawer" done={done} onClose={finish}>
      {(close) => (
        <>
          <div className="payer-faces" style={{ '--columns': columnsFor(people.length) }}>
            {people.map((m, i) => {
              const on = ids.includes(m.id)
              const shown = typed[m.id] ?? (amounts[m.id] ?? 0).toFixed(2)
              return (
                <div key={m.id} className={`payer-face ${on ? 'is-on' : ''}`} style={{ '--order': i }}>
                  <button type="button" aria-pressed={on} onClick={() => tap(m.id)}>
                    <span className={`face ${on ? 'is-on' : ''}`} aria-hidden="true">
                      <AvatarGlyph iconId={m.avatarIcon} name={m.name} size={24} />
                    </span>
                    <span className="payer-face-name">{nameOf(m.id)}</span>
                  </button>
                  {several && on && ids.length > 1 && total !== 0 && (
                    <label className="payer-amount mono">
                      <span aria-hidden="true">{symbol}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        pattern={AMOUNT_INPUT_PATTERN}
                        aria-label={`What ${nameOf(m.id)} paid`}
                        value={shown}
                        style={{ width: `${Math.max(shown.length, 1)}ch` }}
                        onChange={(e) => setChoice({ ids, typed: { ...typed, [m.id]: e.target.value } })}
                        // Emptied: back to sharing what's left.
                        onBlur={() => typed[m.id]?.trim() === '' && setChoice({ ids, typed: without(typed, m.id) })}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                  )}
                </div>
              )
            })}
          </div>
          {several && (
            <>
              <p role="status" className={`payer-hint ${gap < 0 || !payersAreValid(choice) ? 'is-over' : ''}`}>
                {payerHint(choice, total, format)}
              </p>
              <button type="button" className="btn-primary drawer-done" disabled={!fits} onClick={close}>
                Done
              </button>
            </>
          )}
          {people.length > 1 && (
            <button type="button" className="drawer-quiet" onClick={swapSeveral}>
              <GroupsNavIcon size={18} />
              {several ? 'Only one person paid' : 'More than one person paid'}
            </button>
          )}
        </>
      )}
    </Drawer>
  )
}

function without(typed, id) {
  const rest = { ...typed }
  delete rest[id]
  return rest
}
