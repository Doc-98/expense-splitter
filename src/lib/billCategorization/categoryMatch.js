// Every bill this app has ever imported from Splitwise carries its
// original category in the note, verbatim — ImportBills.jsx writes
// "Imported from Splitwise (Category)" (or just "Imported from Splitwise"
// when Splitwise's own row had none) for every single one. That's a free,
// human-assigned signal already sitting on 1000+ real bills for anyone
// migrating a long history — this pulls it back out.
const SPLITWISE_NOTE_PATTERN = /Imported from Splitwise \(([^)]+)\)/

export function extractSplitwiseCategoryFromNote(note) {
  if (!note) return null
  const match = note.match(SPLITWISE_NOTE_PATTERN)
  return match ? match[1].trim() : null
}

// What Splitwise calls its categories, and what that may be called here, best
// first. The names are this app's own defaults (src/lib/categories.js) and a
// few that groups often add.
const CALLED_HERE = {
  'dining out': ['eating out'],
  restaurant: ['eating out'],
  restaurants: ['eating out'],
  liquor: ['drinks', 'groceries'],
  entertainment: ['other'],
  home: ['household'],
  'home supplies': ['household'],
  rent: ['bills & utilities'],
  mortgage: ['bills & utilities'],
  life: ['other'],
  gifts: ['gifts & parties'],
  insurance: ['bills & utilities'],
  'medical expenses': ['health'],
  taxes: ['bills & utilities'],
  transportation: ['transport'],
  hotel: ['travel', 'travels', 'trips', 'holidays'],
  plane: ['travel', 'travels', 'trips', 'holidays'],
  utilities: ['bills & utilities'],
  cleaning: ['household'],
  heat: ['bills & utilities'],
}

// Where Splitwise itself puts each one, for when nothing here is called like it.
const PART_OF = Object.fromEntries(
  Object.entries({
    entertainment: ['games', 'movies', 'music', 'sports'],
    home: ['electronics', 'furniture', 'household supplies', 'maintenance', 'pets', 'services'],
    life: ['childcare', 'clothing', 'education', 'gifts'],
    transportation: ['bicycle', 'bus/train', 'car', 'gas/fuel', 'hotel', 'parking', 'plane', 'taxi'],
    utilities: ['electricity', 'heat/gas', 'trash', 'tv/phone/internet', 'water'],
  }).flatMap(([whole, parts]) => parts.map((part) => [part, whole]))
)

const plain = (name) => (name || '').trim().toLowerCase()

// "General" is what Splitwise files a bill under when nobody chose anything.
export const isUnsorted = (rawName) => ['', 'general'].includes(plain(rawName))

// `rawName` is whatever text names a category: Splitwise's own, or the AI's
// raw suggestion. Only ever one of `categories`, or null: nothing is invented.
// The same name first, then what Splitwise's name may be called here, then
// the same two for the part of Splitwise's list it's in.
export function matchCategoryByName(rawName, categories) {
  // "Home - Other" is the rest of Home.
  const name = plain(rawName).replace(/ - other$/, '')
  if (!name) return null
  const byName = new Map(categories.map((c) => [plain(c.name), c]))
  const whole = PART_OF[name]
  for (const called of [plain(rawName), name, ...(CALLED_HERE[name] ?? []), whole, ...(CALLED_HERE[whole] ?? [])]) {
    if (byName.has(called)) return byName.get(called)
  }
  return null
}
