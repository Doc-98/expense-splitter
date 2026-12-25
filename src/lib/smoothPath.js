// Turns straight point-to-point segments into a smooth curve through every
// point: a Catmull-Rom spline written as the cubic Beziers SVG paths use,
// kept monotone so it never leaves the range between two neighbouring
// points. Without that, a flat run of zeros right before a rise made the
// curve swing below zero first, as if money had been un-spent.
//
// climb(i) is how far the curve is heading up or down as it passes point i.
// A peak, a dip or the edge of a flat run is passed level; anywhere else it
// follows the two neighbours, never by more than the smaller step beside it.
function climb(pts, i) {
  const before = i > 0 ? pts[i][1] - pts[i - 1][1] : null
  const after = i < pts.length - 1 ? pts[i + 1][1] - pts[i][1] : null
  if (before === null || after === null) return (before ?? after) / 8
  if (before * after <= 0) return 0
  const wanted = (before + after) / 8
  const limit = Math.min(Math.abs(before), Math.abs(after))
  return Math.sign(wanted) * Math.min(Math.abs(wanted), limit)
}

export function smoothPath(pts) {
  if (pts.length < 2) return ''
  const seg = [`M${pts[0][0]},${pts[0][1]}`]
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] || p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 8
    const c1y = p1[1] + climb(pts, i)
    const c2x = p2[0] - (p3[0] - p1[0]) / 8
    const c2y = p2[1] - climb(pts, i + 1)
    seg.push(`C${c1x},${c1y} ${c2x},${c2y} ${p2[0]},${p2[1]}`)
  }
  return seg.join(' ')
}
