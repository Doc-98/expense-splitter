import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useOnlineStatus } from '../lib/onlineStatus'
import { formatLastUpdated } from '../lib/offlineHydration'
import { syncOutboxForUser, useOutboxStatus } from '../lib/offlineOutbox'
import { OfflineIcon } from './icons'
import SyncQueueSheet from './SyncQueueSheet'

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

// Shown under AppHeader on signed-in routes whenever the browser is offline,
// syncing queued drafts, or holding failed drafts that need attention. Also
// owns the foreground sync triggers (online, visibilitychange, backoff timer)
// so drafts replay automatically without needing a custom Service Worker.
export default function OfflineBanner() {
  const auth = useAuth()
  const session = auth?.session ?? null
  const user = auth?.user ?? null
  const { isOnline, lastUpdated } = useOnlineStatus()
  const { allEntries, pending, syncing, failed } = useOutboxStatus()
  const [queueOpen, setQueueOpen] = useState(false)

  const canLiveSync = Boolean(isOnline && user?.id && !session?.isOfflineFallback)

  // Foreground sync engine: replays pending drafts when online with a live JWT,
  // when connectivity returns, when the app returns to the foreground, and
  // whenever the next transient retry backoff expires.
  useEffect(() => {
    if (!canLiveSync || pending === 0) return

    let cancelled = false
    const uid = user.id

    function triggerSync(force = false) {
      if (cancelled) return
      syncOutboxForUser(uid, null, { force })
    }

    const now = Date.now()
    const dueNow = allEntries.some(
      (e) => e.status === 'pending' && (typeof e.nextRetryAt !== 'number' || e.nextRetryAt <= now)
    )
    if (dueNow) triggerSync(false)

    let retryTimer = null
    const nextRetryAt = allEntries
      .filter((e) => e.status === 'pending' && typeof e.nextRetryAt === 'number' && e.nextRetryAt > now)
      .reduce((min, e) => (min === null || e.nextRetryAt < min ? e.nextRetryAt : min), null)
    if (nextRetryAt !== null) {
      retryTimer = setTimeout(() => triggerSync(false), Math.max(250, nextRetryAt - now))
    }

    function onOnline() {
      triggerSync(true)
    }
    function onVisibility() {
      if (document.visibilityState === 'visible') triggerSync(false)
    }

    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [canLiveSync, user?.id, pending, allEntries])

  const showOffline = !isOnline
  const showSyncing = isOnline && failed === 0 && (syncing > 0 || pending > 0)
  const showFailed = failed > 0

  if (!showOffline && !showSyncing && !showFailed) {
    return queueOpen ? <SyncQueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} /> : null
  }

  const formatted = lastUpdated ? formatLastUpdated(lastUpdated) : ''
  const offlineMessage =
    pending > 0
      ? `You're offline — ${pluralize(pending, 'change')} saved on this device. They'll sync when you reconnect.`
      : formatted
        ? `You're offline — showing saved data (last updated ${formatted}). New bills and payments save as drafts on this device.`
        : "You're offline — no saved data on this device yet. Reconnect to load your groups."

  return (
    <>
      <div className="offline-banner-wrap">
        {showOffline && (
          <div className="status-offline offline-banner-row" role="status" aria-live="polite">
            <OfflineIcon size={16} className="status-offline-icon" />
            <span className="offline-banner-text">{offlineMessage}</span>
            {pending > 0 && (
              <button
                type="button"
                className="btn-link offline-banner-action"
                onClick={() => setQueueOpen(true)}
              >
                View drafts
              </button>
            )}
          </div>
        )}

        {showSyncing && (
          <div className="status-offline offline-banner-row" role="status" aria-live="polite">
            <span className="inline-spinner offline-banner-spinner" aria-hidden="true" />
            <span className="offline-banner-text">
              Syncing {pluralize(pending + syncing, 'change')}…
            </span>
            <button
              type="button"
              className="btn-link offline-banner-action"
              onClick={() => setQueueOpen(true)}
            >
              View drafts
            </button>
          </div>
        )}

        {showFailed && (
          <div className="status-error offline-banner-row" role="status" aria-live="polite">
            <span className="offline-banner-text">
              {pluralize(failed, 'draft')} couldn&rsquo;t sync.
            </span>
            <button
              type="button"
              className="btn-link offline-banner-action offline-banner-action-error"
              onClick={() => setQueueOpen(true)}
            >
              Review
            </button>
          </div>
        )}
      </div>

      <SyncQueueSheet open={queueOpen} onClose={() => setQueueOpen(false)} />
    </>
  )
}
