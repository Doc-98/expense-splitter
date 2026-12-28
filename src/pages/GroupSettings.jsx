import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useSectionParam } from '../lib/useSectionParam'
import { usePageArrived } from '../lib/usePageArrived'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchGroupRole } from '../lib/groupRole'
import GroupGeneralSection from '../components/GroupGeneralSection'
import GroupMembersSection from '../components/GroupMembersSection'
import GroupGuestsSection from '../components/GroupGuestsSection'
import GroupCategoriesSection from '../components/GroupCategoriesSection'
import GroupBudgetsSettingsSection from '../components/GroupBudgetsSettingsSection'
import GroupSubscriptionsSection from '../components/GroupSubscriptionsSection'
import GroupDataSection from '../components/GroupDataSection'
import GroupDangerZoneSection from '../components/GroupDangerZoneSection'
import SettingsNav from '../components/SettingsNav'
import BackButton from '../components/BackButton'
import {
  MenuIcon,
  SettingsIcon,
  GroupsNavIcon,
  GuestIcon,
  TagIcon,
  BudgetIcon,
  SubscriptionIcon,
  ImportIcon,
  DangerIcon,
} from '../components/icons'
import { isNotFoundError } from '../lib/notFound'
import { groupViewCache } from '../lib/groupViewCache'
import { useOnlineStatus } from '../lib/onlineStatus'

// Same left-rail shell as the account Settings page (SettingsNav.jsx) —
// this is Group Settings' turn to get it, replacing what used to be one
// long scroll of every section stacked on top of each other. Members and
// Guests are the two sections that only mean anything once there's a group
// of more than one — a personal space has exactly one member (you)
// forever, with no invite code ever surfaced to change that (see
// is_personal on the groups table) — so those two tabs simply aren't
// offered there at all, rather than existing but showing nothing.
const ALL_SECTIONS = [
  { id: 'general', label: 'General', Icon: SettingsIcon, fly: 'settings.gear' },
  { id: 'members', label: 'Members', Icon: GroupsNavIcon, hideWhenPersonal: true },
  { id: 'guests', label: 'Guests', Icon: GuestIcon, hideWhenPersonal: true },
  { id: 'categories', label: 'Categories', Icon: TagIcon },
  { id: 'budgets', label: 'Budgets', Icon: BudgetIcon, hideWhenPersonal: true },
  { id: 'subscriptions', label: 'Subscriptions', Icon: SubscriptionIcon },
  { id: 'data', label: 'Data', Icon: ImportIcon },
  { id: 'danger', label: 'Danger zone', Icon: DangerIcon },
]

const CONTENT = {
  general: GroupGeneralSection,
  members: GroupMembersSection,
  guests: GroupGuestsSection,
  categories: GroupCategoriesSection,
  budgets: GroupBudgetsSettingsSection,
  subscriptions: GroupSubscriptionsSection,
  data: GroupDataSection,
  danger: GroupDangerZoneSection,
}

export default function GroupSettings() {
  usePageArrived()
  const { groupId } = useParams()
  const auth = useAuth()
  const user = auth?.user ?? null
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  // ?section=guests (etc.) opens on that section — the group page's "look
  // the same" notice links straight to wherever the clash can be fixed.
  // Kept in the URL (see useSectionParam.js), so a refresh keeps the tab.
  const [activeId, setActiveId] = useSectionParam(ALL_SECTIONS.map((s) => s.id), 'general')
  const [expanded, setExpanded] = useState(false)
  // Defaults to false (show every tab) rather than null/"loading" — a
  // brief flash of Members/Guests being offered then disappearing, on the
  // rare visit to a personal space's settings, beats gating the whole nav
  // rail's first paint on this one query.
  const [isPersonal, setIsPersonal] = useState(() => groupViewCache.get(groupId)?.group?.is_personal || false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [groupBudgetsEnabled, setGroupBudgetsEnabled] = useState(false)

  const loadGroupMeta = useCallback(async () => {
    try {
      if (user?.id) {
        const role = await fetchGroupRole(supabase, groupId, user.id)
        setIsPersonal(role.isPersonal)
        setIsAdmin(role.isAdmin)
        setGroupBudgetsEnabled(role.groupBudgetsEnabled)
        return
      }
      const { data, error } = await supabase
        .from('groups')
        .select('is_personal, group_budgets_enabled')
        .eq('id', groupId)
        .single()
      if (error) throw error
      setIsPersonal(data?.is_personal || false)
      setGroupBudgetsEnabled(Boolean(data?.group_budgets_enabled))
    } catch (error) {
      // Already gone (deleted from its own Danger Zone in another tab, or
      // by someone else in it, before this page ever got a chance to
      // render) — bounce back rather than let every section underneath
      // independently discover the same thing and show its own inline
      // error.
      if (isNotFoundError(error)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      // Keeps the existing safe default (show every tab) rather than
      // inventing new fallback behavior for the error case — just makes a
      // genuine failure (not just still-loading) visible somewhere.
      console.error('Failed to load group type:', error.message)
    }
  }, [groupId, user?.id, navigate])

  useEffect(() => {
    if (!isOnline) return
    loadGroupMeta()
  }, [isOnline, loadGroupMeta])

  const sections = useMemo(
    () =>
      ALL_SECTIONS.filter((s) => {
        if (s.hideWhenPersonal && isPersonal) return false
        // Non-admins only see the Budgets tab once the admin has turned group
        // budgets on; direct ?section=budgets navigation still renders the
        // section's own read-only message below.
        if (s.id === 'budgets' && !isAdmin && !groupBudgetsEnabled) return false
        return true
      }),
    [isPersonal, isAdmin, groupBudgetsEnabled]
  )

  // A personal-space visit deep-linked (or left over from a previous
  // visit's state) at "members"/"guests"/"budgets" falls back to General.
  // A non-admin deep-linking directly to ?section=budgets on a shared group
  // still gets GroupBudgetsSettingsSection's own read-only notice.
  const activeSection =
    sections.find((s) => s.id === activeId) ||
    (!isPersonal && activeId === 'budgets' ? ALL_SECTIONS.find((s) => s.id === 'budgets') : null) ||
    sections[0]
  const Content = CONTENT[activeSection.id]

  return (
    <div className="page settings-page">
      <header className="page-header">
        <BackButton to={`/groups/${groupId}`} page="settings" />
        <button
          type="button"
          className={`icon-btn${expanded ? ' active-toggle' : ''}`}
          onClick={() => setExpanded((e) => !e)}
          aria-label="Toggle menu"
          aria-expanded={expanded}
        >
          <MenuIcon size={19} />
        </button>
        <h1>{activeSection.label}</h1>
      </header>

      <div className={`settings-shell${expanded ? ' expanded' : ''}`}>
        <SettingsNav sections={sections} activeId={activeSection.id} onSelect={setActiveId} dangerId="danger" />
        <div className="settings-content">
          <Content isPersonal={isPersonal} onEnabledChange={setGroupBudgetsEnabled} />
        </div>
      </div>
    </div>
  )
}
