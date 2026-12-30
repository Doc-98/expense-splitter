import { Card, Leads } from './SettingsParts'

// Settings > Help and updates: the guide, what's new, about, and the hidden
// section once it's been found, each opening from here.
export default function SettingsHelpSection({ pages, onOpen }) {
  return (
    <Card>
      {pages.map(({ id, label, Icon, status }) => (
        <Leads
          key={id}
          Icon={Icon}
          label={label}
          hint={status}
          data-section={id}
          onClick={() => onOpen(id)}
        />
      ))}
    </Card>
  )
}
