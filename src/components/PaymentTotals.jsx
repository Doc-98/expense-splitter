import RollingAmount from './RollingAmount'

// "You received" and "You paid", over the payments being looked at.
export default function PaymentTotals({ received, paid, format }) {
  return (
    <dl className="history-totals">
      <div>
        <dt>You received</dt>
        <dd className="mono is-in">
          <RollingAmount text={format(received)} />
        </dd>
      </div>
      <div>
        <dt>You paid</dt>
        <dd className="mono">
          <RollingAmount text={format(paid)} />
        </dd>
      </div>
    </dl>
  )
}
