import { supabase } from '../supabaseClient'
import { renameRows, renamesFor } from './itemNames'
import { quickRead } from './quickRead'

// Saves under way. The next receipt of a queue opens before they're done, and
// wants the names just decided.
let saving = Promise.resolve()

// What the group calls printed items, latest first. Never rejects and never
// takes long: a scan works without it.
export async function fetchRenameRows(groupId) {
  if (!groupId) return []
  return quickRead(async () => {
    await saving
    return supabase
      .from('item_renames')
      .select('printed_key, shop, name')
      .eq('group_id', groupId)
      .order('updated_at', { ascending: false })
      .limit(1000)
  })
}

// The same as printed key -> name, for a bill with this title (see renamesFor).
export async function fetchRenames(groupId, title) {
  return renamesFor(await fetchRenameRows(groupId), title)
}

// Remembers names a person decided on. Best effort: the item itself is saved
// elsewhere, and this only helps the next scan.
export function saveRenames(groupId, title, items) {
  const written = write(groupId, title, items)
  saving = Promise.all([saving, written])
  return written
}

async function write(groupId, title, items) {
  const rows = renameRows(groupId, title, items)
  if (!rows.length) return
  const updated_at = new Date().toISOString()
  try {
    await supabase
      .from('item_renames')
      .upsert(rows.map((row) => ({ ...row, updated_at })), { onConflict: 'group_id,printed_key,shop' })
  } catch {
    // See above.
  }
}
