import { useEffect, useState } from 'react'
import { fetchRenameRows } from './itemRenames'

// The names a group gave to printed items, for a bill that isn't saved yet:
// its group and shop can still change after the scan. Null while there are
// none, or they aren't in. `wanted`: only read for a bill with a receipt.
export function useGroupRenames(groupId, wanted) {
  const [loaded, setLoaded] = useState(null)
  useEffect(() => {
    if (!groupId || !wanted) return
    let current = true
    fetchRenameRows(groupId).then((rows) => current && setLoaded({ groupId, rows }))
    return () => {
      current = false
    }
  }, [groupId, wanted])
  return loaded?.groupId === groupId && loaded.rows.length ? loaded.rows : null
}
