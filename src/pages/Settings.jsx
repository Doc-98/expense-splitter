import { useEffect, useRef, useState } from 'react'
import { useSectionParam } from '../lib/useSectionParam'
import { useSafeBack } from '../lib/useSafeBack'
import { useEscapeKey } from '../lib/useEscapeKey'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency, CURRENCIES } from '../context/CurrencyContext'
import { FALLBACK_TIME_ZONE, detectDeviceTimeZone, timeZoneOptions } from '../lib/timeZone'
import { getGroupViewPreferences, setGroupViewPreferences, AVATAR_SIZE_OPTIONS, avatarSizeSpec } from '../lib/groupViewPreferences'
import { avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY } from '../lib/avatarIconCache'
import AvatarGlyph from '../components/AvatarGlyph'
import { createTapRun, isSecretUnlocked, setSecretUnlocked } from '../lib/secretSettings'
import { signOutAndClearCaches } from '../lib/signOut'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { useOutboxStatus } from '../lib/offlineOutbox'
import BudgetsSection from '../components/BudgetsSection'
import ScanSettingsSection from '../components/ScanSettingsSection'
import GuideSection from '../components/GuideSection'
import AboutSection from '../components/AboutSection'
import SettingsGroupsSection from '../components/SettingsGroupsSection'
import SettingsLayoutSection from '../components/SettingsLayoutSection'
import SettingsNotificationsSection from '../components/SettingsNotificationsSection'
import SettingsUpdatesSection from '../components/SettingsUpdatesSection'
import SecretSettingsSection from '../components/SecretSettingsSection'
import SettingsNav from '../components/SettingsNav'
import AvatarPicker from '../components/AvatarPicker'
import ConfirmSheet from '../components/ConfirmSheet'
import { usePageArrived } from '../lib/usePageArrived'
import BackButton from '../components/BackButton'
import {
  MenuIcon,
  ProfileIcon,
  GroupsNavIcon,
  LayoutIcon,
  BellIcon,
  BudgetIcon,
  ScanIcon,
  GuideIcon,
  UpdatesIcon,
  AboutIcon,
  KeyIcon,
  ArrowRightIcon,
  ChevronIcon,
} from '../components/icons'

const AVATAR_SIZE_LABELS = { small: 'Small', medium: 'Medium', large: 'Large' }

const SECTIONS = [
  { id: 'profile', label: 'Profile', Icon: ProfileIcon },
  { id: 'groups', label: 'Groups', Icon: GroupsNavIcon },
  { id: 'layout', label: 'Layout', Icon: LayoutIcon },
  { id: 'notifications', label: 'Notifications', Icon: BellIcon },
  { id: 'budgets', label: 'Budgets', Icon: BudgetIcon },
  { id: 'scan', label: 'Scan', Icon: ScanIcon },
  { id: 'guide', label: 'How to use', Icon: GuideIcon },
  { id: 'updates', label: 'Updates', Icon: UpdatesIcon },
  { id: 'about', label: 'About', Icon: AboutIcon },
]

// Only there once someone has found it: see lib/secretSettings.js.
const SECRET_SECTION = { id: 'secret', label: 'Secret', Icon: KeyIcon }

// Your name, avatar, and currency — dark mode and the per-device stats
// preferences (default period, budgets shown or not) that used to live here
// moved to Settings > Layout alongside every other "how things are laid
// out" preference (see SettingsLayoutSection.jsx).
function ProfileSection() {
  const { user, displayName, setDisplayName } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { code, setCurrency } = useCurrency()

  const [nameDraft, setNameDraft] = useState(displayName)
  const [nameError, setNameError] = useState(null)
  // Self-contained fetch/save, same as everything else on this page — not
  // lifted into AuthContext alongside displayName, since nothing besides
  // this picker (and Group Settings' own copy of this same picker) needs
  // to read it live; every place that actually *shows* an avatar just
  // refetches it fresh as part of the member list (see members.js).
  // Seeded from the cache (see avatarIconCache.js) rather than a bare
  // null, so a repeat visit paints the real icon immediately instead of
  // flashing the "no icon" tile lit up for the instant before the fetch
  // below resolves. undefined (never cached — a fresh browser) still
  // falls back to null, same as before.
  const [avatarIcon, setAvatarIcon] = useState(() => avatarIconCache.get(ACCOUNT_AVATAR_ICON_CACHE_KEY) ?? null)
  const [avatarError, setAvatarError] = useState(null)
  // The 16-tile grid stays collapsed behind one row until opened — it's
  // change-this-rarely settings, not something worth always rendering in
  // full, and it's also what keeps this section from turning into "one
  // giant list of avatars" as more icons get added later. Expands in
  // place (below), same move Scan Settings' provider list already uses,
  // rather than a bottom sheet — that's reserved for confirming a
  // destructive/leave-y action elsewhere in this app, and reusing it here
  // for a plain "pick one" choice would blur that meaning.
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false)
  // "Split-with avatar size" lives right below the icon picker itself —
  // both are "how your avatar looks," even though this one preference is
  // actually stored alongside the *other* per-device group-view display
  // toggles (see groupViewPreferences.js) which stay on the Groups tab.
  // Nothing wrong with two sections each keeping their own local snapshot
  // of that one shared blob — they're never mounted at the same time.
  const [groupPrefs, setGroupPrefs] = useState(getGroupViewPreferences)
  const deviceTz = detectDeviceTimeZone()
  const [timeZone, setTimeZone] = useState(deviceTz || FALLBACK_TIME_ZONE)
  const [timeZoneError, setTimeZoneError] = useState(null)
  const [savingTimeZone, setSavingTimeZone] = useState(false)

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    async function loadProfileSettings() {
      const [profileRes, tzRes] = await Promise.all([
        supabase.from('profiles').select('default_avatar_icon').eq('id', user.id).single(),
        supabase.rpc('get_my_time_zone'),
      ])
      if (cancelled) return
      if (profileRes.error) {
        // Leaves the cache-seeded avatarIcon alone rather than overwriting
        // a previously-good icon with null on a transient network failure.
        console.error('Failed to load profile settings:', profileRes.error.message)
      } else {
        const icon = profileRes.data?.default_avatar_icon || null
        setAvatarIcon(icon)
        avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, icon)
      }
      if (!tzRes.error && tzRes.data) setTimeZone(tzRes.data)
    }
    loadProfileSettings()
    return () => {
      cancelled = true
    }
  }, [user.id, isOnline])

  async function saveTimeZone(nextTz) {
    if (!isOnline) {
      setTimeZoneError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const previous = timeZone
    setTimeZone(nextTz)
    setSavingTimeZone(true)
    setTimeZoneError(null)
    const { error } = await supabase.rpc('set_profile_time_zone', { tz: nextTz })
    setSavingTimeZone(false)
    if (error) {
      setTimeZone(previous)
      setTimeZoneError(error.message)
    }
  }

  async function saveDisplayName(e) {
    e.preventDefault()
    if (!isOnline) {
      setNameError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === displayName) return
    setNameError(null)
    const { error } = await supabase.from('profiles').update({ display_name: trimmed }).eq('id', user.id)
    if (error) {
      setNameError(error.message)
      return
    }
    setDisplayName(trimmed)
    // Nothing to reset here — nameDraft already holds `trimmed` (or
    // something whitespace-different from it), and displayName now matches
    // it, so the submit button's disabled-until-changed guard below (see
    // Groups.jsx/GroupView.jsx's own input-with-submit) fades it right back
    // out on its own, no separate "Saved!" state needed.
  }

  function updateGroupPref(partial) {
    setGroupPrefs(setGroupViewPreferences(partial))
  }

  async function saveAvatarIcon(iconId) {
    if (!isOnline) {
      setAvatarError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    const previous = avatarIcon
    setAvatarIcon(iconId) // optimistic — a picker tile should react the instant it's tapped
    avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, iconId)
    setAvatarError(null)
    const { error } = await supabase.from('profiles').update({ default_avatar_icon: iconId }).eq('id', user.id)
    if (error) {
      setAvatarIcon(previous)
      avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, previous)
      setAvatarError(error.message)
    }
  }

  // A brief pause before collapsing back — long enough to actually see
  // the tile you just tapped light up (AvatarPicker's own is-selected
  // state), same delay the design mockup this shipped from used.
  function pickAvatarIcon(iconId) {
    saveAvatarIcon(iconId)
    setTimeout(() => setAvatarPickerOpen(false), 220)
  }

  return (
    <>
      <h2 className="settings-section-title">Your name</h2>
      <p className="muted">Shown to everyone in every group you're part of.</p>
      <form onSubmit={saveDisplayName} className="inline-form">
        <div className="input-with-submit">
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="Your name"
            maxLength={80}
            disabled={!isOnline}
          />
          <button
            type="submit"
            className="input-submit-btn"
            disabled={!isOnline || !nameDraft.trim() || nameDraft.trim() === displayName}
            aria-label="Save name"
          >
            <ArrowRightIcon size={16} />
          </button>
        </div>
      </form>
      {nameError && <p className="status-error">{nameError}</p>}

      <h2 className="settings-section-title">Avatar</h2>
      <p className="muted">
        Your default icon everywhere you're a member — pick one to help tell you apart from someone with
        the same initial. Any group can still set its own, from that group's Settings.
      </p>
      <div className={avatarPickerOpen ? 'is-open' : ''}>
        <div className="settings-row">
          <span>Choose your avatar</span>
          <button
            type="button"
            className="avatar-picker-trigger"
            onClick={() => setAvatarPickerOpen((o) => !o)}
            disabled={!isOnline}
            aria-expanded={avatarPickerOpen}
            aria-controls="avatar-picker-panel"
            aria-label="Choose your avatar"
          >
            <span className="avatar-picker-current" aria-hidden="true">
              <AvatarGlyph iconId={avatarIcon} name={displayName} size={19} />
            </span>
            <ChevronIcon size={16} className="avatar-picker-trigger-chevron" />
          </button>
        </div>
        {/* .xwrap/.xinner — the same generic grid-rows collapse pair Scan
            Settings' provider list and every item row already use (see
            styles.css), not a bespoke one just for this. */}
        <div className="xwrap" id="avatar-picker-panel">
          <div className="xinner">
            <div className="avatar-picker-panel-inner">
              <AvatarPicker value={avatarIcon} onChange={pickAvatarIcon} name={displayName} />
            </div>
          </div>
        </div>
      </div>
      {avatarError && <p className="status-error">{avatarError}</p>}

      <div className="settings-row">
        <span>Split-with avatar size</span>
      </div>
      <div className="size-picker">
        {AVATAR_SIZE_OPTIONS.map((size) => {
          const { iconPx, className } = avatarSizeSpec(size)
          return (
            <button
              key={size}
              type="button"
              className={`size-picker-option ${groupPrefs.avatarSize === size ? 'is-selected' : ''}`}
              onClick={() => updateGroupPref({ avatarSize: size })}
              aria-pressed={groupPrefs.avatarSize === size}
            >
              <span className={`avatar ${className}`} aria-hidden="true">
                <AvatarGlyph iconId="bomb" name="Preview" size={iconPx} />
              </span>
              {AVATAR_SIZE_LABELS[size]}
            </button>
          )
        })}
      </div>
      <p className="muted">
        Applies to the "Split with" circles on a bill and each of its items — the picker used to
        choose who's in on an expense.
      </p>

      <h2 className="settings-section-title">Currency</h2>
      <div className="settings-row">
        <span>Default for new groups</span>
        <select aria-label="Default currency" value={code} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.symbol} {c.code}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">
        Used when you create a new group or open your Personal space. Each group can set its own currency in Group Settings.
      </p>

      <h2 className="settings-section-title">Time zone</h2>
      <div className="settings-row">
        <span>Subscription time zone</span>
        <select
          aria-label="Time zone"
          value={timeZone}
          disabled={!isOnline || savingTimeZone}
          onChange={(e) => saveTimeZone(e.target.value)}
        >
          {timeZoneOptions(timeZone, deviceTz).map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">
        Controls which calendar day your scheduled subscriptions generate on. Dates in the app always follow your device&rsquo;s clock.
      </p>
      {timeZoneError && <p className="status-error">{timeZoneError}</p>}
    </>
  )
}

const CONTENT = {
  profile: ProfileSection,
  groups: SettingsGroupsSection,
  layout: SettingsLayoutSection,
  notifications: SettingsNotificationsSection,
  budgets: BudgetsSection,
  scan: ScanSettingsSection,
  guide: GuideSection,
  updates: SettingsUpdatesSection,
  about: AboutSection,
  secret: SecretSettingsSection,
}

function SignOutWithDraftsSheet({
  count,
  canSyncFirst,
  busy,
  syncingFirst,
  error,
  onSyncAndSignOut,
  onDeleteAndSignOut,
  onCancel,
}) {
  useEscapeKey(onCancel, !busy)
  const panelRef = useRef(null)
  useEffect(() => panelRef.current?.focus(), [])

  return (
    <div className="sheet-backdrop" data-own-keys onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signout-drafts-title"
        tabIndex={-1}
        ref={panelRef}
        style={{ outline: 'none' }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="signout-drafts-title">Sign out with unsynced drafts?</h2>
        <p>
          You have {count} unsynced offline {count === 1 ? 'draft' : 'drafts'} on this device. Signing out will
          permanently delete {count === 1 ? 'it' : 'them'} so nobody else can see your data.
        </p>
        {error && <p className="status-error">{error}</p>}
        <div className="sheet-actions sheet-actions-wrap">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          {canSyncFirst && (
            <button type="button" className="btn-primary" onClick={onSyncAndSignOut} disabled={busy}>
              {syncingFirst ? 'Syncing…' : 'Sync & sign out'}
            </button>
          )}
          <button type="button" className="btn-danger" onClick={onDeleteAndSignOut} disabled={busy}>
            {busy && !syncingFirst ? 'Signing out…' : 'Sign out and delete drafts'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Settings() {
  usePageArrived()
  const goBack = useSafeBack('/')
  const { session } = useAuth()
  const { isOnline } = useOnlineStatus()
  const outbox = useOutboxStatus()
  // ?section=budgets (etc.) — see useSectionParam.js; unknown → Profile.
  const [secretUnlocked, setSecretUnlockedState] = useState(isSecretUnlocked)
  const [justFoundSecret, setJustFoundSecret] = useState(false)
  const [tapAbout] = useState(() => createTapRun())
  const sections = secretUnlocked ? [...SECTIONS, SECRET_SECTION] : SECTIONS
  const [activeId, setActiveId] = useSectionParam(
    sections.map((s) => s.id),
    'profile'
  )
  const [expanded, setExpanded] = useState(false)
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [syncingBeforeSignOut, setSyncingBeforeSignOut] = useState(false)
  const [signOutError, setSignOutError] = useState(null)

  const activeSection = sections.find((s) => s.id === activeId)
  const Content = CONTENT[activeId]

  function selectSection(id) {
    setJustFoundSecret(false)
    if (tapAbout(id === 'about') && !secretUnlocked) {
      setSecretUnlocked(true)
      setSecretUnlockedState(true)
      setJustFoundSecret(true)
      setActiveId('secret')
      return
    }
    setActiveId(id)
  }

  function hideSecret() {
    setSecretUnlocked(false)
    setSecretUnlockedState(false)
    setJustFoundSecret(false)
    setActiveId('about')
  }

  async function doSignOut() {
    if (signingOut) return
    setSigningOut(true)
    setSignOutError(null)
    try {
      await signOutAndClearCaches()
      // No navigate() here — the auth-state listener in AuthContext flips
      // `session` to null the moment this resolves, and RequireAuth (see
      // App.jsx) redirects to /login on its own the same way it does for any
      // other session loss.
    } catch (err) {
      // Without this, a network failure left signingOut stuck true forever
      // — the confirm sheet's own Cancel button is gated on !signingOut, so
      // there was no way out of "Signing out…" short of reloading the page.
      setSigningOut(false)
      setSignOutError(err.message || 'Could not sign out — check your connection and try again.')
    }
  }

  async function syncAndSignOut() {
    if (signingOut || syncingBeforeSignOut) return
    setSyncingBeforeSignOut(true)
    setSignOutError(null)
    try {
      const res = await outbox.syncNow({ force: true, supabaseClient: supabase })
      if (res.pending > 0 || res.failed > 0) {
        setSyncingBeforeSignOut(false)
        setSignOutError("Some drafts couldn't sync yet — review them or delete them to sign out.")
        return
      }
      setSyncingBeforeSignOut(false)
      await doSignOut()
    } catch (err) {
      setSyncingBeforeSignOut(false)
      setSignOutError(err?.message || "Couldn't sync drafts right now.")
    }
  }

  return (
    <div className="page settings-page">
      <header className="page-header">
        <BackButton onClick={goBack} page="your-settings" />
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
        <SettingsNav
          sections={sections}
          activeId={activeId}
          onSelect={selectSection}
          onSignOut={() => {
            setSignOutError(null)
            setConfirmingSignOut(true)
          }}
        />
        <div className="settings-content">
          {/* Only GuideSection actually reads `compact` (its own second
              rail measures out too cramped nested inside this page's — see
              that component's own comment); every other section here just
              silently ignores the prop. */}
          {activeId === 'secret' ? (
            <Content justFound={justFoundSecret} onHide={hideSecret} />
          ) : (
            <Content compact={activeId === 'guide'} />
          )}
        </div>
      </div>

      {confirmingSignOut && outbox.total > 0 && (
        <SignOutWithDraftsSheet
          count={outbox.total}
          canSyncFirst={isOnline && !session?.isOfflineFallback && outbox.failed === 0}
          busy={signingOut || syncingBeforeSignOut}
          syncingFirst={syncingBeforeSignOut}
          error={signOutError}
          onSyncAndSignOut={syncAndSignOut}
          onDeleteAndSignOut={doSignOut}
          onCancel={() => !signingOut && !syncingBeforeSignOut && setConfirmingSignOut(false)}
        />
      )}

      {confirmingSignOut && outbox.total === 0 && (
        <ConfirmSheet
          title="Sign out of Spesa?"
          body={signOutError || "You'll need to sign back in to see your groups again."}
          confirmLabel={signingOut ? 'Signing out…' : 'Sign out'}
          onConfirm={doSignOut}
          onCancel={() => !signingOut && setConfirmingSignOut(false)}
        />
      )}
    </div>
  )
}
