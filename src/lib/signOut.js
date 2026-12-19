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
export async function signOutAndClearCaches() {
  clearCachedPersonalGroupId()
  clearAllLruCaches()
  await clearAllOfflineData()
  const { error } = isNavigatorOnline()
    ? await supabase.auth.signOut()
    : await supabase.auth.signOut({ scope: 'local' })
  if (error) throw error
}
