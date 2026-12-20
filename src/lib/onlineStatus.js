import { useSyncExternalStore } from 'react'
import { getCachedOfflineLastUpdated, subscribeOfflineLastUpdated } from './offlineDb'

export const OFFLINE_READ_ONLY_MESSAGE = "You're offline — reconnect to make changes."

export function isNavigatorOnline() {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

export function isNetworkAuthError(error) {
  if (!error) return false
  const name = String(error.name || '')
  const msg = String(error.message || '').toLowerCase()
  return (
    name === 'AuthRetryableFetchError' ||
    error.status === 0 ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('load failed')
  )
}

function subscribeOnline(callback) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

// Reactive connectivity + latest offline snapshot timestamp. Uses
// useSyncExternalStore so every consumer (OfflineBanner, data loaders, write
// guards) updates synchronously on online/offline transitions without tearing.
export function useOnlineStatus() {
  const isOnline = useSyncExternalStore(subscribeOnline, isNavigatorOnline, () => true)
  const lastUpdated = useSyncExternalStore(
    subscribeOfflineLastUpdated,
    getCachedOfflineLastUpdated,
    () => null
  )
  return { isOnline, lastUpdated }
}
