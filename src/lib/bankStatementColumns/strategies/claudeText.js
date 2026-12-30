import { getReceiptSettings } from '../../receiptSettings'
import { buildColumnPrompt, parseColumnResponse } from '../columnPrompt'
import { callClaude, DEFAULT_MODELS } from '../../aiClients'

// A short plain-text prompt (the header and a few sample rows) and a short
// answer (one index per column); the ceiling leaves room for thinking.
export const claudeColumnStrategy = {
  id: 'claude',
  label: 'Anthropic Claude (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().claudeApiKey),
  async detectColumns(header, sampleRows, heuristicColumns) {
    const { claudeApiKey, claudeModel } = getReceiptSettings()
    if (!claudeApiKey) throw new Error('No Claude API key saved yet — add one in Settings → Receipt scan.')
    const prompt = buildColumnPrompt(header, sampleRows, heuristicColumns)
    const raw = await callClaude({
      apiKey: claudeApiKey,
      model: claudeModel || DEFAULT_MODELS.claude,
      maxTokens: 4000,
      content: prompt,
    })
    return parseColumnResponse(raw, header.length)
  },
}
