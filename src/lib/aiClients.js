import { describeProviderError, describeNetworkError } from './aiProviderError'

// The one place this app talks HTTP to an AI provider. Every feature that
// asks a model something — receipt scanning (receipt-parsing/), bill
// categorization (billCategorization/), bank-statement PDF parsing
// (bank-statement-parsing/) and the CSV column double-check
// (bankStatementColumns/) — builds its own prompt and parses its own
// answer, but sends it through callClaude/callGemini/callOllama below, so
// headers, timeouts and error wording can't drift apart between them.
//
// All three return the model's raw text answer (or undefined when the
// response has none); turning that into items/transactions/categories
// stays with each feature's own prompt module.

// Shared with receiptSettings.js's DEFAULTS, so a fresh install and a
// strategy whose setting was cleared fall back to the same model.
export const DEFAULT_MODELS = {
  claude: 'claude-sonnet-5-6',
  gemini: 'gemini-3.5-flash-lite',
  ollama: 'qwen2.5vl',
}

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434'

// How long a call may take before it's abandoned with a clear message,
// rather than leaving a spinner up forever on a dropped connection. A
// minute is generous for a receipt or a batch of titles on a cloud model;
// callers with genuinely long answers (a whole bank statement) or slow
// hardware (a local Ollama model on a laptop CPU) pass their own.
export const DEFAULT_TIMEOUT_MS = 60_000
export const LONG_TIMEOUT_MS = 180_000

const ANTHROPIC_VERSION = '2023-06-01'

// Carries the HTTP status alongside the person-readable message, so a
// caller can tell "this will fail every time until settings change" (a bad
// key, a model that doesn't exist, a rate limit) from a one-off failure
// worth retrying or skipping — see isFatalAiError.
export class AiProviderError extends Error {
  constructor(message, { provider, status = null, cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'AiProviderError'
    this.provider = provider
    this.status = status
  }
}

const FATAL_STATUSES = new Set([401, 403, 404, 429])

// True for errors that will repeat on every further call with the same
// settings: a rejected key (401/403), a model name the provider doesn't
// know (404), or a rate limit (429). Batch callers stop and report these
// instead of quietly treating each batch as "no answer".
export function isFatalAiError(err) {
  return err instanceof AiProviderError && FATAL_STATUSES.has(err.status)
}

function timeoutSignal(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeout
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([timeout, signal]) : signal
}

function describeTimeout(providerLabel, timeoutMs) {
  return `${providerLabel} took too long to answer (over ${Math.round(timeoutMs / 1000)} seconds). Try again, or switch providers in Scan settings.`
}

async function postJson(url, { provider, headers, body, timeoutMs = DEFAULT_TIMEOUT_MS, signal, networkMessage }) {
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs, signal),
    })
  } catch (err) {
    if (err?.name === 'TimeoutError') {
      throw new AiProviderError(describeTimeout(provider, timeoutMs), { provider, cause: err })
    }
    // A caller's own abort (the person cancelling) passes through as-is.
    if (err?.name === 'AbortError') throw err
    throw new AiProviderError(networkMessage || describeNetworkError(provider), { provider, cause: err })
  }

  if (!response.ok) {
    const errText = await response.text()
    throw new AiProviderError(describeProviderError(provider, response.status, errText), {
      provider,
      status: response.status,
    })
  }

  return response.json()
}

// An answer that arrived but can't be used. Each provider says so in its own
// way; without this check a cut-off answer reads as "nothing found".
function unusable(provider, why) {
  const messages = {
    cut: `${provider}'s answer was cut off because it got too long. Try again, or with a smaller file.`,
    refused: `${provider} wouldn't read this one. Try another service.`,
    garbled: `${provider}'s answer came out garbled. Try again.`,
  }
  return new AiProviderError(messages[why], { provider })
}

// Every call here copies or sorts what it's given, so a little thinking is
// enough, and thinking counts towards both the cost and `maxTokens`. Only for
// the default model: one typed in by hand may not accept the setting.
const CLAUDE_EFFORT = 'low'

const CLAUDE_STOPS = { max_tokens: 'cut', refusal: 'refused', schema_enforcement_failed: 'garbled' }

// `schema`, in all three: a JSON Schema the answer has to follow.
//
// `content` is a Messages API content value: a plain prompt string, or an
// array of blocks (an image/document block ahead of the prompt text).
export async function callClaude({ apiKey, model = DEFAULT_MODELS.claude, content, maxTokens, schema, timeoutMs, signal }) {
  const outputConfig = {
    ...(model === DEFAULT_MODELS.claude && { effort: CLAUDE_EFFORT }),
    ...(schema && { format: { type: 'json_schema', schema } }),
  }
  const data = await postJson('https://api.anthropic.com/v1/messages', {
    provider: 'Claude',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      // Anthropic's explicit opt-in for calling their API directly from a
      // browser — without this, the request is rejected before it even
      // reaches the model. Fine here specifically because it's the user's
      // own key, entered by them, used only from their own browser — not a
      // shared secret serving every visitor of a deployed app.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: {
      model,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content }],
      ...(Object.keys(outputConfig).length && { output_config: outputConfig }),
    },
    timeoutMs,
    signal,
  })
  const problem = CLAUDE_STOPS[data.stop_reason]
  if (problem) throw unusable('Claude', problem)
  return data.content?.find((block) => block.type === 'text')?.text
}

// `parts` is Gemini's parts array (inline_data and/or text parts). Every
// caller here wants JSON back, so that is always asked for;
// `maxOutputTokens` only when a caller needs a specific ceiling.
export async function callGemini({ apiKey, model = DEFAULT_MODELS.gemini, parts, maxOutputTokens, schema, timeoutMs, signal }) {
  const generationConfig = schema
    ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } }
    : { responseMimeType: 'application/json' }
  if (maxOutputTokens) generationConfig.maxOutputTokens = maxOutputTokens
  const data = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    provider: 'Gemini',
    headers: { 'x-goog-api-key': apiKey },
    body: { contents: [{ parts }], generationConfig },
    timeoutMs,
    signal,
  })
  const answer = data.candidates?.[0]
  if (answer?.finishReason === 'MAX_TOKENS') throw unusable('Gemini', 'cut')
  const text = answer?.content?.parts?.find((part) => part.text && !part.thought)?.text
  if (!text && (data.promptFeedback?.blockReason || (answer?.finishReason && answer.finishReason !== 'STOP'))) {
    throw unusable('Gemini', 'refused')
  }
  return text
}

// A local model, often on modest hardware — LONG_TIMEOUT_MS by default
// rather than the cloud providers' minute.
export async function callOllama({
  baseUrl = DEFAULT_OLLAMA_URL,
  model = DEFAULT_MODELS.ollama,
  prompt,
  images,
  schema,
  timeoutMs = LONG_TIMEOUT_MS,
  signal,
}) {
  const message = { role: 'user', content: prompt }
  if (images) message.images = images
  const data = await postJson(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
    provider: 'Ollama',
    body: { model, messages: [message], stream: false, format: schema || 'json' },
    timeoutMs,
    signal,
    // Ollama blocks cross-origin browser requests by default — by far the
    // most likely reason a request never gets an answer at all, so it gets
    // a specific, actionable message rather than a generic network error.
    networkMessage:
      `Could not reach Ollama at ${baseUrl}. Make sure it's running, and that ` +
      `OLLAMA_ORIGINS is set to allow this app's address — Ollama blocks browser ` +
      `requests from other origins by default. See Scan settings for details.`,
  })
  if (data.done_reason === 'length') throw unusable('Ollama', 'cut')
  return data.message?.content
}
