import { useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import AvatarStack from './AvatarStack'
import RollingAmount from './RollingAmount'

const FULL_TILT = 13 // degrees

// What's still open in the group as a seesaw: the people who owe weigh it
// down on the left, the people owed are up on the right, and it comes level
// as debts are paid. The figure under it says the same in words.
// `debts`: everything still to settle, { from, to, amount }.
export default function SettleSeesaw({ debts, members }) {
  const { format } = useCurrency()
  const open = Math.round(debts.reduce((sum, t) => sum + t.amount, 0) * 100) / 100
  // Level is relative to the most there was to settle on this visit, and
  // the people stay on it once they've paid.
  const [start, setStart] = useState({ most: open, from: idsOf(debts, 'from'), to: idsOf(debts, 'to') })
  if (open > start.most) setStart({ most: open, from: idsOf(debts, 'from'), to: idsOf(debts, 'to') })
  const tilt = start.most > 0 ? (-FULL_TILT * open) / start.most : 0
  const people = (ids) => ids.map((id) => members.find((m) => m.id === id) || { id, name: '' })

  return (
    <div className="seesaw" style={{ '--tilt': `${tilt}deg` }}>
      <div className="seesaw-beam" aria-hidden="true">
        <span className="seesaw-end">
          <AvatarStack people={people(start.from)} max={3} />
        </span>
        <span className="seesaw-end">
          <AvatarStack people={people(start.to)} max={3} />
        </span>
      </div>
      <span className="seesaw-pivot" aria-hidden="true" />
      <p className="seesaw-caption">
        <RollingAmount className="mono balance-amount" text={format(open)} />{' '}
        {open > 0 ? 'left to settle in this group' : 'left to settle'}
      </p>
    </div>
  )
}

const idsOf = (debts, side) => [...new Set(debts.map((t) => t[side]))]
