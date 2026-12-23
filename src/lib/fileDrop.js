import { useEffect, useState } from 'react'
import { receiptFileProblem, unreadable } from './receiptFile'

function carriesFiles(e) {
  return Array.from(e.dataTransfer?.types || []).includes('Files')
}

// A folder arrives looking like a file, and its name may even end in .pdf.
function isFolder(e) {
  return Boolean(e.dataTransfer.items?.[0]?.webkitGetAsEntry?.()?.isDirectory)
}

// Lets an element take a receipt dragged onto it from the computer: spread
// `dropProps` on it and show `over` while a file is held above it. One
// readable file goes to `onFile`; anything else to `onProblem` as a message
// (null clears the last one). While `disabled` a drop does nothing.
export function useFileDrop({ onFile, onProblem, disabled = false }) {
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
      const files = Array.from(e.dataTransfer.files)
      if (files.length === 0) return
      let problem = receiptFileProblem(files[0])
      if (files.length > 1) problem = 'Drop one receipt at a time.'
      else if (isFolder(e)) problem = unreadable(files[0].name)
      onProblem(problem)
      if (!problem) onFile(files[0])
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
