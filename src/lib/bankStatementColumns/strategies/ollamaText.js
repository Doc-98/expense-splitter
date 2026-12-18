import { getReceiptSettings } from '../../receiptSettings'
import { buildColumnPrompt, parseColumnResponse } from '../columnPrompt'
import { callOllama, DEFAULT_MODELS, DEFAULT_OLLAMA_URL } from '../../aiClients'

export const ollamaColumnStrategy = {
  id: 'ollama',
  label: 'Local Ollama (private, runs on your network)',
  // Same trade-off as ollamaText.js in billCategorization/: the model
  // configured for (vision) receipt scanning is reused here too, even
  // though this prompt is plain text.
  isConfigured: () => true,
  async detectColumns(header, sampleRows, heuristicColumns) {
    const { ollamaUrl, ollamaModel } = getReceiptSettings()
    const prompt = buildColumnPrompt(header, sampleRows, heuristicColumns)
    const raw = await callOllama({
      baseUrl: ollamaUrl || DEFAULT_OLLAMA_URL,
      model: ollamaModel || DEFAULT_MODELS.ollama,
      prompt,
    })
    return parseColumnResponse(raw, header.length)
  },
}
