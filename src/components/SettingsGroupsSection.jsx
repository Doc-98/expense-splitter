import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useClickOutside } from '../lib/useClickOutside'
import { snapshotAndRemoveMember } from '../lib/leaveGroup'
import { fetchSettingsGroupsRows } from '../lib/prefetchSettings'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from '../lib/settingsGroupsCache'
import { getGroupViewPreferences, setGroupViewPreferences } from '../lib/groupViewPreferences'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import ConfirmSheet from './ConfirmSheet'
import { LoadingState, SkeletonRows } from './Skeleton'
import EmptyState from './EmptyState'
import { GroupsNavIcon, OfflineIcon } from './icons'

// The "⋮" per-row menu — same shape as BillActionsMenu.jsx's, just with
// one item so far (see the .row-menu-* rules in styles.css, a copy of
// .bill-menu-*'s under a name that isn't bill-specific). Kept as its own
// tiny component rather than inlined in the list below so open/close state
// and the outside-click handling don't have to be threaded through a loop.
function GroupRowMenu({ onLeave, disabled = false }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  useClickOutside(wrapRef, () => setOpen(false), open)

  return (
    <div className="row-menu-wrap" ref={wrapRef}>
      <button type="button" className="row-menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Group actions">
        ⋮
      </button>
      {open && (
        <div className="row-menu-popover">
          <button
            type="button"
            className="dropdown-item dropdown-item-warn"
            disabled={disabled}
            onClick={() => {
              setOpen(false)
              onLeave()
            }}
          >
            Leave group
          </button>
        </div>
      )}
    </div>
  )
}

// Lists every group you're an active member of (the Personal space isn't
// here — it's not something you "leave", it's recreated the moment you
// open that tab again) with a way to leave one directly. GroupSettings'
// own member list already has this exact capability — this is a faster
// path for "which groups am I even in, and I want out of one" without
// opening that group first, not a replacement for it.
export default function SettingsGroupsSection() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  // Seeded straight from settingsGroupsCache when there's anything there —
  // either from a prefetch fired the instant the account chip was clicked
  // (see prefetchSettings.js/AppHeader.jsx) or a previous visit this
  // session — so this section has real data to paint from its very first
  // render instead of "Loading…" every single time, the same "paint from
  // cache, then quietly revalidate" trick groupsListCache.js already gets
  // Groups.jsx.
  const [groups, setGroups] = useState(() => settingsGroupsCache.get(SETTINGS_GROUPS_CACHE_KEY) ?? null) // null = still loading
  const [error, setError] = useState(null)
  const [pendingLeave, setPendingLeave] = useState(null) // { id, name, memberId } | null
  const [leaving, setLeaving] = useState(false)
  const [prefs, setPrefs] = useState(getGroupViewPreferences)

  function updatePref(partial) {
    setPrefs(setGroupViewPreferences(partial))
  }

  useEffect(() => {
    if (!isOnline) {
      return
    }
    let cancelled = false

    async function load() {
      setError(null)
      try {
        const rows = await fetchSettingsGroupsRows(user.id)
        if (cancelled) return
        setGroups(rows)
        settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, rows)
      } catch (err) {
        if (!cancelled) setError(err.message)
      }
    }

    load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id, isOnline])

  async function confirmLeave() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      setPendingLeave(null)
      return
    }
    if (!pendingLeave || leaving) return
    setLeaving(true)
    setError(null)
    try {
      const { data: categoriesData, error: categoriesError } = await supabase
        .from('categories')
        .select('id, name')
        .eq('group_id', pendingLeave.id)
      if (categoriesError) throw new Error(categoriesError.message)

      await snapshotAndRemoveMember({
        groupId: pendingLeave.id,
        groupName: pendingLeave.name,
        member: { id: pendingLeave.memberId, userId: user.id },
        categories: categoriesData || [],
      })
      setGroups((gs) => {
        const next = gs.filter((g) => g.id !== pendingLeave.id)
        settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, next)
        return next
      })
      setPendingLeave(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLeaving(false)
    }
  }

  return (
    <>
      <h2 className="settings-section-title">Your groups</h2>
      <p className="muted">
        Leaving a group here does the same thing as Leave in that group's own Settings — this is
        just a faster way to get to it from one place.
      </p>

      {error && <p className="status-error">{error}</p>}

      {groups === null && !isOnline ? (
        <EmptyState icon={OfflineIcon} title="Groups aren't saved on this device yet">
          Reconnect to load your groups.
        </EmptyState>
      ) : groups === null ? (
        <LoadingState label="Loading your groups…">
          <SkeletonRows count={3} />
        </LoadingState>
      ) : groups.length === 0 ? (
        <EmptyState
          icon={GroupsNavIcon}
          title="You're not in any groups yet"
          action={
            <Link to="/" className="btn-secondary">
              Go to your groups
            </Link>
          }
        >
          Create one, or open an invite link a friend sent you.
        </EmptyState>
      ) : (
        <ul className="card-list">
          {groups.map((g) => (
            <li key={g.id} className="card-list-item">
              <span className="card-list-item-main">
                <span className="card-list-item-title">
                  {g.name}
                  {g.isAdmin && <span className="role-tag"> (admin)</span>}
                </span>
                <span className="card-list-item-note">
                  {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                </span>
              </span>
              <GroupRowMenu onLeave={() => setPendingLeave(g)} disabled={!isOnline} />
            </li>
          ))}
        </ul>
      )}

      <h2 className="settings-section-title">Display</h2>
      <div className="settings-row">
        <span>Sticky filters</span>
        <label className="switch">
          <input
            type="checkbox"
            checked={prefs.stickyFilters}
            onChange={(e) => updatePref({ stickyFilters: e.target.checked })}
            aria-label="Keep a group page's search and filters active after opening a bill"
          />
          <span className="switch-slider" />
        </label>
      </div>
      <p className="muted">
        When on, a group page's search box and filters stay exactly as you left them after you
        open a bill and come back — right now they reset the moment you leave. Off (the default)
        keeps today's behavior. Either way, reloading the page itself still clears them.
      </p>
      <p className="muted">
        What shows on a group page itself (Quick stats, "You lent/borrowed", balance-line coloring)
        and the Record a payment layout both moved to{' '}
        <Link to="/settings?section=layout">Settings → Layout</Link>.
      </p>

      {pendingLeave && (
        <ConfirmSheet
          title={`Leave ${pendingLeave.name}?`}
          body="You'll lose access to its bills and balance unless someone invites you back in. Your stats for this group are kept, just frozen as of right now."
          confirmLabel={leaving ? 'Leaving…' : 'Leave group'}
          onConfirm={confirmLeave}
          onCancel={() => !leaving && setPendingLeave(null)}
        />
      )}
    </>
  )
}
