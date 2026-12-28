import AvatarGlyph from './AvatarGlyph'

// A few people as overlapping circles, "+N" for the rest. Decoration beside
// a name that already says what it is, so it's hidden from screen readers.
// `fly` names each face for a page opening with them (pageGrowth.js).
export default function AvatarStack({ people, max = 4, fly = null }) {
  // "+1" would take the room of the person it stands for.
  const shown = people.length > max ? people.slice(0, max - 1) : people
  return (
    <span className="avatar-stack" aria-hidden="true">
      {shown.map((person) => (
        <span key={person.id} className="avatar-stack-item" data-fly={fly?.(person.id)}>
          <AvatarGlyph iconId={person.avatarIcon} name={person.name} size={17} />
        </span>
      ))}
      {people.length > shown.length && <span className="avatar-stack-item">+{people.length - shown.length}</span>}
    </span>
  )
}
