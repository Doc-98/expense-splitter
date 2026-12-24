// Reads an answer that comes in pieces, each a line of JSON: Claude and Gemini
// put "data:" before it (server-sent events), Ollama doesn't. `onData` gets
// each piece parsed; if it throws, the rest is dropped.
export async function readStream(response, onData) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  const take = (line) => {
    const json = line.replace(/^data:/, '').trim()
    if (json.startsWith('{')) onData(JSON.parse(json))
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      const lines = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split('\n')
      rest = done ? '' : lines.pop()
      lines.forEach(take)
      if (done) return
    }
  } finally {
    // Lets go of the connection when something above failed.
    reader.cancel().catch(() => {})
  }
}
