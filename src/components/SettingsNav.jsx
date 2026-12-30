// The guide's own side menu on /guide: a rail of icons, whose names show once
// the button at the top expands it. It never closes entirely, so every group
// of topics stays one tap away.
export default function SettingsNav({ sections, activeId, onSelect }) {
  return (
    <nav className="settings-nav">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`nav-item${s.id === activeId ? ' active' : ''}`}
          onClick={() => onSelect(s.id)}
          title={s.label}
        >
          <s.Icon size={18} />
          <span className="label">{s.label}</span>
        </button>
      ))}
    </nav>
  )
}
