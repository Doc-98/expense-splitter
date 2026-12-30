import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../context/AuthContext'
import { fetchCategories } from '../lib/categories'
import { snapshotAndRemoveMember } from '../lib/leaveGroup'
import { fetchGroupRosterData } from '../lib/prefetchGroupSettings'
import { groupRosterCache } from '../lib/groupRosterCache'
import { useConfirm } from '../lib/useConfirm'
import { isNavigatorOnline, OFFLINE_READ_ONLY_MESSAGE, useOnlineStatus } from '../lib/onlineStatus'
import { useMemberAvatars } from '../lib/useMemberAvatars'
import AvatarGlyph from './AvatarGlyph'
import ConfirmSheet from './ConfirmSheet'
import GroupGuests from './GroupGuests'
import InviteLink from './InviteLink'
import { MemberAvatarPanel } from './MemberAvatar'
import { Cap, Card, Failed, Fold, Note } from './SettingsParts'

const PER_ROW = 3

// Group settings > People: the invite link, who's in with an account, the
// guests, and who has been here. Tapping a person opens what can be changed
// about them under their row.
export default function GroupPeopleSection() {
  const { groupId } = useParams()
  const { user } = useAuth()
  const { isOnline } = useOnlineStatus()
  const [params] = useSearchParams()
  const { confirm, sheetProps: confirmSheet } = useConfirm()

  // What's cached first (prefetchGroupSettings.js starts on the tap that
  // leads here), then what's true now.
  const [roster, setRoster] = useState(
    () => groupRosterCache.get(groupId) ?? { name: '', adminId: null, inviteCode: '', members: [] }
  )
  const [error, setError] = useState(null)
  const { name, adminId, inviteCode, members } = roster
  const setMembers = useCallback((next) => setRoster((r) => ({ ...r, members: next })), [])
  const myParticipantId = members.find((m) => m.userId === user.id)?.id
  const isAdmin = Boolean(myParticipantId) && myParticipantId === adminId
  const avatars = useMemberAvatars({ groupId, members, setMembers, myUserId: user.id, isAdmin, setError })
  // Whose row is open; a link can ask for one's avatars (`?avatar=<id>`).
  const [openId, setOpenId] = useState(() => params.get('avatar'))

  const load = useCallback(async () => {
    try {
      const data = await fetchGroupRosterData(groupId)
      setRoster(data)
      groupRosterCache.set(groupId, data)
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }, [groupId])

  useEffect(() => {
    if (isOnline) load()
  }, [isOnline, load])

  async function makeAdmin(member) {
    const confirmed = await confirm({
      title: `Make ${member.name} the admin?`,
      body: "You'll no longer be able to remove other members yourself.",
      confirmLabel: 'Make admin',
      tone: 'primary',
    })
    if (!confirmed) return
    // It may have gone while the question was there.
    if (!isNavigatorOnline()) return setError(OFFLINE_READ_ONLY_MESSAGE)
    setError(null)
    const { error: transferError } = await supabase.rpc('transfer_admin', {
      target_group_id: groupId,
      new_admin_id: member.id,
    })
    if (transferError) setError(transferError.message)
    else load()
  }

  // Only ever someone else: leaving yourself is in Leave or delete.
  async function removeMember(member) {
    const confirmed = await confirm({
      title: `Remove ${member.name} from the group?`,
      body: 'Their stats for this group are kept, just frozen as of right now.',
      confirmLabel: 'Remove',
    })
    if (!confirmed) return
    // It may have gone while the question was there.
    if (!isNavigatorOnline()) return setError(OFFLINE_READ_ONLY_MESSAGE)
    setError(null)
    try {
      const categories = await fetchCategories(groupId)
      await snapshotAndRemoveMember({ groupId, groupName: name, member, categories })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const people = members.filter((m) => m.active && !m.isGuest)
  const left = members.filter((m) => !m.active && !m.isGuest)
  const canManage = (m) => isAdmin && m.id !== adminId
  const canOpen = (m) => avatars.canChange(m) || canManage(m)
  const roleOf = (m) => [m.userId === user.id && 'you', m.id === adminId && 'admin'].filter(Boolean).join(', ')

  function toggle(m) {
    const opening = openId !== m.id
    setOpenId(opening ? m.id : null)
    // Nothing else to do for them: straight to the avatars.
    avatars.show(opening && !canManage(m) ? m.id : null)
  }
  const closing = useRef(null)
  useEffect(() => () => clearTimeout(closing.current), [])
  function pick(m, iconId) {
    avatars.pick(m, iconId)
    if (!canManage(m)) closing.current = setTimeout(() => setOpenId((current) => (current === m.id ? null : current)), 220)
  }

  const rows = []
  for (let i = 0; i < people.length; i += PER_ROW) rows.push(people.slice(i, i + PER_ROW))

  return (
    <>
      <InviteLink inviteUrl={inviteCode ? `${window.location.origin}/join/${inviteCode}` : ''} groupName={name} />

      <Cap>Members ({people.length})</Cap>
      <ul className="set-people">
        {rows.map((row) => {
          const opened = row.find((m) => m.id === openId && canOpen(m))
          return (
            <Fragment key={row[0].id}>
              {row.map((m) => (
                <li key={m.id}>
                  <Person
                    member={m}
                    role={roleOf(m)}
                    isOpen={m.id === openId}
                    onToggle={canOpen(m) ? () => toggle(m) : null}
                  />
                </li>
              ))}
              {row.some(canOpen) && (
                <li className="set-person-more" aria-hidden={!opened || undefined}>
                  <Opened person={opened}>
                    {(m) => (
                      <div className="set-card is-padded">
                        <div className="set-buttons">
                          <b className="set-words">{m.name}</b>
                          {canManage(m) && (
                            <>
                              <button
                                type="button"
                                className="set-small"
                                aria-expanded={avatars.openId === m.id}
                                disabled={!isOnline}
                                onClick={() => avatars.toggle(m.id)}
                              >
                                Change avatar
                              </button>
                              <button type="button" className="set-small" disabled={!isOnline} onClick={() => makeAdmin(m)}>
                                Make admin
                              </button>
                              <button type="button" className="set-small is-warn" disabled={!isOnline} onClick={() => removeMember(m)}>
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                        <Fold open={avatars.openId === m.id}>
                          <MemberAvatarPanel member={m} roster={members} onPick={pick} isYou={m.userId === user.id} disabled={!isOnline} />
                        </Fold>
                      </div>
                    )}
                  </Opened>
                </li>
              )}
            </Fragment>
          )
        })}
      </ul>
      <Failed>{error}</Failed>
      {!isAdmin && people.length > 0 && (
        <Note>Only the group admin can remove other members or change their avatars. You can leave whenever you like.</Note>
      )}

      <GroupGuests
        groupId={groupId}
        groupName={name}
        members={members}
        isAdmin={isAdmin}
        avatars={avatars}
        openAtFirst={params.get('avatar')}
        onChanged={load}
      />

      {left.length > 0 && (
        <>
          <Cap>Former members</Cap>
          <Card as="ul">
            {left.map((m) => (
              <li key={m.id} className="set-line muted">
                {m.name}
              </li>
            ))}
          </Card>
          <Note>
            Their bills and payments stay, and their own stats keep what they spent here. With the invite link they pick
            up where they left off.
          </Note>
        </>
      )}

      {confirmSheet && <ConfirmSheet {...confirmSheet} />}
    </>
  )
}

// Still shows who it was about while it folds away.
function Opened({ person, children }) {
  const [last, setLast] = useState(person)
  if (person && person !== last) setLast(person)
  return <Fold open={Boolean(person)}>{last && children(person ?? last)}</Fold>
}

function Person({ member, role, isOpen, onToggle }) {
  const inside = (
    <>
      <span className={`face ${isOpen ? 'is-on' : ''}`} aria-hidden="true">
        <AvatarGlyph iconId={member.avatarIcon} name={member.name} size={30} />
      </span>
      <span className="set-person-name">{member.name}</span>
      <span className="set-sub">{role}</span>
    </>
  )
  if (!onToggle) return <span className="set-person">{inside}</span>
  return (
    <button type="button" className="set-person" onClick={onToggle} aria-expanded={isOpen}>
      {inside}
    </button>
  )
}
