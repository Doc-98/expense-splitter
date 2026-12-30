import AvatarPicker from './AvatarPicker'
import { takenAvatarIcons } from '../lib/avatarClashes'
import { Note } from './SettingsParts'

// Picks someone's avatar in this group (Group settings > People). Leaves out
// icons someone else in the group already has. "Nothing chosen" means the
// account's own default for a member, their initial for a guest. `isYou` only
// changes that tile's label.
export function MemberAvatarPanel({ member, roster, onPick, isYou = false, disabled = false }) {
  const hidden = takenAvatarIcons(roster, member.id)
  return (
    <div className="set-big-avatars">
      <fieldset disabled={disabled} className="offline-fieldset">
        <AvatarPicker
          value={member.groupAvatarIcon}
          onChange={(iconId) => onPick(member, iconId)}
          name={member.name}
          hiddenIds={hidden}
          defaultIconId={member.defaultAvatarIcon}
          noneLabel={member.isGuest ? 'No icon — their initial' : isYou ? 'Your account default' : 'Their account default'}
        />
      </fieldset>
      {hidden.size > 0 && <Note className="is-centred">Avatars someone else here already has aren&rsquo;t shown.</Note>}
    </div>
  )
}
