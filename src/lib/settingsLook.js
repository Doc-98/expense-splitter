import { savedLook } from './savedLook'

// How the settings pages are laid out (Settings > Layout), yours and every
// group's. Per device, like the theme.
//   list: an overview with everything as it's set; each row opens a page.
//   strip: a row of names on top, tapped or swiped through.
//   tiles: small pictures; each opens a drawer.
export const SETTINGS_LOOKS = ['list', 'strip', 'tiles']

export const { get: getSettingsLook, set: setSettingsLook } = savedLook('spesa-settings-look', SETTINGS_LOOKS)
