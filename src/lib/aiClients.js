import { describeProviderError, describeNetworkError } from './aiProviderError'
import { readStream } from './aiStream'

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
//
// With `onText`, all three stream: it gets the whole text so far, each time
// more arrives. `signal` stops the call, which then rejects with an AbortError.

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
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([timeout, signal])
  const either = new AbortController()
  for (const one of [timeout, signal]) {
    if (one.aborted) either.abort(one.reason)
    one.addEventListener('abort', () => either.abort(one.reason), { once: true })
  }
  return either.signal
}

function describeTimeout(providerLabel, timeoutMs) {
  return `${providerLabel} took too long to answer (over ${Math.round(timeoutMs / 1000)} seconds). Try again, or switch providers in Settings → Receipt scan.`
}

const describeDrop = (provider) => `The connection to ${provider} dropped before the answer was complete. Try again.`

// What went wrong on the way, as something to show. A caller's own abort (the
// person cancelling) passes through as it is.
function describeFailure(err, provider, timeoutMs, networkMessage) {
  if (err instanceof AiProviderError || err?.name === 'AbortError') return err
  const message = err?.name === 'TimeoutError' ? describeTimeout(provider, timeoutMs) : networkMessage
  return new AiProviderError(message, { provider, cause: err })
}

// With `onData`, the answer is a stream and each piece of it goes there;
// otherwise it's returned whole.
async function postJson(url, { provider, headers, body, timeoutMs = DEFAULT_TIMEOUT_MS, signal, networkMessage, onData }) {
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs, signal),
    })
  } catch (err) {
    throw describeFailure(err, provider, timeoutMs, networkMessage || describeNetworkError(provider))
  }

  if (!response.ok) {
    const errText = await response.text()
    throw new AiProviderError(describeProviderError(provider, response.status, errText), {
      provider,
      status: response.status,
    })
  }

  try {
    return await (onData ? readStream(response, onData) : response.json())
  } catch (err) {
    const unreadable = err instanceof SyntaxError
    const message = unreadable ? `What came back from ${provider} couldn't be read. Try again, or check it in Settings → Receipt scan.` : describeDrop(provider)
    throw describeFailure(err, provider, timeoutMs, message)
  }
}

// An error that came inside a stream, after it had started well.
function streamError(provider, status, event) {
  return new AiProviderError(describeProviderError(provider, status, JSON.stringify(event)), { provider, status })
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

// The errors Claude can send mid-stream, by the status they'd have had.
const CLAUDE_ERRORS = { overloaded_error: 529, rate_limit_error: 429 }

// `schema`, in all three: a JSON Schema the answer has to follow.
//
// `content` is a Messages API content value: a plain prompt string, or an
// array of blocks (an image/document block ahead of the prompt text).
export async function callClaude({ apiKey, model = DEFAULT_MODELS.claude, content, maxTokens, schema, timeoutMs, signal, onText }) {
  const outputConfig = {
    ...(model === DEFAULT_MODELS.claude && { effort: CLAUDE_EFFORT }),
    ...(schema && { format: { type: 'json_schema', schema } }),
  }
  const streamed = { stop_reason: null, content: [] }
  function onData(event) {
    if (event.type === 'error') throw streamError('Claude', CLAUDE_ERRORS[event.error?.type] || 500, event)
    if (event.type === 'message_delta') streamed.stop_reason = event.delta.stop_reason
    if (event.delta?.type !== 'text_delta') return
    if (!streamed.content.length) streamed.content.push({ type: 'text', text: '' })
    streamed.content[0].text += event.delta.text
    onText(streamed.content[0].text)
  }
  const answer = await postJson('https://api.anthropic.com/v1/messages', {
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
      ...(onText && { stream: true }),
    },
    timeoutMs,
    signal,
    onData: onText && onData,
  })
  if (onText && !streamed.stop_reason) throw new AiProviderError(describeDrop('Claude'), { provider: 'Claude' })
  const data = onText ? streamed : answer
  const problem = CLAUDE_STOPS[data.stop_reason]
  if (problem) throw unusable('Claude', problem)
  return data.content?.find((block) => block.type === 'text')?.text
}

// `parts` is Gemini's parts array (inline_data and/or text parts). Every
// caller here wants JSON back, so that is always asked for;
// `maxOutputTokens` only when a caller needs a specific ceiling.
export async function callGemini({ apiKey, model = DEFAULT_MODELS.gemini, parts, maxOutputTokens, schema, timeoutMs, signal, onText }) {
  const generationConfig = schema
    ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } }
    : { responseMimeType: 'application/json' }
  if (maxOutputTokens) generationConfig.maxOutputTokens = maxOutputTokens
  const textOf = (candidate) =>
    (candidate?.content?.parts || [])
      .filter((part) => part.text && !part.thought)
      .map((part) => part.text)
      .join('') || undefined
  let streamedText = ''
  let last = null // the candidate that said why it ended
  let promptFeedback
  function onData(event) {
    if (event.error) throw streamError('Gemini', event.error.code || 500, event)
    promptFeedback ??= event.promptFeedback
    const candidate = event.candidates?.[0]
    if (candidate?.finishReason) last = candidate
    const more = textOf(candidate)
    if (more) onText((streamedText += more))
  }
  const method = onText ? 'streamGenerateContent?alt=sse' : 'generateContent'
  const data = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`, {
    provider: 'Gemini',
    headers: { 'x-goog-api-key': apiKey },
    body: { contents: [{ parts }], generationConfig },
    timeoutMs,
    signal,
    onData: onText && onData,
  })
  if (onText && !last && !promptFeedback?.blockReason) throw new AiProviderError(describeDrop('Gemini'), { provider: 'Gemini' })
  const answer = onText ? last : data.candidates?.[0]
  if (answer?.finishReason === 'MAX_TOKENS') throw unusable('Gemini', 'cut')
  const text = onText ? streamedText || undefined : textOf(answer)
  const blocked = (onText ? promptFeedback : data.promptFeedback)?.blockReason
  if (!text && (blocked || (answer?.finishReason && answer.finishReason !== 'STOP'))) {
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
  onText,
}) {
  const message = { role: 'user', content: prompt }
  if (images) message.images = images
  const streamed = { message: { content: '' }, done: false }
  function onData(event) {
    if (event.error) throw streamError('Ollama', 500, event)
    streamed.done ||= event.done
    streamed.done_reason ??= event.done_reason
    if (!event.message?.content) return
    streamed.message.content += event.message.content
    onText(streamed.message.content)
  }
  const answer = await postJson(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
    provider: 'Ollama',
    body: { model, messages: [message], stream: Boolean(onText), format: schema || 'json' },
    timeoutMs,
    signal,
    onData: onText && onData,
    // Ollama blocks cross-origin browser requests by default — by far the
    // most likely reason a request never gets an answer at all, so it gets
    // a specific, actionable message rather than a generic network error.
    networkMessage:
      `Could not reach Ollama at ${baseUrl}. Make sure it's running, and that ` +
      `OLLAMA_ORIGINS is set to allow this app's address — Ollama blocks browser ` +
      `requests from other origins by default. See Settings → Receipt scan for details.`,
  })
  if (onText && !streamed.done) throw new AiProviderError(describeDrop('Ollama'), { provider: 'Ollama' })
  const data = onText ? streamed : answer
  if (data.done_reason === 'length') throw unusable('Ollama', 'cut')
  return data.message?.content
}
