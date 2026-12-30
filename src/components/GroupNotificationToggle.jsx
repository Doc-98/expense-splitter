import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { fetchGroupMuted, setGroupMuted } from '../lib/pushNotifications'
import { Cap, Card, Failed, Note, Toggle } from './SettingsParts'

// The switch that mutes a group for you alone (shared groups only): with its
// heading in Group settings > Name and currency, `bare` as a line of a card on
// the overview.
// Stored in group_notification_settings under (user.id, groupId) — strictly
// private to the signed-in member; other members and admins never see it.
export default function GroupNotificationToggle({ groupId, bare = false }) {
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

  const line = (
    <Toggle
      label="Mute this group"
      hint={!isOnline ? 'Needs a connection' : loaded && muted ? 'Muted, for you only' : 'Nobody else sees it'}
      name="Mute notifications for this group"
      checked={loaded && Boolean(muted)}
      disabled={!isOnline || !loaded || saving}
      onChange={toggleMute}
    />
  )
  if (bare)
    return (
      <>
        {line}
        <Failed>{error}</Failed>
      </>
    )
  return (
    <>
      <Cap>For you only</Cap>
      <Card aria-busy={loading && !loaded && isOnline ? 'true' : undefined}>{line}</Card>
      <Failed>{error}</Failed>
      <Note>
        What Spesa tells you about, in every group, is in{' '}
        <Link to="/settings?section=notifications">Settings &rarr; Notifications</Link>.
      </Note>
    </>
  )
}
