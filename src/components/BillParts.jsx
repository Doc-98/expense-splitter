import { useId, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { computeBillParts } from '../lib/billParts'
import AvatarGlyph from './AvatarGlyph'
import { ChevronIcon } from './icons'

// How many avatars the folded row shows before "+N".
const MAX_AVATARS = 5

// How an item in someone's list was divided. Shares can be uneven on
// imported bills, where "split by 3" would suggest equal parts.
function splitNote({ people, even }) {
  if (people < 2) return ''
  return even ? `, split by ${people}` : ', split unevenly'
}

// "Everyone's part": a stub hanging off the receipt, folded until tapped,
// with each person's share of the bill over the middle of a seesaw that
// tips right for what they lent and left for what they borrowed. Tapping a
// person lists the items their share is made of, one person at a time. The
// page shows it only when the split isn't already obvious (two items or
// more, and not in the Personal space).
export default function BillParts({ bill, billPayers, items, members, myParticipantId }) {
  const { format } = useCurrency()
  const [open, setOpen] = useState(false)
  const [openPersonId, setOpenPersonId] = useState(null)
  const bodyId = useId()

  const { people, unassigned } = computeBillParts({ bill, billPayers, items, members, myParticipantId })
  const total = items.reduce((sum, it) => sum + Number(it.total_price), 0)
  // The longest bar almost reaches the end; the others are in proportion.
  const largest = Math.max(...people.map((p) => Math.abs(p.net)), 0)

  return (
    <section className={`bill-parts ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="bill-parts-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
      >
        <span>Everyone's part</span>
        <span className="bill-parts-avatars" aria-hidden="true">
          {people.slice(0, MAX_AVATARS).map((p) => (
            <span key={p.id} className="bill-parts-avatar">
              <AvatarGlyph iconId={p.member?.avatarIcon} name={p.member?.name} size={15} />
            </span>
          ))}
          {people.length > MAX_AVATARS && (
            <span className="bill-parts-avatar">+{people.length - MAX_AVATARS}</span>
          )}
        </span>
        <ChevronIcon size={16} className="bill-parts-chevron" />
      </button>
      {/* inert while folded, so its buttons aren't tabbed through unseen. */}
      <div className="xwrap" id={bodyId} inert={!open}>
        <div className="xinner">
          <div className="bill-parts-body">
            <ul className="bill-parts-list">
              {people.map((person) => (
                <Person
                  key={person.id}
                  person={person}
                  largest={largest}
                  format={format}
                  isOpen={openPersonId === person.id}
                  onToggle={() => setOpenPersonId((id) => (id === person.id ? null : person.id))}
                />
              ))}
            </ul>
            {unassigned !== 0 && (
              <p className="bill-parts-line is-unassigned">
                <span>Not assigned to anyone</span>
                <span className="mono">{format(unassigned)}</span>
              </p>
            )}
            <p className="bill-parts-line is-total">
              <span>Total</span>
              <span className="mono">{format(total)}</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

function Person({ person, largest, format, isOpen, onToggle }) {
  const { member, isYou, share, paid, net, items } = person
  const lent = net > 0
  const width = largest > 0 ? (Math.abs(net) / largest) * 47.5 : 0
  const itemsId = useId()

  // The spaces between the parts are for screen readers, which would
  // otherwise run the button's words together.
  const summary = (
    <>
      <span className="bill-part-figures">
        <span className="bill-part-name">
          <span className="bill-part-name-text">{isYou ? 'You' : member?.name || 'Someone'}</span>
          {items.length > 0 && <ChevronIcon size={14} className="bill-part-chevron" />}
        </span>{' '}
        <span className="bill-part-share">
          <span className="bill-part-label">Share</span> <span className="mono">{format(share)}</span>
        </span>{' '}
        <span className={`bill-part-net ${net === 0 ? '' : lent ? 'balance-positive' : 'balance-negative'}`}>
          {net === 0 ? (
            <span className="bill-part-label">even</span>
          ) : (
            <>
              <span className="bill-part-label">{lent ? 'lent' : 'borrowed'}</span>{' '}
              <span className="mono">{format(Math.abs(net))}</span>
            </>
          )}
        </span>
      </span>{' '}
      <span className="bill-part-seesaw" aria-hidden="true">
        {net !== 0 && <span className={`bill-part-bar ${lent ? 'is-lent' : 'is-borrowed'}`} style={{ width: `${width}%` }} />}
        <span className="bill-part-pivot" />
      </span>
      <span className="bill-part-paid">{paid === 0 ? 'paid nothing' : `paid ${format(paid)}`}</span>
    </>
  )

  // Someone who only paid has no items to list.
  if (items.length === 0) {
    return (
      <li>
        <div className="bill-part-row">{summary}</div>
      </li>
    )
  }
  return (
    <li className={isOpen ? 'is-person-open' : undefined}>
      <button type="button" className="bill-part-row" aria-expanded={isOpen} aria-controls={itemsId} onClick={onToggle}>
        {summary}
      </button>
      <ul className="bill-part-items" id={itemsId} hidden={!isOpen}>
        {items.map((it) => (
          <li key={it.id}>
            <span>
              {it.name}
              {splitNote(it)}
            </span>
            <span className="mono">{format(it.amount)}</span>
          </li>
        ))}
      </ul>
    </li>
  )
}
