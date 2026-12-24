// Deliberately plain localStorage, not a database table: this is a
// per-device preference (which strategy to try, and — for BYOK — a key that
// belongs to this person alone), and keeping it off the server means there's
// nothing here for a self-hosted instance's owner to secure or leak.

import { DEFAULT_MODELS, DEFAULT_OLLAMA_URL } from './aiClients'

const STORAGE_KEY = 'spesa-receipt-settings'

const MODEL_KEYS = ['geminiModel', 'claudeModel', 'ollamaModel']

// Every setting used to be saved along with any change, so a default model of
// the past looks like one somebody chose. Settings from before `version` was
// kept lose these once, and get the current default.
const SETTINGS_VERSION = 2
const PAST_DEFAULT_MODELS = { geminiModel: 'gemini-2.5-flash', claudeModel: 'claude-sonnet-5' }

const DEFAULTS = {
  strategyId: 'spatial', // always-available, zero-config fallback
  // The service last picked on the new bill page. Kept apart from
  // strategyId, which also decides who reads bank statements and suggests
  // categories: choosing another service for one receipt mustn't change those.
  lastScanStrategyId: null,
  geminiApiKey: '',
  geminiModel: DEFAULT_MODELS.gemini,
  claudeApiKey: '',
  claudeModel: DEFAULT_MODELS.claude,
  ollamaUrl: DEFAULT_OLLAMA_URL,
  ollamaModel: DEFAULT_MODELS.ollama,
  ocrLanguage: 'eng+ita',
  // Free-text, entirely optional — read by the bill-categorization wizard
  // (see billCategorization/classifyPrompt.js) alongside every title batch
  // it sends. Exists because the model has nothing to go on beyond the
  // titles and category names themselves: it doesn't know what language a
  // household's bills are typically written in, which of its own words are
  // ambiguous between languages ("gas" reads as fuel in English but is
  // often a gas *utility* bill in Italian), or which one-word titles are
  // shorthand for a recurring bill. A household fills this in once and it
  // applies to every group's run, not just one.
  categorizeHint: '',
  // Whether a CSV/Excel bank statement import should ask the configured AI
  // service to double-check its own free, offline column match (see
  // bankStatementColumns/) — on by default, since it's a pure double-check
  // that never applies silently (see bankStatementTabular.js), but some
  // people would rather opt out entirely: unlike the PDF import path,
  // which needs AI by design, CSV/Excel's own heuristic already works
  // standalone, so someone temporarily out of API quota (or who'd simply
  // rather not send transaction data to a third party for this) can turn
  // this one thing off without losing CSV/Excel import altogether.
  bankStatementAiColumnCheck: true,
}

export function getReceiptSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const { version, ...saved } = JSON.parse(raw)
    if (!version) {
      for (const [key, model] of Object.entries(PAST_DEFAULT_MODELS)) if (saved[key] === model) delete saved[key]
    }
    return { ...DEFAULTS, ...saved }
  } catch {
    return { ...DEFAULTS }
  }
}

export function setReceiptSettings(partial) {
  const next = { ...getReceiptSettings(), ...partial }
  // A default model isn't saved, so it can change in a later release.
  const saved = { ...next, version: SETTINGS_VERSION }
  for (const key of MODEL_KEYS) if (saved[key] === DEFAULTS[key]) delete saved[key]
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Storage full or blocked: the change still applies to this visit.
  }
  return next
}
