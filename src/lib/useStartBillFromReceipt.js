import { useNavigate } from 'react-router-dom'
import { holdHandoff } from './newBillHandoff'
import { generateUuid } from './uuid'

export function newBillPath(groupId) {
  return groupId ? `/groups/${groupId}/bills/new` : '/bills/new'
}

// Opens the new bill page with these receipts already in it. `problem`: a
// message about any that can't be read, to show there. That page also knows
// how many still fit, so give it all the readable ones (`room: Infinity`).
export function useStartBillFromReceipts(groupId) {
  const navigate = useNavigate()
  return (files, fileProblem = null) => {
    const handoff = generateUuid()
    holdHandoff(handoff, { files, fileProblem })
    navigate(newBillPath(groupId), { state: { scan: true, handoff } })
  }
}
