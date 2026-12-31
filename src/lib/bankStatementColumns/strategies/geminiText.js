import { getReceiptSettings } from '../../receiptSettings'
import { buildColumnPrompt, parseColumnResponse } from '../columnPrompt'
import { callGemini, DEFAULT_MODELS } from '../../aiClients'

// Same reasoning as claudeText.js in this directory.
export const geminiColumnStrategy = {
  id: 'gemini',
  label: 'Google Gemini (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().geminiApiKey),
  async detectColumns(header, sampleRows, heuristicColumns) {
    const { geminiApiKey, geminiModel } = getReceiptSettings()
    if (!geminiApiKey) throw new Error('No Gemini API key saved yet — add one in Settings → Receipt scan.')
    const prompt = buildColumnPrompt(header, sampleRows, heuristicColumns)
    const raw = await callGemini({
      apiKey: geminiApiKey,
      model: geminiModel || DEFAULT_MODELS.gemini,
      parts: [{ text: prompt }],
      maxOutputTokens: 4000,
    })
    return parseColumnResponse(raw, header.length)
  },
}
