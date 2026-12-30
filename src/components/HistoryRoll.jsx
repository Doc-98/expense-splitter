import { dayOf, monthsShowing, paymentDay, paymentTotals } from '../lib/paymentHistory'
import HistoryRow from './HistoryRow'
import PaymentTotals from './PaymentTotals'
import ReceiptSlip from './ReceiptSlip'

// History as one long till receipt: a line per payment, each month's totals
// under it, and everything added up at the end.
export default function HistoryRoll({ history }) {
  const { months, payments, leaving, me, count, groupName, nameOf, format, amountOf } = history
  const counted = payments.filter((p) => p.id !== leaving?.payment.id)
  const shown = monthsShowing(months, count)
  const totals = paymentTotals(counted, me)

  return (
    <ReceiptSlip className="history-roll">
      <div className="history-roll-head">
        <h2>{groupName}</h2>
        <p className="mono">
          {counted.length} {counted.length === 1 ? 'payment' : 'payments'}
          {counted.length > 0 && ` since ${dayOf(counted.at(-1))}`}
        </p>
      </div>
      {shown.map((month) => {
        const inMonth = month.payments.filter((p) => p.id !== leaving?.payment.id)
        const sums = paymentTotals(inMonth, me)
        // The last one of a month leaves with its month.
        const empty = inMonth.length === 0 && leaving?.folding
        return (
          <section key={month.key} className={`history-fold ${empty ? '' : 'is-shown'}`} inert={empty}>
            <div>
              <h3 className="mono">{month.label}</h3>
              <ul>
                {month.payments.map((p) => {
                  const undone = leaving?.payment.id === p.id
                  const amount = amountOf(p)
                  return (
                    <HistoryRow key={p.id} payment={p} history={history} struck={undone} gone={undone && leaving.folding}>
                      <span className="history-day">{paymentDay(p)}</span>{' '}
                      <span className="history-words">
                        {nameOf(p.from_member)} <span aria-hidden="true">→</span>
                        <span className="visually-hidden">paid</span> {nameOf(p.to_member, true)}
                      </span>{' '}
                      <span className={amount.tone}>{amount.text}</span>
                      {undone && (
                        <span className="history-undone" aria-hidden="true">
                          Undone
                        </span>
                      )}
                    </HistoryRow>
                  )
                })}
              </ul>
              {(sums.received > 0 || sums.paid > 0) && (
                <p className="history-month-sums mono">
                  <span>Month</span>
                  {sums.received > 0 && <span className="is-in">+{format(sums.received)}</span>}
                  {sums.paid > 0 && <span>-{format(sums.paid)}</span>}
                </p>
              )}
            </div>
          </section>
        )
      })}
      {months.length > shown.length && (
        <button type="button" className="btn-secondary history-earlier" onClick={history.onEarlier}>
          Print earlier payments
        </button>
      )}
      <div className="history-roll-end">
        <PaymentTotals received={totals.received} paid={totals.paid} format={format} />
      </div>
    </ReceiptSlip>
  )
}
