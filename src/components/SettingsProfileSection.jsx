import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency, CURRENCIES } from '../context/CurrencyContext'
import { FALLBACK_TIME_ZONE, detectDeviceTimeZone, timeZoneOptions } from '../lib/timeZone'
import { avatarIconCache, ACCOUNT_AVATAR_ICON_CACHE_KEY } from '../lib/avatarIconCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import AvatarGlyph from './AvatarGlyph'
import AvatarPicker from './AvatarPicker'
import { Cap, Card, Failed, Fold, NameField, Note, Pick } from './SettingsParts'
import { PencilIcon } from './icons'

// Long enough to see the picked one light up.
const CLOSES_AFTER_MS = 260

// Settings > Profile: your name and avatar, the currency new groups start
// with, and the time zone subscriptions run on.
export default function SettingsProfileSection() {
  const { user, displayName, setDisplayName } = useAuth()
  const { isOnline } = useOnlineStatus()
  const { code, setCurrency } = useCurrency()
  const [nameError, setNameError] = useState(null)
  // From the cache first, so a repeat visit doesn't start on the initial.
  const [avatarIcon, setAvatarIcon] = useState(() => avatarIconCache.get(ACCOUNT_AVATAR_ICON_CACHE_KEY) ?? null)
  const [avatarError, setAvatarError] = useState(null)
  const [picking, setPicking] = useState(false)
  const deviceTz = detectDeviceTimeZone()
  const [timeZone, setTimeZone] = useState(deviceTz || FALLBACK_TIME_ZONE)
  const [timeZoneError, setTimeZoneError] = useState(null)
  const [savingTimeZone, setSavingTimeZone] = useState(false)

  useEffect(() => {
    if (!isOnline) return
    let cancelled = false
    async function load() {
      const [profileRes, tzRes] = await Promise.all([
        supabase.from('profiles').select('default_avatar_icon').eq('id', user.id).single(),
        supabase.rpc('get_my_time_zone'),
      ])
      if (cancelled) return
      if (profileRes.error) {
        // The cached one stays: a passing network failure isn't "no icon".
        console.error('Failed to load profile settings:', profileRes.error.message)
      } else {
        const icon = profileRes.data?.default_avatar_icon || null
        setAvatarIcon(icon)
        avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, icon)
      }
      if (!tzRes.error && tzRes.data) setTimeZone(tzRes.data)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [user.id, isOnline])

  async function saveName(name) {
    if (!isOnline) return setNameError(OFFLINE_READ_ONLY_MESSAGE)
    setNameError(null)
    const { error } = await supabase.from('profiles').update({ display_name: name }).eq('id', user.id)
    if (error) setNameError(error.message)
    else setDisplayName(name)
  }

  async function saveTimeZone(next) {
    if (!isOnline) return setTimeZoneError(OFFLINE_READ_ONLY_MESSAGE)
    const previous = timeZone
    setTimeZone(next)
    setSavingTimeZone(true)
    setTimeZoneError(null)
    const { error } = await supabase.rpc('set_profile_time_zone', { tz: next })
    setSavingTimeZone(false)
    if (error) {
      setTimeZone(previous)
      setTimeZoneError(error.message)
    }
  }

  async function saveAvatar(iconId) {
    if (!isOnline) return setAvatarError(OFFLINE_READ_ONLY_MESSAGE)
    const previous = avatarIcon
    const show = (icon) => {
      setAvatarIcon(icon)
      avatarIconCache.set(ACCOUNT_AVATAR_ICON_CACHE_KEY, icon)
    }
    show(iconId)
    setAvatarError(null)
    setTimeout(() => setPicking(false), CLOSES_AFTER_MS)
    const { error } = await supabase.from('profiles').update({ default_avatar_icon: iconId }).eq('id', user.id)
    if (error) {
      show(previous)
      setAvatarError(error.message)
    }
  }

  return (
    <>
      <button
        type="button"
        className="set-portrait"
        onClick={() => setPicking((open) => !open)}
        disabled={!isOnline}
        aria-expanded={picking}
        aria-controls="avatar-picker-panel"
        aria-label="Choose your avatar"
      >
        <span className="face" key={avatarIcon ?? 'initial'}>
          <AvatarGlyph iconId={avatarIcon} name={displayName} size={48} />
        </span>
        <span className="set-portrait-edit">
          <PencilIcon size={14} />
        </span>
      </button>
      <Fold open={picking} id="avatar-picker-panel" className="set-big-avatars">
        <AvatarPicker value={avatarIcon} onChange={saveAvatar} name={displayName} />
        <Note className="is-centred">In a group you can have another one, from that group&rsquo;s settings.</Note>
      </Fold>
      <Failed>{avatarError}</Failed>

      <Card>
        <NameField label="Your name" saveLabel="Save name" saved={displayName ?? ''} disabled={!isOnline} onSave={saveName} />
      </Card>
      <Failed>{nameError}</Failed>
      <Note>Everyone in your groups sees it.</Note>

      <Cap>For new groups</Cap>
      <Card>
        <Pick
          label="Currency"
          name="Default currency"
          options={CURRENCIES.map((c) => [c.code, `${c.symbol} ${c.code}`])}
          value={code}
          onChange={setCurrency}
        />
      </Card>
      <Note>Your Personal space uses it too. A group&rsquo;s own currency is in that group&rsquo;s settings.</Note>

      <Cap>Subscriptions</Cap>
      <Card>
        {/* Forty of them: the device's own list, with its own search. */}
        <label className="set-line set-select">
          <span className="set-words">Time zone</span>
          <select
            aria-label="Time zone"
            value={timeZone}
            disabled={!isOnline || savingTimeZone}
            onChange={(e) => saveTimeZone(e.target.value)}
          >
            {timeZoneOptions(timeZone, deviceTz).map((tz) => (
              <option key={tz} value={tz}>
                {tz.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
      </Card>
      <Failed>{timeZoneError}</Failed>
      <Note>Decides on which day a scheduled bill appears.</Note>
    </>
  )
}
