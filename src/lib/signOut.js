import { clearHandoff, clearUnfinished } from './newBillHandoff'
import { clearQueue } from './receiptQueue'
import { supabase } from '../supabaseClient'
import { clearCachedPersonalGroupId } from './personalGroupCache'
import { clearGroupCurrencyCache } from './groupCurrencyCache'
import { clearAllLruCaches } from './lruCache'
import { clearAddedBill } from './addedBill'
import { clearRollingAmounts } from './rollingAmounts'
import { clearStorySeen } from './storySeen'
import { clearAllOfflineData } from './offlineDb'
import { clearOutboxMemoryState } from './offlineOutbox'
import { isNavigatorOnline, isNetworkAuthError } from './onlineStatus'
import { unsubscribeCurrentDevice } from './pushNotifications'

// Shared by the Settings page's Sign Out confirm — pulled out of
// AppHeader.jsx (which used to hold the whole account dropdown, sign-out
// button included) so it has exactly one home now that Sign Out lives in
// Settings instead.
//
// On a shared device, stale cached data left behind for the next person to
// sign in on this same tab — a personal-group id, any LRU cache (mirrored to
// sessionStorage), or IndexedDB offline snapshots — would paint the previous
// account's data on screen or leave financial data readable offline. Every one
// is wiped here before signing out of Supabase. When offline — or when an
// online sign-out hits a network error — sign-out falls back to
// `{ scope: 'local' }` so a user on a borrowed device can always clear their
// session and offline data without needing a network round-trip.
let intentionalSignOut = false

export function isIntentionalSignOut() {
  return intentionalSignOut
}

export function clearIntentionalSignOut() {
  intentionalSignOut = false
}

const PUSH_UNSUBSCRIBE_TIMEOUT_MS = 3000

async function unsubscribePushBestEffort(online, timeoutMs) {
  let timerId = null
  try {
    await Promise.race([
      Promise.resolve().then(() => unsubscribeCurrentDevice({ supabase, isOnline: online })),
      new Promise((resolve) => {
        timerId = setTimeout(resolve, timeoutMs)
      }),
    ])
  } catch {
    // Never block sign-out.
  } finally {
    if (timerId !== null) clearTimeout(timerId)
  }
}

export async function signOutAndClearCaches({ pushTimeoutMs = PUSH_UNSUBSCRIBE_TIMEOUT_MS } = {}) {
  intentionalSignOut = true
  const online = isNavigatorOnline()
  // Unsubscribe this device's push endpoint while the session is still valid
  // (online: removes DB row + browser subscription; offline: revokes browser
  // subscription locally so the push service returns 410 Gone). Time-boxed and
  // best-effort — must never block signing out on a shared device.
  await unsubscribePushBestEffort(online, pushTimeoutMs)

  clearCachedPersonalGroupId()
  clearGroupCurrencyCache()
  clearAllLruCaches()
  clearRollingAmounts()
  clearAddedBill()
  clearStorySeen()
  clearOutboxMemoryState()
  clearHandoff()
  clearUnfinished()
  clearQueue()
  await clearAllOfflineData()

  try {
    if (!online) {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      return
    }

    let primaryError = null
    try {
      const { error } = await supabase.auth.signOut()
      primaryError = error
    } catch (err) {
      primaryError = err
    }

    if (!primaryError) return

    if (isNetworkAuthError(primaryError)) {
      const { error: localError } = await supabase.auth.signOut({ scope: 'local' })
      if (localError) throw localError
      return
    }

    throw primaryError
  } catch (err) {
    intentionalSignOut = false
    throw err
  }
}
