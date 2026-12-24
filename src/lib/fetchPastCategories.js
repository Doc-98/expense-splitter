import { supabase } from '../supabaseClient'
import { pastCategories } from './pastItemCategories'
import { quickRead } from './quickRead'

// Resolves to [{ name, category, sure }], the latest item first and each name
// once (see pastCategories). Never rejects and never takes long: a scan works
// without it.
export async function fetchPastCategories(groupId, categories) {
  if (!groupId || !categories?.length) return []
  const rows = await quickRead(() =>
    supabase
      .from('items')
      .select('name, category_id, bills!inner(group_id, category_id, title, note)')
      .eq('bills.group_id', groupId)
      .not('category_id', 'is', null)
      .gt('total_price', 0)
      .order('created_at', { ascending: false })
      .limit(1000)
  )
  return pastCategories(rows, categories)
}
