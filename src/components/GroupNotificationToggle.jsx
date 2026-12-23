import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { fetchGroupMuted, setGroupMuted } from '../lib/pushNotifications'
import { OfflineIcon } from './icons'

// Per-user mute toggle inside Group Settings -> General (shared groups only).
// Stored in group_notification_settings under (user.id, groupId) — strictly
// private to the signed-in member; other members and admins never see it.
export default function GroupNotificationToggle({ groupId }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const [muted, setMuted] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const loadedKeyRef = useRef(null)
  const userTouchedRef = useRef(false)

  useEffect(() => {
    const key = `${user?.id || ''}:${groupId || ''}`
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key
      userTouchedRef.current = false
      setLoaded(false)
      setMuted(null)
      setError(null)
    }

    if (!user?.id || !groupId || !isOnline) {
      setLoading(false)
      return undefined
    }

    let active = true
    setLoading(true)
    setError(null)
    fetchGroupMuted(supabase, user.id, groupId)
      .then((value) => {
        if (!active) return
        setLoading(false)
        setLoaded(true)
        if (!userTouchedRef.current) {
          setMuted(value)
        }
      })
      .catch((err) => {
        if (!active) return
        setLoading(false)
        setError(err.message || 'Could not load notification setting.')
      })
    return () => {
      active = false
    }
  }, [user?.id, groupId, isOnline])

  async function toggleMute(nextMuted) {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!user?.id || !groupId || !loaded) return
    userTouchedRef.current = true
    const previous = Boolean(muted)
    setMuted(nextMuted)
    setSaving(true)
    setError(null)
    try {
      const confirmed = await setGroupMuted(supabase, user.id, groupId, nextMuted)
      setMuted(confirmed)
    } catch (err) {
      setMuted(previous)
      setError(err.message || 'Could not update group mute setting.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <h2 className="settings-section-title">Notifications</h2>
      {!isOnline && (
        <div className="status-offline" role="status">
          <OfflineIcon size={16} className="status-offline-icon" />
          <span>{OFFLINE_READ_ONLY_MESSAGE}</span>
        </div>
      )}
      <div className="settings-row" aria-busy={loading && !loaded && isOnline ? 'true' : undefined}>
        <span>Mute notifications for this group</span>
        <label className="switch">
          <input
            type="checkbox"
            aria-label="Mute notifications for this group"
            checked={loaded ? Boolean(muted) : false}
            disabled={!isOnline || !loaded || saving}
            onChange={(e) => toggleMute(e.target.checked)}
          />
          <span className="switch-slider" />
        </label>
      </div>
      <p className="muted">
        Only affects your account — other members won&rsquo;t see this. Manage all alerts in{' '}
        <Link to="/settings?section=notifications">Settings &rarr; Notifications</Link>.
      </p>
      {error && (
        <p className="status-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
