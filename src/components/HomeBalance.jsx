import { balanceDirection, formatMoney } from '../lib/currency'
import RollingAmount from './RollingAmount'

const colourOf = (cents) => (cents > 0 ? 'balance-positive' : cents < 0 ? 'balance-negative' : '')

// Where you stand across every group, at the top of the home page: one big
// figure, and under it what it's made of when money goes both ways. With
// more than one currency there's no single figure, so each gets its own line.
// `totals` come from homeBalances.js, in cents.
export default function HomeBalance({ totals }) {
  if (totals.length === 0) return null
  const left = totals.reduce((sum, t) => sum + t.left, 0)
  const leftNote = left > 0 && (
    <p className="muted home-balance-note">Includes {left === 1 ? "a group you've left" : `${left} groups you've left`}.</p>
  )

  if (totals.length > 1) {
    return (
      <section className="home-balance" aria-label="Your overall balance">
        <p className="home-balance-lead">Across your groups</p>
        <ul className="home-balance-currencies">
          {totals.map(({ code, owed, owe }) => (
            <li key={code}>
              <span className="muted">
                {balanceDirection((owed - owe) / 100)} <span className="visually-hidden">in</span> {code}
              </span>
              <RollingAmount
                className={`mono home-balance-amount is-small ${colourOf(owed - owe)}`}
                name={`home-${code}`}
                text={formatMoney(Math.abs(owed - owe) / 100, code)}
              />
            </li>
          ))}
        </ul>
        {leftNote}
      </section>
    )
  }

  const { code, owed, owe } = totals[0]
  const net = owed - owe
  const money = (cents) => formatMoney(cents / 100, code)
  const bothWays = owed > 0 && owe > 0
  return (
    <section className="home-balance" aria-label="Your overall balance">
      <p className="home-balance-lead">
        {net !== 0
          ? `Across your groups, ${balanceDirection(net / 100)}`
          : bothWays
            ? "Across your groups, it evens out"
            : "You're all even"}
      </p>
      {(net !== 0 || bothWays) && (
        <RollingAmount className={`mono home-balance-amount ${colourOf(net)}`} name={`home-${code}`} text={money(Math.abs(net))} />
      )}
      {bothWays && (
        <>
          <div className="home-balance-bar" aria-hidden="true">
            <span className="is-owed" style={{ flexGrow: owed }} />
            <span className="is-owing" style={{ flexGrow: owe }} />
          </div>
          <p className="home-balance-parts">
            <span>
              Owed to you <span className="mono balance-amount balance-positive">{money(owed)}</span>
            </span>
            <span>
              You owe <span className="mono balance-amount balance-negative">{money(owe)}</span>
            </span>
          </p>
        </>
      )}
      {leftNote}
    </section>
  )
}
