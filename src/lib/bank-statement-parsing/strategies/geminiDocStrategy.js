import { getReceiptSettings } from '../../receiptSettings'
import { buildBankStatementPrompt, extractBankTransactions } from '../extractionPrompt'
import { callGemini, DEFAULT_MODELS, LONG_TIMEOUT_MS } from '../../aiClients'

// Same account/key as receipt scanning (see receiptSettings.js). Gemini
// treats a PDF as just another inline_data blob. The output ceiling
// matches claudeDocStrategy.js's own generous one — Gemini's implicit
// per-model default isn't guaranteed to be enough for a full statement's
// worth of transactions — and so does the longer timeout.
export const geminiDocStrategy = {
  id: 'gemini',
  label: 'Google Gemini (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().geminiApiKey),
  parse: async (pdfBase64) => {
    const { geminiApiKey, geminiModel } = getReceiptSettings()
    if (!geminiApiKey) {
      throw new Error('No Gemini API key saved yet — add one in Settings → Receipt scan.')
    }
    const raw = await callGemini({
      apiKey: geminiApiKey,
      model: geminiModel || DEFAULT_MODELS.gemini,
      maxOutputTokens: 16000,
      timeoutMs: LONG_TIMEOUT_MS,
      parts: [
        { inline_data: { mime_type: 'application/pdf', data: pdfBase64 } },
        { text: buildBankStatementPrompt() },
      ],
    })
    return extractBankTransactions(raw)
  },
}
