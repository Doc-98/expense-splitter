import { useEffect, useState } from 'react'
import { useOnlineStatus } from '../lib/onlineStatus'
import { unfinishedLine } from '../lib/picking'
import { callPicking } from '../lib/usePicking'

// Before somebody pays back: which bills people are still picking their items
// on, so what's owed can still change. Nothing when that can't be told.
export default function UnfinishedNote({ groupId }) {
  const { isOnline } = useOnlineStatus()
  const [titles, setTitles] = useState([])
  useEffect(() => {
    if (!isOnline) return undefined
    let gone = false
    callPicking('get_unfinished_bills', { target_group_id: groupId }).then(
      (bills) => !gone && setTitles((bills ?? []).map((bill) => bill.title)),
      () => {}
    )
    return () => {
      gone = true
    }
  }, [groupId, isOnline])
  const line = unfinishedLine(titles)
  return line && <p className="unfinished-note">{line}</p>
}
