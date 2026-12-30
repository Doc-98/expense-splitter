import { useCurrency } from '../context/CurrencyContext'
import { memberInitial } from '../lib/memberInitial'

// Where the four others sit around the receipt, clockwise from the bottom left.
const OTHERS = [
  ['M', 150],
  ['L', 215],
  ['S', 325],
  ['G', 30],
].map(([letter, degrees]) => {
  const turn = (degrees * Math.PI) / 180
  return { letter, x: 138 * Math.cos(turn), y: 130 * Math.sin(turn) }
})
const LINES = [45, 34, 49, 38]

// The picture on the sign-in page: a receipt, the people it's split between,
// and an empty place that becomes you as you type your name. `asking`: the
// place says it's yours, before there's a name.
export function DoorPicture({ name = '', asking = false, ref }) {
  const { format } = useCurrency()
  const you = name.trim()
  const share = format(12)
  return (
    <div className="door-picture" aria-hidden="true" ref={ref}>
      <div className="door-receipt">
        <div className="slip-paper">
          <div className="slip-sheet">
            <span className="door-receipt-title">Pizza night</span>
            {LINES.map((width) => (
              <span key={width} className="door-receipt-line">
                <i style={{ '--w': width }} />
                <i style={{ '--w': 18 }} />
              </span>
            ))}
            <span className="door-receipt-total mono">{format(60)}</span>
          </div>
        </div>
      </div>
      {OTHERS.map(({ letter, x, y }, i) => (
        <span key={letter} className="door-seat" style={{ '--x': x, '--y': y, '--order': i }}>
          <span className="face">{letter}</span>
          <span className="door-share mono">{share}</span>
        </span>
      ))}
      <span className="door-seat is-yours" style={{ '--x': 0, '--y': 130, '--order': 4 }}>
        <span className={`face ${you ? 'is-you' : 'is-open'}`} data-seat>
          {you ? memberInitial(you) : '?'}
        </span>
        {you || asking ? <span className="door-seat-name">{you || 'You'}</span> : <span className="door-share mono">{share}</span>}
      </span>
    </div>
  )
}

// The page around it: the name of the app low on the page, and what to do.
// `away`: the words make room for the drawer that's open.
export default function FrontDoor({ picture = null, away = false, drawer = null, children }) {
  return (
    <div className="door">
      <div className={`door-column ${picture ? '' : 'has-no-picture'}`}>
        {picture}
        <main className={`door-words ${away ? 'is-away' : ''}`}>
          <h1 className="door-title">Spesa</h1>
          <p className="door-line">Split receipts with your people.</p>
          {children}
        </main>
      </div>
      {drawer}
    </div>
  )
}
