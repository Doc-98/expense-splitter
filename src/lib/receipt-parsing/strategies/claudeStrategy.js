import { getReceiptSettings } from '../../receiptSettings'
import { buildExtractionPrompt, extractionSchema, itemsAsTheyCome, readExtraction } from '../extractionPrompt'
import { mediaKindFor, base64ToText } from '../mediaKind'
import { callClaude, DEFAULT_MODELS, LONG_TIMEOUT_MS } from '../../aiClients'

// Room for a long receipt's item list as JSON plus the model's thinking,
// which counts too. Only what's used is paid for.
const MAX_TOKENS = 16000

// Claude attaches an image or a PDF the same way — a content block ahead
// of the prompt text, source.media_type carrying the actual file type.
// Plain text (or an HTML export) has no such attachment block of its own,
// so it's inlined directly into the prompt as prose instead.
function buildAttachmentBlock(imageBase64, mediaType, kind) {
  if (kind === 'text') {
    return { type: 'text', text: `Receipt text:\n\n${base64ToText(imageBase64)}` }
  }
  return {
    type: kind === 'document' ? 'document' : 'image',
    source: { type: 'base64', media_type: mediaType, data: imageBase64 },
  }
}

async function parseWithClaude(imageBase64, mediaType, apiKey, model, categoryNames, { onItems, signal, examples }) {
  const kind = mediaKindFor(mediaType)
  const text = await callClaude({
    apiKey,
    model,
    maxTokens: MAX_TOKENS,
    timeoutMs: LONG_TIMEOUT_MS,
    schema: extractionSchema(categoryNames),
    onText: itemsAsTheyCome(onItems, categoryNames),
    signal,
    content: [
      buildAttachmentBlock(imageBase64, mediaType, kind),
      { type: 'text', text: buildExtractionPrompt(categoryNames, kind, examples) },
    ],
  })
  return readExtraction(text, categoryNames)
}

export const claudeStrategy = {
  id: 'claude',
  label: 'Anthropic Claude (your API key)',
  // See spatialStrategy.js for why these two exist alongside `label`.
  shortLabel: 'Anthropic Claude',
  badge: 'cloud',
  isConfigured: () => Boolean(getReceiptSettings().claudeApiKey),
  parse: (imageBase64, mediaType, onProgress, categoryNames = [], live = {}) => {
    const { claudeApiKey, claudeModel } = getReceiptSettings()
    if (!claudeApiKey) {
      throw new Error('No Claude API key saved yet — add one in Settings → Receipt scan.')
    }
    return parseWithClaude(imageBase64, mediaType, claudeApiKey, claudeModel || DEFAULT_MODELS.claude, categoryNames, live)
  },
}
