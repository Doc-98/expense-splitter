import { useRef } from 'react'
import { RING_MOST_PEOPLE, ringLayout } from '../lib/paymentRing'
import { useWidth } from '../lib/useWidth'
import AvatarGlyph from './AvatarGlyph'

// A group around a table, with a place that's yours at the bottom: empty,
// then taken. `seat`: { name, person, look } — what's written under it, whose
// circle is in it (null while there's nobody), and how it got there: 'kept'
// (a guest's, waiting), 'arrived' (flew in) or 'turned' (the guest's circle,
// now yours). `count` is how many people there are, when that's known. Only a
// picture: the page says the same in words.
export default function GroupTable({ name, people, seat, count }) {
  const ref = useRef(null)
  const width = useWidth(ref, 358)
  const most = RING_MOST_PEOPLE - 1
  const shown = people.length > most ? people.slice(0, most - 1) : people
  const more = people.length - shown.length
  const ring = ringLayout(shown.length + (more ? 1 : 0) + 1, width)
  const place = (i) => ({ left: ring.spots[i].x - ring.seat / 2, top: ring.spots[i].y - ring.face / 2, width: ring.seat, '--order': i })
  const taken = seat.look === 'arrived' || seat.look === 'turned'

  return (
    <div className={`group-table ${taken ? 'is-taken' : ''}`} ref={ref} style={{ height: ring.height, '--face': `${ring.face}px` }}>
      <div className="group-table-middle" style={{ top: ring.cy, width: ring.inner }}>
        <span className="group-table-name" data-fly="group.title">{name}</span>
        {count ? <span className="group-table-count">{count === 1 ? '1 person' : `${count} people`}</span> : null}
      </div>
      <div aria-hidden="true">
        {shown.map((person, i) => (
          <span key={person.id ?? i} className="group-table-seat" style={place(i + 1)}>
            <span className="face">
              <AvatarGlyph iconId={person.avatarIcon} name={person.name} size={ring.face * 0.42} />
            </span>
            <span className="group-table-label">{person.name}</span>
          </span>
        ))}
        {more > 0 && (
          <span className="group-table-seat" style={place(shown.length + 1)}>
            <span className="face">+{more}</span>
          </span>
        )}
        <span className="group-table-seat is-yours" style={place(0)}>
          {!taken && <span className="face is-open">{seat.person && <AvatarGlyph name={seat.person.name} />}</span>}
          {taken && (
            <span className={`face is-on is-${seat.look}`}>
              <AvatarGlyph iconId={seat.person.avatarIcon} name={seat.person.name} size={ring.face * 0.42} />
            </span>
          )}
          <span className="group-table-label">{seat.name}</span>
        </span>
      </div>
    </div>
  )
}
