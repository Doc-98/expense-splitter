import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useOnlineStatus } from '../lib/onlineStatus'
import { holdHandoff } from '../lib/newBillHandoff'
import { generateUuid } from '../lib/uuid'
import { PlusIcon, ScanIcon } from './icons'

// The two buttons floating over the main page and every group page: the
// green one starts a bill, the grey one above it starts a bill from a photo
// of the receipt. Both lead to pages/NewBill.jsx, with the group already
// filled in when there is one.
//
// The camera has to open from the tap itself (browsers refuse it any
// later), so the file input lives here and the page opens once there's a
// photo. Backing out of the camera opens the page too: that's where a photo
// from the gallery or a file can be picked instead. On a computer the
// camera button simply opens a file picker.
export default function FloatingBillButtons({ groupId = null }) {
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const inputRef = useRef(null)
  const path = groupId ? `/groups/${groupId}/bills/new` : '/bills/new'

  useEffect(() => {
    const input = inputRef.current
    const onCancel = () => navigate(path, { state: { scan: true } })
    input.addEventListener('cancel', onCancel)
    return () => input.removeEventListener('cancel', onCancel)
  }, [navigate, path])

  function handlePhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const handoff = generateUuid()
    holdHandoff(handoff, { file })
    navigate(path, { state: { scan: true, handoff } })
  }

  return (
    <div className="fab-group">
      <button
        type="button"
        className="fab fab-small"
        aria-label="Scan a receipt"
        title={isOnline ? 'Scan a receipt' : 'Scanning needs a connection'}
        disabled={!isOnline}
        onClick={() => inputRef.current.click()}
      >
        <ScanIcon size={22} />
      </button>
      <button type="button" className="fab" aria-label="New bill" title="New bill" onClick={() => navigate(path)}>
        <PlusIcon size={28} />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhoto}
        aria-label="Receipt photo"
        hidden
      />
    </div>
  )
}
