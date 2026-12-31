import { getReceiptSettings } from '../../receiptSettings'
import { buildClassifyPrompt, parseClassifyResponse } from '../classifyPrompt'
import { callGemini, DEFAULT_MODELS } from '../../aiClients'

// Same reasoning as claudeText.js: the receipt-scanning key, a plain text
// prompt, the shared transport in aiClients.js.
export const geminiTextStrategy = {
  id: 'gemini',
  label: 'Google Gemini (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().geminiApiKey),
  async classify(titles, categoryNames, extraContext) {
    const { geminiApiKey, geminiModel } = getReceiptSettings()
    if (!geminiApiKey) throw new Error('No Gemini API key saved yet — add one in Settings → Receipt scan.')
    const prompt = buildClassifyPrompt(categoryNames, titles, extraContext)
    const raw = await callGemini({ apiKey: geminiApiKey, model: geminiModel || DEFAULT_MODELS.gemini, parts: [{ text: prompt }] })
    return parseClassifyResponse(raw, titles, categoryNames)
  },
}
