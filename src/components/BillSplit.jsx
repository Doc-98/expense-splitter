import { facesPerRow } from '../lib/splitWords'
import { useCurrency } from '../context/CurrencyContext'
import AvatarGlyph from './AvatarGlyph'
import RollingAmount from './RollingAmount'

// A slice is about this wide for the whole bar, on a phone. Only to know
// which ones have room for their letter.
const BAR_WIDTH = 335

// A bill as a bar, a slice per person, and the people under it with what
// each one's part comes to. Used by the new bill page and the bill page.
//
// `people`: [{ id, member, isYou, name, amount, on, paid, lit, dim,
// label }]. `on` fills the circle in; `paid` tags who paid; somebody being
// looked at is `lit`, the others `dim`. `onPerson(id)` for a tap on a face, and
// on a slice too with `slices`.
export default function BillSplit({ people, total, onPerson, slices = false, disabled = false }) {
  const { format } = useCurrency()
  const perRow = facesPerRow(people.length)
  const size = perRow < 4 ? 'is-large' : perRow === 4 ? 'is-medium' : 'is-small'
  const iconSize = perRow < 5 ? 24 : 20
  const sharing = people.filter((p) => p.amount !== 0)
  // A narrow column has no room for the cents of a four-figure part.
  const short = (amount) => (perRow > 4 && Math.abs(amount) >= 1000 ? format(amount).replace(/\.\d\d$/, '') : format(amount))

  return (
    <>
      <div className="split-bar" aria-hidden="true">
        {sharing.map((p) => {
          const part = total ? Math.abs(p.amount / total) : 0
          const width = part * BAR_WIDTH
          return (
            <span
              key={p.id}
              className={`split-slice ${p.isYou ? 'is-you' : ''} ${p.dim ? 'is-dim' : ''}`}
              style={{ flexGrow: part }}
              onClick={slices ? () => onPerson(p.id) : undefined}
            >
              {p.isYou ? width > 32 && 'You' : width > 14 && <AvatarGlyph iconId={p.member?.avatarIcon} name={p.name} size={14} />}
            </span>
          )
        })}
      </div>
      <div className={`split-people ${size}`} style={{ '--per-row': perRow }}>
        {people.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className={`split-person ${p.dim ? 'is-dim' : ''}`}
            style={{ '--order': i }}
            aria-pressed={p.pressed ?? p.on}
            aria-label={p.label}
            disabled={disabled}
            onClick={() => onPerson(p.id)}
          >
            <span className={`face ${p.on ? 'is-on' : ''} ${p.lit ? 'is-lit' : ''} ${p.member?.active === false ? 'is-former' : ''}`}>
              <AvatarGlyph iconId={p.member?.avatarIcon} name={p.member?.name || p.name} size={iconSize} />
              {p.paid && <span className="paid-tag">paid</span>}
            </span>
            <span className="split-person-name">{p.name}</span>
            <span className={`split-person-part mono ${p.on && total ? '' : 'is-hidden'}`}>
              <RollingAmount text={short(p.amount)} />
            </span>
          </button>
        ))}
      </div>
    </>
  )
}
