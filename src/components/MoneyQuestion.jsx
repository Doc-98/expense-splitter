import { useCurrency } from '../context/CurrencyContext'

// On a bill one person paid and one other owes all of: whether it was only
// money handed over (lib/handedMoney.js). Asked when its name says so, and
// while any bill like that is edited, only offered (`quiet`).
export default function MoneyQuestion({ handed, me, nameOf, quiet, busy, onPayment, onRealBill }) {
  const { format } = useCurrency()
  const inside = (id) => (id === me ? 'you' : nameOf(id))
  const whose = handed.to === me ? 'your' : `${nameOf(handed.to)}'s`
  return (
    <section className="money-question" aria-label="Bill or payment">
      <h2>
        {quiet
          ? `Only ${format(handed.amount)} handed to ${inside(handed.to)}?`
          : `Did ${inside(handed.from)} just give ${inside(handed.to)} money?`}
      </h2>
      <p>As a payment it stops counting as {whose} spending. Nobody&apos;s balance changes.</p>
      <div>
        {!quiet && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={onRealBill}>
            No, a real bill
          </button>
        )}
        <button type="button" className={quiet ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={onPayment}>
          {busy ? 'Turning it…' : quiet ? 'Turn it into a payment' : 'Yes, a payment'}
        </button>
      </div>
    </section>
  )
}
