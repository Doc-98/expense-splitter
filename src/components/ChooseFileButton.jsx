import { useRef } from 'react'
import { RECEIPT_FILE_ACCEPT, receiptFileProblem } from '../lib/receiptFile'
import { UploadIcon } from './icons'

// One button for any kind of receipt, for computers, where camera, gallery
// and file would all open the same file picker. The picker can be told to
// show every file, so what comes back is checked: `onProblem` gets a message,
// or null for a good one.
export default function ChooseFileButton({ onFile, onProblem, children }) {
  const inputRef = useRef(null)
  function handleChange(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow choosing the same file again
    if (!file) return
    const problem = receiptFileProblem(file)
    onProblem(problem)
    if (!problem) onFile(file)
  }
  return (
    <>
      <button type="button" className="btn-secondary btn-with-icon" onClick={() => inputRef.current.click()}>
        <UploadIcon size={16} />
        {children}
      </button>
      <input ref={inputRef} type="file" accept={RECEIPT_FILE_ACCEPT} onChange={handleChange} aria-label="Receipt file" hidden />
    </>
  )
}
