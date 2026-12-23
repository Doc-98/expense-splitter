import { useNavigate } from 'react-router-dom'
import { holdHandoff } from './newBillHandoff'
import { generateUuid } from './uuid'

export function newBillPath(groupId) {
  return groupId ? `/groups/${groupId}/bills/new` : '/bills/new'
}

// Opens the new bill page with these receipts already in it. `problem`: a
// message about any that were left out, to show there.
export function useStartBillFromReceipts(groupId) {
  const navigate = useNavigate()
  return (files, fileProblem = null) => {
    const handoff = generateUuid()
    holdHandoff(handoff, { files, fileProblem })
    navigate(newBillPath(groupId), { state: { scan: true, handoff } })
  }
}
