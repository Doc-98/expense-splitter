import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { getCachedGroupCurrency, subscribeGroupCurrency } from '../lib/groupCurrencyCache'
import { fetchGroupRole } from '../lib/groupRole'
import { groupViewCache } from '../lib/groupViewCache'
import { isNotFoundError } from '../lib/notFound'
import { useOnlineStatus } from '../lib/onlineStatus'
import { useGroupGlance } from '../lib/settingsGlance'
import { getSettingsLook } from '../lib/settingsLook'
import { usePageArrived } from '../lib/usePageArrived'
import { useSafeBack } from '../lib/useSafeBack'
import { useSettingsPlace } from '../lib/useSettingsPlace'
import { useUncategorizedCount } from '../lib/useUncategorizedCount'
import GroupBudgetsSettingsSection from '../components/GroupBudgetsSettingsSection'
import GroupCategoriesSection from '../components/GroupCategoriesSection'
import GroupDangerZoneSection from '../components/GroupDangerZoneSection'
import GroupDataSection from '../components/GroupDataSection'
import GroupGeneralSection from '../components/GroupGeneralSection'
import GroupNotificationToggle from '../components/GroupNotificationToggle'
import GroupPeopleSection from '../components/GroupPeopleSection'
import GroupSubscriptionsSection from '../components/GroupSubscriptionsSection'
import SettingsShell from '../components/SettingsShell'
import { Leads, PlaceIcon } from '../components/SettingsParts'
import { BarsPicture, DayLeaf, DotsPicture, FacesPicture } from '../components/SettingsPictures'
import {
  BudgetIcon,
  DangerIcon,
  GroupsNavIcon,
  ImportIcon,
  SettingsIcon,
  SubscriptionIcon,
  TagIcon,
} from '../components/icons'

// In the order the strip has them. A Personal space is only ever you, so
// nothing about others is there.
const SECTIONS = [
  { id: 'general', label: 'Name and currency', Icon: SettingsIcon, fly: 'settings.gear' },
  { id: 'people', label: 'People', Icon: GroupsNavIcon, sharedOnly: true },
  { id: 'categories', label: 'Categories', Icon: TagIcon },
  { id: 'subscriptions', label: 'Subscriptions', Icon: SubscriptionIcon },
  { id: 'budgets', label: 'Group budgets', Icon: BudgetIcon, sharedOnly: true },
  { id: 'data', label: 'Import and tidy up', Icon: ImportIcon },
  { id: 'danger', label: 'Leave or delete', Icon: DangerIcon, tone: 'warn' },
]
// Links from before members and guests were on one page.
const ALIASES = { members: 'people', guests: 'people' }

// A group's own settings. What it's laid out like is lib/settingsLook.js's,
// and each section looks after itself.
export default function GroupSettings() {
  usePageArrived()
  const { groupId } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const { isOnline } = useOnlineStatus()
  // Null until it's known: never your own default in its place.
  const currency = useSyncExternalStore(
    useCallback((changed) => subscribeGroupCurrency(groupId, changed), [groupId]),
    () => getCachedGroupCurrency(groupId)
  )
  const [look] = useState(getSettingsLook)
  const goBack = useSafeBack(`/groups/${groupId}`)
  const cached = groupViewCache.get(groupId)?.group
  const [name, setName] = useState(cached?.name ?? '')
  const [isPersonal, setIsPersonal] = useState(cached?.is_personal || false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [groupBudgetsEnabled, setGroupBudgetsEnabled] = useState(false)

  const askedFor = useRef(null)
  const loadGroupMeta = useCallback(async () => {
    askedFor.current = groupId
    try {
      const role = await fetchGroupRole(supabase, groupId, user.id)
      if (askedFor.current !== groupId) return
      setName(role.name)
      setIsPersonal(role.isPersonal)
      setIsAdmin(role.isAdmin)
      setGroupBudgetsEnabled(role.groupBudgetsEnabled)
    } catch (error) {
      if (askedFor.current !== groupId) return
      // Already gone: every section would find out, and say so, by itself.
      if (isNotFoundError(error)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      console.error('Failed to load group type:', error.message)
    }
  }, [groupId, user.id, navigate])

  useEffect(() => {
    if (!isOnline) return
    loadGroupMeta()
  }, [isOnline, loadGroupMeta])

  const place = useSettingsPlace({
    ids: SECTIONS.filter((s) => !(isPersonal && s.sharedOnly)).map((s) => s.id),
    aliases: ALIASES,
    stacked: look !== 'strip',
  })
  const onOverview = place.activeId === null && look !== 'strip'
  const glance = useGroupGlance({
    groupId,
    userId: user.id,
    isPersonal,
    on: onOverview,
    withPictures: look === 'tiles',
  })
  const uncategorized = useUncategorizedCount(groupId, onOverview)

  const status = {
    people: glance.peopleSay,
    categories: glance.categoriesSay,
    subscriptions: glance.subscriptionsSay,
    budgets: glance.budgetsSay,
    data: uncategorized > 0 ? `${uncategorized} ${uncategorized === 1 ? 'bill' : 'bills'} without a category` : 'From Splitwise, and older bills',
    danger: isPersonal ? 'Delete all bills' : 'Leaving, deleting',
  }
  const sections = SECTIONS.filter((s) => {
    if (s.sharedOnly && isPersonal) return false
    // Members see them once the admin has turned them on. A link there still
    // opens them, and they say so.
    return s.id !== 'budgets' || isAdmin || groupBudgetsEnabled || place.activeId === 'budgets'
  }).map((s) => ({ ...s, status: status[s.id] }))

  function content(id) {
    switch (id) {
      case 'people':
        return <GroupPeopleSection />
      case 'categories':
        return <GroupCategoriesSection />
      case 'subscriptions':
        return <GroupSubscriptionsSection />
      case 'budgets':
        return <GroupBudgetsSettingsSection onEnabledChange={setGroupBudgetsEnabled} />
      case 'data':
        return <GroupDataSection isPersonal={isPersonal} />
      case 'danger':
        return <GroupDangerZoneSection />
      default:
        return <GroupGeneralSection isPersonal={isPersonal} onRenamed={setName} />
    }
  }

  const mute = !isPersonal && [{ content: <GroupNotificationToggle groupId={groupId} bare /> }]
  return (
    <div className="page settings-page">
      <SettingsShell
        look={look}
        title="Group settings"
        heading={name || undefined}
        place={place}
        homeId="general"
        sections={sections}
        hero={{
          picture: <PlaceIcon Icon={SettingsIcon} data-fly="settings.gear" />,
          name,
          status: currency ? `Name and currency, ${currency}` : 'Name and currency',
        }}
        cards={[
          { ids: ['people', 'categories', 'subscriptions', 'budgets'] },
          ...(mute || []),
          { ids: ['data', 'danger'] },
        ]}
        tiles={[
          { id: 'people', wide: true, picture: <FacesPicture people={glance.people} max={7} big /> },
          { id: 'categories', picture: <DotsPicture categories={glance.categories ?? []} /> },
          { id: 'subscriptions', picture: <DayLeaf date={glance.next?.next_due_date} /> },
          { id: 'budgets', picture: <BarsPicture bars={glance.budgetBars} /> },
          { id: 'data', picture: <PlaceIcon Icon={ImportIcon} /> },
          ...(mute || []),
          {
            content: (
              <Leads Icon={DangerIcon} tone="warn" label="Leave or delete" hint={status.danger} onClick={() => place.open('danger')} />
            ),
          },
        ]}
        back={
          // Opened from your own settings, it goes back there.
          location.state?.fromYourSettings ? { onClick: goBack } : { to: `/groups/${groupId}`, page: 'settings' }
        }
      >
        {content}
      </SettingsShell>
    </div>
  )
}
