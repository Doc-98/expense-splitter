import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { fetchGroupMuted, setGroupMuted } from '../lib/pushNotifications'

// Per-user mute toggle inside Group Settings -> General (shared groups only).
// Stored in group_notification_settings under (user.id, groupId) — strictly
// private to the signed-in member; other members and admins never see it.
export default function GroupNotificationToggle({ groupId }) {
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const [muted, setMuted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!user?.id || !groupId || !isOnline) return undefined
    let active = true
    fetchGroupMuted(supabase, user.id, groupId)
      .then((value) => {
        if (active) setMuted(value)
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load notification setting.')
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
    if (!user?.id || !groupId) return
    const previous = muted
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
      <div className="settings-row">
        <span>Mute notifications for this group</span>
        <label className="switch">
          <input
            type="checkbox"
            aria-label="Mute notifications for this group"
            checked={muted}
            disabled={!isOnline || saving}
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
