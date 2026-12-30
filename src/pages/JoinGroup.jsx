import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { onceUncovered } from '../lib/launchGate'
import { fetchGroupMembers } from '../lib/members'
import { useOnlineStatus } from '../lib/onlineStatus'
import { canGrow, enterGroup } from '../lib/pageGrowth'
import EmptyState from '../components/EmptyState'
import GroupTable from '../components/GroupTable'
import { LoadingState, SkeletonLines } from '../components/Skeleton'
import { GroupsNavIcon } from '../components/icons'

// When your circle sets off for the empty place, when it's in it, and when
// the group opens.
const SIT_MS = 1500
const SAT_MS = 1930
const ENTER_MS = 3100

// Joins, and finds out what the page shows: { group, people, me, back }.
// `people` is null for somebody who was in the group already: there's nothing
// to celebrate, only a group to open.
async function join(code, userId) {
  // Only a member can read a group, so finding it means being in it.
  const { data: mine, error: unread } = await supabase
    .from('groups')
    .select('id, name')
    .eq('invite_code', code)
    .eq('is_personal', false)
    .maybeSingle()
  // Without an answer somebody who's in it would be welcomed as new, and offered
  // the way out.
  if (unread) throw new Error('error')
  if (mine) return { group: mine, people: null }

  const { data: group, error } = await supabase.rpc('join_group_by_code', { invite: code })
  if (error || !group) throw new Error(error?.message?.includes('Invalid invite code') ? 'not-found' : 'error')

  // In from here on, so whatever fails now only costs the picture.
  try {
    const [members, left] = await Promise.all([
      fetchGroupMembers(group.id),
      // Somebody who has been in it before has a frozen copy of their history
      // from when they left.
      supabase.from('departure_snapshots').select('id').eq('group_id', group.id).eq('user_id', userId).limit(1),
    ])
    return {
      group,
      people: members.filter((m) => m.userId !== userId),
      me: members.find((m) => m.userId === userId),
      // Not known is treated as back: it says less.
      back: Boolean(left.error || left.data?.length),
    }
  } catch {
    return { group, people: null }
  }
}

// Another link starts from nothing.
export default function JoinGroup() {
  const { code } = useParams()
  return <Join key={code} code={code} />
}

function Join({ code }) {
  const { user, displayName } = useAuth()
  const { isOnline } = useOnlineStatus()
  const navigate = useNavigate()
  const userId = user.id
  const [failed, setFailed] = useState(null)
  const [joined, setJoined] = useState(null)
  const [step, setStep] = useState('empty') // empty | sitting | sat
  // One request, however often the effect runs.
  const asking = useRef(null)

  const enter = useCallback(
    ({ group, people, back }) => {
      const go = () =>
        navigate(`/groups/${group.id}`, {
          replace: true,
          state: people ? { welcome: { names: people.map((p) => p.name), back } } : null,
        })
      if (people && canGrow()) enterGroup(group.id, go)
      else go()
    },
    [navigate]
  )

  useEffect(() => {
    if (!isOnline) return undefined
    let gone = false
    asking.current ??= join(code, userId)
    asking.current.then(
      (result) => {
        if (gone) return
        // Without the movement there's nothing to wait for.
        if (result.people && canGrow()) setJoined(result)
        else enter(result)
      },
      (err) => {
        asking.current = null
        if (!gone) setFailed(err.message === 'not-found' ? 'not-found' : 'error')
      }
    )
    return () => {
      gone = true
    }
  }, [code, userId, isOnline, enter])

  // It plays by itself; a tap anywhere, or a key, goes straight in.
  useEffect(() => {
    if (!joined) return undefined
    let entered = false
    const go = () => {
      if (entered) return
      entered = true
      enter(joined)
    }
    const press = (e) => {
      if (['Enter', ' ', 'Escape'].includes(e.key) && !e.target.closest?.('a, button')) go()
    }
    const tap = (e) => !e.target.closest('a, button') && go()
    const timers = []
    // Nobody can skip, or miss, what they can't see yet.
    const callOff = onceUncovered(() => {
      window.addEventListener('keydown', press)
      window.addEventListener('click', tap)
      timers.push(
        setTimeout(() => setStep('sitting'), SIT_MS),
        setTimeout(() => setStep('sat'), SAT_MS),
        setTimeout(go, ENTER_MS)
      )
    })
    return () => {
      callOff()
      timers.forEach(clearTimeout)
      window.removeEventListener('keydown', press)
      window.removeEventListener('click', tap)
    }
  }, [joined, enter])

  if (joined) {
    const { group, people, me } = joined
    const taken = step !== 'empty'
    return (
      <div className="page table-page is-joining">
        <h1 className="table-title" aria-live="polite">
          {taken ? "You're in" : "There's a place for you"}
        </h1>
        <GroupTable
          name={group.name}
          people={people}
          count={people.length + (step === 'sat' ? 1 : 0)}
          seat={{
            name: 'You',
            person: taken ? { name: me?.name || displayName, avatarIcon: me?.avatarIcon } : null,
            look: taken ? 'arrived' : 'empty',
          }}
        />
      </div>
    )
  }

  if (!isOnline) {
    return (
      <div className="page">
        <p className="status-error" role="alert">You're offline — reconnect to join this group.</p>
        <Link to="/" className="btn-secondary">
          Go to your groups
        </Link>
      </div>
    )
  }

  if (failed === 'not-found') {
    return (
      <div className="page">
        <EmptyState
          icon={GroupsNavIcon}
          title="This invite link doesn't work"
          action={
            <Link to="/" className="btn-secondary">
              Go to your groups
            </Link>
          }
        >
          It doesn't match any group. Ask whoever sent it for a fresh link.
        </EmptyState>
      </div>
    )
  }
  if (failed) {
    return (
      <div className="page">
        <p className="status-error" role="alert">Couldn't join that group — try again.</p>
        <Link to="/" className="btn-secondary">
          Go to your groups
        </Link>
      </div>
    )
  }
  return (
    <div className="page">
      <LoadingState label="Joining group…">
        <SkeletonLines count={2} />
      </LoadingState>
    </div>
  )
}
