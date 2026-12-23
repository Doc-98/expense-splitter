import { useNavigate } from 'react-router-dom'
import { holdHandoff } from './newBillHandoff'
import { generateUuid } from './uuid'

export function newBillPath(groupId) {
  return groupId ? `/groups/${groupId}/bills/new` : '/bills/new'
}

// Opens the new bill page with this receipt already in it.
export function useStartBillFromReceipt(groupId) {
  const navigate = useNavigate()
  return (file) => {
    const handoff = generateUuid()
    holdHandoff(handoff, { file })
    navigate(newBillPath(groupId), { state: { scan: true, handoff } })
  }
}
