// Turning a chosen file into what the scan services read. Shared by the
// bill page's scan buttons (ScanReceiptButton.jsx) and the new bill page.

// A receipt could plausibly be more than a fresh photo: a PDF emailed by a
// store, or a text/HTML export of a confirmation email.
export const RECEIPT_FILE_ACCEPT = 'image/*,application/pdf,text/plain,text/html'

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
  if (file.type) return file.type
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.html') || name.endsWith('.htm')) return 'text/html'
  if (name.endsWith('.txt')) return 'text/plain'
  return 'image/jpeg'
}
