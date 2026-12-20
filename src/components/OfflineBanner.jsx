import { useOnlineStatus } from '../lib/onlineStatus'
import { formatLastUpdated } from '../lib/offlineHydration'
import { OfflineIcon } from './icons'

// Shown under AppHeader on signed-in routes whenever the browser is offline.
// Uses StatusMessage styling (.status-offline) with an explicit icon and 1px
// border so offline read-only state is clear without relying on colour alone.
export default function OfflineBanner() {
  const { isOnline, lastUpdated } = useOnlineStatus()
  if (isOnline) return null

  const formatted = lastUpdated ? formatLastUpdated(lastUpdated) : ''
  const message = formatted
    ? `You're offline — showing saved data (last updated ${formatted}). Editing is turned off until you reconnect.`
    : "You're offline — no saved data on this device yet. Reconnect to load your groups."

  return (
    <div className="offline-banner-wrap">
      <div className="status-offline" role="status" aria-live="polite">
        <OfflineIcon size={16} className="status-offline-icon" />
        <span>{message}</span>
      </div>
    </div>
  )
}
