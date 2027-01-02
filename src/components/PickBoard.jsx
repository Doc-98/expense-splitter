import { useRef, useState } from 'react'
import { flyInto } from '../lib/flyInto'
import { hasPicked, isDone, personIn } from '../lib/picking'
import { playMotion } from '../lib/playMotion'
import PickBasket from './PickBasket'
import PickReceipt from './PickReceipt'

const DIP = [{ transform: 'none' }, { transform: 'translateY(5px)', offset: 0.4 }, { transform: 'none' }]

// The receipt to tap and the basket it goes into, for one person of a picking:
// on the group's own page and from a scanned code alike. `onPick(itemId,
// personId, units)` saves a tap. `onFinish()` resolves once "That's all" is
// saved. `finished` is what's in the basket after that, and `over` once nothing
// can be changed any more. `children` go between the title and the receipt.
export default function PickBoard({ picking, forId, myId, saving, problem, disabled = false, over = false, finished, onPick, onFinish, children }) {
  const [open, setOpen] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const basketRef = useRef(null)
  const faceRef = useRef(null)
  const person = personIn(picking, forId)
  const mine = forId === myId
  const done = isDone(person)
  const dip = () => playMotion(basketRef.current, DIP, { duration: 340, easing: 'ease' })

  function setUnits(item, units, from) {
    if (units > (item.picks[forId] ?? 0)) flyInto(item.name, from, faceRef.current, dip)
    else dip()
    onPick(item.id, forId, units)
  }

  async function finish() {
    setOpen(false)
    setFinishing(true)
    await onFinish()
    setFinishing(false)
  }

  const ask = over ? 'Picking is over' : done ? (mine ? "You're done" : `${person.name} is done`) : mine ? 'Tap what you had' : `Tap what ${person.name} had`
  const finishWords = finishing
    ? 'Saving…'
    : hasPicked(picking, forId)
      ? `That's all ${mine ? 'I' : person.name} had`
      : mine
        ? 'None of it was mine'
        : `Nothing was ${person.name}'s`

  return (
    <>
      <div className="pick-content" inert={open}>
        {children}
        <h2 className="pick-ask" role="status">
          {ask}
        </h2>
        <PickReceipt picking={picking} forId={forId} myId={myId} disabled={disabled || over || finishing} onUnits={setUnits} />
      </div>
      <PickBasket
        picking={picking}
        forId={forId}
        myId={myId}
        saving={saving}
        problem={problem}
        open={open}
        disabled={disabled || over}
        onOpen={setOpen}
        onTakeOut={(item) => setUnits(item, 0)}
        basketRef={basketRef}
        faceRef={faceRef}
      >
        {done || over ? (
          finished
        ) : (
          <button type="button" className="btn-primary" disabled={disabled || finishing} onClick={finish}>
            {finishWords}
          </button>
        )}
      </PickBasket>
    </>
  )
}
