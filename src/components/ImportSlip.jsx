import { formatShortDate } from '../lib/billDate'
import { categoryColor } from '../lib/categoryPalette'
import { listNames } from '../lib/listNames'
import AvatarGlyph from './AvatarGlyph'
import ReceiptSlip from './ReceiptSlip'
import RollingAmount from './RollingAmount'
import { ChevronIcon } from './icons'

const count = (n) => n.toLocaleString()

// Everything a Splitwise file would add, on one receipt. Its lines open what
// they're about (ImportDrawers.jsx). `stamped` once it's in, `gone` as the
// receipt rolls back up.
export default function ImportSlip({ groupName, parsed, plan, twice, also, asPayments, sawMoney, sorting, personOf, stamped, gone, disabled, onOpen }) {
  const days = parsed.entries.map((e) => e.day).sort()
  const [first, last] = [formatShortDate(days[0]), formatShortDate(days.at(-1))]
  const elsewhere = Object.entries(parsed.elsewhere)

  const guests = parsed.people.filter((name) => plan.used.has(name) && !personOf(name).id)
  const found = parsed.people.filter((name) => personOf(name).id).length
  const join = guests.length > 0 && `${listNames(guests)} ${guests.length === 1 ? 'joins as a guest' : 'join as guests'}`

  const { unclear, toLookAt, leftOut } = plan
  const isNews = plan.bills.length + plan.payments.length + unclear.length > 0
  let look = unclear.length === 1 ? 'Looked at' : `All ${unclear.length} looked at`
  if (toLookAt.length > 0) look = `${toLookAt.length} ${toLookAt.length === 1 ? 'bill needs' : 'bills need'} a look`
  else if (leftOut > 0) look += `, ${leftOut} left out`

  const { handed } = plan
  const turned = handed.filter((e) => asPayments.has(e.key)).length
  let money = `${handed.length} ${handed.length === 1 ? 'bill' : 'bills'} could be ${handed.length === 1 ? 'a payment' : 'payments'}`
  if (turned > 0) money = handed.length === 1 ? 'Comes in as a payment' : `${turned} of ${handed.length} come in as payments`
  else if (sawMoney) money = handed.length === 1 ? 'Stays a bill' : `All ${handed.length} stay bills`

  const comeIn = plan.bills.length + toLookAt.length
  let sorted = `${count(sorting.sorted)} of ${count(comeIn)} ${sorting.sorted === 1 ? 'comes' : 'come'} in sorted`
  if (sorting.sorted === comeIn) sorted = comeIn === 1 ? 'Comes in sorted' : 'All come in sorted'
  else if (sorting.sorted === 0) sorted = 'None come in sorted yet'

  const lines = { disabled, onOpen }

  return (
    <div className={`import-slip ${gone ? 'is-gone' : ''}`}>
      <ReceiptSlip>
        <div className="import-slip-head">
          <p>From Splitwise, into</p>
          <h2>{groupName}</h2>
          <p>{first === last ? first : `${first} to ${last}`}</p>
        </div>
        <div className="import-counts">
          <p>
            <span>{plan.alreadyHere > 0 ? 'New bills' : 'Bills'}</span> <Count n={comeIn} />
          </p>
          <p>
            <span>{plan.alreadyHere > 0 ? 'New payments' : 'Payments'}</span> <Count n={plan.payments.length} />
          </p>
          {plan.alreadyHere > 0 && (
            <p className="is-quiet">
              <span>Already here, left alone</span> <span className="mono">{count(plan.alreadyHere)}</span>
            </p>
          )}
          {elsewhere.map(([currency, rows]) => (
            <p key={currency} className="is-quiet">
              <span>In {currency}, left out</span> <span className="mono">{count(rows)}</span>
            </p>
          ))}
        </div>
        <Line
          {...lines}
          label={`${parsed.people.length} ${parsed.people.length === 1 ? 'person' : 'people'}`}
          says={[found > 0 && (join ? `${found} found` : found === parsed.people.length ? 'All found here' : `${found} found here`), join].filter(Boolean).join(', ')}
          opens="who"
        >
          <span className="import-faces" aria-hidden="true">
            {parsed.people.map((name) => (
              <PersonFace key={name} person={personOf(name)} size={15} />
            ))}
          </span>
        </Line>
        {unclear.length > 0 && <Line {...lines} label="To look at" says={look} tone={toLookAt.length > 0 ? 'is-asking' : ''} opens="look" />}
        {twice.length > 0 && (
          <Line
            {...lines}
            label="Maybe here twice"
            says={
              also.size > 0
                ? `${also.size} of ${twice.length} added all the same`
                : `${twice.length} already added by hand, left out`
            }
            opens="twice"
          />
        )}
        {handed.length > 0 && <Line {...lines} label="Money, not spending" says={money} tone={sawMoney ? '' : 'is-asking'} opens="money" />}
        {sorting.rows.length > 0 && (
          <Line {...lines} label="Categories" says={sorted} opens="categories">
            <CategoryBar rows={sorting.rows} left={comeIn - sorting.sorted} />
          </Line>
        )}
        {parsed.unread.length > 0 && (
          <Line {...lines} label="Couldn't be read" says={`${parsed.unread.length} ${parsed.unread.length === 1 ? 'row' : 'rows'}, left out`} tone="is-off" opens="unread" />
        )}
        {isNews && (
          <Line
            {...lines}
            label="Balances"
            says={!parsed.totals ? 'The file has none to check with' : plan.off ? "They don't match Splitwise" : 'Everybody matches Splitwise'}
            tone={plan.off ? 'is-off' : ''}
            opens="balances"
          />
        )}
        {stamped && (
          <span className="pay-stamp" aria-hidden="true">
            Added
          </span>
        )}
      </ReceiptSlip>
    </div>
  )
}

// Rolls when something goes from one to the other.
function Count({ n }) {
  return (
    <span className="mono">
      <RollingAmount text={count(n)} />
    </span>
  )
}

// How much goes where, the biggest first, and what has no category last.
function CategoryBar({ rows, left }) {
  const parts = new Map()
  for (const { category, bills } of rows) {
    if (category) parts.set(category.id, { color: categoryColor(category.color), bills: bills + (parts.get(category.id)?.bills ?? 0) })
  }
  return (
    <span className="import-bar" aria-hidden="true">
      {[...parts].sort(([, a], [, b]) => b.bills - a.bills).map(([id, { color, bills }]) => (
        <span key={id} style={{ flexGrow: bills, background: color }} />
      ))}
      {left > 0 && <span style={{ flexGrow: left }} />}
    </span>
  )
}

function Line({ label, says, tone = '', opens, disabled, onOpen, children }) {
  return (
    <button type="button" className="import-line" aria-haspopup="dialog" disabled={disabled} onClick={() => onOpen(opens)}>
      <span>
        <span className="import-line-label">{label}</span> <span className={`import-line-says ${tone}`}>{says}</span>
        {children}
      </span>
      <ChevronIcon size={16} aria-hidden="true" />
    </button>
  )
}

// Somebody from the file, as who they are in the group.
export function PersonFace({ person, isOn = false, size = 20 }) {
  return (
    <span className={`face ${isOn ? 'is-on' : ''} ${person.id && person.active ? '' : 'is-former'}`} aria-hidden="true">
      <AvatarGlyph iconId={person.avatarIcon} name={person.name} size={size} />
    </span>
  )
}
