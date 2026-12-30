import { getReceiptSettings } from '../../receiptSettings'
import { buildBankStatementPrompt, extractBankTransactions } from '../extractionPrompt'
import { callClaude, DEFAULT_MODELS, LONG_TIMEOUT_MS } from '../../aiClients'

// A full statement's worth of transactions is a much longer JSON response
// than a receipt's handful of items. Even 8000 turned out tight for a
// genuinely busy statement (a full month of daily-card-use transactions
// can run well past that many tokens of JSON), so this is set with real
// headroom rather than just past the common case — and a long answer takes
// a while to generate, hence LONG_TIMEOUT_MS rather than the default.
const MAX_TOKENS = 16000

// Same account/key as receipt scanning and bill-categorization (see
// receiptSettings.js) — a second use for the one already-entered key, not
// a second thing to configure. Always sends the statement as a PDF
// document block ahead of the prompt.
export const claudeDocStrategy = {
  id: 'claude',
  label: 'Anthropic Claude (your API key)',
  isConfigured: () => Boolean(getReceiptSettings().claudeApiKey),
  parse: async (pdfBase64) => {
    const { claudeApiKey, claudeModel } = getReceiptSettings()
    if (!claudeApiKey) {
      throw new Error('No Claude API key saved yet — add one in Settings → Receipt scan.')
    }
    const text = await callClaude({
      apiKey: claudeApiKey,
      model: claudeModel || DEFAULT_MODELS.claude,
      maxTokens: MAX_TOKENS,
      timeoutMs: LONG_TIMEOUT_MS,
      content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 } },
        { type: 'text', text: buildBankStatementPrompt() },
      ],
    })
    return extractBankTransactions(text)
  },
}
