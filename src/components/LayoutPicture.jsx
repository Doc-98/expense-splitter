import { DEFAULT_CATEGORIES } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import { Fold } from './SettingsParts'

const categoryCalled = (name) => DEFAULT_CATEGORIES.find((c) => c.name === name)
const GROCERIES = categoryCalled('Groceries')
const EATING_OUT = categoryCalled('Eating out')
const HOUSEHOLD = categoryCalled('Household')
const TRANSPORT = categoryCalled('Transport')

// What each change is seen on. A group page, unless it says otherwise.
const SHOWN_ON = { period: 'stats', budgets: 'stats', itemCategoryDisplay: 'bill' }

const Dot = ({ category }) => <span className="category-dot" style={{ background: categoryColor(category.color) }} />

// Settings > Layout's live picture: made-up figures, never anyone's own. It
// stays the same height whatever is on it, so nothing under it moves.
export default function LayoutPicture({ stats, group, changed, format }) {
  // A new key each time, so the light goes on again.
  const lit = (what) => (changed.what === what ? { key: `${what}-${changed.times}`, className: 'is-lit' } : { key: what })
  const page = SHOWN_ON[changed.what] ?? 'group'
  const Picture = { group: GroupPicture, stats: StatsPicture, bill: BillPicture }[page]
  return (
    <div className="set-live" aria-hidden="true">
      <div className="set-card">
        <div className="set-swap" key={page}>
          <Picture stats={stats} group={group} lit={lit} format={format} />
        </div>
      </div>
    </div>
  )
}

function GroupPicture({ group, lit, format }) {
  const { netBalanceStyle, highlightFullBalanceLine: whole } = group
  const { key: netKey, className: netLit = '' } = lit('netBalanceStyle')
  const { key: linesKey, className: linesLit } = lit('highlightFullBalanceLine')
  const { key: quickKey, className: quickLit = '' } = lit('showQuickStats')
  const { key: outKey, className: outLit = '' } = lit('uninvolvedBillDisplay')
  const debt = (words, amount, color) => (
    <span className={whole ? color : ''}>
      <span>{words}</span>
      <b className={`mono ${color}`}>{format(amount)}</b>
    </span>
  )
  return (
    <>
      <b className="set-live-title">Household</b>
      <Fold open={netBalanceStyle === 'top'}>
        <span className={`set-live-row ${netLit}`} key={netKey}>
          <span className="muted">You&rsquo;re owed in total</span>
          <b className="mono set-live-net balance-positive">{format(25.95)}</b>
        </span>
      </Fold>
      <div className={`set-live-debts ${linesLit ?? ''}`} key={linesKey}>
        {debt('Luca owes you', 44.15, 'balance-positive')}
        {debt('You owe Marta', 18.2, 'balance-negative')}
      </div>
      <Fold open={netBalanceStyle === 'total'}>
        <span className={`set-live-row is-total ${netLit}`} key={netKey}>
          <b>Net</b>
          <span className="balance-positive">
            you&rsquo;re owed <b className="mono">{format(25.95)}</b>
          </span>
        </span>
      </Fold>
      <Fold open={netBalanceStyle === 'note'}>
        <span className={`set-live-note ${netLit}`} key={netKey}>
          Overall you&rsquo;re owed {format(25.95)}
        </span>
      </Fold>
      <Fold open={group.showQuickStats}>
        <span className={`set-live-quick ${quickLit}`} key={quickKey}>
          <span>
            <b className="mono">{format(42)}</b> this week
          </span>
          <span>
            <b className="mono">{format(186.5)}</b> this month
          </span>
        </span>
      </Fold>
      <div className="set-live-bill">
        <Dot category={EATING_OUT} />
        <b>Pizza night</b>
        <span>
          <span className="mono">{format(66)}</span>
          <Fold open={group.showLentBorrowedStatus}>
            <span className="balance-positive">You lent {format(55)}</span>
          </Fold>
        </span>
      </div>
      <div className="set-live-bill">
        <Dot category={TRANSPORT} />
        <b>Concert tickets</b>
        <span key={outKey} className={`mono muted ${outLit}`}>
          {group.uninvolvedBillDisplay === 'amount' ? format(124) : '–'}
        </span>
      </div>
    </>
  )
}

const PERIODS = {
  week: ['This week', [30, 55, 20, 80, 45, 65]],
  month: ['This month', [60, 35, 75, 50, 90, 40]],
  year: ['This year', [45, 70, 55, 85, 60, 95]],
  all: ['All time', [25, 40, 52, 66, 80, 95]],
}

function StatsPicture({ stats, format }) {
  const [name, columns] = PERIODS[stats.defaultGranularity] ?? PERIODS.month
  return (
    <>
      <span className="set-live-row">
        <b className="set-live-title">Your stats</b>
        <span className="muted set-swap" key={name}>
          {name}
        </span>
      </span>
      <span className="set-live-columns">
        {columns.map((height, i) => (
          <span key={i} style={{ height: `${height}%` }} />
        ))}
      </span>
      <Fold open={stats.thresholdsPosition !== 'hidden'}>
        <span className="set-live-budget">
          <Dot category={GROCERIES} />
          Groceries
          <span className="set-spent-bar">
            <span style={{ width: '70%', background: categoryColor(GROCERIES.color) }} />
          </span>
          <span className="muted">
            {format(84)} of {format(120)}
          </span>
        </span>
      </Fold>
    </>
  )
}

const ITEMS = [
  ['Milk', 1.29, GROCERIES],
  ['Dish soap', 2.15, HOUSEHOLD],
  ['Pasta', 2.58, GROCERIES],
]

function BillPicture({ group, format }) {
  const grouped = group.itemCategoryDisplay === 'grouped'
  const row = ([name, price, category]) => (
    <span className="set-live-row" key={name}>
      <span>
        {name}
        {!grouped && category !== GROCERIES && <span className="set-sub">{category.name}</span>}
      </span>
      <span className="mono">{format(price)}</span>
    </span>
  )
  return (
    <>
      <b className="set-live-title">Corner shop</b>
      <div className="set-live-items set-swap" key={String(grouped)}>
        {grouped
          ? [GROCERIES, HOUSEHOLD].map((category) => {
              const own = ITEMS.filter(([, , of]) => of === category)
              return (
                <div key={category.name}>
                  <span className="set-live-row is-head">
                    <span>
                      <Dot category={category} /> {category.name}
                    </span>
                    <span className="mono">{format(own.reduce((sum, [, price]) => sum + price, 0))}</span>
                  </span>
                  {own.map(row)}
                </div>
              )
            })
          : ITEMS.map(row)}
      </div>
    </>
  )
}
