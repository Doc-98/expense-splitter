import { useCurrency } from '../context/CurrencyContext'
import RollingAmount from './RollingAmount'

// Your net balance in a group — what you're owed minus what you owe — in
// the layout chosen in Settings > Layout (netBalanceStyle, see
// groupViewPreferences.js):
//   'top'   the headline above the debts: which way it goes, then the
//           amount in large figures that roll when it changes (the default)
//   'total' under the debts, after a thin rule, the total on the right
//   'note'  one small grey line under the debts, only the amount coloured
// ('off' never renders this). The direction is always spelled out in
// words, so colour is never the only cue. `highlight` is the "Highlight the
// whole balance line" setting, which 'top' and 'total' follow like the
// debt lines do. Only for 'top': `name` identifies the rolling figure,
// `hold` keeps it still for now, and `change` is a short note beside it
// ("€18.47 more") right after a bill moved it. With a single debt there's
// nothing to add up, so the headline is that debt, worded by `label`.
// `fly` names the amount for a page opening with it (pageGrowth.js).
export default function NetBalanceLine({ net, layout, highlight, name = null, hold = false, change = null, label = null, fly }) {
  const { format } = useCurrency()
  const colorClass = net > 0 ? 'balance-positive' : net < 0 ? 'balance-negative' : ''
  const direction = net > 0 ? "you're owed" : 'you owe'
  const amount = (className) => <span className={`mono ${className}`} data-fly={fly}>{format(Math.abs(net))}</span>

  if (layout === 'note') {
    return (
      <p className="balance-net-note">
        {net === 0 ? "Overall you're even" : <>Overall {direction} {amount(colorClass)}</>}
      </p>
    )
  }

  if (layout === 'total') {
    return (
      <p className={`balance-net-total ${highlight ? colorClass : ''}`}>
        <span className="balance-net-label">Net</span>
        {net === 0 ? "you're even" : <span>{direction} {amount(highlight ? '' : colorClass)}</span>}
      </p>
    )
  }

  return (
    <p className={`balance-headline ${highlight ? colorClass : ''}`}>
      <span className="balance-headline-label">
        {label || (net === 0 ? "You're even overall" : net > 0 ? "You're owed in total" : 'You owe in total')}
      </span>{' '}
      {net !== 0 && (
        <RollingAmount
          className={`mono balance-headline-amount ${highlight ? '' : colorClass}`}
          text={format(Math.abs(net))}
          name={name}
          hold={hold}
          fly={fly}
        />
      )}
      {change && <span className="balance-change">{change}</span>}
    </p>
  )
}
