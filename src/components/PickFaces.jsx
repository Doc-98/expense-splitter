import { useEffect, useRef } from 'react'
import { isDone } from '../lib/picking'
import { facesPerRow } from '../lib/splitWords'
import AvatarGlyph from './AvatarGlyph'
import { CheckIcon } from './icons'

// The people of a picking, as it knows them: { id, name, avatar, status }.

// One of them: filled in when `on`, with a tick once they're done.
export function PickFace({ person, on = false, done = false, size = 20, className = '', ref }) {
  return (
    <span className={`face ${on ? 'is-on' : ''} ${className}`} aria-hidden="true" ref={ref}>
      <AvatarGlyph iconId={person.avatar} name={person.name} size={size} />
      {done && (
        <span className="pick-tick">
          <CheckIcon size={size * 0.62} />
        </span>
      )}
    </span>
  )
}

const SAID = { none: 'not yet', picking: 'picking', done: 'done' }

// Everybody, and where they are with it.
export function PickStatuses({ people, myId, live = false }) {
  return (
    <ul className="pick-statuses" style={{ '--per-row': facesPerRow(people.length) }}>
      {people.map((p) => (
        <li key={p.id} className={live && p.status === 'picking' ? 'is-picking' : ''}>
          <PickFace person={p} on={isDone(p)} done={isDone(p)} />
          <span className="pick-name">{p.id === myId ? 'You' : p.name}</span>
          <span className="pick-status">{p.active || isDone(p) ? SAID[p.status] : 'left'}</span>
        </li>
      ))}
    </ul>
  )
}

// On top of the receipt: who it's being picked for. Past six they're in a row
// to scroll through, so the receipt keeps its room.
export function PickPeople({ people, myId, forId, onPick }) {
  const rowRef = useRef(null)
  useEffect(() => {
    const row = rowRef.current
    const now = row?.querySelector('[aria-pressed="true"]')
    if (now) row.scrollLeft = now.offsetLeft - (row.clientWidth - now.offsetWidth) / 2
  }, [forId])
  return (
    <div className={`pick-people ${people.length > 6 ? 'is-many' : ''}`} role="group" aria-label="Who you're picking for" ref={rowRef}>
      {people.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-pressed={p.id === forId}
          aria-label={`Pick for ${p.id === myId ? 'yourself' : p.name}${isDone(p) ? ', done' : ''}`}
          onClick={() => onPick(p.id)}
        >
          <PickFace person={p} on={p.id === forId} done={isDone(p)} />
          <span className="pick-name">{p.id === myId ? 'You' : p.name}</span>
        </button>
      ))}
    </div>
  )
}
