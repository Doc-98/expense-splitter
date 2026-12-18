import { getReceiptSettings } from '../../receiptSettings'
import { buildClassifyPrompt, parseClassifyResponse } from '../classifyPrompt'
import { callOllama, DEFAULT_MODELS, DEFAULT_OLLAMA_URL } from '../../aiClients'

export const ollamaTextStrategy = {
  id: 'ollama',
  label: 'Local Ollama (private, runs on your network)',
  // Same trade-off as ollamaStrategy.js: the model configured for
  // (vision) receipt scanning is used here too, even though a
  // classification prompt is plain text and would work with a
  // non-vision model as well — asking for a second, separate model
  // choice just for this one occasional wizard wasn't worth the extra
  // Scan settings field.
  isConfigured: () => true,
  async classify(titles, categoryNames, extraContext) {
    const { ollamaUrl, ollamaModel } = getReceiptSettings()
    const prompt = buildClassifyPrompt(categoryNames, titles, extraContext)
    const raw = await callOllama({
      baseUrl: ollamaUrl || DEFAULT_OLLAMA_URL,
      model: ollamaModel || DEFAULT_MODELS.ollama,
      prompt,
    })
    return parseClassifyResponse(raw, titles, categoryNames)
  },
}
