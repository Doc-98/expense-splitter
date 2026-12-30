import { getReceiptSettings } from '../../receiptSettings'
import { buildClassifyPrompt, parseClassifyResponse } from '../classifyPrompt'
import { callClaude, DEFAULT_MODELS } from '../../aiClients'

// Same account/key as receipt scanning (see receiptSettings.js) — this
// isn't a second thing to configure, just a second use for the one
// already-entered key. A plain text prompt, sent through the shared
// transport in aiClients.js.
export const claudeTextStrategy = {
  id: 'claude',
  label: 'Anthropic Claude (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().claudeApiKey),
  async classify(titles, categoryNames, extraContext) {
    const { claudeApiKey, claudeModel } = getReceiptSettings()
    if (!claudeApiKey) throw new Error('No Claude API key saved yet — add one in Settings → Receipt scan.')
    const prompt = buildClassifyPrompt(categoryNames, titles, extraContext)
    const raw = await callClaude({
      apiKey: claudeApiKey,
      model: claudeModel || DEFAULT_MODELS.claude,
      maxTokens: 8000,
      content: prompt,
    })
    return parseClassifyResponse(raw, titles, categoryNames)
  },
}
