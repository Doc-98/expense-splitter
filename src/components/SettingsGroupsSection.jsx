import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { fetchSettingsGroupsRows } from '../lib/prefetchSettings'
import { settingsGroupsCache, SETTINGS_GROUPS_CACHE_KEY } from '../lib/settingsGroupsCache'
import { getGroupViewPreferences, setGroupViewPreferences } from '../lib/groupViewPreferences'
import { useOnlineStatus } from '../lib/onlineStatus'
import { LoadingState, SkeletonRows } from './Skeleton'
import EmptyState from './EmptyState'
import { Cap, Card, Failed, Leads, Note, Toggle } from './SettingsParts'
import { GroupsNavIcon, OfflineIcon } from './icons'

const describe = ({ memberCount, isAdmin }) =>
  `${memberCount} ${memberCount === 1 ? 'person' : 'people'}${isAdmin ? ', you’re the admin' : ''}`

// Settings > Groups: a way into each group's own settings, and what a group
// page keeps when you come back to it.
export default function SettingsGroupsSection() {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  // What's cached first (prefetchSettings.js starts on the tap that leads
  // here), then what's true now.
  const [groups, setGroups] = useState(() => settingsGroupsCache.get(SETTINGS_GROUPS_CACHE_KEY) ?? null)
  const [error, setError] = useState(null)
  const [prefs, setPrefs] = useState(getGroupViewPreferences)

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    setError(null)
    fetchSettingsGroupsRows(user.id)
      .then((rows) => {
        if (cancelled) return
        setGroups(rows)
        settingsGroupsCache.set(SETTINGS_GROUPS_CACHE_KEY, rows)
      })
      .catch((err) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [user.id, isOnline])

  return (
    <>
      <Failed>{error}</Failed>
      {groups === null && !isOnline ? (
        <EmptyState icon={OfflineIcon} title="Groups aren't saved on this device yet">
          Reconnect to load your groups.
        </EmptyState>
      ) : groups === null ? (
        !error && (
          <LoadingState label="Loading your groups…">
            <SkeletonRows count={3} />
          </LoadingState>
        )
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
        <>
          <Card as="ul">
            {groups.map((group) => (
              <li key={group.id}>
                <Leads
                  label={group.name}
                  hint={describe(group)}
                  to={`/groups/${group.id}/settings`}
                  state={{ fromYourSettings: true }}
                />
              </li>
            ))}
          </Card>
          <Note>Each one opens that group&rsquo;s own settings, where you can also leave it.</Note>
        </>
      )}

      <Cap>When you come back to a group</Cap>
      <Card>
        <Toggle
          label="Keep my search and filters"
          hint="As they were before you opened a bill"
          checked={prefs.stickyFilters}
          onChange={(stickyFilters) => setPrefs(setGroupViewPreferences({ stickyFilters }))}
        />
      </Card>
    </>
  )
}
