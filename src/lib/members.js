import { supabase } from '../supabaseClient'

// group_members.user_id and profiles.id both point at auth.users, but not at
// each other directly — so Supabase can't auto-join them in one embedded
// query (that was the cause of the empty "paid by" dropdown, early on). Two
// plain queries, merged here, sidesteps that entirely.
//
// Every entry returned here is a "participant": either a real account
// (userId set, name resolved from profiles) or a guest with no account at
// all (userId null, name is whatever was typed in when they were added).
// `id` is always group_members.id — that's the ID bills/items/payments
// actually reference now, for both kinds alike.

// Everyone who has ever been part of the group, active or not (someone who
// left keeps a row with active=false rather than being deleted, so their
// name still resolves correctly on old bills/items/payments — same for a
// guest that's been archived). Each entry has an `active` flag the UI uses
// to decide whether they're selectable for new things.
export async function fetchAllGroupMembers(groupId) {
  const { data: memberRows, error: memberError } = await supabase
    .from('group_members')
    .select('id, user_id, display_name, active, avatar_icon')
    .eq('group_id', groupId)

  if (memberError) throw memberError
  return withProfiles(memberRows || [])
}

// The people currently in each of several groups, { [groupId]: members },
// for the home page's cards: two queries however many groups there are.
export async function fetchPeopleByGroup(groupIds) {
  if (groupIds.length === 0) return {}
  const { data: memberRows, error: memberError } = await supabase
    .from('group_members')
    .select('id, group_id, user_id, display_name, active, avatar_icon')
    .in('group_id', groupIds)
    .eq('active', true)
  if (memberError) throw memberError

  const rows = memberRows || []
  const people = await withProfiles(rows)
  const byGroup = {}
  rows.forEach((row, i) => (byGroup[row.group_id] ||= []).push(people[i]))
  return byGroup
}

// Member rows as participants, with accounts' names and default avatars.
async function withProfiles(memberRows) {
  const realUserIds = [...new Set(memberRows.filter((r) => r.user_id).map((r) => r.user_id))]

  let nameById = new Map()
  let defaultAvatarById = new Map()
  if (realUserIds.length > 0) {
    const { data: profileRows, error: profileError } = await supabase
      .from('profiles')
      .select('id, display_name, default_avatar_icon')
      .in('id', realUserIds)

    if (profileError) throw profileError
    nameById = new Map((profileRows || []).map((p) => [p.id, p.display_name]))
    defaultAvatarById = new Map((profileRows || []).map((p) => [p.id, p.default_avatar_icon]))
  }

  return memberRows.map((r) => ({
    id: r.id,
    userId: r.user_id, // null for guests; used to check "is this me"
    isGuest: !r.user_id,
    name: r.user_id ? nameById.get(r.user_id) || 'Someone' : r.display_name,
    active: r.active,
    // This group's own override, falling back to the account-wide default
    // (guests have neither a profile nor a picker to set one from, so this
    // is always just their own row's value, usually null) — null all the
    // way through means "no icon", the plain initial-circle avatar.
    avatarIcon: r.avatar_icon || (r.user_id ? defaultAvatarById.get(r.user_id) : null) || null,
    // The two halves of that, for Group settings' avatar picker: what's
    // chosen for this group (null = none), and the account's own default.
    groupAvatarIcon: r.avatar_icon || null,
    defaultAvatarIcon: (r.user_id ? defaultAvatarById.get(r.user_id) : null) || null,
  }))
}


// Just the people currently in the group — use this for anything that
// assigns *new* work (who can be picked to pay a new bill, who a new item
// defaults to being split with).
export async function fetchGroupMembers(groupId) {
  const all = await fetchAllGroupMembers(groupId)
  return all.filter((m) => m.active)
}

// Adds a guest to the group — a person with no account of their own.
// Returns the created row (participants that need the new ID right away,
// like a bulk import, need this — GroupSettings just calls it and reloads).
export async function addGuest(groupId, displayName) {
  const { data, error } = await supabase
    .from('group_members')
    .insert({ group_id: groupId, display_name: displayName })
    .select()
    .single()
  if (error) throw error
  return data
}

// Archives (or restores) a guest. Unlike a real member leaving, this is
// just a plain flag flip — a guest never had login-gated access to lose,
// so there's no departure snapshot involved.
export async function setGuestActive(participantId, active) {
  const { error } = await supabase
    .from('group_members')
    .update({ active })
    .eq('id', participantId)
  if (error) throw error
}

export async function renameGuest(participantId, displayName) {
  const { error } = await supabase
    .from('group_members')
    .update({ display_name: displayName })
    .eq('id', participantId)
  if (error) throw error
}

// Someone's avatar in this group: one of AVATAR_ICONS' ids, or null for
// none (an account's own default then shows, or a guest's initial). Your
// own row and any guest's are plain updates (the group_members policy
// allows both); another member's goes through set_member_avatar(), which
// only the admin may call.
export async function setMemberAvatar(participantId, iconId, { asAdmin = false } = {}) {
  const { error } = asAdmin
    ? await supabase.rpc('set_member_avatar', { target_member_id: participantId, icon: iconId })
    : await supabase.from('group_members').update({ avatar_icon: iconId }).eq('id', participantId)
  if (error) throw error
}

// Hard-deletes an *archived* guest's row — unlike setGuestActive above,
// this can't be undone, so it goes through the delete_guest_permanently
// RPC rather than a plain client delete. That function is also the actual
// security/safety boundary (admin-only, and only once the guest has zero
// history anywhere in the group); this is just the thin client wrapper,
// same relationship the other admin-gated RPCs (remove_group_member,
// delete_all_group_bills) already have with their own callers.
export async function deleteGuestPermanently(participantId) {
  const { error } = await supabase.rpc('delete_guest_permanently', { target_member_id: participantId })
  if (error) throw error
}

// Returns a one-time claim link for a specific guest, letting them sign up
// for a real account later without losing their existing history — the
// row just gains a user_id, it never gets relinked. Minted server-side so
// direct client UPDATEs can no longer overwrite claim_token; reuses an
// already-generated, not-yet-used token rather than invalidating an
// existing link on re-open.
export async function requestClaimLink(memberId) {
  const { data, error } = await supabase.rpc('get_or_create_guest_claim_token', {
    target_member_id: memberId,
  })
  if (error) throw error
  return data
}
