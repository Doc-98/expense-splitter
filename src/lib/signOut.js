import { supabase } from '../supabaseClient'
import { clearCachedPersonalGroupId } from './personalGroupCache'
import { clearAllLruCaches } from './lruCache'
import { clearAllOfflineData } from './offlineDb'
import { isNavigatorOnline } from './onlineStatus'

// Shared by the Settings page's Sign Out confirm — pulled out of
// AppHeader.jsx (which used to hold the whole account dropdown, sign-out
// button included) so it has exactly one home now that Sign Out lives in
// Settings instead.
//
// On a shared device, stale cached data left behind for the next person to
// sign in on this same tab — a personal-group id, any LRU cache (mirrored to
// sessionStorage), or IndexedDB offline snapshots — would paint the previous
// account's data on screen or leave financial data readable offline. Every one
// is wiped here before signing out of Supabase. When offline, sign-out uses
// `{ scope: 'local' }` so a user on a borrowed device can always clear their
// session and offline data without needing a network round-trip.
function isNetworkSignOutError(err) {
  if (!err) return false
  if (err.name === 'AuthRetryableFetchError' || err.name === 'TypeError') return true
  if (typeof err.status === 'number' && err.status === 0) return true
  const msg = String(err.message || '').toLowerCase()
  return msg.includes('failed to fetch') || msg.includes('load failed') || msg.includes('networkerror')
}

export async function signOutAndClearCaches() {
  clearCachedPersonalGroupId()
  clearAllLruCaches()
  await clearAllOfflineData()

  if (!isNavigatorOnline()) {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) throw error
    return
  }

  let signOutError = null
  try {
    const res = await supabase.auth.signOut()
    signOutError = res?.error ?? null
  } catch (err) {
    signOutError = err
  }

  if (signOutError) {
    if (isNetworkSignOutError(signOutError)) {
      const { error: localError } = await supabase.auth.signOut({ scope: 'local' })
      if (localError) throw localError
      return
    }
    throw signOutError
  }
}
