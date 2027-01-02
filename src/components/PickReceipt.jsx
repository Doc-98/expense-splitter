import { useCurrency } from '../context/CurrencyContext'
import { decidedLine, forEveryoneLine, lineFor, personIn } from '../lib/picking'
import { MinusIcon, PlusIcon } from './icons'
import { PickFace } from './PickFaces'
import ReceiptSlip from './ReceiptSlip'
import RollingAmount from './RollingAmount'

// The bill's items to tap, for one person. `onUnits(item, units, line)` with
// how many they have now; `line` is what was tapped, when something was added.
export default function PickReceipt({ picking, forId, myId, disabled = false, onUnits }) {
  const { format } = useCurrency()
  const items = picking.items.filter((item) => item.state === 'open')
  const everyone = forEveryoneLine(picking, format)
  const decided = decidedLine(picking)
  return (
    <ReceiptSlip className="pick-slip">
      <ul className="pick-lines">
        {items.map((item) => (
          <PickLine key={item.id} line={lineFor(picking, item, forId, myId)} picking={picking} forId={forId} disabled={disabled} onUnits={(units, from) => onUnits(item, units, from)} />
        ))}
      </ul>
      {!items.length && <p className="slip-empty">There&rsquo;s nothing left to pick here.</p>}
      {(everyone || decided) && (
        <div className="pick-common">
          {everyone && <p>{everyone}</p>}
          {decided && <p>{decided}</p>}
        </div>
      )}
    </ReceiptSlip>
  )
}

function PickLine({ line, picking, forId, disabled, onUnits }) {
  const { format } = useCurrency()
  const words = (event) => event.currentTarget.closest('.pick-line').querySelector('.pick-words')
  return (
    <li className={`pick-line ${line.mine ? 'is-mine' : ''}`}>
      <button
        type="button"
        className="pick-row"
        aria-pressed={line.mine > 0}
        disabled={disabled || line.full}
        onClick={(e) => (line.mine ? onUnits(0) : onUnits(1, words(e)))}
      >
        <span className="pick-spot" aria-hidden="true">
          {line.mine > 0 && <PickFace key={forId} person={personIn(picking, forId)} on size={15} />}
        </span>
        <span className="pick-words">
          <span className="pick-item">
            {line.name}
            {line.counted && (
              <>
                {' '}
                <span className="pick-count">×{line.quantity}</span>
              </>
            )}
          </span>{' '}
          {line.note && <span className="pick-note">{line.note}</span>}
        </span>{' '}
        {line.others.length > 0 && (
          <span className="pick-others" aria-hidden="true">
            {line.others.slice(0, 3).map((id) => (
              <PickFace key={id} person={personIn(picking, id) ?? { name: '?' }} size={12} />
            ))}
            {line.others.length > 3 && <span className="face">+{line.others.length - 3}</span>}
          </span>
        )}
        <span className="pick-price mono">
          <RollingAmount text={format(line.cost)} />
          {line.cost !== line.price && <span className="pick-of"> of {format(line.price)}</span>}
        </span>
      </button>
      {line.counted && line.mine > 0 && (
        <div className="pick-stepper">
          <button type="button" className="pick-round" aria-label={`One ${line.name} less`} disabled={disabled} onClick={() => onUnits(line.mine - 1)}>
            <MinusIcon size={18} />
          </button>
          <span className="mono" role="status">
            {line.mine} of {line.quantity}
          </span>
          <button type="button" className="pick-round" aria-label={`One more ${line.name}`} disabled={disabled || !line.left} onClick={(e) => onUnits(line.mine + 1, words(e))}>
            <PlusIcon size={18} />
          </button>
          {line.left > 0 && (
            <button type="button" className="btn-secondary" disabled={disabled} onClick={(e) => onUnits(line.mine + line.left, words(e))}>
              The rest
            </button>
          )}
        </div>
      )}
    </li>
  )
}
