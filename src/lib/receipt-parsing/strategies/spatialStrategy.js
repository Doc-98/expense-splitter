import { readReceiptLines } from '../lineParser'
import { betterReading, seemsIncomplete } from '../readings'
import { getReceiptSettings } from '../../receiptSettings'
import { preprocessImageForOcr } from '../preprocessImage'
import { mediaKindFor } from '../mediaKind'
import { extractPdfLines, hasSubstantialText, renderPdfPageToImage } from '../pdfText'

// Tesseract's actual nested shape is blocks[].paragraphs[].lines[].words[]
// — there's no flat data.lines. Block-level output also has to be
// explicitly requested (see the {blocks: true} argument below); by default
// Tesseract.js only returns plain text, to avoid the overhead of building
// the full layout tree when nobody asked for it.
function collectLines(page) {
  const lines = []
  for (const block of page.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        lines.push(line)
      }
    }
  }
  return lines
}

// Runs work that can be given up on: Tesseract can't be stopped partway, and
// once shut down it never answers.
function untilStopped(signal) {
  const stopped = new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  stopped.catch(() => {}) // nothing may be running when it comes
  return (work) => {
    signal?.throwIfAborted()
    return Promise.race([work(), stopped])
  }
}

// Dynamically imported rather than a static import at the top of the file —
// this keeps Tesseract.js's JS wrapper out of the main bundle entirely for
// anyone who never uses this fallback (e.g. everyone who prefers Gemini),
// fetched only the moment it's actually needed.
export async function runSpatialOCR(imageBase64, mediaType, language, onProgress, { onItems, signal } = {}) {
  const { createWorker } = await import('tesseract.js')
  signal?.throwIfAborted()
  const orStop = untilStopped(signal)
  let report = () => {}
  const starting = createWorker(language || 'eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') report(m.progress)
    },
  })

  starting.catch(() => {}) // dealt with where it's waited for

  // One strip after another, moving the progress bar from `from` to `to`.
  async function read({ strips }, [from, to], onFound) {
    const worker = await orStop(() => starting)
    const lines = []
    let reading
    for (const [i, strip] of strips.entries()) {
      report = (p) => onProgress?.(from + ((i + p) / strips.length) * (to - from))
      const dataUrl = `data:${strip.mediaType};base64,${strip.base64}`
      const { data } = await orStop(() => worker.recognize(dataUrl, {}, { blocks: true }))

      // This just adapts Tesseract's structure into the plain {text, x} shape
      // readReceiptLines expects, keeping the actual parsing heuristic
      // decoupled from Tesseract's specific API and independently testable.
      lines.push(...collectLines(data).map((line) => (line.words || []).map((w) => ({ text: w.text, x: w.bbox.x0 }))))
      reading = readReceiptLines(lines)
      if (reading.items.length) onFound?.(reading.items)
      // Nothing below the total counts.
      if (reading.total !== null) break
    }
    report(1)
    return reading
  }

  try {
    // Cuts the receipt out, straightens it and cleans up the lighting first —
    // falls back to the untouched original if that itself has a problem,
    // rather than losing the scan over it.
    const original = { strips: [{ base64: imageBase64, mediaType }], cut: false }
    const photo = await preprocessImageForOcr(imageBase64, mediaType).catch(() => original)
    // Room is left on the progress bar for the second reading below.
    const firstPart = photo.cut ? 0.7 : 1
    const reading = await read(photo, [0, firstPart], onItems)
    if (!photo.cut || !seemsIncomplete(reading)) return reading

    // Perhaps part of the receipt was cut away.
    try {
      const whole = await read(await preprocessImageForOcr(imageBase64, mediaType, { whole: true }), [firstPart, 1])
      return betterReading(reading, whole)
    } catch {
      signal?.throwIfAborted()
      return reading
    }
  } finally {
    // Not waited for: stopped early, it may still be loading.
    starting.then((worker) => worker.terminate()).catch(() => {})
  }
}

export const spatialStrategy = {
  id: 'spatial',
  label: 'Free OCR (runs on this device, no account needed)',
  // Short form for compact UI (the scan-method chip on a bill) — the full
  // label above stays as-is for prose contexts (ImportBankStatement.jsx's
  // sentences, Scan Settings' own row), where the parenthetical is exactly
  // what makes those readable on their own.
  shortLabel: 'Free OCR',
  // Which badge icon represents this strategy's category — matches the
  // provider picker in ScanSettingsSection.jsx (device/cloud/network),
  // reused here so the two stay visually in sync.
  badge: 'device',
  // Always available — this is the guaranteed fallback, nothing to configure.
  isConfigured: () => true,
  // categoryNames is deliberately unused — this reads pixels off the photo,
  // there's no language model behind it to ask "what category is this,"
  // same reasoning as its exclusion from the bill-categorization wizard's
  // own AI pass (see resolveClassifyStrategy() in billCategorization/index.js).
  // Items come back with no `category` field at all, same as before this
  // feature existed — plain undefined, nothing for the caller to resolve.
  parse: (imageBase64, mediaType, onProgress, categoryNames, live) => {
    const kind = mediaKindFor(mediaType)
    // A text/HTML export has no pixels and no positioned text runs either
    // (base64ToText's flat string has no x/y to sort by) — nothing this
    // strategy's line-position heuristic can work with.
    if (kind === 'text') {
      throw new Error(
        'Free OCR can only read a photo or a PDF, not a plain text/HTML file — take a photo instead, or add a Claude/Gemini API key in Settings → Receipt scan to read documents directly.'
      )
    }
    if (kind === 'document') {
      return parsePdf(imageBase64, onProgress, live)
    }
    const { ocrLanguage } = getReceiptSettings()
    return runSpatialOCR(imageBase64, mediaType, ocrLanguage, onProgress, live)
  },
}

// Most PDFs anyone actually has are a digital export (an emailed receipt,
// an invoice) with real, positioned text already in them — pulled out
// directly here, no OCR involved at all, and more accurate than OCR could
// ever be since there's no misread-character risk. Only when a PDF turns
// out to have no real text layer (i.e. it's actually a scanned photo saved
// as a PDF) does this fall back to rendering its first page to an image
// and reading that the same way a photo would be.
async function parsePdf(imageBase64, onProgress, live) {
  const lines = await extractPdfLines(imageBase64)
  if (hasSubstantialText(lines)) {
    return readReceiptLines(lines)
  }
  const { ocrLanguage } = getReceiptSettings()
  const rendered = await renderPdfPageToImage(imageBase64)
  return runSpatialOCR(rendered.base64, rendered.mediaType, ocrLanguage, onProgress, live)
}
