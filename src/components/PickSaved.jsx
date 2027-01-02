import { useCurrency } from '../context/CurrencyContext'
import { hasPicked, leftItems, partOf, personIn, pickedBy, things, waitedFor, waitingLine } from '../lib/picking'
import Drawer from './Drawer'
import { PickFace, PickStatuses } from './PickFaces'
import RollingAmount from './RollingAmount'

const notifies = () => typeof Notification !== 'undefined' && Notification.permission === 'granted'

// Somebody's part is saved: what it comes to, who's still missing, and the way
// back. It follows the others while it's open. `groupName` is null until it's
// known. `onPerson(id)` goes on with somebody, `onCheck` to what nobody picked.
export default function PickSaved({ picking, personId, myId, groupName, onBack, onChange, onPerson, onCheck, onClose }) {
  const { format } = useCurrency()
  const person = personIn(picking, personId)
  const mine = personId === myId
  const waiting = waitedFor(picking)
  const left = leftItems(picking).length
  const mineOpen = !mine && waiting.some((p) => p.id === myId)
  const others = waiting.filter((p) => p.id !== myId)
  const count = picking.items.filter((item) => item.picks[personId]).length
  const common = picking.items.some((item) => item.state === 'everyone')
  const said = [hasPicked(picking, personId) ? things(count) : 'nothing picked', common && "what's for everyone"].filter(Boolean).join(' and ')
  const settled = picking.phase === 'settled'
  const sum = waiting.length ? pickedBy(picking, personId) : partOf(picking, personId)

  return (
    <Drawer title={`${mine ? 'Your' : `${person.name}'s`} part is saved`} className="pick-saved" onClose={onClose}>
      {(close) => {
        const then = (next) => () => {
          close()
          next()
        }
        return (
          <>
            <PickFace person={person} on done size={28} className="pick-saved-face" />
            <p className="pick-saved-said">
              {picking.bill.title}, {said}
            </p>
            <p className="pick-saved-sum mono">
              <RollingAmount text={format(sum)} />
            </p>
            <div className="pick-saved-others">
              <h3 role="status">{waitingLine(picking)}</h3>
              <PickStatuses people={picking.people} myId={myId} />
            </div>
            <p className="pick-saved-note">
              {waiting.length
                ? notifies()
                  ? "No need to keep this open. You'll get a notification when everybody has picked."
                  : 'No need to keep this open. The group says when everybody has picked.'
                : left
                  ? `${things(left)} left to check: nobody picked ${left === 1 ? 'it' : 'them'}.`
                  : 'Nothing is left to check.'}
            </p>
            {mineOpen ? (
              <button type="button" className="btn-primary" onClick={then(() => onPerson(myId))}>
                Now pick yours
              </button>
            ) : (
              <button type="button" className="btn-primary" onClick={onBack}>
                Back to {groupName ?? 'the group'}
              </button>
            )}
            {!settled && (
              <div className="drawer-actions">
                <button type="button" className="btn-secondary" onClick={then(onChange)}>
                  {mine ? 'Change my picks' : `Change ${person.name}'s`}
                </button>
                {others.length > 0 ? (
                  <button type="button" className="btn-secondary" onClick={then(() => onPerson(others[0].id))}>
                    Pick for others
                  </button>
                ) : (
                  !waiting.length &&
                  left > 0 && (
                    <button type="button" className="btn-secondary" onClick={onCheck}>
                      Check {left === 1 ? 'it' : 'them'} now
                    </button>
                  )
                )}
              </div>
            )}
          </>
        )
      }}
    </Drawer>
  )
}

