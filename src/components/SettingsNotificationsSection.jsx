import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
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
import { BellIcon } from './icons'
import { LoadingState, SkeletonLines } from './Skeleton'

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function formatAddedDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function SettingsNotificationsSection() {
  const { user } = useAuth()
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
    const previous = preferencesRef.current
    const optimistic = normalizePreferences({ ...previous, ...partial })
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
      const merged = { ...preferencesRef.current }
      for (const key of patchKeys) {
        if (merged[key] === optimistic[key]) {
          merged[key] = normalized[key]
        }
      }
      preferencesRef.current = merged
      setPreferences(merged)
      if (patchKeys.includes('quiet_hours_start')) {
        setQuietStartDraft((cur) =>
          cur === optimistic.quiet_hours_start ? normalized.quiet_hours_start : cur
        )
      }
      if (patchKeys.includes('quiet_hours_end')) {
        setQuietEndDraft((cur) =>
          cur === optimistic.quiet_hours_end ? normalized.quiet_hours_end : cur
        )
      }
    } catch (err) {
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
          <BellIcon size={16} className="status-offline-icon" />
          <span>{OFFLINE_READ_ONLY_MESSAGE}</span>
        </div>
      )}

      <h2 className="settings-section-title">This device</h2>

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
        <div className="status-error" role="status">
          Notifications are blocked for this site. Re-enable them in your browser or device settings, then reload Spesa.
        </div>
      ) : loading && !hasLoaded && isOnline ? (
        <LoadingState label="Loading notification settings…">
          <SkeletonLines count={2} />
        </LoadingState>
      ) : !hasLoaded && !isOnline ? (
        <p className="muted">Reconnect to check or change push notifications on this device.</p>
      ) : !hasLoaded && loadError ? (
        <div className="push-actions-row">
          <button type="button" className="btn-secondary" onClick={loadSettings} disabled={!isOnline}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <p className="muted">
            {isThisDeviceSubscribed
              ? 'This device is subscribed to push notifications for your account.'
              : 'Get alerts on this device when groupmates add bills, record payments, or budgets cross a threshold.'}
          </p>
          <div className="push-actions-row">
            {isThisDeviceSubscribed ? (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleDisableDevice}
                  disabled={!isOnline || busyDevice}
                >
                  {busyDevice ? 'Turning off…' : 'Turn off on this device'}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleSendTest}
                  disabled={!isOnline || testing || busyDevice}
                >
                  {testing ? 'Sending…' : 'Send test notification'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={handleEnableDevice}
                disabled={!isOnline || busyDevice}
              >
                {busyDevice ? 'Enabling…' : 'Enable notifications'}
              </button>
            )}
          </div>
        </>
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

      {hasLoaded && subscriptions.length > 0 && (
        <>
          <h2 className="settings-section-title">Subscribed devices</h2>
          <ul className="push-device-list">
            {subscriptions.map((sub) => {
              const isCurrent = Boolean(currentEndpoint && sub.endpoint === currentEndpoint)
              const added = formatAddedDate(sub.created_at)
              return (
                <li key={sub.id} className="member-list-item push-device-item">
                  <div className="push-device-meta">
                    <span className="push-device-label">
                      {sub.device_label}
                      {isCurrent && <span className="push-device-tag">(this device)</span>}
                    </span>
                    {added && <span className="muted push-device-date">Added {added}</span>}
                  </div>
                  <button
                    type="button"
                    className="btn-secondary push-device-remove"
                    onClick={() => handleRemoveDevice(sub)}
                    disabled={!isOnline || removingId === sub.id}
                    aria-label={`Remove ${sub.device_label}`}
                  >
                    {removingId === sub.id ? 'Removing…' : 'Remove'}
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}

      <h2 className="settings-section-title">What to notify you about</h2>
      {loading && !hasLoaded && isOnline ? (
        <LoadingState label="Loading notification preferences…">
          <SkeletonLines count={4} />
        </LoadingState>
      ) : (
        <>
          <div className="settings-row">
            <span>New bills</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label="New bills"
                checked={hasLoaded ? preferences.bills_enabled : false}
                disabled={prefsDisabled}
                onChange={(e) => updatePrefs({ bills_enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>
          <div className="settings-row">
            <span>Recorded payments</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label="Recorded payments"
                checked={hasLoaded ? preferences.payments_enabled : false}
                disabled={prefsDisabled}
                onChange={(e) => updatePrefs({ payments_enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>
          <div className="settings-row">
            <span>Scheduled subscriptions</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label="Scheduled subscriptions"
                checked={hasLoaded ? preferences.subscriptions_enabled : false}
                disabled={prefsDisabled}
                onChange={(e) => updatePrefs({ subscriptions_enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>
          <div className="settings-row">
            <span>Budget alerts</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label="Budget alerts"
                checked={hasLoaded ? preferences.budget_alerts_enabled : false}
                disabled={prefsDisabled}
                onChange={(e) => updatePrefs({ budget_alerts_enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>
          <p className="muted">
            New bills wait a couple of minutes so items and totals settle first. Budget alerts fire once per category at 80% and 100% each month.
          </p>

          <h2 className="settings-section-title">Lock-screen privacy</h2>
          <div className="settings-row">
            <span>Lock-screen privacy</span>
          </div>
          <div className="tab-row push-privacy-tabs" role="group" aria-label="Lock-screen privacy">
            <button
              type="button"
              className={`tab${hasLoaded && preferences.content_privacy === 'private' ? ' active' : ''}`}
              aria-pressed={hasLoaded && preferences.content_privacy === 'private'}
              disabled={prefsDisabled}
              onClick={() => updatePrefs({ content_privacy: 'private' })}
            >
              Private
            </button>
            <button
              type="button"
              className={`tab${hasLoaded && preferences.content_privacy === 'detailed' ? ' active' : ''}`}
              aria-pressed={hasLoaded && preferences.content_privacy === 'detailed'}
              disabled={prefsDisabled}
              onClick={() => updatePrefs({ content_privacy: 'detailed' })}
            >
              Detailed
            </button>
          </div>
          {hasLoaded && (
            <div className="settings-preview-box">
              <p className="settings-preview-eyebrow">Preview</p>
              <p className="push-preview-title">Household</p>
              <p className="push-preview-body">
                {preferences.content_privacy === 'detailed'
                  ? 'Marta added Lidl (€42.50) — your share €14.17'
                  : 'New bill added'}
              </p>
            </div>
          )}
          <p className="muted">
            Private hides amounts, bill titles, and categories from OS notifications so nothing sensitive appears on your lock screen.
          </p>

          <h2 className="settings-section-title">Quiet hours</h2>
          <div className="settings-row">
            <span>Quiet hours</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label="Quiet hours"
                checked={hasLoaded ? preferences.quiet_hours_enabled : false}
                disabled={prefsDisabled}
                onChange={(e) => updatePrefs({ quiet_hours_enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>
          {hasLoaded && preferences.quiet_hours_enabled && (
            <div className="stacked-form-row push-quiet-row">
              <label>
                From
                <input
                  type="time"
                  aria-label="Quiet hours start"
                  value={quietStartDraft}
                  disabled={timeInputDisabled}
                  onChange={(e) => setQuietStartDraft(e.target.value)}
                  onBlur={(e) => handleQuietTimeBlur('quiet_hours_start', e.target.value)}
                />
              </label>
              <label>
                Until
                <input
                  type="time"
                  aria-label="Quiet hours end"
                  value={quietEndDraft}
                  disabled={timeInputDisabled}
                  onChange={(e) => setQuietEndDraft(e.target.value)}
                  onBlur={(e) => handleQuietTimeBlur('quiet_hours_end', e.target.value)}
                />
              </label>
            </div>
          )}
          <p className="muted">
            Notifications during quiet hours wait until the window ends, using the time zone in{' '}
            <Link to="/settings?section=profile">Settings &rarr; Profile</Link>.
          </p>
        </>
      )}
    </>
  )
}
