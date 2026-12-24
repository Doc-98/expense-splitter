// Turning a chosen file into what the scan services read. Shared by the
// bill page's scan buttons (ScanReceiptButton.jsx) and the new bill page.

// A receipt could plausibly be more than a fresh photo: a PDF emailed by a
// store, or a text/HTML export of a confirmation email.
export const RECEIPT_FILE_ACCEPT = 'image/*,application/pdf,text/plain,text/html'

const TYPE_BY_EXTENSION = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['heic', 'image/heic'],
  ['heif', 'image/heif'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['tif', 'image/tiff'],
  ['tiff', 'image/tiff'],
  ['pdf', 'application/pdf'],
  ['txt', 'text/plain'],
  ['htm', 'text/html'],
  ['html', 'text/html'],
])

// Undefined when neither the browser nor the file's name says.
export function knownType(file) {
  const extension = /[^.]\.([^.]+)$/.exec(file.name.toLowerCase())?.[1]
  return file.type || TYPE_BY_EXTENSION.get(extension)
}

// Why a file dropped or chosen on a computer can't be a receipt, or null
// when it can. Stricter than guessMediaType() below: a dropped file hasn't
// been through any `accept` filter.
export function receiptFileProblem(file) {
  // An SVG is a drawing, not a photo: no scan service takes one.
  const readable = /^(image\/(?!svg).+|application\/pdf|text\/(plain|html))$/.test(knownType(file))
  return readable ? null : unreadable(file.name)
}

export function unreadable(name) {
  return `Can't read “${name}”. Use a photo, a PDF, or a text or web page file.`
}

export const MAX_RECEIPTS = 10

// Sorts out what was just chosen or dropped: the files that can be added,
// and a message about the ones that can't (null when all is well). `room`
// is how many more fit. `check` is for computers: a phone sometimes hands
// over a good file with no type at all. `isWrong` marks what only a drop
// can tell, a folder.
export function pickReceiptFiles(files, { room = MAX_RECEIPTS, check = true, isWrong = () => false } = {}) {
  const wrong = files.filter((file, i) => isWrong(i) || (check && receiptFileProblem(file)))
  const good = files.filter((file) => !wrong.includes(file))
  const extra = Math.max(0, good.length - room)
  const messages = []
  if (wrong.length === 1) messages.push(unreadable(wrong[0].name))
  if (wrong.length > 1) {
    const names = wrong.slice(0, 2).map((file) => `“${file.name}”`)
    const more = wrong.length - names.length
    messages.push(`Can't read ${names.join(more ? ', ' : ' and ')}${more ? ` and ${more} more` : ''}. Use photos, PDFs, or text or web page files.`)
  }
  if (extra) messages.push(`You can add up to ${MAX_RECEIPTS} receipts at a time, so ${extra} ${extra === 1 ? 'was' : 'were'} left out.`)
  return { files: good.slice(0, room), problem: messages.join(' ') || null }
}

// Two of those messages in one, null when there's neither.
export function joinProblems(...problems) {
  return problems.filter(Boolean).join(' ') || null
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(new Error("Couldn't open that file. Try choosing it again."))
    reader.readAsDataURL(file)
  })
}

// Most browsers set File#type correctly for anything picked through an
// `accept`-filtered input, but it's not guaranteed: some mobile share
// sheets hand over a file with an empty type. Falls back to the extension,
// and finally to "it's a photo" (a camera capture always has a real type
// already, so this last resort only ever matters when browsing).
export function guessMediaType(file) {
  return knownType(file) || 'image/jpeg'
}
