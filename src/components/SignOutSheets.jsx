import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useOnlineStatus } from '../lib/onlineStatus'
import { useOutboxStatus } from '../lib/offlineOutbox'
import { signOutAndClearCaches } from '../lib/signOut'
import { useEscapeKey } from '../lib/useEscapeKey'
import { slideAway } from '../lib/slideAway'
import ConfirmSheet from './ConfirmSheet'

// What Sign out asks first: whether you're sure, or, with drafts that never
// reached the server, what to do with them.
export default function SignOutSheets({ onCancel }) {
  const { session } = useAuth()
  const { isOnline } = useOnlineStatus()
  const outbox = useOutboxStatus()
  const [signingOut, setSigningOut] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState(null)
  const cancel = () => !signingOut && !syncing && onCancel()

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    setError(null)
    try {
      await signOutAndClearCaches()
      // RequireAuth (App.jsx) leaves for the sign-in page by itself.
    } catch (err) {
      setSigningOut(false)
      setError(err.message || 'Could not sign out — check your connection and try again.')
    }
  }

  async function syncAndSignOut() {
    if (signingOut || syncing) return
    setSyncing(true)
    setError(null)
    try {
      const res = await outbox.syncNow({ force: true, supabaseClient: supabase })
      setSyncing(false)
      if (res.pending > 0 || res.failed > 0) {
        setError("Some drafts couldn't sync yet — review them or delete them to sign out.")
        return
      }
      await signOut()
    } catch (err) {
      setSyncing(false)
      setError(err?.message || "Couldn't sync drafts right now.")
    }
  }

  if (outbox.total > 0)
    return (
      <SignOutWithDraftsSheet
        count={outbox.total}
        canSyncFirst={isOnline && !session?.isOfflineFallback && outbox.failed === 0}
        busy={signingOut || syncing}
        syncingFirst={syncing}
        error={error}
        onSyncAndSignOut={syncAndSignOut}
        onDeleteAndSignOut={signOut}
        onCancel={cancel}
      />
    )
  return (
    <ConfirmSheet
      title="Sign out of Spesa?"
      body={error || "You'll need to sign back in to see your groups again."}
      confirmLabel={signingOut ? 'Signing out…' : 'Sign out'}
      onConfirm={signOut}
      onCancel={cancel}
    />
  )
}

function SignOutWithDraftsSheet({
  count,
  canSyncFirst,
  busy,
  syncingFirst,
  error,
  onSyncAndSignOut,
  onDeleteAndSignOut,
  onCancel,
}) {
  useEscapeKey(onCancel, !busy)
  const panelRef = useRef(null)
  useEffect(() => panelRef.current?.focus(), [])

  return (
    <div className="sheet-backdrop" ref={slideAway} data-own-keys onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signout-drafts-title"
        tabIndex={-1}
        ref={panelRef}
        style={{ outline: 'none' }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <h2 id="signout-drafts-title">Sign out with unsynced drafts?</h2>
        <p>
          You have {count} unsynced offline {count === 1 ? 'draft' : 'drafts'} on this device. Signing out will
          permanently delete {count === 1 ? 'it' : 'them'} so nobody else can see your data.
        </p>
        {error && <p className="status-error">{error}</p>}
        <div className="sheet-actions sheet-actions-wrap">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          {canSyncFirst && (
            <button type="button" className="btn-primary" onClick={onSyncAndSignOut} disabled={busy}>
              {syncingFirst ? 'Syncing…' : 'Sync & sign out'}
            </button>
          )}
          <button type="button" className="btn-danger" onClick={onDeleteAndSignOut} disabled={busy}>
            {busy && !syncingFirst ? 'Signing out…' : 'Sign out and delete drafts'}
          </button>
        </div>
      </div>
    </div>
  )
}
