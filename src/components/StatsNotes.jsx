// What the figures on a stats page do and don't count, folded away at the
// bottom: worth having, not worth reading every time.
export default function StatsNotes({ children }) {
  return (
    <details className="stats-notes">
      <summary>How these numbers are counted</summary>
      {children}
    </details>
  )
}
