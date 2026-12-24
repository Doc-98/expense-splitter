// Judging what Free OCR got out of a photo, { items, total }.

const sumOf = (items) => items.reduce((sum, item) => sum + item.total_price, 0)

const addsUp = ({ items, total }) => total !== null && Math.abs(sumOf(items) - total) < 0.005

// Whether a good part of the receipt may be missing. A misread price or two
// doesn't count: reading it all again wouldn't help, and takes a while.
export function seemsIncomplete({ items, total }) {
  return !items.length || total === null || sumOf(items) < total * 0.7
}

// The receipt cut out, or the whole photo. The whole photo picks up scraps of
// the table as well, so it has to be clearly better.
export function betterReading(cut, whole) {
  if (addsUp(cut) || addsUp(whole)) return addsUp(cut) ? cut : whole
  if (whole.items.length > cut.items.length * 1.2) return whole
  return { items: cut.items, total: cut.total ?? whole.total }
}
