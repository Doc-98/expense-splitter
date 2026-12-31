import { getReceiptSettings } from '../../receiptSettings'
import { buildExtractionPrompt, extractionSchema, itemsAsTheyCome, readExtraction } from '../extractionPrompt'
import { mediaKindFor } from '../mediaKind'
import { callOllama, DEFAULT_MODELS, DEFAULT_OLLAMA_URL } from '../../aiClients'

async function parseWithOllama(imageBase64, baseUrl, model, categoryNames, { onItems, signal, examples }) {
  const content = await callOllama({
    baseUrl,
    model,
    prompt: buildExtractionPrompt(categoryNames, 'image', examples),
    images: [imageBase64],
    schema: extractionSchema(categoryNames),
    onText: itemsAsTheyCome(onItems, categoryNames),
    signal,
  })
  return readExtraction(content, categoryNames)
}

export const ollamaStrategy = {
  id: 'ollama',
  label: 'Local Ollama (private, runs on your network)',
  // See spatialStrategy.js for why these two exist alongside `label`.
  shortLabel: 'Local Ollama',
  badge: 'network',
  // Always "configured" — sensible defaults exist for both fields, nothing
  // strictly required before trying it, unlike the BYOK cloud strategies.
  isConfigured: () => true,
  // qwen2.5vl (and every other local Ollama vision model this plugs into)
  // takes an `images` array, nothing else — a PDF or text file has nowhere
  // to go here, so this fails fast with an actionable message rather than
  // sending it as if it were a photo and getting a confusing model error
  // back.
  parse: (imageBase64, mediaType, onProgress, categoryNames = [], live = {}) => {
    if (mediaKindFor(mediaType) !== 'image') {
      throw new Error(
        "Local Ollama can only read a photo, not a PDF or text file — take a photo instead, or switch to Claude/Gemini in Settings → Receipt scan."
      )
    }
    const { ollamaUrl, ollamaModel } = getReceiptSettings()
    return parseWithOllama(imageBase64, ollamaUrl || DEFAULT_OLLAMA_URL, ollamaModel || DEFAULT_MODELS.ollama, categoryNames, live)
  },
}
