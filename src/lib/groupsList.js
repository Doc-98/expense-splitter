import { supabase } from '../supabaseClient'
import { setCachedGroupCurrency } from './groupCurrencyCache'
import { groupsListCache, GROUPS_LIST_CACHE_KEY } from './groupsListCache'
import { setCachedPersonalGroupId } from './personalGroupCache'

// The groups this person is in, for the main page and the new bill page's
// "Which group?". Throws on failure, and keeps the caches the app paints
// from (the list itself, each group's currency) up to date on success.
//
// The personal group is a real row in the same table and this account is
// really a member of it, so it's filtered out here: it's offered as
// "Personal", never as one more group with a single person in it.
export async function fetchMyGroups(userId) {
  const { data: memberships, error: membershipError } = await supabase
    .from('group_members')
    .select('group_id')
    .eq('user_id', userId)
    .eq('active', true)
  if (membershipError) throw membershipError

  const groupIds = (memberships || []).map((m) => m.group_id)
  let groups = []
  if (groupIds.length > 0) {
    const { data, error: groupsError } = await supabase
      .from('groups')
      .select('id, name, invite_code, currency_code')
      .in('id', groupIds)
      .eq('is_personal', false)
    if (groupsError) throw groupsError
    groups = data || []
  }
  for (const g of groups) {
    if (g.currency_code) setCachedGroupCurrency(g.id, g.currency_code)
  }
  groupsListCache.set(GROUPS_LIST_CACHE_KEY, groups)
  return groups
}

// The one personal group each account has, created the first time it's
// asked for. Returns its id. Check getCachedPersonalGroupId() first: when
// the id is already known there's no need to ask.
export async function openPersonalGroup(defaultCurrency) {
  const { data, error } = await supabase.rpc('get_or_create_personal_group_with_currency', {
    currency_code: defaultCurrency,
  })
  if (error) throw error
  if (!data) throw new Error('Could not open your personal space — try again.')
  if (data.currency_code) setCachedGroupCurrency(data.id, data.currency_code)
  setCachedPersonalGroupId(data.id)
  return data.id
}
