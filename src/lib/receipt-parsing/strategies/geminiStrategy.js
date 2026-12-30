import { getReceiptSettings } from '../../receiptSettings'
import { buildExtractionPrompt, extractionSchema, itemsAsTheyCome, readExtraction } from '../extractionPrompt'
import { mediaKindFor, base64ToText } from '../mediaKind'
import { callGemini, DEFAULT_MODELS, LONG_TIMEOUT_MS } from '../../aiClients'

// Gemini attaches an image or a PDF the same way (inline_data carrying the
// file's own mime type). Plain text (or an HTML export) has no such part
// of its own, so it's inlined directly into the prompt as prose instead —
// same reasoning as claudeStrategy.js's own buildAttachmentBlock.
function buildAttachmentPart(imageBase64, mediaType, kind) {
  if (kind === 'text') {
    return { text: `Receipt text:\n\n${base64ToText(imageBase64)}` }
  }
  return { inline_data: { mime_type: mediaType, data: imageBase64 } }
}

async function parseWithGemini(imageBase64, mediaType, apiKey, model, categoryNames, { onItems, signal, examples }) {
  const kind = mediaKindFor(mediaType)
  const raw = await callGemini({
    apiKey,
    model,
    timeoutMs: LONG_TIMEOUT_MS,
    schema: extractionSchema(categoryNames),
    onText: itemsAsTheyCome(onItems, categoryNames),
    signal,
    parts: [buildAttachmentPart(imageBase64, mediaType, kind), { text: buildExtractionPrompt(categoryNames, kind, examples) }],
  })
  return readExtraction(raw, categoryNames)
}

export const geminiStrategy = {
  id: 'gemini',
  label: 'Google Gemini (your API key)',
  // See spatialStrategy.js for why these two exist alongside `label`.
  shortLabel: 'Google Gemini',
  badge: 'cloud',
  isConfigured: () => Boolean(getReceiptSettings().geminiApiKey),
  parse: (imageBase64, mediaType, onProgress, categoryNames = [], live = {}) => {
    const { geminiApiKey, geminiModel } = getReceiptSettings()
    if (!geminiApiKey) {
      throw new Error('No Gemini API key saved yet — add one in Settings → Receipt scan.')
    }
    return parseWithGemini(imageBase64, mediaType, geminiApiKey, geminiModel || DEFAULT_MODELS.gemini, categoryNames, live)
  },
}
