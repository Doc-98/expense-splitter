import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { AuthContext } from './AuthContext'
import { clearAllLruCaches } from '../lib/lruCache'
import { clearCachedPersonalGroupId } from '../lib/personalGroupCache'
import { clearAllOfflineData, countOutboxEntries, readOfflineSession, saveOfflineSession } from '../lib/offlineDb'
import { hydrateOfflineCachesForUser, persistOfflineDisplayName } from '../lib/offlineHydration'
import { clearOutboxMemoryState, markOfflineDraftsWipedNotice } from '../lib/offlineOutbox'
import { clearIntentionalSignOut, isIntentionalSignOut } from '../lib/signOut'
import { isNavigatorOnline, isNetworkAuthError } from '../lib/onlineStatus'
import { unsubscribeCurrentDevice } from '../lib/pushNotifications'
import { syncUserTimeZone } from '../lib/timeZone'

export function AuthProvider({ children }) {
  // undefined = still checking, null = signed out, object = signed in
  const [session, setSession] = useState(undefined)
  // Lives here (rather than AppHeader fetching it locally, which is how
  // this used to work) so it's one shared value both AppHeader's own chip
  // button and the Settings page's "change username" form read from and
  // write to — changing it in Settings shows up in the header instantly,
  // with no refetch or page reload needed to see your own new name.
  const [displayName, setDisplayNameState] = useState('')
  const user = session?.user ?? null
  const activeUserIdRef = useRef(null)
  const wipeInFlightRef = useRef(null)

  // Consolidates unexpected/revoked sign-out cleanup so both GoTrue's
  // SIGNED_OUT event (which fires *before* getSession() resolves on a revoked
  // refresh token) and revalidateOnOnline() share one idempotent wipe path.
  const wipeAndSignOut = useCallback(async ({ uid, deliberate, isCancelled }) => {
    if (wipeInFlightRef.current) return wipeInFlightRef.current
    const run = (async () => {
      try {
        if (!deliberate && uid) {
          const counts = await countOutboxEntries(uid)
          if (counts.total > 0) markOfflineDraftsWipedNotice()
        }
        activeUserIdRef.current = null
        clearCachedPersonalGroupId()
        clearAllLruCaches()
        clearOutboxMemoryState()
        await clearAllOfflineData()
        // Best-effort local push unsubscribe so a device whose session was
        // revoked remotely stops receiving pushes without blocking sign-out.
        Promise.resolve()
          .then(() => unsubscribeCurrentDevice({ supabase: null, isOnline: false }))
          .catch(() => {})
        if (!isCancelled?.()) {
          setDisplayNameState('')
          setSession(null)
        }
      } finally {
        wipeInFlightRef.current = null
      }
    })()
    wipeInFlightRef.current = run
    return run
  }, [])

  const setDisplayName = useCallback(
    (next) => {
      setDisplayNameState(next)
      const uid = activeUserIdRef.current
      if (uid && typeof next === 'string' && next.trim()) {
        persistOfflineDisplayName(uid, next)
      }
    },
    []
  )

  useEffect(() => {
    let cancelled = false

    async function applySession(nextSession, { persistSession = true } = {}) {
      if (cancelled) return
      const nextUserId = nextSession?.user?.id ?? null

      // Switching between two accounts in the same browser tab without an
      // explicit sign-out clears in-memory/sessionStorage caches first so user
      // A's data never flashes for user B.
      if (activeUserIdRef.current && activeUserIdRef.current !== nextUserId) {
        clearCachedPersonalGroupId()
        clearAllLruCaches()
        clearOutboxMemoryState()
        setDisplayNameState('')
      }
      activeUserIdRef.current = nextUserId

      if (nextSession?.user) {
        clearIntentionalSignOut()
        if (persistSession) saveOfflineSession(nextSession.user)
        const hydrated = await hydrateOfflineCachesForUser(nextSession.user.id)
        if (cancelled) return
        if (hydrated.displayName) {
          setDisplayNameState((prev) => prev || hydrated.displayName)
        }
      }
      setSession(nextSession ?? null)
    }

    // A network failure here (e.g. the refresh a near-expired token needs
    // when reopening the PWA offline >1 hour after last use) comes back as
    // `{ data: { session: null }, error }`. If the user never signed out and
    // we're offline (or hit a network error), restore the read-only offline
    // identity from IndexedDB so their saved data stays viewable until online.
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (cancelled) return
      if (error) console.error('Failed to restore session:', error.message)
      if (data.session) {
        await applySession(data.session, { persistSession: true })
        return
      }
      if (!isNavigatorOnline() || isNetworkAuthError(error)) {
        const savedUser = await readOfflineSession()
        if (cancelled) return
        if (savedUser) {
          await applySession({ user: savedUser, isOfflineFallback: true }, { persistSession: false })
          return
        }
      }
      await applySession(null, { persistSession: false })
    })

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'SIGNED_OUT') {
        const deliberate = isIntentionalSignOut()
        clearIntentionalSignOut()
        const prevUid = activeUserIdRef.current
        if (deliberate || !prevUid) {
          activeUserIdRef.current = null
          clearCachedPersonalGroupId()
          clearAllLruCaches()
          clearOutboxMemoryState()
          clearAllOfflineData()
          Promise.resolve()
            .then(() => unsubscribeCurrentDevice({ supabase: null, isOnline: false }))
            .catch(() => {})
          setDisplayNameState('')
          setSession(null)
        } else {
          wipeAndSignOut({ uid: prevUid, deliberate: false, isCancelled: () => cancelled })
        }
        return
      }
      if (newSession) {
        applySession(newSession, { persistSession: true })
      } else if (isNavigatorOnline()) {
        applySession(null, { persistSession: false })
      }
    })

    return () => {
      cancelled = true
      listener.subscription.unsubscribe()
    }
  }, [wipeAndSignOut])

  // If the app booted from an offline fallback session (expired JWT while
  // offline), re-validate with Supabase the moment connectivity returns so
  // live queries get a fresh JWT — or sign out cleanly if the session was
  // revoked in the meantime.
  useEffect(() => {
    if (!session?.isOfflineFallback) return
    let cancelled = false
    async function revalidateOnOnline() {
      const { data, error } = await supabase.auth.getSession()
      if (cancelled) return
      if (data.session) {
        clearIntentionalSignOut()
        saveOfflineSession(data.session.user)
        setSession(data.session)
      } else if (!isNetworkAuthError(error)) {
        await wipeAndSignOut({
          uid: session?.user?.id,
          deliberate: isIntentionalSignOut(),
          isCancelled: () => cancelled,
        })
      }
    }
    window.addEventListener('online', revalidateOnOnline)
    // The connection may have returned while the offline session was still
    // being restored, before this listener existed: that `online` event is
    // gone, so check once now instead of waiting for the next one.
    if (isNavigatorOnline()) revalidateOnOnline()
    return () => {
      cancelled = true
      window.removeEventListener('online', revalidateOnOnline)
    }
  }, [session?.isOfflineFallback, session?.user?.id, wipeAndSignOut])

  useEffect(() => {
    let cancelled = false
    async function loadProfile() {
      if (!user || session?.isOfflineFallback || !isNavigatorOnline()) return
      const { data, error } = await supabase.from('profiles').select('display_name').eq('id', user.id).single()
      if (cancelled) return
      if (error) {
        // Leaves whatever displayName is already showing alone rather than
        // regressing it to the email-prefix fallback — a transient network
        // failure here shouldn't make someone's real name disappear.
        console.error('Failed to load display name:', error.message)
        return
      }
      const nextName = data?.display_name || user.email?.split('@')[0] || 'Account'
      setDisplayNameState(nextName)
      persistOfflineDisplayName(user.id, nextName)
      try {
        const tzResult = await supabase.rpc('get_my_time_zone')
        if (!cancelled && !tzResult?.error && !tzResult?.data) {
          syncUserTimeZone(supabase, user.id, null)
        }
      } catch {
        // Best-effort time-zone sync; never blocks profile load.
      }
    }
    loadProfile()
    return () => {
      cancelled = true
    }
  }, [user, session?.isOfflineFallback])

  // Memoized so every useAuth() consumer doesn't re-render whenever this
  // provider does — only when one of these values actually changes.
  const value = useMemo(() => ({ session, user, displayName, setDisplayName }), [session, user, displayName, setDisplayName])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
