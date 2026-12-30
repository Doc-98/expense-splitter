import { DEFAULT_CATEGORIES } from '../lib/categories'
import { categoryColor } from '../lib/categoryPalette'
import AvatarGlyph from './AvatarGlyph'
import { BellIcon } from './icons'

// The small pictures on the settings pages' tiles: how each section is set
// right now. The tile's own words say the same, so they're only decoration.

export function PagePicture() {
  return (
    <span className="set-pic-page">
      <span />
      <span />
      <span />
    </span>
  )
}

export function BubblePicture({ isOn }) {
  return (
    <span className={`set-pic-bubble ${isOn ? '' : 'is-off'}`}>
      <BellIcon size={18} />
      <span>{isOn ? 'New bill' : 'Quiet'}</span>
    </span>
  )
}

// One bar per budget, as full as it's spent; four empty ones without any.
export function BarsPicture({ bars }) {
  const shown = [...bars, ...Array(4).fill(null)].slice(0, 4)
  return (
    <span className="set-pic-bars">
      {shown.map((bar, i) => (
        <span key={i}>
          {bar && <span style={{ height: `${bar.share * 100}%`, background: categoryColor(bar.color ?? defaultColor(bar.name)) }} />}
        </span>
      ))}
    </span>
  )
}
const defaultColor = (name) => DEFAULT_CATEGORIES.find((c) => c.name.toLowerCase() === name?.toLowerCase())?.color

export function DotsPicture({ categories }) {
  return (
    <span className="set-pic-dots">
      {categories.slice(0, 8).map((c) => (
        <span key={c.id} style={{ background: categoryColor(c.color) }} />
      ))}
    </span>
  )
}

// Circles over each other, "+N" for those that don't fit.
export function FacesPicture({ people, max, big = false }) {
  const shown = people.length > max ? people.slice(0, max - 1) : people
  return (
    <span className={`set-pic-faces ${big ? 'is-big' : ''}`}>
      {shown.map((person) => (
        <span key={person.id} className={`face ${person.isGuest ? 'is-guest' : ''}`}>
          <AvatarGlyph iconId={person.avatarIcon} name={person.name} size={big ? 22 : 18} />
        </span>
      ))}
      {people.length > shown.length && <span className="face">+{people.length - shown.length}</span>}
    </span>
  )
}

// The day something's next due, as a leaf off a calendar.
export function DayLeaf({ date }) {
  const day = date && new Date(`${String(date).slice(0, 10)}T00:00:00`)
  return (
    <span className="set-day-leaf" aria-hidden="true">
      <span>{day ? day.toLocaleDateString(undefined, { month: 'short' }) : '–'}</span>
      <b className="mono">{day ? day.getDate() : '–'}</b>
    </span>
  )
}
