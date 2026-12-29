import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { lastShownAmount, rememberAmount } from '../lib/rollingAmounts'

const DIGITS = '0123456789'

const withZeros = (text) => text.replace(/\d/g, '0')

// An amount whose digits roll to their new value like an odometer.
//
// `text` is the formatted amount. `name` identifies the figure across visits
// (see rollingAmounts.js); a named figure seen for the first time counts up from
// zero. `hold` keeps the old value on screen for now, while something covers
// it. `fromZero` counts up every time it appears, not only the first (the
// stats ring, which draws itself along with it). `fly` names it for a page
// opening with it (pageGrowth.js). Screen readers get the plain text and
// never the moving digits.
export default function RollingAmount({ text, name = null, hold = false, fromZero = false, fly, className = '' }) {
  const [shown, setShown] = useState(() => {
    if (prefersReducedMotion()) return text
    if (fromZero) return withZeros(text)
    return name ? (lastShownAmount(name) ?? withZeros(text)) : text
  })
  useEffect(() => {
    if (hold) return
    if (name) rememberAmount(name, text)
    // A frame later, so the digits have a place to roll from.
    const frame = requestAnimationFrame(() => setShown(text))
    return () => cancelAnimationFrame(frame)
  }, [text, name, hold])

  const characters = Array.from(shown)
  return (
    <span className={`rolling ${className}`} data-fly={fly}>
      <span className="visually-hidden">{text}</span>
      <span className="rolling-digits" aria-hidden="true">
        {characters.map((character, i) => {
          // Counted from the right, so the cents stay the cents when the
          // amount grows a digit.
          const place = characters.length - i
          if (!DIGITS.includes(character)) return <span key={`s${place}`}>{character}</span>
          // The column holds ten digits: a tenth of it for each.
          return (
            <span key={`d${place}`} className="rolling-digit">
              <span
                className="rolling-column"
                style={{ transform: `translateY(-${character}0%)`, transitionDelay: `${place * 0.03}s` }}
              >
                {Array.from(DIGITS, (digit) => (
                  <span key={digit}>{digit}</span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}
