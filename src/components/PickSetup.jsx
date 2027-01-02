import { useEffect, useState } from 'react'
import { useCurrency } from '../context/CurrencyContext'
import { useConfirm } from '../lib/useConfirm'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { addGuest } from '../lib/members'
import { things, usuallyForEveryone, whoShares } from '../lib/picking'
import { facesPerRow } from '../lib/splitWords'
import { callPicking } from '../lib/usePicking'
import ConfirmSheet from './ConfirmSheet'
import Drawer from './Drawer'
import { CheckIcon, CopyIcon, PlusIcon, ShareIcon } from './icons'
import PageLink from './PageLink'
import { PickFace, PickStatuses } from './PickFaces'

// "Let everyone pick theirs": who's in, what's for everyone anyway, and then
// the code to scan. On a bill that's being picked already it opens on the
// code; once its link is off, on a new start.
//
// `picking` is usePicking's, or null. `people`: the group's members who can be
// in it. `onGuest` reloads them, once one is added. `start`, `add` and `stop`
// resolve to what went wrong, or null.
export default function PickSetup({ groupId, billId, billTitle, picking, people, items, myId, nameOf, start, add, stop, onGuest, onClose }) {
  const ongoing = picking && picking.phase !== 'settled'
  const showsCode = ongoing && picking.link
  return (
    <Drawer title={showsCode ? 'Scan to pick your items' : 'Let everyone pick theirs'} className={`pick-setup ${showsCode ? 'is-code' : ''}`} onClose={onClose}>
      {(close) =>
        showsCode ? (
          <PickCode groupId={groupId} billId={billId} billTitle={billTitle} picking={picking} myId={myId} add={add} stop={stop} onGuest={onGuest} close={close} />
        ) : (
          <WhoAndWhat groupId={groupId} ongoing={ongoing ? picking : null} people={people} items={items} myId={myId} nameOf={nameOf} start={start} onGuest={onGuest} />
        )
      }
    </Drawer>
  )
}

function WhoAndWhat({ groupId, ongoing, people, items, myId, nameOf, start, onGuest }) {
  const { format } = useCurrency()
  const [chosen, setChosen] = useState(() => (ongoing ? ongoing.people.map((p) => p.id) : whoShares(items, people.map((p) => p.id))))
  const [ticked, setTicked] = useState(() => (ongoing ? { ids: ongoing.items.filter((item) => item.state === 'everyone').map((item) => item.id) } : null))
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState(null)

  const asked = ticked !== null
  useEffect(() => {
    if (asked) return undefined
    let gone = false
    callPicking('get_usual_for_everyone', { target_group_id: groupId })
      .catch(() => [])
      .then((usual) => !gone && setTicked(usuallyForEveryone(items, usual)))
    return () => {
      gone = true
    }
  }, [asked, groupId, items])

  const ids = ticked?.ids ?? []
  const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  const common = items.filter((item) => ids.includes(item.id)).length
  const ready = asked && chosen.length > 1 && common < items.length

  async function go() {
    setStarting(true)
    setProblem(null)
    const error = await start(chosen, ids)
    if (!error) return
    setStarting(false)
    setProblem(loadErrorMessage(error))
  }

  return (
    <>
      <p className="pick-setup-ask">Is everybody here?</p>
      <div className="pick-who" style={{ '--per-row': Math.min(facesPerRow(people.length + 1), 5) }}>
        {people.map((p) => {
          const on = chosen.includes(p.id)
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              // Never below two.
              disabled={starting || (on && chosen.length <= 2)}
              onClick={() => setChosen((now) => toggle(now, p.id))}
            >
              <PickFace person={{ name: p.name, avatar: p.avatarIcon }} on={on} />
              <span className="pick-name">{nameOf(p.id)}</span>
              <span className="pick-status">{on ? p.id !== myId && !p.userId && 'guest' : 'not in'}</span>
            </button>
          )
        })}
        <AddGuest
          groupId={groupId}
          disabled={starting}
          onAdded={async (guest) => {
            await onGuest()
            setChosen((now) => [...now, guest.id])
          }}
        />
      </div>

      <h3>What&rsquo;s for everyone anyway?</h3>
      <p className="pick-setup-note">Nobody has to pick these.{ticked?.likeLastTime ? ' Ticked like last time.' : ''}</p>
      <div className="pick-ticks">
        {items.map((item) => (
          <label key={item.id} className="pick-tick-row">
            <input
              type="checkbox"
              className="visually-hidden"
              checked={ids.includes(item.id)}
              disabled={!asked || starting}
              onChange={() => setTicked({ ...ticked, ids: toggle(ids, item.id) })}
            />
            <span className="pick-box" aria-hidden="true">
              <CheckIcon size={15} />
            </span>
            <span className="pick-tick-name">
              {item.name}
              {Number(item.quantity) !== 1 && ` ×${Number(item.quantity)}`}
            </span>
            <span className="mono">{format(item.total_price)}</span>
          </label>
        ))}
      </div>
      <p className="pick-setup-count" role="status">
        {common === items.length ? 'Leave at least one to pick' : `${things(common)} for everyone, ${items.length - common} to pick`}
      </p>
      {problem && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="btn-primary drawer-done" disabled={!ready || starting} onClick={go}>
        {starting ? 'Getting the code…' : ongoing ? 'Show a new QR code' : 'Show the QR code'}
      </button>
    </>
  )
}

// The code and its link, and who has got where with it.
function PickCode({ groupId, billId, billTitle, picking, myId, add, stop, onGuest, close }) {
  const { confirm, sheetProps } = useConfirm()
  const [code, setCode] = useState(null)
  const [copied, setCopied] = useState(null)
  const [problem, setProblem] = useState(null)
  const url = `${window.location.origin}/pick/${picking.link}`
  const canShare = typeof navigator.share === 'function'

  useEffect(() => {
    let gone = false
    // Loaded on demand, so it can fail after a new version replaced the file.
    import('qrcode')
      .then((QRCode) => QRCode.toDataURL(url, { width: 432, margin: 1 }))
      .then(
        (image) => !gone && setCode(image),
        () => !gone && setCode('failed')
      )
    return () => {
      gone = true
    }
  }, [url])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied('Copied')
    } catch {
      setCopied('Couldn’t copy')
    }
    setTimeout(() => setCopied(null), 1800)
  }
  // Closing the phone's own share sheet isn't a problem.
  const share = () => navigator.share({ title: billTitle, text: `Pick what you had on ${billTitle}`, url }).catch(() => {})

  async function turnOff() {
    const sure = await confirm({
      title: 'Turn the link off?',
      body: 'Nobody can pick any more. What nobody picked stays shared by everyone until somebody says who had it.',
      confirmLabel: 'Turn it off',
    })
    if (!sure) return
    const error = await stop()
    if (error) setProblem(loadErrorMessage(error))
    else close()
  }

  return (
    <>
      <p className="pick-code-note">Any phone&rsquo;s camera will do, with or without an account.</p>
      <div className="pick-code">
        {code === 'failed' ? (
          <p>The QR code couldn&rsquo;t be drawn. The link works just the same.</p>
        ) : code ? (
          <img src={code} alt="QR code for picking on this bill" />
        ) : (
          <p role="status">Drawing the code…</p>
        )}
      </div>
      <div className="drawer-actions">
        <button type="button" className="btn-secondary btn-with-icon" onClick={copy}>
          <CopyIcon size={18} />
          <span role="status">{copied ?? 'Copy link'}</span>
        </button>
        {canShare && (
          <button type="button" className="btn-secondary btn-with-icon" onClick={share}>
            <ShareIcon size={18} />
            Share link
          </button>
        )}
      </div>
      <PickStatuses people={picking.people} myId={myId} live />
      <AddGuest
        groupId={groupId}
        row
        onAdded={async (guest) => {
          const error = await add(guest.id)
          if (error) throw error
          onGuest()
        }}
      />
      {problem && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
      <p className="pick-code-rules">It shows this bill and nothing else. It stops working once everything is picked, or after 7 days.</p>
      <PageLink page="pick" to={`/groups/${groupId}/bills/${billId}/pick`} className="btn-primary drawer-done pick-link-button">
        Pick mine
      </PageLink>
      <button type="button" className="drawer-quiet" onClick={turnOff}>
        Turn the link off
      </button>
      {sheetProps && <ConfirmSheet {...sheetProps} />}
    </>
  )
}

// Somebody without an account, added to the group and to this on the spot.
function AddGuest({ groupId, row = false, disabled = false, onAdded }) {
  const [name, setName] = useState(null)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState(null)

  async function save(event) {
    event.preventDefault()
    if (!name.trim() || adding) return
    setAdding(true)
    setProblem(null)
    try {
      await onAdded(await addGuest(groupId, name.trim()))
      setName(null)
    } catch (error) {
      setProblem(loadErrorMessage(error))
    }
    setAdding(false)
  }

  if (name === null)
    return (
      <button type="button" className={row ? 'drawer-quiet' : 'pick-add'} disabled={disabled} onClick={() => setName('')}>
        {row ? <PlusIcon size={18} /> : <span className="face is-open"><PlusIcon size={18} /></span>}
        Add a guest
      </button>
    )
  return (
    <form className="pick-guest" onSubmit={save}>
      <label>
        Guest&rsquo;s name
        <input type="text" autoFocus autoComplete="off" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="btn-secondary" disabled={!name.trim() || adding}>
        {adding ? 'Adding…' : 'Add'}
      </button>
      {problem && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
    </form>
  )
}
