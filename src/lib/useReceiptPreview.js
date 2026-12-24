import { useEffect, useState } from 'react'
import { mayBeHeic, readablePhoto } from './readablePhoto'
import { fileToBase64, guessMediaType } from './receiptFile'
import { mediaKindFor } from './receipt-parsing/mediaKind'
import { renderPdfPageToImage } from './receipt-parsing/pdfText'

// A PDF's first page is drawn once, however many places show it.
const firstPages = new WeakMap()

function firstPage(file) {
  if (!firstPages.has(file)) firstPages.set(file, renderFirstPage(file))
  return firstPages.get(file)
}

async function renderFirstPage(file) {
  const { base64, mediaType } = await renderPdfPageToImage(await fileToBase64(file))
  return `data:${mediaType};base64,${base64}`
}

// A picture of a receipt file: `url` once it's ready; `failed` for a text
// file, or a photo that can't be displayed.
// Put `onError` on the <img>.
export function useReceiptPreview(file) {
  const [url, setUrl] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    let objectUrl = null
    setUrl(null)
    setFailed(false)
    const kind = mediaKindFor(guessMediaType(file))
    const show = (photo) => {
      if (cancelled) return
      objectUrl = URL.createObjectURL(photo)
      setUrl(objectUrl)
    }
    if (kind === 'image' && !mayBeHeic(file)) {
      show(file)
    } else if (kind === 'image') {
      readablePhoto(file)
        .then(show)
        .catch(() => !cancelled && setFailed(true))
    } else if (kind === 'document') {
      firstPage(file)
        .then((dataUrl) => !cancelled && setUrl(dataUrl))
        .catch(() => !cancelled && setFailed(true))
    } else {
      setFailed(true)
    }
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])

  return { url, failed, onError: () => setFailed(true) }
}
