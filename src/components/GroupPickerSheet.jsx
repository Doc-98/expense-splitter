import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { useEscapeKey } from '../lib/useEscapeKey'
import { useOnlineStatus } from '../lib/onlineStatus'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { fetchMyGroups, openPersonalGroup } from '../lib/groupsList'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { getCachedPersonalGroupId } from '../lib/personalGroupCache'
import { getRecentGroupIds } from '../lib/recentGroups'
import { groupViewCache } from '../lib/groupViewCache'
import { slideAway } from '../lib/slideAway'
import { LoadingState, SkeletonRows } from './Skeleton'

// "Which group?" for the new bill page: the group used last on this device
// first, then the rest, then Personal. Offline, only groups whose people
// and categories are saved on this device can take a bill, so the others
// are listed but can't be picked.
export default function GroupPickerSheet({ onPick, onClose }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { code, defaultCode } = useCurrency()
  const [groups, setGroups] = useState(() => groupsListCache.get(GROUPS_LIST_CACHE_KEY) ?? null)
  const [error, setError] = useState(null)
  const [openingPersonal, setOpeningPersonal] = useState(false)
  const panelRef = useRef(null)
  useEscapeKey(onClose, true)
  const openRef = useRef(true)
  useEffect(() => {
    const opener = document.activeElement
    openRef.current = true
    panelRef.current?.focus()
    return () => {
      openRef.current = false
      opener?.focus()
    }
  }, [])

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    fetchMyGroups(user.id)
      .then((list) => !cancelled && setGroups(list))
      .catch((err) => !cancelled && setError(`Couldn't load your groups: ${loadErrorMessage(err)}`))
    return () => {
      cancelled = true
    }
  }, [isOnline, user.id])

  async function pickPersonal() {
    const knownId = getCachedPersonalGroupId()
    if (knownId) {
      onPick(knownId)
      return
    }
    setOpeningPersonal(true)
    setError(null)
    try {
      const id = await openPersonalGroup(defaultCode || code)
      if (openRef.current) onPick(id)
    } catch (err) {
      setError(loadErrorMessage(err))
      setOpeningPersonal(false)
    }
  }

  const personalId = getCachedPersonalGroupId()
  const usable = (id) => isOnline || Boolean(id && groupViewCache.get(id))
  const lastUsed = getRecentGroupIds().find((id) => id === personalId || groups?.some((g) => g.id === id))
  const ordered = groups ? [...groups].sort((a, b) => (b.id === lastUsed) - (a.id === lastUsed)) : []
  const hint = (id, otherwise = '') =>
    !usable(id) ? 'Not saved on this device' : id && id === lastUsed ? 'Last used' : otherwise

  return (
    <div className="sheet-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="sheet-panel group-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-picker-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="group-picker-title">Which group?</h2>
        {error && <p className="status-error">{error}</p>}
        {groups === null && isOnline && !error && (
          <LoadingState label="Loading your groups…">
            <SkeletonRows count={3} />
          </LoadingState>
        )}
        <ul className="card-list">
          {ordered.map((g) => (
            <GroupRow key={g.id} name={g.name} hint={hint(g.id)} disabled={!usable(g.id)} onClick={() => onPick(g.id)} />
          ))}
          <GroupRow
            name="Personal"
            hint={openingPersonal ? 'Opening…' : hint(personalId, 'Just you')}
            disabled={openingPersonal || !usable(personalId)}
            onClick={pickPersonal}
          />
        </ul>
        <div className="sheet-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

function GroupRow({ name, hint, disabled, onClick }) {
  return (
    <li>
      <button type="button" className="card-list-item" disabled={disabled} onClick={onClick}>
        <span className="card-list-item-title">{name}</span>{' '}
        {hint && <span className="group-picker-hint">{hint}</span>}
      </button>
    </li>
  )
}
