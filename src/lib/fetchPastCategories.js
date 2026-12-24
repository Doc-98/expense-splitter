import { supabase } from '../supabaseClient'
import { pastCategories } from './pastItemCategories'

const ITEMS_READ = 1000
const PATIENCE_MS = 4000

// Resolves to [{ name, category, sure }], the latest item first and each name
// once (see pastCategories). Never rejects and never takes long: a scan works
// without it.
export async function fetchPastCategories(groupId, categories) {
  if (!groupId || !categories?.length) return []
  let timer
  try {
    const { data, error } = await Promise.race([
      supabase
        .from('items')
        .select('name, category_id, bills!inner(group_id, category_id, title, note)')
        .eq('bills.group_id', groupId)
        .not('category_id', 'is', null)
        .gt('total_price', 0)
        .order('created_at', { ascending: false })
        .limit(ITEMS_READ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ data: [] }), PATIENCE_MS)
      }),
    ])
    return error ? [] : pastCategories(data, categories)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}
