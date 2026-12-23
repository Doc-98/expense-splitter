import { useEffect, useState } from 'react'
import { pickReceiptFiles } from './receiptFile'

function carriesFiles(e) {
  return Array.from(e.dataTransfer?.types || []).includes('Files')
}

// A folder arrives looking like a file, and its name may even end in .pdf.
function isFolder(e, index) {
  const items = Array.from(e.dataTransfer.items || []).filter((item) => item.kind !== 'string')
  return Boolean(items[index]?.webkitGetAsEntry?.()?.isDirectory)
}

// Lets an element take receipts dragged onto it from the computer: spread
// `dropProps` on it and show `over` while a file is held above it. Readable
// files go to `onFiles`, up to `room` of them; `onProblem` gets a message
// about the rest (null clears the last one), and so does `onFiles`, for a
// page that takes over from this one. While `disabled` a drop does nothing.
export function useFileDrop({ onFiles, onProblem, disabled = false, room }) {
  const [over, setOver] = useState(false)

  const dropProps = {
    onDragOver(e) {
      if (disabled || !carriesFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setOver(true)
    },
    onDragLeave(e) {
      // Moving between things inside it isn't leaving it.
      if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
    },
    onDrop(e) {
      setOver(false)
      if (disabled || !carriesFiles(e)) return
      e.preventDefault()
      const dropped = Array.from(e.dataTransfer.files)
      if (dropped.length === 0) return
      const { files, problem } = pickReceiptFiles(dropped, { room, isWrong: (i) => isFolder(e, i) })
      onProblem(problem)
      if (files.length) onFiles(files, problem)
    },
  }
  return { over: over && !disabled, dropProps }
}

// A file dropped anywhere else would make the browser open it in place of
// the app. This makes such a drop do nothing.
export function useIgnoreStrayDrops() {
  useEffect(() => {
    function ignore(e) {
      if (e.defaultPrevented || !carriesFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    return () => {
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])
}
