import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useOnlineStatus } from '../lib/onlineStatus'
import { growsOn, openNewBill } from '../lib/pageGrowth'
import { RECEIPT_FILE_ACCEPT, pickReceiptFiles } from '../lib/receiptFile'
import { useTuckAway } from '../lib/useTuckAway'
import { COMPUTER_QUERY, SPLIT_MEDIA_QUERY, useMediaQuery } from '../lib/useMediaQuery'
import { newBillPath, useStartBillFromReceipts } from '../lib/useStartBillFromReceipt'
import CreateMenu from './CreateMenu'
import { PlusIcon, ScanIcon, UploadIcon } from './icons'

// The two buttons floating over the main page and every group page: the
// green one starts a bill (on the main page it first asks: a bill or a new
// group, `onNewGroup`), the grey one above it starts a bill from the
// receipt, or several. Both lead to pages/NewBill.jsx, with the group already filled in
// when there is one.
//
// On a phone or tablet the grey one is a camera. It has to open from the
// tap itself (browsers refuse it any later), so the file input lives here
// and the page opens once there's a photo. Backing out of the camera opens
// the page too: that's where a photo from the gallery or a file can be
// picked instead. On a computer it's an upload arrow that opens a file
// picker: backing out of that changes nothing, and a file that can't be a
// receipt only gets a message, gone after a while since it covers the page.
//
// A wide screen has room for words on them, except beside an open bill,
// where they'd cover its prices (`billOpen`). On a phone, where they cover
// amounts, they're out of the way while you scroll down.
export default function FloatingBillButtons({ groupId = null, billOpen = false, onNewGroup }) {
  const navigate = useNavigate()
  const { isOnline } = useOnlineStatus()
  const startFromReceipts = useStartBillFromReceipts(groupId)
  const computer = useMediaQuery(COMPUTER_QUERY)
  const words = useMediaQuery(SPLIT_MEDIA_QUERY) && !billOpen
  const inputRef = useRef(null)
  const [problem, setProblem] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const tucked = useTuckAway() && !menuOpen && !problem
  const path = newBillPath(groupId)

  useEffect(() => {
    if (computer) return
    const input = inputRef.current
    const onCancel = () => navigate(path, { state: { scan: true } })
    input.addEventListener('cancel', onCancel)
    return () => input.removeEventListener('cancel', onCancel)
  }, [navigate, path, computer])

  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setProblem(null), 8000)
    return () => clearTimeout(timer)
  }, [problem])

  function handleFiles(e) {
    const chosen = Array.from(e.target.files || [])
    e.target.value = ''
    if (!chosen.length) return
    const picked = pickReceiptFiles(chosen, { check: computer, room: Infinity })
    setProblem(picked.problem)
    if (picked.files.length) startFromReceipts(picked.files, picked.problem)
  }

  // The page spreads out of the button.
  function startBill(event) {
    const go = () => navigate(path)
    if (growsOn(event)) openNewBill(go)
    else go()
  }

  const receiptLabel = computer ? 'Upload a receipt' : 'Scan a receipt'
  const ReceiptButtonIcon = computer ? UploadIcon : ScanIcon

  return (
    <div className={`fab-group ${words ? 'has-words' : ''} ${menuOpen ? 'has-menu' : ''} ${tucked ? 'is-tucked' : ''}`} data-fly="fabs">
      {problem && (
        <p className="status-error" role="alert">
          {problem}
        </p>
      )}
      <button
        type="button"
        className="fab fab-small"
        aria-label={receiptLabel}
        title={isOnline ? receiptLabel : 'Scanning needs a connection'}
        disabled={!isOnline}
        onClick={() => inputRef.current.click()}
      >
        <ReceiptButtonIcon size={words ? 20 : 22} />
        {words && receiptLabel}
      </button>
      {onNewGroup ? (
        <CreateMenu open={menuOpen} setOpen={setMenuOpen} words={words} onNewGroup={onNewGroup} onNewBill={startBill} />
      ) : (
        <button type="button" className="fab" aria-label="New bill" title="New bill" onClick={startBill}>
          <PlusIcon size={words ? 20 : 28} />
          {words && 'New bill'}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={computer ? RECEIPT_FILE_ACCEPT : 'image/*'}
        capture={computer ? undefined : 'environment'}
        multiple={computer}
        onChange={handleFiles}
        aria-label={computer ? 'Receipt file' : 'Receipt photo'}
        hidden
      />
    </div>
  )
}
