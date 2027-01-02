import { useState } from 'react'
import { isDone, personIn, progress } from '../lib/picking'
import { ChevronIcon, PickIcon } from './icons'
import PageLink from './PageLink'
import { PickFace } from './PickFaces'
import PickLeft, { PickSettled } from './PickLeft'
import PickSetup from './PickSetup'

// On the bill page: the way into picking your own items, how far everybody
// is with it, and what nobody picked. `live` is usePicking's. `canStart`: the
// bill has items to pick and people to pick them. `onChanged` once who had what
// may be different, and `onGuest` once somebody was added to the group.
export default function BillPicking({ live, canStart, groupId, billId, billTitle, members, items, myId, nameOf, disabled, onChanged, onGuest }) {
  const { picking } = live
  const [open, setOpen] = useState(false)
  // There was something to check while this was open, so its end is said too.
  const [checked, setChecked] = useState(false)
  if (picking?.phase === 'checking' && !checked) setChecked(true)
  if (picking === undefined) return null

  const ongoing = picking && picking.phase !== 'settled'
  const unsigned = picking?.people.filter((p) => p.unsigned) ?? []
  // What's changed on the server changes the bill's own items too.
  const then = (send) => async (...args) => {
    const error = await send(...args)
    if (!error) onChanged()
    return error
  }

  return (
    <>
      {unsigned.map((p) => (
        <div key={p.id} className="pick-unsigned">
          <span>{p.id === myId ? 'Your' : `${p.name}'s`} items were picked without signing in.</span>
          {p.id === myId && (
            <button type="button" className="btn-secondary" disabled={disabled} onClick={() => live.setDone(myId, true)}>
              That&rsquo;s right
            </button>
          )}
        </div>
      ))}
      {picking?.phase === 'checking' && <PickLeft picking={picking} myId={myId} disabled={disabled} onSettle={then(live.settle)} />}
      {checked && picking?.phase === 'settled' && <PickSettled />}
      {live.problem && (
        <p className="status-error" role="alert">
          {live.problem}
        </p>
      )}
      {ongoing ? (
        <div className="pick-strip">
          <button type="button" className="btn-secondary" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
            <span className="pick-strip-faces" aria-hidden="true">
              {picking.people.slice(0, 4).map((p) => (
                <PickFace key={p.id} person={p} on={isDone(p)} size={12} />
              ))}
            </span>
            <span className="pick-strip-said">{progress(picking)}</span>
            <ChevronIcon size={16} className="pick-strip-more" />
          </button>
          {picking.live && personIn(picking, myId) && !isDone(personIn(picking, myId)) && (
            <PageLink page="pick" to={`/groups/${groupId}/bills/${billId}/pick`} className="btn-primary pick-link-button">
              Pick yours
            </PageLink>
          )}
        </div>
      ) : (
        canStart &&
        !checked && (
          <button type="button" className="btn-secondary pick-open" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
            <PickIcon size={20} />
            Let everyone pick theirs
          </button>
        )
      )}
      {open && (
        <PickSetup
          groupId={groupId}
          billId={billId}
          billTitle={billTitle}
          picking={picking}
          people={members.filter((m) => m.active || personIn(picking ?? { people: [] }, m.id))}
          items={items}
          myId={myId}
          nameOf={nameOf}
          start={then(live.start)}
          add={then(live.add)}
          stop={then(live.stop)}
          onGuest={onGuest}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
