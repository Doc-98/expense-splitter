import { useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '../lib/onlineStatus'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useEscapeKey } from '../lib/useEscapeKey'
import { GroupsNavIcon, PlusIcon, ReceiptIcon } from './icons'

const LEAVE_MS = 180

// The main page's +: a new group or a new bill. It turns into the cross that
// closes it again.
export default function CreateMenu({ open, setOpen, words, onNewGroup, onNewBill }) {
  const { isOnline } = useOnlineStatus()
  const buttonRef = useRef(null)
  // Still there while it goes away.
  const [leaving, setLeaving] = useState(false)
  function close() {
    // What was chosen goes with the menu.
    buttonRef.current.focus({ preventScroll: true })
    setOpen(false)
    setLeaving(!prefersReducedMotion())
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  useEscapeKey(close, open)
  const choose = (then) => (e) => {
    close()
    then(e)
  }
  const label = open ? 'Close' : 'Create'

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="fab fab-create"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <PlusIcon size={words ? 20 : 28} />
        {words && label}
      </button>
      {(open || leaving) && (
        <>
          <div className={`fab-menu ${leaving && !open ? 'is-leaving' : ''}`} role="group" aria-label="Create" inert={!open}>
            <Choice
              Icon={GroupsNavIcon}
              title="New group"
              hint={isOnline ? 'A flat, a trip, a dinner' : 'Needs a connection'}
              disabled={!isOnline}
              onClick={choose(onNewGroup)}
            />
            <Choice Icon={ReceiptIcon} title="New bill" hint="Something one of you paid for" onClick={choose(onNewBill)} />
          </div>
          <button type="button" className="fab-veil" tabIndex={-1} aria-hidden="true" onClick={close} />
        </>
      )}
    </>
  )
}

function Choice({ Icon, title, hint, ...button }) {
  return (
    <button type="button" className="fab-choice" {...button}>
      <span className="fab-choice-words">
        <strong>{title}</strong> {hint}
      </span>
      <span className="fab-choice-icon" aria-hidden="true">
        <Icon size={20} />
      </span>
    </button>
  )
}
