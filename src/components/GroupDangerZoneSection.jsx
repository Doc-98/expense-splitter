import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchGroupRole } from '../lib/groupRole'
import { isNotFoundError } from '../lib/notFound'
import { fetchCategories } from '../lib/categories'
import { snapshotAndRemoveMember } from '../lib/leaveGroup'
import { groupViewCache } from '../lib/groupViewCache'
import { OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import ConfirmSheet from './ConfirmSheet'
import TypedConfirmSheet from './TypedConfirmSheet'
import { LoadingState, SkeletonLines } from './Skeleton'
import { Card, Failed, Hold, Note, Unfolds } from './SettingsParts'

// Group settings > Leave or delete. Each unfolds into what it does and a button
// to hold down; without a finger or a mouse, a sheet asks instead.
export default function GroupDangerZoneSection() {
  const { groupId } = useParams()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const navigate = useNavigate()

  const [role, setRole] = useState(() => {
    const cached = groupViewCache.get(groupId)
    if (!cached?.group) return null
    const me = (cached.allMembers || []).find((m) => m.userId === user.id)
    return {
      name: cached.group.name,
      isPersonal: Boolean(cached.group.is_personal),
      isAdmin: Boolean(me?.id && me.id === cached.group.admin_id),
      myParticipantId: me?.id || null,
    }
  }) // { name, isPersonal, isAdmin, myParticipantId } | null while loading
  const [error, setError] = useState(null)

  const [openEnd, setOpenEnd] = useState(null)
  const [done, setDone] = useState(null)
  const [confirmingLeave, setConfirmingLeave] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false)
  const [deletePaymentsToo, setDeletePaymentsToo] = useState(false)
  const [deletingAllBills, setDeletingAllBills] = useState(false)
  const [confirmingDeleteGroup, setConfirmingDeleteGroup] = useState(false)
  const [deletingGroup, setDeletingGroup] = useState(false)

  const askedFor = useRef(null)
  const loadRole = useCallback(async () => {
    askedFor.current = groupId
    try {
      const fresh = await fetchGroupRole(supabase, groupId, user.id)
      if (askedFor.current === groupId) setRole(fresh)
    } catch (err) {
      if (askedFor.current !== groupId) return
      // Already gone — bounce back rather than show Danger Zone actions
      // (Leave, Delete all bills, Delete group) for a group that no longer
      // exists to act on.
      if (isNotFoundError(err)) {
        navigate('/', { state: { notice: 'This group is no longer available.' } })
        return
      }
      setError(err.message)
    }
  }, [groupId, user.id, navigate])

  useEffect(() => {
    if (!isOnline) return
    loadRole()
  }, [isOnline, loadRole])

  async function leaveGroup() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    if (!role || leaving) return
    setLeaving(true)
    setError(null)
    try {
      const categories = await fetchCategories(groupId)
      await snapshotAndRemoveMember({
        groupId,
        groupName: role.name,
        member: { id: role.myParticipantId, userId: user.id },
        categories,
      })
      navigate('/')
      // No navigate() failure path to handle — RequireAuth/the groups list
      // load fresh regardless once we're there, same as every other
      // "leave" entry point in the app.
    } catch (err) {
      setError(err.message)
      setLeaving(false)
    }
  }

  // Goes through the delete_all_group_bills RPC rather than a plain client
  // delete — it's the one place that enforces "only the admin can wipe a
  // group's entire bill history," and (when asked) also clears the
  // settle-up ledger in the same step. Items, item_shares, and bill_payers
  // still cascade with each bill via their own FK constraints, same as a
  // single bill delete; payments are only ever touched here if
  // deletePaymentsToo is checked — otherwise this leaves them alone, same
  // as every other delete path in the app.
  async function deleteAllBills() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setDeletingAllBills(true)
    setError(null)
    const { error: deleteError } = await supabase.rpc('delete_all_group_bills', {
      target_group_id: groupId,
      delete_payments: deletePaymentsToo,
    })
    setDeletingAllBills(false)
    if (deleteError) {
      setError(deleteError.message)
    } else {
      setConfirmingDeleteAll(false)
      setDeletePaymentsToo(false)
      setOpenEnd(null)
      setDone('Every bill in this group is deleted.')
    }
  }

  // The actual nuclear option — see delete_group()'s own comment
  // (schema.sql) for exactly what goes with it. Never offered at all for a
  // personal space (see the JSX below); the RPC enforces the same rule
  // server-side too, so this button's absence here is a UX convenience,
  // not the real boundary.
  async function deleteGroup() {
    if (!isOnline) {
      setError(OFFLINE_READ_ONLY_MESSAGE)
      return
    }
    setDeletingGroup(true)
    setError(null)
    const { error: deleteError } = await supabase.rpc('delete_group', { target_group_id: groupId })
    setDeletingGroup(false)
    if (deleteError) {
      setError(deleteError.message)
    } else {
      navigate('/')
    }
  }

  if (!role) {
    return (
      <>
        <LoadingState label="Loading group settings…">
          <SkeletonLines count={3} />
        </LoadingState>
      </>
    )
  }

  const end = (id, label, children) => (
    <div>
      <Unfolds
        open={openEnd === id}
        onToggle={() => {
          setOpenEnd(openEnd === id ? null : id)
          // Never still ticked from last time.
          setDeletePaymentsToo(false)
          setError(null)
          setDone(null)
        }}
        label={label}
        line={<span className="set-words is-warn">{label}</span>}
      >
        {children}
      </Unfolds>
    </div>
  )

  return (
    <>
      {role.isAdmin || !role.isPersonal ? (
        <Card>
          {!role.isPersonal &&
            end(
              'leave',
              'Leave this group',
              <>
                <p>
                  You lose its bills and your balance, unless someone invites you back. Your stats for it are kept,
                  frozen as of right now.
                </p>
                <Hold busy={leaving && 'Leaving…'} disabled={!isOnline} onHeld={leaveGroup} onAsk={() => setConfirmingLeave(true)}>
                  Hold to leave
                </Hold>
              </>
            )}
          {role.isAdmin &&
            end(
              'bills',
              'Delete all bills',
              <>
                <p>
                  Every bill in {role.name} goes, with its items, for everyone. People and categories stay. This
                  can&rsquo;t be undone.
                </p>
                <PaymentsToo checked={deletePaymentsToo} onChange={setDeletePaymentsToo} />
                <Hold
                  busy={deletingAllBills && 'Deleting…'}
                  disabled={!isOnline}
                  onHeld={deleteAllBills}
                  onAsk={() => setConfirmingDeleteAll(true)}
                >
                  Hold to delete all bills
                </Hold>
              </>
            )}
          {role.isAdmin &&
            !role.isPersonal &&
            end(
              'group',
              'Delete this group',
              <>
                <p>
                  {role.name} itself goes, for everyone: people, categories, subscriptions, bills and payments. This
                  can&rsquo;t be undone.
                </p>
                <Hold
                  busy={deletingGroup && 'Deleting…'}
                  disabled={!isOnline}
                  onHeld={deleteGroup}
                  onAsk={() => setConfirmingDeleteGroup(true)}
                >
                  Hold to delete the group
                </Hold>
              </>
            )}
        </Card>
      ) : null}
      <Failed>{error}</Failed>
      {done && (
        <p className="status-success" role="status">
          {done}
        </p>
      )}
      {!role.isAdmin && <Note>Only the group admin can delete all bills, or the group itself.</Note>}

      {confirmingLeave && (
        <ConfirmSheet
          title={`Leave ${role.name}?`}
          body="You'll lose access to its bills and balance unless someone invites you back in. Your stats for this group are kept, just frozen as of right now."
          confirmLabel={leaving ? 'Leaving…' : 'Leave group'}
          onConfirm={leaveGroup}
          onCancel={() => !leaving && setConfirmingLeave(false)}
        />
      )}

      {confirmingDeleteAll && (
        <TypedConfirmSheet
          title="Delete all bills"
          body={
            <>
              <p>
                This permanently deletes every bill in <strong>{role.name}</strong> — all their
                items and payer splits go with them. Members and categories stay untouched. This
                can't be undone.
              </p>
              <PaymentsToo checked={deletePaymentsToo} onChange={setDeletePaymentsToo} />
            </>
          }
          confirmWord={role.name}
          confirmLabel="Delete all bills"
          pending={deletingAllBills}
          onConfirm={deleteAllBills}
          onCancel={() => {
            setConfirmingDeleteAll(false)
            setDeletePaymentsToo(false)
          }}
        />
      )}

      {confirmingDeleteGroup && (
        <TypedConfirmSheet
          title="Delete group"
          body={
            <p>
              This permanently deletes <strong>{role.name}</strong> itself — every member, guest,
              category, subscription, bill, and payment, all gone with it. This can't be undone.
            </p>
          }
          confirmWord={role.name}
          confirmLabel="Delete group"
          pending={deletingGroup}
          onConfirm={deleteGroup}
          onCancel={() => setConfirmingDeleteGroup(false)}
        />
      )}
    </>
  )
}

function PaymentsToo({ checked, onChange }) {
  return (
    <label className="delete-all-payments-option">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Also delete all settle-up (payment) records</span>
    </label>
  )
}
