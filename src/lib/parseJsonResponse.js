// Every model call this app makes (receipt extraction, bill-title
// categorization, bank-statement parsing, the CSV column check) asks for a
// bare JSON value back, but models don't always comply exactly: some wrap
// it in a markdown code fence (```json, ```JSON or a bare ```), some add a
// sentence of prose before or after it. This digs the JSON out
// defensively, rather than trusting each provider's instruction-following.
// Shared by every prompt module so they don't quietly drift out of sync on
// this one shared concern.
//
// Tried in order, first that parses wins:
//   1. the whole text as-is (the well-behaved case);
//   2. the contents of the first fenced code block, whatever its language
//      tag (or none) and its case;
//   3. the outermost {...} or [...] span — whichever bracket opens first —
//      for an answer with prose around it (or a fence that never closed).
export function parseJsonResponse(rawText) {
  const text = String(rawText ?? '').trim() || '{}'

  for (const candidate of candidates(text)) {
    try {
      return JSON.parse(candidate)
    } catch {
      // try the next one
    }
  }
  throw new Error("Could not parse the model's response as JSON")
}

function* candidates(text) {
  yield text

  const fenced = text.match(/```[\w-]*[^\S\n]*\n?([\s\S]*?)```/)
  if (fenced) yield fenced[1].trim()

  const objectStart = text.indexOf('{')
  const arrayStart = text.indexOf('[')
  const spans = [
    [objectStart, text.lastIndexOf('}')],
    [arrayStart, text.lastIndexOf(']')],
  ]
    .filter(([start, end]) => start !== -1 && end > start)
    .sort((a, b) => a[0] - b[0])
  for (const [start, end] of spans) yield text.slice(start, end + 1)
}
