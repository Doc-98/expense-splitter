import { useRef } from 'react'
import { RECEIPT_FILE_ACCEPT, pickReceiptFiles } from '../lib/receiptFile'
import { UploadIcon } from './icons'

// One button for any kind of receipt, for computers, where camera, gallery
// and file would all open the same file picker. The picker can be told to
// show every file, so what comes back is checked: `onProblem` gets a message,
// or null when every file is good.
export default function ChooseFileButton({ onFiles, onProblem, room, children }) {
  const inputRef = useRef(null)
  function handleChange(e) {
    const chosen = Array.from(e.target.files || [])
    e.target.value = '' // allow choosing the same file again
    if (!chosen.length) return
    const { files, problem } = pickReceiptFiles(chosen, { room })
    onProblem(problem)
    if (files.length) onFiles(files)
  }
  return (
    <>
      <button type="button" className="btn-secondary btn-with-icon" onClick={() => inputRef.current.click()}>
        <UploadIcon size={16} />
        {children}
      </button>
      <input ref={inputRef} type="file" multiple={room !== 1} accept={RECEIPT_FILE_ACCEPT} onChange={handleChange} aria-label="Receipt file" hidden />
    </>
  )
}
