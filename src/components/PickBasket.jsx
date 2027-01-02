import { useId } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { decidedLine, forEveryoneLine, lineFor, personIn, pickedBy, things } from '../lib/picking'
import { useEscapeKey } from '../lib/useEscapeKey'
import { ChevronIcon, CloseIcon } from './icons'
import { PickFace } from './PickFaces'
import RollingAmount from './RollingAmount'

// At the bottom of the page, over the receipt: what somebody has picked. Folded
// it's one line; opened, each item with a way out of it. `children`: what to do
// next.
export default function PickBasket({ picking, forId, myId, saving, open, disabled = false, onOpen, onTakeOut, problem, basketRef, faceRef, children }) {
  const { format } = useCurrency()
  const listId = useId()
  const person = personIn(picking, forId)
  const mine = forId === myId
  const lines = picking.items.filter((item) => item.picks[forId]).map((item) => ({ item, line: lineFor(picking, item, forId, myId) }))
  const everyone = forEveryoneLine(picking, format)
  const decided = decidedLine(picking)
  useEscapeKey(() => onOpen(false), open)

  return (
    <>
      {open && <div className="pick-scrim" onClick={() => onOpen(false)} />}
      <section className="pick-basket" aria-label={mine ? 'Your basket' : `${person.name}'s basket`} ref={basketRef}>
        <button type="button" className="pick-basket-head" aria-expanded={open} aria-controls={listId} onClick={() => onOpen(!open)}>
          <PickFace person={person} on ref={faceRef} />
          <span className="pick-basket-words">
            <span className="pick-basket-title">{mine ? 'Your basket' : `${person.name}'s basket`}</span>{' '}
            <span className="pick-basket-said">{lines.length ? `${things(lines.length)}, ${saving ? 'saving…' : 'saved'}` : 'nothing yet'}</span>
          </span>{' '}
          <span className="pick-basket-total mono">
            <RollingAmount text={format(pickedBy(picking, forId))} />
          </span>
          <ChevronIcon className="pick-chevron" />
        </button>
        <div className={`pick-fold ${open ? 'is-open' : ''}`} id={listId} inert={!open}>
          <div>
            <div className="pick-basket-list">
              {lines.length === 0 && <p className="pick-basket-note">{`Tap what ${mine ? 'you' : person.name} had and it lands here`}</p>}
              <ul>
                {lines.map(({ item, line }) => (
                  <li key={item.id}>
                    <span className="pick-words">
                      <span className="pick-item">{line.counted ? `${line.name} ×${line.mine}` : line.name}</span>
                      {!line.counted && line.note && <span className="pick-note">shared {line.note}</span>}
                    </span>
                    <span className="mono">{format(line.cost)}</span>
                    <button type="button" className="icon-btn" aria-label={`Take ${line.name} out`} disabled={disabled} onClick={() => onTakeOut(item)}>
                      <CloseIcon size={18} />
                    </button>
                  </li>
                ))}
              </ul>
              {everyone && <p className="pick-basket-note">{everyone}</p>}
              {decided && <p className="pick-basket-note">{decided}</p>}
            </div>
          </div>
        </div>
        {problem && (
          <p className="status-error" role="alert">
            {problem}
          </p>
        )}
        <div className="pick-basket-actions">{children}</div>
      </section>
    </>
  )
}
