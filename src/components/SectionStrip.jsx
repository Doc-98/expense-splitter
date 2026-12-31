import { useGlide } from '../lib/useGlide'

// Sections by name in a row to scroll, the open one in a pill that glides.
export default function SectionStrip({ label, sections, activeId, onOpen }) {
  const { rowRef, glideRef } = useGlide('[aria-current]')
  return (
    <nav className="set-strip" aria-label={label} ref={rowRef}>
      <span className="set-glide" aria-hidden="true" ref={glideRef} />
      {sections.map(({ id, label: name, Icon, fly }) => (
        <button key={id} type="button" aria-current={id === activeId ? 'page' : undefined} onClick={() => onOpen(id)}>
          <Icon size={18} data-fly={fly} />
          {name}
        </button>
      ))}
    </nav>
  )
}
