import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { setCachedGroupCurrency } from '../lib/groupCurrencyCache'
import Pagination from '../components/Pagination'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { useListKeyboardNav } from '../lib/useListKeyboardNav'
import { getCachedPersonalGroupId, setCachedPersonalGroupId } from '../lib/personalGroupCache'
import { getRecentGroupIds } from '../lib/recentGroups'
import { warmUpTopGroups } from '../lib/prefetchGroup'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from '../lib/groupsListCache'
import { PieChartIcon, ArrowRightIcon, GroupsNavIcon } from '../components/icons'
import { LoadingState, SkeletonRows } from '../components/Skeleton'
import EmptyState from '../components/EmptyState'

const GROUPS_PAGE_SIZE = 10

export default function Groups() {
  const { user } = useAuth()
<<<<<<< HEAD
  const { isOnline } = useOnlineStatus()
=======
  const { code: defaultCurrency } = useCurrency()
>>>>>>> 2315f37 (feat: per-group currency and user time zones for subscriptions)
  const navigate = useNavigate()
  const location = useLocation()
  // Seeded straight from groupsListCache when there's anything there — a
  // refresh (or a revisit to "/" later this session) then has real data to
  // paint from its very first render, same as GroupView.jsx/GroupStats.jsx
  // already do, rather than starting null and showing the boot splash (or,
  // for a revisit, the plain "Loading your groups…" text) all over again
  // for data it already had.
  const [groups, setGroups] = useState(() => groupsListCache.get(GROUPS_LIST_CACHE_KEY) ?? null)
  const [groupsPage, setGroupsPage] = useState(0)
  const [newGroupName, setNewGroupName] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)
  // Carried over router state from a page that just bounced back here
  // because the group it was showing had already been deleted — see
  // BillView's not-found handling. Read once, lazily, then cleared from
  // history immediately below so refreshing or going back doesn't
  // resurface it.
  const [notice] = useState(() => location.state?.notice || null)
  useEffect(() => {
    if (location.state?.notice) navigate(location.pathname, { replace: true, state: {} })
  }, [location.state, location.pathname, navigate])
  // Not a real view of its own — clicking "Personal" fetches (or, the very
  // first time, silently creates) the one-per-account personal group via
  // get_or_create_personal_group() and drops straight into it, the same
  // place clicking any group card in the list below lands. So this is only
  // ever true for the instant between the click and that navigation — long
  // enough to disable the tab and show it's doing something, never a
  // second page of its own.
  const [openingPersonal, setOpeningPersonal] = useState(false)
  // Fixed once, at mount, regardless of how many times this component
  // re-renders before the initial load settles — see the comment on
  // loadGroups' use of it below.
  const startedWithNothingCachedRef = useRef(groups === null)
  // The empty state's "Create a group" just moves you to this field.
  const newGroupInputRef = useRef(null)

  const visibleGroups = groups
    ? groups.slice(groupsPage * GROUPS_PAGE_SIZE, (groupsPage + 1) * GROUPS_PAGE_SIZE)
    : []
  // Same ↑/↓/Enter/←/→ keyboard navigation as the bill list on a group's
  // own page (see useListKeyboardNav.js) — this list is a flat one (no
  // date dividers to group by), so it's a plain index into visibleGroups
  // rather than needing GroupView.jsx's extra "flatten the day/month
  // groups back into one order" step.
  const groupNav = useListKeyboardNav({
    page: groupsPage,
    setPage: setGroupsPage,
    maxPage: Math.max(0, Math.ceil((groups?.length || 0) / GROUPS_PAGE_SIZE) - 1),
    itemCount: visibleGroups.length,
    onOpen: (index) => {
      const group = visibleGroups[index]
      if (group) navigate(`/groups/${group.id}`)
    },
  })

  useEffect(() => {
    if (!isOnline) {
      if (groups === null) setGroups([])
      return
    }
    loadGroups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline])

  useEffect(() => {
    if (!groups) return
    const maxPage = Math.max(0, Math.ceil(groups.length / GROUPS_PAGE_SIZE) - 1)
    if (groupsPage > maxPage) setGroupsPage(maxPage)
  }, [groups, groupsPage])

  async function loadGroups() {
    const { data: memberships, error: membershipError } = await supabase
      .from('group_members')
      .select('group_id')
      .eq('user_id', user.id)
      .eq('active', true)

    // The one case an error means `groups` needs to become a real (empty)
    // value rather than staying null: starting with nothing cached, null
    // would leave the boot splash up forever instead of ever showing the
    // error banner. A reload that *does* have something on screen already
    // (a cache hit, or any load that already succeeded once) just records
    // the error and leaves the list as it was — no reason to blank out
    // data that's still probably right.
    if (membershipError) {
      setError(loadErrorMessage(membershipError))
      if (startedWithNothingCachedRef.current) setGroups([])
      return
    }

    const groupIds = (memberships || []).map((m) => m.group_id)
    if (groupIds.length === 0) {
      setError(null)
      setGroups([])
      groupsListCache.set(GROUPS_LIST_CACHE_KEY, [])
      return
    }

    const { data, error: groupsError } = await supabase
      .from('groups')
      .select('id, name, invite_code, currency_code')
      .in('id', groupIds)
      // The personal group (see the Personal tab below) is a real row in
      // this same table and this account is really a member of it, so
      // without this filter it would otherwise show up as a perfectly
      // ordinary — and confusingly invite-code-less, single-person — entry
      // in "Your groups" too.
      .eq('is_personal', false)

    if (groupsError) {
      setError(loadErrorMessage(groupsError))
      if (startedWithNothingCachedRef.current) setGroups([])
      return
    }

    setError(null)
    for (const g of data || []) {
      if (g.currency_code) setCachedGroupCurrency(g.id, g.currency_code)
    }
    setGroups(data || [])
    groupsListCache.set(GROUPS_LIST_CACHE_KEY, data || [])

    // Fire-and-forget — nothing here waits on it, it just warms
    // groupViewCache in the background for whichever group (or the
    // personal space) you open next. See prefetchGroup.js for why this is
    // scoped to a recent window rather than each group's full history.
    if (data && data.length > 0) {
      warmUpTopGroups(
        data.map((g) => g.id),
        getRecentGroupIds(),
        getCachedPersonalGroupId()
      )
    }
  }

  async function openPersonal() {
    // Once we already know the id (from earlier this session), skip the
    // round-trip entirely — get_or_create_personal_group() is cheap, but
    // "already know where to go" beats "ask again" every time.
    const cachedId = getCachedPersonalGroupId()
    if (cachedId) {
      navigate(`/groups/${cachedId}`)
      return
    }
    if (!isOnline) {
      setError("Your personal space isn't saved on this device yet — reconnect to open it.")
      return
    }
    setOpeningPersonal(true)
    setError(null)
    const { data, error: rpcError } = await supabase.rpc('get_or_create_personal_group_with_currency', {
      currency_code: defaultCurrency,
    })
    if (rpcError || !data) {
      setError(rpcError?.message || 'Could not open your personal space — try again.')
      setOpeningPersonal(false)
      return
    }
    if (data.currency_code) setCachedGroupCurrency(data.id, data.currency_code)
    setCachedPersonalGroupId(data.id)
    navigate(`/groups/${data.id}`)
  }

  async function createGroup(e) {
    e.preventDefault()
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!newGroupName.trim()) return
    setCreating(true)
    setError(null)

    const { data, error: rpcError } = await supabase.rpc('create_group', {
      name: newGroupName.trim(),
      currency_code: defaultCurrency,
    })

    if (rpcError) {
      setError(rpcError.message)
    } else {
      if (data?.id && data?.currency_code) setCachedGroupCurrency(data.id, data.currency_code)
      setNewGroupName('')
      loadGroups()
    }
    setCreating(false)
  }

  // Nothing cached and the real fetch hasn't resolved yet: the page's own
  // title over placeholder rows (see Skeleton.jsx). Once `groups` is set
  // it's never null again for the life of this component (see loadGroups
  // above), so this can't reappear just because a reload is in flight.
  if (groups === null) {
    return (
      <div className="page">
        <div className="page-header">
          <h1 className="page-title">Your groups</h1>
        </div>
        <LoadingState label="Loading your groups…">
          <SkeletonRows count={4} />
        </LoadingState>
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">Your groups</h1>
        <Link to="/stats" className="icon-btn" aria-label="Your stats" title="Your stats">
          <PieChartIcon />
        </Link>
      </div>

      <div className="tab-row">
        <button type="button" className="tab active">
          Your groups
        </button>
        <button type="button" className="tab" onClick={openPersonal} disabled={openingPersonal}>
          {openingPersonal ? 'Opening…' : 'Personal'}
        </button>
      </div>

      {notice && <p className="status-success">{notice}</p>}
      {error && <p className="status-error">{error}</p>}

      {groups?.length === 0 && (
        <EmptyState
          icon={GroupsNavIcon}
          title="No groups yet"
          action={
            isOnline ? (
              <button type="button" className="btn-primary" onClick={() => newGroupInputRef.current?.focus()}>
                Create a group
              </button>
            ) : null
          }
          note={isOnline ? 'Got an invite link? Just open it.' : "You're offline — reconnect to load or create groups."}
        >
          A group is anyone you share costs with: a trip, a flat, a dinner.
        </EmptyState>
      )}

      <ul className="card-list" onMouseMove={groupNav.onListMouseMove}>
        {visibleGroups.map((group, index) => {
          const isFocused = groupNav.active && index === groupNav.focusedIndex
          return (
            <li key={group.id} className={isFocused ? 'list-row-focused' : ''} ref={isFocused ? groupNav.rowRef : null}>
              <Link to={`/groups/${group.id}`} className="card-list-item">
                <span className="card-list-item-title">{group.name}</span>
                <span className="chevron">→</span>
              </Link>
            </li>
          )
        })}
      </ul>
      <Pagination page={groupsPage} setPage={setGroupsPage} totalItems={groups?.length || 0} pageSize={GROUPS_PAGE_SIZE} />

      <h2 className="settings-section-title section-always-divided">Create a new group</h2>
      <form onSubmit={createGroup} className="inline-form">
        <div className="input-with-submit">
          <input
            ref={newGroupInputRef}
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder={isOnline ? 'New group name (e.g. Flat 3B)' : 'Reconnect to create a new group'}
            aria-label="New group name"
            disabled={!isOnline}
          />
          <button
            type="submit"
            className="input-submit-btn"
            disabled={!isOnline || creating || !newGroupName.trim()}
            aria-label="Create group"
          >
            <ArrowRightIcon size={16} />
          </button>
        </div>
      </form>
    </div>
  )
}
