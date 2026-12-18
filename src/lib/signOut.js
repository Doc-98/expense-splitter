import { supabase } from '../supabaseClient'
import { clearCachedPersonalGroupId } from './personalGroupCache'
import { clearAllLruCaches } from './lruCache'

// Shared by the Settings page's Sign Out confirm — pulled out of
// AppHeader.jsx (which used to hold the whole account dropdown, sign-out
// button included) so it has exactly one home now that Sign Out lives in
// Settings instead.
//
// On a shared device, stale cached data left behind for the next person to
// sign in on this same tab — a personal-group id, or any LRU cache (most
// mirrored to sessionStorage, so surviving even past this tab's own reload)
// — would paint the previous account's data on screen, however briefly, or
// send them straight into that account's own personal group. None of them
// is scoped to an account, so every one is cleared here: clearAllLruCaches()
// covers every cache createLruCache() has made (plus any persisted one not
// loaded yet), so a new cache can't be forgotten from a hand-kept list.
export async function signOutAndClearCaches() {
  clearCachedPersonalGroupId()
  clearAllLruCaches()
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}
