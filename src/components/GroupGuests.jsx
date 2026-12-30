import { useEffect, useState } from 'react'
import { addGuest, setGuestActive, renameGuest, requestClaimLink, deleteGuestPermanently } from '../lib/members'
import { isNavigatorOnline, OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { shareOrCopyText } from '../lib/shareText'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import AvatarGlyph from './AvatarGlyph'
import TypedConfirmSheet from './TypedConfirmSheet'
import { MemberAvatarPanel } from './MemberAvatar'
import { Cap, Card, Failed, Fold, NameField, Note, Unfolds, Words } from './SettingsParts'
import { PlusIcon } from './icons'

// The guests in Group settings > People: those who split bills here without
// an account of their own, and the ones put away.
export default function GroupGuests({ groupId, groupName, members, isAdmin, avatars, openAtFirst, onChanged }) {
  const { isOnline } = useOnlineStatus()
  const [openId, setOpenId] = useState(openAtFirst)
  const [error, setError] = useState(null)
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  const [claimStatus, setClaimStatus] = useState(null)
  // Member id → token, asked for when a guest's line opens.
  const [claimTokens, setClaimTokens] = useState({})
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)

  const guests = members.filter((m) => m.active && m.isGuest)
  const archived = members.filter((m) => !m.active && m.isGuest)

  async function change(action) {
    setError(null)
    try {
      await action()
      onChanged()
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }

  async function add(e) {
    e.preventDefault()
    const name = newName.trim()
    if (!name || adding) return
    setAdding(true)
    if (await change(() => addGuest(groupId, name))) setNewName('')
    setAdding(false)
  }

  function toggle(guest) {
    if (avatars.openId === guest.id) avatars.toggle(guest.id)
    if (openId === guest.id) return setOpenId(null)
    setOpenId(guest.id)
  }

  // Sharing only works straight from a tap: phones refuse it once something
  // was fetched in between. So the link is there before it can be tapped.
  const claimFor = guests.some((g) => g.id === openId) && !claimTokens[openId] && isOnline ? openId : null
  useEffect(() => {
    if (!claimFor) return
    let cancelled = false
    requestClaimLink(claimFor)
      .then((token) => !cancelled && setClaimTokens((t) => ({ ...t, [claimFor]: token })))
      .catch((err) => !cancelled && setError(`Couldn't prepare a claim link: ${loadErrorMessage(err)}`))
    return () => {
      cancelled = true
    }
  }, [claimFor])

  async function shareClaim(guest) {
    setError(null)
    const url = `${window.location.origin}/claim/${claimTokens[guest.id]}`
    const result = await shareOrCopyText(url, `Claim your history in ${groupName}`)
    if (result === 'copied') {
      setClaimStatus(`Claim link for ${guest.name} copied. Send it to them directly.`)
      setTimeout(() => setClaimStatus(null), 3000)
    } else if (result === 'failed') {
      setError(`Couldn't share or copy the claim link: your browser blocked it. The link is: ${url}`)
    }
  }

  // Refused by the database while they're still on a bill, a payment or a
  // subscription: it says so, and the sheet stays.
  async function confirmDelete() {
    if (!isNavigatorOnline()) return setDeleteError(OFFLINE_READ_ONLY_MESSAGE)
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteGuestPermanently(deleteTarget.id)
      setDeleteTarget(null)
      onChanged()
    } catch (err) {
      setDeleteError(err.message)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Cap>Guests, without an account ({guests.length})</Cap>
      <Card as="ul">
        {guests.map((guest) => (
          <li key={guest.id}>
            <Unfolds
              open={openId === guest.id}
              onToggle={() => toggle(guest)}
              label={guest.name}
              line={
                <>
                  <span className="face is-small is-guest" aria-hidden="true">
                    <AvatarGlyph iconId={guest.avatarIcon} name={guest.name} size={18} />
                  </span>
                  <Words label={guest.name} />
                </>
              }
            >
              <NameField
                label="Name"
                saveLabel={`Save ${guest.name}'s name`}
                saved={guest.name}
                disabled={!isOnline}
                onSave={(name) => change(() => renameGuest(guest.id, name))}
              />
              <div className="set-buttons">
                <button
                  type="button"
                  className="set-small"
                  aria-expanded={avatars.openId === guest.id}
                  disabled={!isOnline}
                  onClick={() => avatars.toggle(guest.id)}
                >
                  Change avatar
                </button>
                <button
                  type="button"
                  className="set-small"
                  disabled={!claimTokens[guest.id]}
                  onClick={() => shareClaim(guest)}
                >
                  Send their claim link
                </button>
                <button
                  type="button"
                  className="set-small is-warn"
                  disabled={!isOnline}
                  onClick={() => change(() => setGuestActive(guest.id, false))}
                >
                  Remove
                </button>
              </div>
              <Fold open={avatars.openId === guest.id}>
                <MemberAvatarPanel member={guest} roster={members} onPick={avatars.pick} disabled={!isOnline} />
              </Fold>
            </Unfolds>
          </li>
        ))}
        <li>
          <form className="set-line set-add" onSubmit={add}>
            <span className="face is-small is-guest" aria-hidden="true">
              <PlusIcon size={16} />
            </span>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={!isOnline}
              aria-label="Name of the new guest"
              placeholder="Add a guest by name"
              maxLength={80}
            />
            <button type="submit" className="set-small" disabled={!newName.trim() || adding || !isOnline}>
              Add
            </button>
          </form>
        </li>
      </Card>
      <Failed>{error}</Failed>
      {claimStatus && (
        <p className="status-success" role="status">
          {claimStatus}
        </p>
      )}
      <Note>
        They&rsquo;re on bills and settle up like anyone else. When one signs up, their claim link moves all of it to
        their own account, so send it to them only.
      </Note>

      {archived.length > 0 && (
        <>
          <Cap>Archived guests</Cap>
          <Card as="ul">
            {archived.map((guest) => (
              <li key={guest.id} className="set-line">
                <Words label={<span className="muted">{guest.name}</span>} />
                <button
                  type="button"
                  className="set-small"
                  aria-label={`Restore ${guest.name}`}
                  disabled={!isOnline}
                  onClick={() => change(() => setGuestActive(guest.id, true))}
                >
                  Restore
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="set-small is-warn"
                    aria-label={`Delete ${guest.name} permanently`}
                    disabled={!isOnline}
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteTarget(guest)
                    }}
                  >
                    Delete
                  </button>
                )}
              </li>
            ))}
          </Card>
          <Note>
            Still on their old bills, but not offered for new ones. The admin can delete one for good once
            they&rsquo;re not on any bill, payment or subscription.
          </Note>
        </>
      )}

      {deleteTarget && (
        <TypedConfirmSheet
          title="Delete guest permanently"
          body={
            <>
              <p>
                This permanently deletes <strong>{deleteTarget.name}</strong> from <strong>{groupName}</strong>, and
                can&rsquo;t be undone. It only works if they&rsquo;re not on any bill, payment or subscription.
              </p>
              <Failed>{deleteError}</Failed>
            </>
          }
          confirmWord={deleteTarget.name}
          confirmLabel="Delete permanently"
          pending={deleting}
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  )
}
