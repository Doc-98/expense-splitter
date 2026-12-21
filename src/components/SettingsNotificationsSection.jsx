import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  fetchNotificationSettings,
  getCurrentDeviceEndpoint,
  getPushEnvironment,
  removePushSubscription,
  saveNotificationPreferences,
  sendTestPush,
  subscribeCurrentDevice,
  unsubscribeCurrentDevice,
} from '../lib/pushNotifications'
import { BellIcon } from './icons'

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
  const [busyDevice, setBusyDevice] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [testing, setTesting] = useState(false)
  const [removingId, setRemovingId] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  const loadSettings = useCallback(async () => {
    setEnv(getPushEnvironment())
    const endpoint = await getCurrentDeviceEndpoint()
    setCurrentEndpoint(endpoint)

    if (!user?.id || !isOnline) {
      setLoading(false)
      return
    }

    try {
      const data = await fetchNotificationSettings(supabase, user.id)
      setPreferences(data.preferences)
      setSubscriptions(data.subscriptions)
    } catch (err) {
      setError(err.message || 'Could not load notification settings.')
    } finally {
      setLoading(false)
    }
  }, [user?.id, isOnline])

  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  const isThisDeviceSubscribed = Boolean(
    currentEndpoint && subscriptions.some((s) => s.endpoint === currentEndpoint)
  )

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
      await unsubscribeCurrentDevice({ supabase, isOnline })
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
      setNotice(
        res.queued
          ? 'Test notification queued — it should arrive shortly.'
          : 'Test notification sent.'
      )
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
    if (!user?.id) return
    const previous = preferences
    const optimistic = { ...preferences, ...partial }
    setPreferences(optimistic)
    setSavingPrefs(true)
    setError(null)
    try {
      const saved = await saveNotificationPreferences(supabase, user.id, optimistic)
      setPreferences(saved)
    } catch (err) {
      setPreferences(previous)
      setError(err.message || 'Could not save notification preferences.')
    } finally {
      setSavingPrefs(false)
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
      {error && (
        <p className="status-error" role="alert">
          {error}
        </p>
      )}

      {!loading && subscriptions.length > 0 && (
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
                      {isCurrent && <span className="push-device-tag">This device</span>}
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
      <div className="settings-row">
        <span>New bills</span>
        <label className="switch">
          <input
            type="checkbox"
            aria-label="New bills"
            checked={preferences.bills_enabled}
            disabled={!isOnline || savingPrefs}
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
            checked={preferences.payments_enabled}
            disabled={!isOnline || savingPrefs}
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
            checked={preferences.subscriptions_enabled}
            disabled={!isOnline || savingPrefs}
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
            checked={preferences.budget_alerts_enabled}
            disabled={!isOnline || savingPrefs}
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
        <div className="tab-row" role="group" aria-label="Lock-screen privacy">
          <button
            type="button"
            className={`tab-btn${preferences.content_privacy === 'private' ? ' active' : ''}`}
            aria-pressed={preferences.content_privacy === 'private'}
            disabled={!isOnline || savingPrefs}
            onClick={() => updatePrefs({ content_privacy: 'private' })}
          >
            Private
          </button>
          <button
            type="button"
            className={`tab-btn${preferences.content_privacy === 'detailed' ? ' active' : ''}`}
            aria-pressed={preferences.content_privacy === 'detailed'}
            disabled={!isOnline || savingPrefs}
            onClick={() => updatePrefs({ content_privacy: 'detailed' })}
          >
            Detailed
          </button>
        </div>
      </div>
      <div className="settings-preview-box">
        <p className="settings-preview-eyebrow">Preview</p>
        <p className="push-preview-title">Household</p>
        <p className="push-preview-body">
          {preferences.content_privacy === 'detailed'
            ? 'Marta added Lidl (€42.50 — your share €14.17)'
            : 'New bill added'}
        </p>
      </div>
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
            checked={preferences.quiet_hours_enabled}
            disabled={!isOnline || savingPrefs}
            onChange={(e) => updatePrefs({ quiet_hours_enabled: e.target.checked })}
          />
          <span className="switch-slider" />
        </label>
      </div>
      {preferences.quiet_hours_enabled && (
        <div className="stacked-form-row push-quiet-row">
          <label>
            From
            <input
              type="time"
              aria-label="Quiet hours start"
              value={preferences.quiet_hours_start}
              disabled={!isOnline || savingPrefs}
              onChange={(e) => updatePrefs({ quiet_hours_start: e.target.value })}
            />
          </label>
          <label>
            Until
            <input
              type="time"
              aria-label="Quiet hours end"
              value={preferences.quiet_hours_end}
              disabled={!isOnline || savingPrefs}
              onChange={(e) => updatePrefs({ quiet_hours_end: e.target.value })}
            />
          </label>
        </div>
      )}
      <p className="muted">
        Notifications during quiet hours wait until the window ends, using the time zone in{' '}
        <Link to="/settings?section=profile">Settings &rarr; Profile</Link>.
      </p>
    </>
  )
}
