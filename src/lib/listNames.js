const MOST_NAMES = 6
const list = new Intl.ListFormat('en-GB', { type: 'conjunction' })

// "Marta, Luca and Sofia", and past a few "…, Giulia and 5 others".
export function listNames(names) {
  if (names.length <= MOST_NAMES) return list.format(names)
  const shown = names.slice(0, MOST_NAMES - 1)
  return list.format([...shown, `${names.length - shown.length} others`])
}
