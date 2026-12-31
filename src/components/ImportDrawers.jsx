import { useEffect, useRef, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { formatShortDate } from '../lib/billDate'
import { categoryColor } from '../lib/categoryPalette'
import { byName } from '../lib/handedMoney'
import { listNames } from '../lib/listNames'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { answered, isOwn, likelyAnswer, likelyPayers } from '../lib/splitwisePlan'
import Drawer from './Drawer'
import { PersonFace } from './ImportSlip'
import { Card, Fold, Toggle } from './SettingsParts'
import { ArrowRightIcon, BackArrowIcon, CheckIcon, ChevronIcon, PlusIcon } from './icons'

// What the lines of an import's receipt open (ImportSlip.jsx). `personOf`
// gives who a name in the file is: { id, name, avatarIcon, active }, no id
// for somebody who'd join as a guest.

const Done = ({ close }) => (
  <button type="button" className="btn-primary drawer-done" onClick={close}>
    Done
  </button>
)

// ---- Who's who -------------------------------------------------------------

export function WhoDrawer({ people, members, ids, personOf, groupName, onPick, onClose }) {
  const [asking, setAsking] = useState(null)
  const [last, setLast] = useState(null)
  // Whichever half is shown, the keyboard goes along.
  const focusRef = useRef(null)
  useEffect(() => {
    if (asking || last) focusRef.current?.focus({ preventScroll: true })
  }, [asking, last])

  const ask = (name) => {
    setAsking(name)
    setLast(name)
  }
  const pick = (id) => {
    onPick(asking, id)
    setAsking(null)
  }
  const nameOn = (id) => people.find((name) => ids[name] === id)
  const here = [...members].sort((a, b) => b.active - a.active)

  return (
    <Drawer
      title={asking ? `Who is ${asking}?` : "Who's who"}
      className="import-drawer"
      aside={
        asking && (
          <button ref={focusRef} type="button" className="icon-btn import-back" aria-label="Back to everybody" onClick={() => setAsking(null)}>
            <BackArrowIcon />
          </button>
        )
      }
      onClose={onClose}
    >
      {(close) =>
        asking ? (
          <div className="payer-faces import-next" style={{ '--columns': 4 }}>
            {here.map((m, i) => {
              const now = nameOn(m.id)
              return (
                <div key={m.id} className={`payer-face ${now === asking ? 'is-on' : ''}`} style={{ '--order': i }}>
                  <button type="button" aria-pressed={now === asking} onClick={() => pick(m.id)}>
                    <PersonFace person={m} isOn={now === asking} size={24} />
                    <span className="payer-face-name">{m.name}</span>
                    {((now && now !== asking) || !m.active) && <span className="payer-face-note">{now && now !== asking ? now : 'Left'}</span>}
                  </button>
                </div>
              )
            })}
            <div className={`payer-face ${ids[asking] ? '' : 'is-on'}`} style={{ '--order': here.length }}>
              <button type="button" aria-pressed={!ids[asking]} aria-label="A new guest" onClick={() => pick(null)}>
                <span className={`face ${ids[asking] ? 'is-former' : 'is-on'}`} aria-hidden="true">
                  <PlusIcon size={22} />
                </span>
                <span className="payer-face-name">Guest</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <p>Names in the file, and who they are in {groupName}.</p>
            <ul className="import-rows">
              {people.map((name) => {
                const person = personOf(name)
                return (
                  <li key={name}>
                    <span className="import-row-words">{name}</span>
                    <button
                      ref={name === last ? focusRef : undefined}
                      type="button"
                      className="import-person"
                      aria-label={`${name} is ${person.id ? person.name : 'a new guest'}. Change`}
                      onClick={() => ask(name)}
                    >
                      <PersonFace person={person} size={16} />
                      <span>{person.id ? person.name : 'Guest'}</span>
                      <ChevronIcon size={14} aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
            <Done close={close} />
          </>
        )
      }
    </Drawer>
  )
}

// ---- Bills the file isn't clear on -----------------------------------------

// One after the other, starting with `start` (an entry's key) or the first
// without an answer.
export function LookDrawer({ entries, answers, start, people, personOf, onAnswer, onClose }) {
  const { format } = useCurrency()
  const [at, setAt] = useState(() => Math.max(0, entries.findIndex((e) => (start ? e.key === start : !answers[e.key]))))
  const [picked, setPicked] = useState(null)
  const entry = entries[at]
  const own = isOwn(entry)
  const who = picked ?? answers[entry.key]?.who ?? likelyPayers(entry)
  const parts = answered(entry, who)
  const next = entries.findIndex((e) => e !== entry && !answers[e.key])
  const money = (cents) => format(cents / 100)
  const nameOf = (name) => personOf(name).name

  const titleRef = useRef(null)
  const isFirst = useRef(true)
  useEffect(() => {
    if (!isFirst.current) titleRef.current?.focus({ preventScroll: true })
    isFirst.current = false
  }, [at])

  function answer(out, close) {
    onAnswer(entry.key, { who, out })
    if (next === -1) return close()
    setPicked(null)
    setAt(next)
  }
  function tap(name) {
    if (own) return setPicked([name])
    // In the file's order, whoever is tapped first.
    setPicked(people.filter((p) => (p === name) !== who.includes(p)))
  }

  const likely = likelyAnswer(entry)
  const isLikely = !own && who.length === likelyPayers(entry).length && likelyPayers(entry).every((name) => who.includes(name))
  let says = "With this, the balances won't match Splitwise."
  if (own) says = "Somebody paid for themselves, and the file doesn't say who. It changes nobody's balance."
  else if (isLikely && likely.exact) says = "The file doesn't say, but this is what its balances add up to."
  else if (isLikely) says = "The file doesn't say how much each of them put in. Like this, every balance comes out right."

  return (
    <Drawer
      title={
        <span ref={titleRef} tabIndex={-1} key={entry.key} className="import-next">
          {entry.title}
        </span>
      }
      aside={<span className="mono import-cost">{money(entry.cost)}</span>}
      className="import-drawer"
      onClose={onClose}
    >
      {(close) => (
        <>
          <div key={entry.key} className="import-next">
            <p>{[formatShortDate(entry.day), entries.length > 1 && `${at + 1} of ${entries.length}`].filter(Boolean).join(' · ')}</p>
            <h3 className="import-question">{own ? 'Whose was it?' : 'Who paid?'}</h3>
            <p role="status" className={`import-says ${own || isLikely ? '' : 'is-off'}`}>
              {says}
            </p>
            <div className="payer-faces" style={{ '--columns': 4 }}>
              {people.map((name, i) => {
                const on = who.includes(name)
                return (
                  <div key={name} className={`payer-face ${on ? 'is-on' : ''}`} style={{ '--order': i }}>
                    <button type="button" aria-pressed={on} onClick={() => tap(name)}>
                      <PersonFace person={personOf(name)} isOn={on} size={24} />
                      <span className="payer-face-name">{nameOf(name)}</span>
                      <span className="payer-face-note mono">{on && !own ? money(parts.paid[name]) : ''}</span>
                    </button>
                  </div>
                )
              })}
            </div>
            <p className="import-shares">{parts && !own && sharedBy(people, parts.shares, nameOf, money)}</p>
          </div>
          <button type="button" className="btn-primary drawer-done" disabled={who.length === 0} onClick={() => answer(false, close)}>
            {own ? (next === -1 ? 'Done' : 'Next') : isLikely ? "That's right" : 'Use this'}
          </button>
          <div className="drawer-actions">
            <button type="button" className="btn-secondary" onClick={() => answer(true, close)}>
              Leave it out
            </button>
          </div>
        </>
      )}
    </Drawer>
  )
}

function sharedBy(people, shares, nameOf, money) {
  const parts = people.filter((name) => shares[name] > 0).map((name) => [name, shares[name]])
  const amounts = parts.map(([, cents]) => cents)
  if (Math.max(...amounts) - Math.min(...amounts) <= 1) return `Shared by ${listNames(parts.map(([name]) => nameOf(name)))}, ${money(amounts[0])} each`
  return `Shares: ${parts.map(([name, cents]) => `${nameOf(name)} ${money(cents)}`).join(', ')}`
}

// ---- Maybe here twice ------------------------------------------------------

export function TwiceDrawer({ twice, also, groupName, onToggle, onClose }) {
  const { format } = useCurrency()
  return (
    <Drawer title="Maybe here twice" className="import-drawer" onClose={onClose}>
      {(close) => (
        <>
          <p>
            {twice.length === 1 ? 'This looks' : 'These look'} like something somebody wrote down in {groupName} by hand, so {twice.length === 1 ? "it's" : "they're"} left out.
            Turn one on to add it all the same.
          </p>
          <div className="set-card import-twice">
            {twice.map(({ entry, bill, payment }) => (
              <Toggle
                key={entry.key}
                label={entry.title}
                name={`Add ${entry.title}, ${formatShortDate(entry.day)}`}
                hint={`${formatShortDate(entry.day)}, ${format(entry.cost / 100)}. Here ${bill ? `as “${bill.title}”` : 'as a payment'}, ${formatShortDate((bill ?? payment).at)}`}
                checked={also.has(entry.key)}
                onChange={(on) => onToggle(entry.key, on)}
              />
            ))}
          </div>
          <Done close={close} />
        </>
      )}
    </Drawer>
  )
}

// ---- Money, not spending ----------------------------------------------------

export function MoneyDrawer({ handed, asPayments, onToggle, onClose }) {
  const { format } = useCurrency()
  return (
    <Drawer title="Money, not spending?" className="import-drawer" onClose={onClose}>
      {(close) => (
        <>
          <p>
            {handed.length === 1 ? 'This has a name' : 'These have names'} like money handed over, not something bought. Turn{' '}
            {handed.length === 1 ? 'it on if it was, and it comes in as a payment' : 'on the ones that were, and they come in as payments'}. Balances stay the same.
          </p>
          <div className="set-card import-twice">
            {byName(handed).map(({ title, list }) => (
              <Toggle
                key={title}
                label={title}
                name={`${title}: money handed over`}
                hint={`${list.length} ${list.length === 1 ? 'bill' : 'bills'}, ${format(list.reduce((sum, e) => sum + e.cost, 0) / 100)}`}
                checked={list.every((e) => asPayments.has(e.key))}
                onChange={(on) => onToggle(list.map((e) => e.key), on)}
              />
            ))}
          </div>
          <Done close={close} />
        </>
      )}
    </Drawer>
  )
}

// ---- Categories -------------------------------------------------------------

// Long enough to see what was picked before it folds away.
const FOLDS_AFTER_MS = 260

// "TV/Phone/Internet" may go on to a next line after each slash.
export function CategoriesDrawer({ sorting, categories, onPick, onClose }) {
  const [open, setOpen] = useState(null)
  // As they were when it opened: a row doesn't move because of what's picked.
  const [order] = useState(() => sorting.rows.map((row) => row.key))
  const rows = order.map((key) => sorting.rows.find((row) => row.key === key))
  const { without } = sorting
  const buttons = useRef({})
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Picking the one it has takes it away again.
  function pick(row, category) {
    onPick(row.key, category.id === row.category?.id ? null : category.id)
    clearTimeout(timer.current)
    timer.current = setTimeout(
      () => {
        buttons.current[row.key]?.focus({ preventScroll: true })
        setOpen((now) => (now === row.key ? null : now))
      },
      prefersReducedMotion() ? 0 : FOLDS_AFTER_MS
    )
  }

  return (
    <Drawer title="Categories" className="import-drawer" onClose={onClose}>
      {(close) => (
        <>
          <p>What each one on Splitwise is called here.</p>
          <Card as="ul" className="import-categories">
            {rows.map((row, i) => (
              <li key={row.key}>
                <div className="import-category">
                  <span className="import-row-words">
                    {row.name.replaceAll('/', '/\u200b')} <span className="import-owes">{row.bills === 1 ? '1 bill' : `${row.bills.toLocaleString()} bills`}</span>
                  </span>
                  <ArrowRightIcon size={16} aria-hidden="true" />
                  <button
                    ref={(node) => {
                      buttons.current[row.key] = node
                    }}
                    type="button"
                    className={row.category ? 'import-person' : 'btn-secondary'}
                    aria-expanded={open === row.key}
                    aria-controls={`import-category-${i}`}
                    aria-label={row.category ? `${row.name} is ${row.category.name} here. Change` : `Choose a category for ${row.name}`}
                    onClick={() => setOpen(open === row.key ? null : row.key)}
                  >
                    {row.category && <span className="category-dot" style={{ background: categoryColor(row.category.color) }} aria-hidden="true" />}
                    <span>{row.category?.name ?? 'Choose'}</span>
                  </button>
                </div>
                <Fold open={open === row.key} id={`import-category-${i}`}>
                  <div className="category-grid" role="group" aria-label={`${row.name} is`}>
                    {categories.map((category) => (
                      <button key={category.id} type="button" aria-pressed={category.id === row.category?.id} onClick={() => pick(row, category)}>
                        <span className="category-dot" style={{ background: categoryColor(category.color) }} aria-hidden="true" />
                        <span>{category.name}</span>
                      </button>
                    ))}
                  </div>
                </Fold>
              </li>
            ))}
          </Card>
          {without > 0 && (
            <p className="import-after-rows">
              {without === 1 ? '1 bill has' : `${without.toLocaleString()} bills have`} none on Splitwise. You can sort {without === 1 ? 'it' : 'those by name'} afterwards.
            </p>
          )}
          <Done close={close} />
        </>
      )}
    </Drawer>
  )
}

// ---- Balances --------------------------------------------------------------

export function BalancesDrawer({ plan, hasTotals, hasMore, personOf, groupName, onLookAgain, onClose }) {
  const { format } = useCurrency()
  const money = (cents) => format(cents / 100)
  const says = (cents) => (cents === 0 ? 'All even' : cents > 0 ? `gets back ${money(cents)}` : `owes ${money(-cents)}`)
  let intro = 'With these, everybody owes or gets back exactly what Splitwise says.'
  if (!hasTotals) intro = "The file doesn't have everybody's balance, so there's nothing to check these with."
  else if (plan.off) intro = 'Some balances would come out different from what Splitwise says.'

  return (
    <Drawer title={!hasTotals ? 'Balances' : plan.off ? 'Not quite the same' : 'Same as in Splitwise'} className="import-drawer" onClose={onClose}>
      {(close) => (
        <>
          <p>
            {intro}
            {hasMore && ` What's in ${groupName} besides this file comes on top.`}
          </p>
          <ul className="import-rows">
            {plan.balances.map(({ name, wanted, got, off }, i) => {
              const person = personOf(name)
              return (
                <li key={name}>
                  <PersonFace person={person} size={17} />
                  <span className="import-row-words">
                    {person.name} <span className={`import-owes ${got < 0 ? 'is-off' : got > 0 ? 'is-plus' : ''}`}>{says(got)}</span>
                  </span>
                  {off ? (
                    <span className="mono import-gap">{money(Math.abs(got - wanted))} off</span>
                  ) : (
                    hasTotals && (
                      <span className="import-tick" role="img" aria-label="Same as Splitwise" style={{ '--order': i }}>
                        <CheckIcon size={15} />
                      </span>
                    )
                  )}
                </li>
              )
            })}
          </ul>
          {plan.reasons.map(({ entry, out }) => (
            <div key={entry.key} className="import-reason">
              <span>{out ? `You left out ${entry.title}.` : `For ${entry.title}, other people paid than Splitwise counted with.`}</span>
              <button type="button" className="btn-secondary" onClick={() => onLookAgain(entry.key)}>
                Look again
              </button>
            </div>
          ))}
          {plan.off && plan.reasons.length === 0 && <p>The bills in the file don&apos;t add up to its own last line.</p>}
          <Done close={close} />
        </>
      )}
    </Drawer>
  )
}

// ---- Rows that couldn't be read --------------------------------------------

export function UnreadDrawer({ unread, onClose }) {
  return (
    <Drawer title="Couldn't be read" className="import-drawer" onClose={onClose}>
      {(close) => (
        <>
          <ul className="import-rows">
            {unread.map((says, i) => (
              <li key={i}>
                <span className="import-row-words">{says}</span>
              </li>
            ))}
          </ul>
          <Done close={close} />
        </>
      )}
    </Drawer>
  )
}
