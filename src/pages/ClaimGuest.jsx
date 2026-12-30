import { useEffect, useRef, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { listNames } from '../lib/listNames'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { canGrow, enterGroup } from '../lib/pageGrowth'
import GroupTable from '../components/GroupTable'
import { LoadingState, SkeletonLines } from '../components/Skeleton'

// How long "It's yours" stays before the group opens.
const YOURS_MS = 1750

// Who's in the group, for the picture. Never worth an error: without it the
// question is the same.
async function fetchPeople(token) {
  try {
    const { data, error } = await supabase.rpc('get_claim_people', { token })
    if (error || !Array.isArray(data)) return null
    return data.map((p) => ({ name: p.name || 'Someone', avatarIcon: p.avatar_icon }))
  } catch {
    return null
  }
}

// Another link starts from nothing.
export default function ClaimGuest() {
  const { token } = useParams()
  return <Claim key={token} token={token} />
}

function Claim({ token }) {
  const { displayName } = useAuth()
  const { isOnline } = useOnlineStatus()
  const navigate = useNavigate()
  const [preview, setPreview] = useState(null)
  const [people, setPeople] = useState(null)
  const [status, setStatus] = useState('loading') // loading | ready | claiming | claimed | error
  const [errorMessage, setErrorMessage] = useState(null)
  const [groupId, setGroupId] = useState(null)
  const claiming = useRef(false)

  useEffect(() => {
    if (!isOnline) return undefined
    let gone = false
    async function load() {
      const [{ data, error }, others] = await Promise.all([
        supabase.rpc('get_claim_preview', { token }),
        fetchPeople(token),
      ])
      if (gone) return
      // Not over a claim that's under way: the link stops working with it.
      const settle = (next) => setStatus((now) => (now === 'claiming' || now === 'claimed' ? now : next))
      if (error || !data || data.length === 0) {
        settle('error')
        setErrorMessage('That claim link is invalid or has already been used.')
        return
      }
      setPreview(data[0])
      setPeople(others)
      settle('ready')
    }
    load()
    return () => {
      gone = true
    }
  }, [token, isOnline])

  const guest = preview?.guest_name
  useEffect(() => {
    if (!groupId) return undefined
    const go = () =>
      navigate(`/groups/${groupId}`, { replace: true, state: { notice: `${guest}'s bills are yours`, confirmed: true } })
    const timer = setTimeout(() => (canGrow() ? enterGroup(groupId, go) : go()), canGrow() ? YOURS_MS : 0)
    return () => clearTimeout(timer)
  }, [groupId, guest, navigate])

  async function confirmClaim() {
    if (!isOnline) {
      setStatus('error')
      setErrorMessage(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    // Once: the link stops working with the first, so a second would only say so.
    if (claiming.current) return
    claiming.current = true
    setStatus('claiming')
    const { data: group, error } = await supabase.rpc('claim_guest_profile', { token })
    if (error || !group) {
      setStatus('error')
      setErrorMessage(error?.message || "Couldn't claim this profile — try again.")
      return
    }
    setStatus('claimed')
    setGroupId(group.id)
  }

  if (!isOnline && status === 'loading') {
    return (
      <div className="page">
        <p className="status-error" role="alert">You're offline — reconnect to claim this guest profile.</p>
        <Link to="/" className="btn-secondary">
          Go to your groups
        </Link>
      </div>
    )
  }

  if (status === 'loading') {
    return (
      <div className="page">
        <LoadingState label="Loading claim details…">
          <SkeletonLines count={3} />
        </LoadingState>
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="page">
        <p className="status-error" role="alert">{errorMessage}</p>
        <Link to="/" className="btn-secondary">
          Go to your groups
        </Link>
      </div>
    )
  }

  const claimed = status === 'claimed'
  const busy = claimed || status === 'claiming'
  return (
    <div className="page table-page">
      <h1 className="table-title" aria-live="polite">
        {claimed ? "It's yours" : `Are you ${guest}?`}
      </h1>
      <GroupTable
        name={preview.group_name}
        people={people ?? []}
        count={people && people.length + 1}
        seat={{ name: claimed ? 'You' : guest, person: { name: claimed ? displayName : guest }, look: claimed ? 'turned' : 'kept' }}
      />
      <div className={`table-ask ${claimed ? 'is-away' : ''}`} inert={claimed}>
        <p>
          {preview.group_name} has been keeping {guest}'s place. Take it, and every bill, item and payment {guest} was
          part of becomes yours.
          {people?.length > 0 && <span className="visually-hidden"> Also in it: {listNames(people.map((p) => p.name))}.</span>}
        </p>
        <button type="button" className="btn-primary" onClick={confirmClaim} disabled={!isOnline || busy}>
          {status === 'claiming' ? 'Taking your place…' : `Yes, I'm ${guest}`}
        </button>
        <button type="button" className="btn-secondary" onClick={() => navigate('/', { replace: true })} disabled={busy}>
          No, that's not me
        </button>
      </div>
    </div>
  )
}
