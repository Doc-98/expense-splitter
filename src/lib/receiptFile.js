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

function knownType(file) {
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
