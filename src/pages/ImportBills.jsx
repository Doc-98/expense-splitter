import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { formatShortDate } from '../lib/billDate'
import { fetchCategories } from '../lib/categories'
import { addImport, fetchImportGroup, fetchLastImport, fetchWhatsHere, undoImport } from '../lib/imports'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { fetchAllGroupMembers } from '../lib/members'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { sortIntoCategories } from '../lib/splitwiseCategories'
import { parseSplitwiseCsv } from '../lib/splitwiseImport'
import { alreadyHere, makePlan, maybeTwice, toRequest, whoIsWho } from '../lib/splitwisePlan'
import { useConfirm } from '../lib/useConfirm'
import { usePageArrived } from '../lib/usePageArrived'
import BackButton from '../components/BackButton'
import ConfirmSheet from '../components/ConfirmSheet'
import { BalancesDrawer, CategoriesDrawer, LookDrawer, MoneyDrawer, TwiceDrawer, UnreadDrawer, WhoDrawer } from '../components/ImportDrawers'
import ImportSlip from '../components/ImportSlip'
import ReceiptSlip from '../components/ReceiptSlip'
import RollingAmount from '../components/RollingAmount'
import { CheckIcon, FileIcon, TagIcon, UndoIcon } from '../components/icons'

// The number of bills rolls up while the file is read; then, once they're in,
// the stamp, and the receipt rolling back up. As long as in import.css.
const COUNT_MS = 1150
const STAMP_MS = 700
const GONE_MS = 480

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : ms))
const counted = (n, one) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`
const billsAndPayments = (bills, payments) =>
  [bills > 0 && counted(bills, 'bill'), payments > 0 && counted(payments, 'payment')].filter(Boolean).join(' and ')

function withKeys(set, keys, on) {
  const next = new Set(set)
  for (const key of keys) next[on ? 'add' : 'delete'](key)
  return next
}

// Bringing a Splitwise group's history in: choose the file, see everything it
// comes to on one receipt, add it all at once, and take it all back if it
// isn't right. What it comes to is worked out in lib/splitwisePlan.js.
export default function ImportBills() {
  usePageArrived()
  const { groupId } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const { confirm, sheetProps } = useConfirm()
  const fileRef = useRef(null)

  // 'start', 'reading', 'ready', 'adding', 'stamped', 'gone' or 'done'
  const [stage, setStage] = useState('start')
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [group, setGroup] = useState(null)
  const [members, setMembers] = useState([])
  const [last, setLast] = useState(null)
  const [rows, setRows] = useState(0)
  // What the file says and what the group has, and the answers given.
  const [read, setRead] = useState(null)
  const [ids, setIds] = useState({})
  const [answers, setAnswers] = useState({})
  const [also, setAlso] = useState(() => new Set())
  // Bills that were only money handed over, once they've been looked at.
  const [asPayments, setAsPayments] = useState(() => new Set())
  const [sawMoney, setSawMoney] = useState(false)
  // The categories chosen instead of the likely ones, by their name on Splitwise.
  const [picks, setPicks] = useState({})
  // { name, at } of the drawer that's open.
  const [drawer, setDrawer] = useState(null)
  const [undoing, setUndoing] = useState(false)
  const [added, setAdded] = useState(null)

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    Promise.all([fetchImportGroup(groupId), fetchAllGroupMembers(groupId), fetchLastImport(groupId)])
      .then(([nextGroup, nextMembers, nextLast]) => {
        if (cancelled) return
        setGroup(nextGroup)
        setMembers(nextMembers)
        setLast(nextLast)
      })
      .catch((err) => !cancelled && setError(`Couldn't load this group: ${loadErrorMessage(err)}`))
    return () => {
      cancelled = true
    }
  }, [groupId, isOnline])

  const twice = useMemo(() => (read ? maybeTwice(read.parsed.entries, ids, read.here, read.found) : []), [read, ids])
  const plan = useMemo(
    () => read && makePlan({ parsed: read.parsed, found: read.found, twice, answers, also, asPayments }),
    [read, twice, answers, also, asPayments]
  )
  const sorting = useMemo(
    () => plan && sortIntoCategories([...plan.bills.map((b) => b.entry), ...plan.toLookAt], read.categories, picks),
    [plan, read, picks]
  )
  // Kept until something in it changes: asked for again after an answer that
  // never came, it's the same request, and nothing is added twice.
  const request = useMemo(() => plan && toRequest(groupId, plan, ids, sorting.categoryOf), [groupId, plan, ids, sorting])

  const groupName = group?.name || 'your group'
  const me = members.find((m) => m.userId && m.userId === user?.id)
  const canUndoLast = last && (last.createdBy === user?.id || (me && me.id === group?.admin_id))

  // What the file says, next to what the group has now. Whoever was `picked`
  // for a name stays.
  async function compare(parsed, picked = {}) {
    const [nextMembers, here, categories] = await Promise.all([fetchAllGroupMembers(groupId), fetchWhatsHere(groupId), fetchCategories(groupId)])
    const found = alreadyHere(parsed.entries, here)
    const fits = whoIsWho(parsed.people, nextMembers, found, parsed.entries)
    const taken = Object.values(picked)
    setMembers(nextMembers)
    setIds(Object.fromEntries(parsed.people.map((name) => [name, picked[name] ?? (taken.includes(fits[name]) ? null : fits[name])])))
    setRead({ parsed, here, found, categories })
  }

  async function choose(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setNotice(null)
    try {
      const [text, nextGroup] = await Promise.all([file.text(), fetchImportGroup(groupId)])
      const parsed = parseSplitwiseCsv(text, nextGroup.currency_code)
      if (parsed.problem) return setError(parsed.problem)
      if (parsed.entries.length === 0) return setError('There are no bills in that file.')
      setGroup(nextGroup)
      setRows(parsed.entries.length)
      setStage('reading')
      setAnswers({})
      setAlso(new Set())
      setAsPayments(new Set())
      setSawMoney(false)
      setPicks({})
      await Promise.all([compare(parsed), wait(COUNT_MS)])
      setStage('ready')
    } catch (err) {
      setStage('start')
      setError(`Couldn't read that file: ${loadErrorMessage(err)}`)
    }
  }

  function personOf(name) {
    return members.find((m) => m.id === ids[name]) ?? { id: null, name, avatarIcon: null }
  }

  // Whoever had that person already gets who this name was before.
  function pickPerson(name, id) {
    const other = id && read.parsed.people.find((n) => n !== name && ids[n] === id)
    setIds({ ...ids, [name]: id, ...(other && { [other]: ids[name] }) })
  }

  async function add() {
    setError(null)
    setNotice(null)
    setStage('adding')
    try {
      await addImport(request)
    } catch (err) {
      if (err.message?.includes('already here')) {
        const others = 'Somebody has just brought some of these in.'
        try {
          await compare(read.parsed, ids)
          setError(`${others} Here's what's left.`)
        } catch {
          setError(`${others} Choose the file again to see what's left.`)
        }
        return setStage('ready')
      }
      setStage('ready')
      // An answer from the database has a code, and means nothing went in.
      // Without one, it may have: only the answer got lost.
      if (err.code) setError(`Nothing was added: ${loadErrorMessage(err)}`)
      else setError("No answer came back, so they may be in or not. Try again: nothing goes in twice.")
      return
    }
    setAdded({ id: request.new_import_id, bills: plan.bills.length, payments: plan.payments.length, off: plan.off, checked: Boolean(read.parsed.totals), unsorted: plan.bills.length - sorting.sorted })
    setStage('stamped')
    await wait(STAMP_MS)
    setStage('gone')
    await wait(GONE_MS)
    setStage('done')
  }

  async function takeBack(importId) {
    setError(null)
    setUndoing(true)
    try {
      await undoImport(importId, groupId)
      setLast(await fetchLastImport(groupId))
      setAdded(null)
      setRead(null)
      setStage('start')
      setNotice(`Taken back. ${groupName} is as it was before.`)
    } catch (err) {
      setError(`Couldn't take them back: ${loadErrorMessage(err)}`)
    } finally {
      setUndoing(false)
    }
  }

  async function takeLastBack() {
    const what = billsAndPayments(last.bills, last.payments)
    const sure = await confirm({
      title: `Take back ${what}?`,
      body: `They leave ${groupName}, with anything changed on them since, and guests who only came along with them. You can bring the file in again.`,
      confirmLabel: 'Take them back',
    })
    if (sure) takeBack(last.id)
  }

  const isReady = ['ready', 'adding', 'stamped', 'gone'].includes(stage)
  const news = plan ? plan.bills.length + plan.payments.length : 0
  const left = plan?.toLookAt.length ?? 0
  const money = sawMoney ? 0 : (plan?.handed.length ?? 0)

  let mainLabel = plan && `Add ${plan.bills.length > 0 ? counted(plan.bills.length, 'bill') : counted(plan.payments.length, 'payment')}`
  if (plan?.off) mainLabel = 'Add them anyway'
  if (left > 0) mainLabel = left === 1 ? (plan.unclear.length === 1 ? 'Look at that bill' : 'Look at the last one') : `Look at the ${left}`
  else if (money > 0) mainLabel = money === 1 ? 'Look at that bill' : `Look at the ${money}`
  else if (news === 0) mainLabel = `Back to ${groupName}`
  if (stage !== 'ready') mainLabel = 'Adding…'

  function main() {
    if (left > 0) setDrawer({ name: 'look' })
    else if (money > 0) setDrawer({ name: 'money' })
    else if (news === 0) navigate(`/groups/${groupId}`)
    else add()
  }

  const drawerProps = read && { people: read.parsed.people, personOf, groupName, onClose: () => setDrawer(null) }

  return (
    <div className={`page import-page is-${stage}`}>
      <header className="page-header">
        {isReady ? (
          <BackButton onClick={() => stage === 'ready' && setStage('start')} label="Choose another file" />
        ) : (
          <BackButton to={`/groups/${groupId}`} label={group?.name || 'Group'} />
        )}
        <h1>Bring in from Splitwise</h1>
      </header>

      {!isOnline && (
        <p className="status-error" role="alert">
          {OFFLINE_READ_ONLY_MESSAGE}
        </p>
      )}
      {error && (
        <p className="status-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="status-success" role="status">
          {notice}
        </p>
      )}

      {(stage === 'start' || stage === 'reading') && (
        <>
          <div className="import-middle">
            <div className="import-picture" aria-hidden="true">
              <ReceiptSlip>
                <b>{group?.name || ' '}</b>
                {[70, 52, 78, 60, 66].map((width) => (
                  <span key={width} style={{ '--width': `${width}px` }} />
                ))}
              </ReceiptSlip>
            </div>
            {stage === 'reading' ? (
              <div role="status" className="import-reading">
                <span className="split-total mono">
                  <RollingAmount text={String(rows)} fromZero />
                </span>
                <p>{rows === 1 ? 'entry in the file' : 'entries in the file'}</p>
              </div>
            ) : (
              <>
                <h2>Your history can come along</h2>
                <p>
                  In Splitwise, open your group and export it as a spreadsheet. Then choose that file here. You&apos;ll see everything before
                  it&apos;s added.
                </p>
              </>
            )}
          </div>
          <div className="save-bar" inert={stage === 'reading'}>
            {canUndoLast && (
              <div className="import-last">
                <p>
                  {last.createdBy === user?.id ? 'You' : 'Somebody'} brought in {billsAndPayments(last.bills, last.payments)} on {formatShortDate(last.at)}.
                </p>
                <button type="button" className="btn-secondary" disabled={!isOnline || undoing} onClick={takeLastBack}>
                  {undoing ? 'Taking them back…' : 'Take them back'}
                </button>
              </div>
            )}
            <input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="Splitwise file" className="visually-hidden" tabIndex={-1} onChange={choose} />
            <button type="button" className="btn-primary btn-with-icon" disabled={!isOnline || undoing} onClick={() => fileRef.current.click()}>
              <FileIcon size={20} />
              Choose the file
            </button>
          </div>
        </>
      )}

      {isReady && (
        <>
          <ImportSlip
            groupName={groupName}
            parsed={read.parsed}
            plan={plan}
            twice={twice}
            also={also}
            asPayments={asPayments}
            sawMoney={sawMoney}
            sorting={sorting}
            personOf={personOf}
            stamped={stage === 'stamped' || stage === 'gone'}
            gone={stage === 'gone'}
            disabled={stage !== 'ready'}
            onOpen={(name) => setDrawer({ name })}
          />
          <div className="save-bar">
            <button type="button" className="btn-primary" disabled={stage !== 'ready' || !isOnline} onClick={main}>
              {mainLabel}
            </button>
          </div>
        </>
      )}

      {stage === 'done' && (
        <>
          <div className="import-middle" role="status">
            <div className="import-stack" aria-hidden="true">
              {[60, 74, 52, 66, 70].map((width, i) => (
                <span key={width} style={{ '--order': i, '--width': `${width}px` }} />
              ))}
              <span className="import-stack-tick">
                <CheckIcon size={30} />
              </span>
            </div>
            <h2>They&apos;re in</h2>
            <p>
              {billsAndPayments(added.bills, added.payments)} {added.bills + added.payments === 1 ? 'is' : 'are'} in {groupName}.
              {added.checked && (added.off ? ' Some balances differ from Splitwise.' : " Everybody's balance is what Splitwise says.")}
            </p>
          </div>
          <div className="save-bar">
            <button type="button" className="btn-primary" onClick={() => navigate(`/groups/${groupId}`)}>
              See the group
            </button>
            <div className="import-after">
              {added.unsorted > 0 && (
                <button type="button" className="btn-secondary btn-with-icon" onClick={() => navigate(`/groups/${groupId}/categorize`)}>
                  <TagIcon size={18} />
                  {added.unsorted === added.bills ? 'Sort by category' : `Sort the other ${added.unsorted.toLocaleString()}`}
                </button>
              )}
              <button type="button" className="btn-secondary btn-with-icon" disabled={!isOnline || undoing} onClick={() => takeBack(added.id)}>
                <UndoIcon size={18} />
                {undoing ? 'Taking it back…' : 'Take it all back'}
              </button>
            </div>
          </div>
        </>
      )}

      {drawer?.name === 'who' && <WhoDrawer {...drawerProps} members={members} ids={ids} onPick={pickPerson} />}
      {drawer?.name === 'look' && (
        <LookDrawer
          {...drawerProps}
          entries={plan.unclear}
          answers={answers}
          start={drawer.at}
          onAnswer={(key, answer) => setAnswers((now) => ({ ...now, [key]: answer }))}
        />
      )}
      {drawer?.name === 'twice' && (
        <TwiceDrawer
          {...drawerProps}
          twice={twice}
          also={also}
          onToggle={(key, on) => setAlso(withKeys(also, [key], on))}
        />
      )}
      {drawer?.name === 'money' && (
        <MoneyDrawer
          handed={plan.handed}
          asPayments={asPayments}
          onToggle={(keys, on) => setAsPayments(withKeys(asPayments, keys, on))}
          onClose={() => {
            setSawMoney(true)
            setDrawer(null)
          }}
        />
      )}
      {drawer?.name === 'categories' && (
        <CategoriesDrawer
          {...drawerProps}
          sorting={sorting}
          categories={read.categories}
          onPick={(key, id) => setPicks((now) => ({ ...now, [key]: id }))}
        />
      )}
      {drawer?.name === 'balances' && (
        <BalancesDrawer
          {...drawerProps}
          plan={plan}
          hasTotals={Boolean(read.parsed.totals)}
          hasMore={new Set([...read.here.bills, ...read.here.payments]).size > read.found.size}
          onLookAgain={(key) => setDrawer({ name: 'look', at: key })}
        />
      )}
      {drawer?.name === 'unread' && <UnreadDrawer {...drawerProps} unread={read.parsed.unread} />}
      {sheetProps && <ConfirmSheet {...sheetProps} />}
    </div>
  )
}
