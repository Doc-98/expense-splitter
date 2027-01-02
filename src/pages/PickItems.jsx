import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import BackButton from '../components/BackButton'
import { PickPeople } from '../components/PickFaces'
import PickBoard from '../components/PickBoard'
import PickSaved from '../components/PickSaved'
import { LoadingState, SkeletonLines } from '../components/Skeleton'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { groupViewCache } from '../lib/groupViewCache'
import { fetchAllGroupMembers } from '../lib/members'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { closePage, growsOn } from '../lib/pageGrowth'
import { stepsBackTo, useStepBack } from '../lib/pageTrail'
import { isDone, personIn, progress } from '../lib/picking'
import { usePageArrived } from '../lib/usePageArrived'
import { usePicking } from '../lib/usePicking'

// While others are at it too, and the phone may have missed something.
const RESYNC_MS = 30000

// Who had what on one bill, for the group: everybody for themselves, or one
// person for the others by tapping their faces. From a scanned code without a
// login it's PickByLink.jsx.
export default function PickItems() {
  const { groupId, billId } = useParams()
  return <Picking key={billId} groupId={groupId} billId={billId} />
}

function Picking({ groupId, billId }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { format } = useCurrency()
  const stepBack = useStepBack()
  const { picking, saving, failed, problem, reload, pick, setDone, reopen } = usePicking(billId, isOnline, { intervalMs: RESYNC_MS })
  const { groupName, myId } = useWhoIAm(groupId, user?.id, isOnline)

  // Who it's being picked for, once somebody was tapped.
  const [chosen, setChosen] = useState(null)
  // Whose "Your part is saved" is open. Yours to begin with, if you're done.
  const [saved, setSaved] = useState(undefined)
  const [arrived, setArrived] = useState(false)
  const billPath = `/groups/${groupId}/bills/${billId}`
  const groupPath = `/groups/${groupId}`
  const [backTo] = useState(() => (stepsBackTo(billPath) === 1 ? billPath : groupPath))

  const ready = picking !== undefined && myId !== undefined
  usePageArrived(ready || Boolean(failed))
  if (ready && !arrived) {
    setArrived(true)
    if (picking && isDone(personIn(picking, myId))) setSaved(myId)
  }

  function leave(event) {
    const back = () => stepBack(groupPath)
    if (growsOn(event)) closePage('pick', back)
    else back()
  }

  // Nothing to pick (any more): the bill says what came of it.
  const over = !picking?.live
  const [wasLive, setWasLive] = useState(false)
  if (ready && !over && !wasLive) setWasLive(true)
  if (ready && over && !wasLive) return <Navigate to={billPath} replace />

  const header = (
    <header className="page-header pick-header">
      <BackButton to={backTo} page="pick" />
    </header>
  )
  if (!ready)
    return (
      <div className="page pick-page">
        {header}
        {failed || !isOnline ? (
          <p className="status-error" role="alert">
            {isOnline ? failed : "You're offline. Reconnect to pick your items."}{' '}
            {isOnline && (
              <button type="button" className="btn-link" onClick={reload}>
                Try again
              </button>
            )}
          </p>
        ) : (
          <LoadingState label="Loading the items…">
            <SkeletonLines count={8} />
          </LoadingState>
        )}
      </div>
    )

  const { people } = picking
  const forId = [chosen, myId, people.find((p) => !isDone(p))?.id].find((id) => id && personIn(picking, id)) ?? people[0].id
  const mine = forId === myId
  // Yours first, the rest as they came into the group.
  const inOrder = [...people].sort((a, b) => (b.id === myId) - (a.id === myId))
  const person = (id) => {
    setChosen(id)
    setSaved(null)
  }

  return (
    <div className="page pick-page">
      <PickBoard
        picking={picking}
        forId={forId}
        myId={myId}
        saving={saving}
        problem={isOnline ? (problem ?? failed) : OFFLINE_READ_ONLY_MESSAGE}
        disabled={!isOnline}
        over={over}
        onPick={pick}
        onFinish={async () => {
          if (!(await setDone(forId, true))) setSaved(forId)
        }}
        finished={
          <div className="pick-pair">
            {!over && (
              <button type="button" className="btn-secondary" disabled={!isOnline} onClick={() => reopen(forId)}>
                Change
              </button>
            )}
            <button type="button" className="btn-primary" onClick={leave}>
              Back to {groupName ?? 'the group'}
            </button>
          </div>
        }
      >
        {header}
        <h1 className="pick-title">{picking.bill.title}</h1>
        <p className="pick-sub">
          {format(picking.bill.total)}, {progress(picking)}
        </p>
        <PickPeople people={inOrder} myId={myId} forId={forId} onPick={person} />
        {!mine && personIn(picking, forId).unsigned && <p className="pick-sub">Picked without signing in.</p>}
      </PickBoard>
      {saved && personIn(picking, saved) && (
        <PickSaved
          key={saved}
          picking={picking}
          personId={saved}
          myId={myId}
          groupName={groupName}
          onBack={leave}
          onChange={() => {
            setChosen(saved)
            reopen(saved)
          }}
          onPerson={person}
          onCheck={() => stepBack(billPath)}
          onClose={() => setSaved(null)}
        />
      )}
    </div>
  )
}

// The group's name and which of its people you are: `myId` is undefined until
// it's known, and null when you're not one of them.
function useWhoIAm(groupId, userId, isOnline) {
  const [known, setKnown] = useState(() => {
    const cached = groupViewCache.get(groupId)
    return cached?.group && cached.allMembers ? { groupName: cached.group.name, myId: cached.allMembers.find((m) => m.userId === userId)?.id ?? null } : {}
  })
  useEffect(() => {
    if (!isOnline) return undefined
    let gone = false
    Promise.all([supabase.from('groups').select('name').eq('id', groupId).single(), fetchAllGroupMembers(groupId)]).then(
      ([group, members]) =>
        !gone && setKnown({ groupName: group.data?.name, myId: members.find((m) => m.userId === userId)?.id ?? null }),
      () => !gone && setKnown((now) => ({ ...now, myId: now.myId ?? null }))
    )
    return () => {
      gone = true
    }
  }, [groupId, userId, isOnline])
  return known
}
