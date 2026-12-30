import { useEffect, useRef } from 'react'
import { useTuckAway } from '../lib/useTuckAway'
import AddReceiptButton from './AddReceiptButton'
import { PencilIcon, PlusIcon, ScanIcon } from './icons'

// Two taps on the pencil shouldn't also add an item.
const JUST_TURNED_MS = 400

// What floats over a bill: a pencil that turns into the + once the bill is
// being edited, with the camera beside it and Done under them. `pencil`
// false where the way in is in the header instead. The pencil is out of the
// way while you scroll down.
export default function BillTools({ editing, pencil, hint, disabled, onEdit, onDone, onAdd, onReceipt, onProblem }) {
  const turnedAtRef = useRef(0)
  const mainRef = useRef(null)
  // Done goes with the bar it's in: back to the pencil.
  const wasEditing = useRef(editing)
  useEffect(() => {
    if (wasEditing.current && !editing) mainRef.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing])

  function press(e) {
    if (!editing) {
      turnedAtRef.current = e.timeStamp
      onEdit()
    } else if (e.timeStamp - turnedAtRef.current > JUST_TURNED_MS) onAdd()
  }
  const tucked = useTuckAway() && !editing
  const label = editing ? 'Add an item' : 'Edit the bill'

  return (
    <div className={`bill-tools ${editing ? 'is-editing' : ''} ${tucked ? 'is-tucked' : ''}`}>
      <div className="bill-dock" inert={!editing}>
        <p className="save-note" role="status">
          {editing && hint}
        </p>
        <button type="button" className="btn-primary" onClick={onDone}>
          Done
        </button>
      </div>
      {(editing || pencil) && (
        <div className="bill-fabs">
          <span className="bill-fab-receipt" inert={!editing}>
            <AddReceiptButton className="fab fab-small" label="Scan a receipt" room={1} disabled={disabled} onFiles={([file]) => onReceipt(file)} onProblem={onProblem}>
              <ScanIcon size={20} />
            </AddReceiptButton>
          </span>
          <button
            ref={mainRef}
            type="button"
            className="fab bill-fab"
            aria-label={label}
            aria-haspopup={editing ? 'dialog' : undefined}
            title={disabled ? 'Editing needs a connection' : label}
            disabled={disabled}
            onClick={press}
          >
            <PencilIcon size={24} />
            <PlusIcon size={24} />
          </button>
        </div>
      )}
    </div>
  )
}
