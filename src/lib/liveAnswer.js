// Something several people change at once, and every change to it answers with
// the whole of it as it is now. What's changed here is shown right away and
// saved one after another. Each answer then replaces what was known, with the
// changes still on their way on top: so others' changes show up in between,
// and one that can't be saved simply isn't there any more.
//
// `ask` gets it from the server. `show(answer, waiting)` draws it: undefined
// until it's here, and how many changes are still being saved.
export function createLiveAnswer({ ask, show }) {
  let known
  let waiting = [] // the changes, in the order they were made
  let turn = Promise.resolve()
  let saves = 0 // started and finished: an answer asked for before is too old
  let missed = false

  const draw = () => show(known && waiting.reduce((answer, entry) => entry.change(answer), known), waiting.length)

  async function load() {
    const before = saves
    const answer = await ask()
    if (before !== saves || waiting.length) {
      missed = true
      if (!waiting.length) return load()
      return
    }
    missed = false
    known = answer
    draw()
  }

  // Resolves to what went wrong, or null.
  function save(change, send) {
    const entry = { change }
    waiting.push(entry)
    draw()
    const saved = turn.then(async () => {
      let problem = null
      saves++
      try {
        known = await send()
      } catch (error) {
        problem = error
      }
      saves++
      waiting = waiting.filter((other) => other !== entry)
      draw()
      if (missed && !waiting.length) load().catch(() => {})
      return problem
    })
    turn = saved
    return saved
  }

  return { load, save }
}
