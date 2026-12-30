import { useEffect, useState } from 'react'
import { focusNext } from '../lib/focusNext'
import { prefersReducedMotion } from '../lib/reducedMotion'
import Drawer from './Drawer'
import { GroupsNavIcon } from './icons'
import { PersonFace } from './PaymentParts'

// The circle fills in before the drawer goes.
const PICKED_MS = 190

// "Who paid?" or "Who got it?": everyone, with where they stand. Whoever is on
// the other side can be picked too, and the two swap. `onPick` gets the choice
// once the drawer has closed, so what it moves can be seen.
export default function PaymentPersonDrawer({ side, form, onPick, onClose }) {
  const { people, me, nameOf, format } = form
  const [picked, setPicked] = useState(null)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!picked) return
    const timer = setTimeout(() => setDone(true), prefersReducedMotion() ? 0 : PICKED_MS)
    return () => clearTimeout(timer)
  }, [picked])

  const chosen = picked ?? form[side]
  const other = form[side === 'from' ? 'to' : 'from']
  function where(id) {
    if (id === other) return side === 'from' ? 'getting it' : 'paying'
    const balance = form.balanceOf(id)
    if (balance === null) return ''
    if (balance === 0) return 'even'
    const verb = balance < 0 ? (id === me ? 'owe' : 'owes') : id === me ? 'owed' : 'is owed'
    return `${verb} ${format(Math.abs(balance))}`
  }

  return (
    <Drawer
      title={side === 'from' ? 'Who paid?' : 'Who got it?'}
      className="payer-drawer"
      done={done}
      onClose={() => {
        if (picked) onPick(picked)
        onClose()
      }}
    >
      {() => (
        <>
          <div className="payer-faces" style={{ '--columns': Math.min(people.length, 3) }}>
            {people.map((m, i) => (
              <div key={m.id} className={`payer-face ${chosen === m.id ? 'is-on' : ''}`} style={{ '--order': i }}>
                <button type="button" aria-pressed={chosen === m.id} onClick={() => setPicked(m.id)}>
                  <PersonFace person={m} isOn={chosen === m.id} size={24} />
                  <span className="payer-face-name">
                    {nameOf(m.id)}
                    {m.active ? '' : ' (left)'}
                  </span>{' '}
                  <span className="payer-face-note">{where(m.id)}</span>
                </button>
              </div>
            ))}
          </div>
          {form.canShowPast && (
            <button
              type="button"
              className="drawer-quiet"
              onClick={(e) => {
                const drawer = e.currentTarget.closest('[role="dialog"]')
                form.onShowPast()
                focusNext(() => drawer)
              }}
            >
              <GroupsNavIcon size={18} />
              Show people who’ve left
            </button>
          )}
        </>
      )}
    </Drawer>
  )
}
