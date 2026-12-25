import { Link, useNavigate } from 'react-router-dom'
import { formatMoney } from '../lib/currency'
import { growIntoGroup, growsOn } from '../lib/pageGrowth'
import AvatarStack from './AvatarStack'

// One group on the home page: its name, where you stand in it, and who's in
// it. `balance` is { cents, code }, and `people` its current members; both
// arrive a moment after the name. `pending` keeps their line's room free so
// the list doesn't jump when they do.
export default function GroupCard({ group, balance, people = [], pending = false }) {
  const navigate = useNavigate()
  const path = `/groups/${group.id}`

  function open(event) {
    if (!growsOn(event)) return
    event.preventDefault()
    growIntoGroup(group.id, () => navigate(path))
  }

  return (
    <Link to={path} className="card-list-item group-card" data-group-card={group.id} onClick={open}>
      <span className="card-list-item-main">
        <span className="card-list-item-title">{group.name}</span>{' '}
        {balance ? <Standing {...balance} /> : pending && <span className="group-card-standing" aria-hidden="true">&nbsp;</span>}
      </span>
      {people.length > 0 && <AvatarStack people={people} />}
    </Link>
  )
}

function Standing({ cents, code }) {
  if (cents === 0) return <span className="group-card-standing muted">All even</span>
  return (
    <span className={`group-card-standing ${cents > 0 ? 'balance-positive' : 'balance-negative'}`}>
      {cents > 0 ? "You're owed" : 'You owe'} <span className="mono balance-amount">{formatMoney(Math.abs(cents) / 100, code)}</span>
    </span>
  )
}
