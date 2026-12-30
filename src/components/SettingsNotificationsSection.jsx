import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { formatShortDate } from '../lib/billDate'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  fetchNotificationSettings,
  getCurrentDeviceEndpoint,
  getPushEnvironment,
  normalizePreferences,
  normalizeTimeValue,
  removePushSubscription,
  saveNotificationPreferences,
  sendTestPush,
  subscribeCurrentDevice,
  unsubscribeCurrentDevice,
} from '../lib/pushNotifications'
import { Cap, Card, Fold, Note, Segments, Toggle, Words } from './SettingsParts'
import { BellIcon, MinusIcon, OfflineIcon, PlusIcon } from './icons'
import { LoadingState, SkeletonLines } from './Skeleton'

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

const KINDS = [
  ['bills_enabled', 'New bills', 'A couple of minutes later, once the items are in'],
  ['payments_enabled', 'Recorded payments'],
  ['subscriptions_enabled', 'Scheduled subscriptions'],
  ['budget_alerts_enabled', 'Budget alerts', 'At 80% and at 100%'],
]

const DAY = 24 * 60
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
const timeOf = (minutes) => {
  const within = (minutes + DAY) % DAY
  return `${String(Math.floor(within / 60)).padStart(2, '0')}:${String(within % 60).padStart(2, '0')}`
}
// Taps on the round buttons come in runs: saved once they stop.
const SAVES_AFTER_MS = 600

export default function SettingsNotificationsSection() {
  const { user } = useAuth()
  const { format } = useCurrency()
  const { isOnline } = useOnlineStatus()
  const [env, setEnv] = useState(() => getPushEnvironment())
  const [currentEndpoint, setCurrentEndpoint] = useState(null)
  const [preferences, setPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES)
  const [subscriptions, setSubscriptions] = useState([])
  const [loading, setLoading] = useState(true)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [busyDevice, setBusyDevice] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [testing, setTesting] = useState(false)
  const [removingId, setRemovingId] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [quietStartDraft, setQuietStartDraft] = useState(DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_start)
  const [quietEndDraft, setQuietEndDraft] = useState(DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_end)
  const preferencesRef = useRef(DEFAULT_NOTIFICATION_PREFERENCES)
  // As the database last had them: what a save that fails goes back to.
  const savedRef = useRef(DEFAULT_NOTIFICATION_PREFERENCES)
  const inFlightSavesRef = useRef(0)
  const loadSeqRef = useRef(0)

  const syncDraftTimes = useCallback((prefs) => {
    setQuietStartDraft(
      normalizeTimeValue(prefs?.quiet_hours_start, DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_start)
    )
    setQuietEndDraft(
      normalizeTimeValue(prefs?.quiet_hours_end, DEFAULT_NOTIFICATION_PREFERENCES.quiet_hours_end)
    )
  }, [])

  const loadSettings = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setEnv(getPushEnvironment())
    const endpoint = await getCurrentDeviceEndpoint()
    if (seq !== loadSeqRef.current) return
    setCurrentEndpoint(endpoint)

    if (!user?.id || !isOnline) {
      setLoading(false)
      return
    }

    setLoading(true)
    setLoadError(null)
    try {
      const data = await fetchNotificationSettings(supabase, user.id)
      if (seq !== loadSeqRef.current) return
      const normalized = normalizePreferences(data?.preferences)
      preferencesRef.current = normalized
      savedRef.current = normalized
      setPreferences(normalized)
      syncDraftTimes(normalized)
      setSubscriptions(data?.subscriptions || [])
      setHasLoaded(true)
    } catch (err) {
      if (seq !== loadSeqRef.current) return
      setLoadError(err.message || 'Could not load notification settings.')
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [user?.id, isOnline, syncDraftTimes])

  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  const isThisDeviceSubscribed = Boolean(
    hasLoaded && currentEndpoint && subscriptions.some((s) => s.endpoint === currentEndpoint)
  )

  const prefsDisabled = !isOnline || !hasLoaded || savingPrefs
  const timeInputDisabled = !isOnline || !hasLoaded

  async function handleEnableDevice() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setBusyDevice(true)
    setError(null)
    setNotice(null)
    try {
      const result = await subscribeCurrentDevice({ supabase, isOnline })
      setCurrentEndpoint(result.endpoint)
      setEnv(getPushEnvironment())
      await loadSettings()
      setNotice('Notifications enabled on this device.')
    } catch (err) {
      setEnv(getPushEnvironment())
      setError(err.message || 'Could not enable notifications on this device.')
    } finally {
      setBusyDevice(false)
    }
  }

  async function handleDisableDevice() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setBusyDevice(true)
    setError(null)
    setNotice(null)
    try {
      await unsubscribeCurrentDevice({ supabase, isOnline, userId: user?.id })
      setCurrentEndpoint(null)
      await loadSettings()
      setNotice('Notifications turned off on this device.')
    } catch (err) {
      setError(err.message || 'Could not turn off notifications on this device.')
    } finally {
      setBusyDevice(false)
    }
  }

  async function handleSendTest() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setTesting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await sendTestPush(supabase)
      if (res.sent > 0) {
        setNotice('Test notification sent.')
      } else if (res.queued) {
        setNotice('Test notification queued — it will be delivered shortly.')
      } else {
        setError(
          'No active device received the test notification. Try turning notifications off and on again on this device.'
        )
        await loadSettings()
      }
    } catch (err) {
      setError(err.message || 'Could not send test notification.')
    } finally {
      setTesting(false)
    }
  }

  async function updatePrefs(partial) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!user?.id || !hasLoaded) return
    const optimistic = normalizePreferences({ ...preferencesRef.current, ...partial })
    const patchKeys = Object.keys(partial)
    preferencesRef.current = optimistic
    setPreferences(optimistic)
    if (patchKeys.includes('quiet_hours_start')) {
      setQuietStartDraft(optimistic.quiet_hours_start)
    }
    if (patchKeys.includes('quiet_hours_end')) {
      setQuietEndDraft(optimistic.quiet_hours_end)
    }
    inFlightSavesRef.current += 1
    setSavingPrefs(true)
    setError(null)
    try {
      const saved = await saveNotificationPreferences(supabase, user.id, optimistic)
      const normalized = normalizePreferences(saved)
      savedRef.current = normalized
      const before = preferencesRef.current
      const merged = { ...before }
      // The last one out has the final say on all of them: the whole row went,
      // with what an earlier save that failed was after too.
      const isLast = inFlightSavesRef.current === 1
      for (const key of isLast ? Object.keys(normalized) : patchKeys) {
        if (isLast || merged[key] === optimistic[key]) merged[key] = normalized[key]
      }
      preferencesRef.current = merged
      setPreferences(merged)
      setQuietStartDraft((cur) => (cur === before.quiet_hours_start ? merged.quiet_hours_start : cur))
      setQuietEndDraft((cur) => (cur === before.quiet_hours_end ? merged.quiet_hours_end : cur))
    } catch (err) {
      const previous = savedRef.current
      const rolledBack = { ...preferencesRef.current }
      for (const key of patchKeys) {
        if (rolledBack[key] === optimistic[key]) {
          rolledBack[key] = previous[key]
        }
      }
      preferencesRef.current = rolledBack
      setPreferences(rolledBack)
      if (patchKeys.includes('quiet_hours_start')) {
        setQuietStartDraft((cur) =>
          cur === optimistic.quiet_hours_start ? previous.quiet_hours_start : cur
        )
      }
      if (patchKeys.includes('quiet_hours_end')) {
        setQuietEndDraft((cur) =>
          cur === optimistic.quiet_hours_end ? previous.quiet_hours_end : cur
        )
      }
      setError(err.message || 'Could not save notification preferences.')
    } finally {
      inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1)
      if (inFlightSavesRef.current === 0) {
        setSavingPrefs(false)
      }
    }
  }

  function handleQuietTimeBlur(field, rawValue) {
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : ''
    const current = preferencesRef.current[field]
    if (!trimmed || !TIME_HH_MM_RE.test(trimmed)) {
      if (field === 'quiet_hours_start') setQuietStartDraft(current)
      else setQuietEndDraft(current)
      return
    }
    if (trimmed !== current) {
      updatePrefs({ [field]: trimmed })
    }
  }

  const quietTimers = useRef({})
  const saveQuietTime = useRef(handleQuietTimeBlur)
  useEffect(() => {
    saveQuietTime.current = handleQuietTimeBlur
  })
  // Leaving in the middle of a run still saves it.
  useEffect(() => {
    const waiting = quietTimers.current
    return () => {
      for (const [field, { timer, time }] of Object.entries(waiting)) {
        clearTimeout(timer)
        saveQuietTime.current(field, time)
      }
    }
  }, [])
  function moveQuietTime(field, draft, setDraft, hours) {
    const time = timeOf(minutesOf(TIME_HH_MM_RE.test(draft) ? draft : preferencesRef.current[field]) + hours * 60)
    setDraft(time)
    clearTimeout(quietTimers.current[field]?.timer)
    const timer = setTimeout(() => {
      delete quietTimers.current[field]
      saveQuietTime.current(field, time)
    }, SAVES_AFTER_MS)
    quietTimers.current[field] = { timer, time }
  }

  async function handleRemoveDevice(sub) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setRemovingId(sub.id)
    setError(null)
    setNotice(null)
    try {
      await removePushSubscription(supabase, sub.id, {
        userId: user?.id,
        currentEndpoint,
        subscriptionEndpoint: sub.endpoint,
      })
      if (sub.endpoint === currentEndpoint) {
        setCurrentEndpoint(null)
      }
      setSubscriptions((prev) => prev.filter((item) => item.id !== sub.id))
    } catch (err) {
      setError(err.message || 'Could not remove device.')
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <>
      {!isOnline && (
        <div className="status-offline" role="status">
          <OfflineIcon size={16} className="status-offline-icon" />
          <span>{OFFLINE_READ_ONLY_MESSAGE}</span>
        </div>
      )}

      {!env.configured ? (
        <div className="status-offline" role="status">
          <BellIcon size={16} className="status-offline-icon" />
          <span>
            Push notifications aren&rsquo;t configured on this deployment yet. Set{' '}
            <code className="mono">VITE_VAPID_PUBLIC_KEY</code> and the Supabase push secrets to turn them on.
          </span>
        </div>
      ) : env.isIosNonStandalone ? (
        <div className="status-offline" role="status">
          <BellIcon size={16} className="status-offline-icon" />
          <span>
            To receive notifications on iPhone or iPad, tap Share in Safari, choose{' '}
            <strong>Add to Home Screen</strong>, then open Spesa from your home screen.
          </span>
        </div>
      ) : !env.supported ? (
        <div className="status-offline" role="status">
          <BellIcon size={16} className="status-offline-icon" />
          <span>This browser doesn&rsquo;t support Web Push notifications.</span>
        </div>
      ) : env.permission === 'denied' ? (
        <div className="status-error" role="alert">
          Notifications are blocked for this site. Re-enable them in your browser or device settings, then reload Spesa.
        </div>
      ) : loading && !hasLoaded && isOnline ? (
        <LoadingState label="Loading notification settings…">
          <SkeletonLines count={2} />
        </LoadingState>
      ) : !hasLoaded && !isOnline ? (
        <p className="muted">Reconnect to check or change push notifications on this device.</p>
      ) : !hasLoaded && loadError ? (
        <button type="button" className="set-main is-quiet" onClick={loadSettings} disabled={!isOnline}>
          Try again
        </button>
      ) : (
        <Card>
          <Toggle
            label="Notifications on this device"
            hint={
              busyDevice
                ? isThisDeviceSubscribed
                  ? 'Turning off…'
                  : 'Turning on…'
                : isThisDeviceSubscribed
                  ? 'You get them here'
                  : 'When someone adds a bill or a payment, or a budget runs out'
            }
            checked={isThisDeviceSubscribed}
            disabled={!isOnline || busyDevice}
            onChange={(on) => (on ? handleEnableDevice() : handleDisableDevice())}
          />
          {isThisDeviceSubscribed && (
            <button type="button" className="set-line set-action" onClick={handleSendTest} disabled={!isOnline || testing || busyDevice}>
              {testing ? 'Sending…' : 'Send a test notification'}
            </button>
          )}
        </Card>
      )}

      {notice && (
        <p className="status-success" role="status">
          {notice}
        </p>
      )}
      {(loadError || error) && (
        <p className="status-error" role="alert">
          {error || loadError}
        </p>
      )}

      {/* What to be told is the same on all your devices, so it's there as
          long as one of them gets it. */}
      <Fold open={hasLoaded && subscriptions.length > 0}>
        <Cap>Tell me about</Cap>
        <Card>
          {KINDS.map(([key, label, hint]) => (
            <Toggle
              key={key}
              label={label}
              hint={hint}
              checked={hasLoaded && preferences[key]}
              disabled={prefsDisabled}
              onChange={(on) => updatePrefs({ [key]: on })}
            />
          ))}
        </Card>

        <Cap>On the lock screen</Cap>
        <div className="set-lock" aria-hidden="true">
          <div>
            <span className="set-lock-app">S</span>
            <span className="set-words">
              <span className="is-strong">Household</span>
              <span className="set-sub set-swap" key={preferences.content_privacy}>
                {preferences.content_privacy === 'detailed'
                  ? `Marta added Lidl (${format(42.5)}), your share ${format(14.17)}`
                  : 'New bill added'}
              </span>
            </span>
          </div>
        </div>
        <Card>
          <Segments
            label="How much to show"
            options={[
              ['private', 'Private'],
              ['detailed', 'Detailed'],
            ]}
            value={preferences.content_privacy}
            disabled={prefsDisabled}
            onChange={(content_privacy) => updatePrefs({ content_privacy })}
          />
        </Card>
        <Note>Private leaves out names of bills, amounts and categories, so nothing personal is on your lock screen.</Note>

        <Cap>Quiet hours</Cap>
        <Card>
          <Toggle
            label="Hold them back at night"
            name="Quiet hours: hold them back at night"
            hint="They arrive when it's over"
            checked={hasLoaded && preferences.quiet_hours_enabled}
            disabled={prefsDisabled}
            onChange={(quiet_hours_enabled) => updatePrefs({ quiet_hours_enabled })}
          />
          <Fold open={hasLoaded && preferences.quiet_hours_enabled}>
            <QuietBar from={quietStartDraft} until={quietEndDraft} />
            {[
              ['From', 'Quiet hours start', 'quiet_hours_start', quietStartDraft, setQuietStartDraft],
              ['Until', 'Quiet hours end', 'quiet_hours_end', quietEndDraft, setQuietEndDraft],
            ].map(([label, name, field, draft, setDraft]) => (
              <div className="set-line set-clock" key={field}>
                <Words label={label} />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`${name}, an hour earlier`}
                  disabled={timeInputDisabled}
                  onClick={() => moveQuietTime(field, draft, setDraft, -1)}
                >
                  <MinusIcon />
                </button>
                <input
                  type="time"
                  className="mono"
                  aria-label={name}
                  value={draft}
                  disabled={timeInputDisabled}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={(e) => handleQuietTimeBlur(field, e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`${name}, an hour later`}
                  disabled={timeInputDisabled}
                  onClick={() => moveQuietTime(field, draft, setDraft, 1)}
                >
                  <PlusIcon />
                </button>
              </div>
            ))}
          </Fold>
        </Card>
        <Note>
          In the time zone set in <Link to="/settings?section=profile">Settings &rarr; Profile</Link>.
        </Note>

        <Cap>Your devices</Cap>
        <Card as="ul">
          {subscriptions.map((sub) => {
            const isCurrent = Boolean(currentEndpoint && sub.endpoint === currentEndpoint)
            const added = formatShortDate(sub.created_at)
            return (
              <li key={sub.id} className="set-line">
                <Words label={sub.device_label} hint={[isCurrent && 'This device', added && `since ${added}`].filter(Boolean).join(', ')} />
                <button
                  type="button"
                  className="set-small"
                  onClick={() => handleRemoveDevice(sub)}
                  disabled={!isOnline || removingId === sub.id}
                  aria-label={`Remove ${sub.device_label}`}
                >
                  {removingId === sub.id ? 'Removing…' : 'Remove'}
                </button>
              </li>
            )
          })}
        </Card>
      </Fold>
    </>
  )
}

// The day from midnight to midnight, with the quiet part filled in: two
// pieces when it goes past midnight.
function QuietBar({ from, until }) {
  if (!TIME_HH_MM_RE.test(from) || !TIME_HH_MM_RE.test(until)) return null
  const start = (minutesOf(from) / DAY) * 100
  const end = (minutesOf(until) / DAY) * 100
  const pieces = start < end ? [[start, 100 - end], [0, 100]] : [[start, 0], [0, 100 - end]]
  return (
    <div className="set-day" aria-hidden="true">
      {pieces.map(([left, right], i) => (
        <span key={i} style={{ left: `${left}%`, right: `${right}%` }} />
      ))}
    </div>
  )
}
