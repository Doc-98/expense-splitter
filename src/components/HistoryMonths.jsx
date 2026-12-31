import { useState } from 'react'
import { isBetween, monthOf, monthsShowing, paymentDay, paymentTotals } from '../lib/paymentHistory'
import HistoryRow from './HistoryRow'
import PaymentTotals from './PaymentTotals'
import { PersonFace } from './PaymentParts'
import { ArrowRightIcon } from './icons'

// History by month: a face to see only your payments with one person, what
// you've received and paid, and a card for each month.
export default function HistoryMonths({ history }) {
  const { months, payments, leaving, me, count, allMembers, nameOf, format } = history
  const [chosen, setWho] = useState(null)
  const others = allMembers.filter((m) => m.id !== me && (m.active || payments.some((p) => isBetween(p, m.id))))
  // With their last payment undone, somebody who left has no face to tap.
  const who = others.length > 1 && others.some((m) => m.id === chosen) ? chosen : null
  if (who !== chosen) setWho(who)
  const matches = (p) => who === null || isBetween(p, who)
  // Whoever is being undone has already stopped counting.
  const counted = payments.filter((p) => matches(p) && p.id !== leaving?.payment.id)
  const { received, paid } = paymentTotals(counted, me)
  const shown = monthsShowing(months, count, matches)

  function choose(id) {
    setWho(id)
    history.onToggle(null)
  }
  const face = (id, name, picture, order) => (
    <button key={id ?? 'all'} type="button" className="history-face" aria-pressed={who === id} style={{ '--order': order }} onClick={() => choose(id)}>
      {picture}
      <span>{name}</span>
    </button>
  )

  return (
    <>
      {others.length > 1 && (
        <div className="history-faces" role="group" aria-label="Whose payments">
          {face(null, 'All', <span className={`face ${who === null ? 'is-on' : ''}`} aria-hidden="true">All</span>, 0)}
          {others.map((m, i) => face(m.id, m.name, <PersonFace person={m} isOn={who === m.id} size={20} />, i + 1))}
        </div>
      )}
      <section className="history-summary" aria-label="In total">
        <PaymentTotals received={received} paid={paid} format={format} />
        <div className="history-bar" aria-hidden="true">
          <span className="is-in" style={{ flexGrow: received }} />
          <span style={{ flexGrow: paid }} />
        </div>
        <p>
          With {who === null ? 'everyone' : nameOf(who)}
          {counted.length > 0 && `, since ${monthOf(counted.at(-1))}`}
        </p>
      </section>
      {counted.length === 0 && !leaving && <p className="history-none">No payments {who === null ? 'yet' : `with ${nameOf(who)} yet`}.</p>}
      {shown.map((month, i) => {
        const inMonth = month.payments.filter((p) => matches(p) && p.id !== leaving?.payment.id)
        const sums = paymentTotals(inMonth, me)
        return (
          <section key={month.key} className={`history-fold ${inMonth.length ? 'is-shown' : ''}`} inert={!inMonth.length}>
            <div>
              <div className="history-month" style={{ '--order': i }}>
                <h2>
                  <span>{month.label}</span>
                  {sums.received > 0 && <span className="mono is-in">+{format(sums.received)}</span>}
                  {sums.paid > 0 && <span className="mono">-{format(sums.paid)}</span>}
                </h2>
                <ul className="history-card">
                  {month.payments.map((p) => (
                    <Row key={p.id} payment={p} history={history} gone={!matches(p) || leaving?.payment.id === p.id} />
                  ))}
                </ul>
              </div>
            </div>
          </section>
        )
      })}
      {months.slice(shown.length).some((month) => month.payments.some(matches)) && (
        <button type="button" className="btn-secondary history-earlier" onClick={history.onEarlier}>
          Show earlier payments
        </button>
      )}
    </>
  )
}

function Row({ payment, history, gone }) {
  const { me, personOf, nameOf, amountOf } = history
  const { from_member: from, to_member: to } = payment
  const amount = amountOf(payment)
  return (
    <HistoryRow payment={payment} history={history} gone={gone}>
      <span className="history-pair" aria-hidden="true">
        <PersonFace person={personOf(from)} isOn={from === me} size={15} />
        <ArrowRightIcon size={12} />
        <PersonFace person={personOf(to)} isOn={to === me} size={15} />
      </span>
      <span className="history-words">
        <span>
          {nameOf(from)} paid {nameOf(to, true)}
        </span>{' '}
        <span className="history-day">
          {paymentDay(payment)}
          {payment.turned_bills && ` · ${payment.turned_bills.title}`}
        </span>
      </span>{' '}
      <span className={`mono ${amount.tone}`}>{amount.text}</span>
    </HistoryRow>
  )
}
