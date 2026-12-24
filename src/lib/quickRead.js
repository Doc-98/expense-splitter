const PATIENCE_MS = 4000

// Runs a query (`start` makes it) a scan can do without: its rows, or none if it fails or takes
// too long. Never rejects.
export async function quickRead(start) {
  let timer
  try {
    const { data, error } = await Promise.race([
      start(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ data: [] }), PATIENCE_MS)
      }),
    ])
    return (!error && data) || []
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}
