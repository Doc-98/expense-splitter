import { useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import AvatarGlyph from './AvatarGlyph'
import { SettleIcon, ReceiptIcon } from './icons'
import NetBalanceLine from './NetBalanceLine'
import PageLink from './PageLink'

// A real group's "where do I stand" block on the group page: the debts
// that involve you, then Settle up / Record payment / History. Rendered
// only once the server-computed `settlement` has arrived, so an empty
// group never flashes "you're all settled up" before it actually knows.
//
// `hold` keeps the figures as they were while the ink of a bill just saved
// covers them. `justAdded` is true while that bill is arriving: the balance
// then says how much it moved. `note` is said under it.
export default function GroupBalanceSummary({
  groupId,
  settlement,
  members,
  myParticipantId,
  highlightFullBalanceLine,
  netBalanceStyle = 'top',
  hold = false,
  justAdded = false,
  note = null,
}) {
  const { format } = useCurrency()
  // Settlement's own from/to are member ids, same as everywhere else this
  // app resolves a name from one.
  const describe = (t) => {
    const iOwe = t.from === myParticipantId
    return { iOwe, other: members.find((m) => m.id === (iOwe ? t.to : t.from)) }
  }
  // The debts that actually involve you, out of the group's full
  // simplified list — everything else lives one tap away on the Settle Up
  // page (see the action row below), not here.
  const myBalanceLines = settlement.filter((t) => t.from === myParticipantId || t.to === myParticipantId)
  // What's owed to you minus what you owe, across every line above. The
  // simplified debts keep each person's net unchanged, so this is the same
  // figure get_group_balances() holds for you; rounded to the cent against
  // float drift from adding amounts.
  const net =
    Math.round(myBalanceLines.reduce((sum, t) => sum + (t.to === myParticipantId ? t.amount : -t.amount), 0) * 100) /
    100
  const showNet = myBalanceLines.length >= 2 && netBalanceStyle !== 'off'
  // Which figure the group's card on the home page turns into, and which
  // ones Settle up opens with (pageGrowth.js).
  const flyingDebt = (t) => `settle.amount.${describe(t).other?.id}`
  const oneDebt = myBalanceLines.length === 1

  // The figure from before the bill, to say how far it moved.
  const [settledNet, setSettledNet] = useState(net)
  if (!justAdded && !hold && settledNet !== net) setSettledNet(net)
  const change = justAdded && !hold ? Math.round((net - settledNet) * 100) / 100 : 0
  const sameWay = net !== 0 && settledNet !== 0 && Math.sign(net) === Math.sign(settledNet)
  const changeText =
    change !== 0 && sameWay ? `${format(Math.abs(change))} ${change > 0 === net > 0 ? 'more' : 'less'}` : null

  return (
    <>
      {/* The balance summary — everything a "how much did you spend"
          question needs at a glance, unlike the full settlement (via the
          Settle Up button) which lists every debt in the group, not just
          yours. */}
      <div className="balance-summary">
        {myBalanceLines.length === 0 ? (
          <p className="muted">You're all settled up in this group.</p>
        ) : (
          <>
          {/* The net only adds something with two or more debts to add
              up. Above the list, or below it, per Settings > Layout. Above,
              a single debt takes the headline itself instead of standing
              under a total that would only repeat it. */}
          {netBalanceStyle === 'top' && (
            <NetBalanceLine
              label={showNet ? null : <Debt {...describe(myBalanceLines[0])} />}
              net={net}
              layout="top"
              highlight={highlightFullBalanceLine}
              name={`group-${groupId}`}
              hold={hold}
              change={changeText}
              fly={`group.amount ${showNet ? '' : flyingDebt(myBalanceLines[0])}`}
            />
          )}
          {(showNet || netBalanceStyle !== 'top') && myBalanceLines.map((t) => {
            const { iOwe, other } = describe(t)
            // Settings > Groups' own "Color the whole balance line"
            // toggle — on (the default) colors the whole <p>, which the
            // amount span below then just inherits; off leaves the line
            // in the ordinary text color and puts the same class on the
            // amount alone instead. Either way it's the same two utility
            // classes the rest of the app already colors a balance with
            // (.balance-positive/.balance-negative on a bill row's own
            // "You lent"/"You borrowed") — nothing new invented here.
            const colorClass = iOwe ? 'balance-negative' : 'balance-positive'
            return (
              <p
                key={`${t.from}>${t.to}`}
                className={`balance-line has-avatar ${highlightFullBalanceLine ? colorClass : ''}`}
              >
                <Debt iOwe={iOwe} other={other} />{' '}
                <span
                  className={`mono ${highlightFullBalanceLine ? '' : colorClass}`}
                  data-fly={`${oneDebt ? 'group.amount ' : ''}${flyingDebt(t)}`}
                >
                  {format(t.amount)}
                </span>
              </p>
            )
          })}
          {showNet && netBalanceStyle !== 'top' && (
            <NetBalanceLine net={net} layout={netBalanceStyle} highlight={highlightFullBalanceLine} fly="group.amount" />
          )}
          </>
        )}
      </div>
      {note && <p className="unfinished-note">{note}</p>}
      {/* Settle up is deliberately the loud one here (.btn-primary, its own
          icon) — it's the action that actually resolves something; Record
          a payment and History are both just navigation to their own pages
          (RecordPayment.jsx/History.jsx), plain .btn-secondary like any
          other secondary action in this app. */}
      <div className="settle-actions">
        <PageLink page="settle" to={`/groups/${groupId}/settle-up`} className="btn-primary btn-with-icon">
          <SettleIcon size={16} />
          <span data-fly="settle.title">Settle up</span>
        </PageLink>
        <PageLink page="record" to={`/groups/${groupId}/record-payment`} className="btn-secondary" data-fly="record.button">
          Record payment
        </PageLink>
        <PageLink page="history" to={`/groups/${groupId}/history`} className="btn-secondary btn-with-icon">
          <ReceiptIcon size={16} />
          <span data-fly="history.title">History</span>
        </PageLink>
      </div>
    </>
  )
}

// "Marta owes you" / "You owe Marta", after their avatar.
function Debt({ iOwe, other }) {
  const name = other?.name || 'Someone'
  return (
    <>
      <span className="balance-avatar" aria-hidden="true" data-fly={`group.face.${other?.id} settle.face.${other?.id}`}>
        <AvatarGlyph iconId={other?.avatarIcon} name={name} size={17} />
      </span>
      <span data-fly={`settle.words.${other?.id}`}>
        {iOwe ? (
          <>
            You owe <strong>{name}</strong>
          </>
        ) : (
          <>
            <strong>{name}</strong> owes you
          </>
        )}
      </span>
    </>
  )
}
