import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useCurrency } from '../context/CurrencyContext'
import { useTheme } from '../context/ThemeContext'
import { APP_VERSION } from '../lib/appVersion'
import { createTapRun, isSecretUnlocked, setSecretUnlocked } from '../lib/secretSettings'
import { useAccountGlance } from '../lib/settingsGlance'
import { getSettingsLook } from '../lib/settingsLook'
import { usePageArrived } from '../lib/usePageArrived'
import { useSafeBack } from '../lib/useSafeBack'
import { useSettingsPlace } from '../lib/useSettingsPlace'
import AboutSection from '../components/AboutSection'
import AvatarGlyph from '../components/AvatarGlyph'
import BudgetsSection from '../components/BudgetsSection'
import GuideSection from '../components/GuideSection'
import ScanSettingsSection from '../components/ScanSettingsSection'
import SecretSettingsSection from '../components/SecretSettingsSection'
import SettingsGroupsSection from '../components/SettingsGroupsSection'
import SettingsHelpSection from '../components/SettingsHelpSection'
import SettingsLayoutSection from '../components/SettingsLayoutSection'
import SettingsNotificationsSection from '../components/SettingsNotificationsSection'
import SettingsProfileSection from '../components/SettingsProfileSection'
import SettingsShell from '../components/SettingsShell'
import SettingsUpdatesSection from '../components/SettingsUpdatesSection'
import SignOutSheets from '../components/SignOutSheets'
import { PlaceIcon, Words } from '../components/SettingsParts'
import { BarsPicture, BubblePicture, FacesPicture, PagePicture } from '../components/SettingsPictures'
import {
  AboutIcon,
  BellIcon,
  BudgetIcon,
  GroupsNavIcon,
  GuideIcon,
  KeyIcon,
  LayoutIcon,
  ProfileIcon,
  ScanIcon,
  SignOutIcon,
  UpdatesIcon,
} from '../components/icons'

const HELP_PAGES = [
  { id: 'guide', label: 'How to use Spesa', Icon: GuideIcon, status: 'Search the guide, topic by topic' },
  { id: 'updates', label: 'What’s new', Icon: UpdatesIcon, status: `You have ${APP_VERSION}` },
  { id: 'about', label: 'About Spesa', Icon: AboutIcon, status: 'What it’s for, and what it isn’t' },
]
// Only there once someone has found it: see lib/secretSettings.js.
const SECRET_PAGE = { id: 'secret', label: 'Secret', Icon: KeyIcon, status: 'You found it' }

const SECTION_IDS = ['profile', 'layout', 'notifications', 'budgets', 'scan', 'groups', 'help']
const PARENTS = { guide: 'help', updates: 'help', about: 'help', secret: 'help' }
const THEME_SAYS = { light: 'Light theme', dark: 'Dark theme', system: 'Light or dark, like your device' }

// Your own settings. What it's laid out like is lib/settingsLook.js's, and
// each section looks after itself.
export default function Settings() {
  usePageArrived()
  const goBack = useSafeBack('/')
  const { user, displayName } = useAuth()
  const { code } = useCurrency()
  const { mode } = useTheme()
  const [look, setLook] = useState(getSettingsLook)
  const [secretUnlocked, setSecretUnlockedState] = useState(isSecretUnlocked)
  const [justFoundSecret, setJustFoundSecret] = useState(false)
  const [tapMark] = useState(() => createTapRun())
  const [signingOut, setSigningOut] = useState(false)

  const helpPages = secretUnlocked ? [...HELP_PAGES, SECRET_PAGE] : HELP_PAGES
  const place = useSettingsPlace({
    ids: [...SECTION_IDS, ...helpPages.map((page) => page.id)],
    parents: PARENTS,
    stacked: look !== 'strip',
  })
  // Said once, not every time it's opened after that.
  useEffect(() => {
    if (place.activeId === 'secret') return () => setJustFoundSecret(false)
  }, [place.activeId])
  const glance = useAccountGlance({
    userId: user.id,
    on: place.activeId === null && look !== 'strip',
    withPictures: look === 'tiles',
  })

  function changeLook(next) {
    if (look === 'strip' && next !== 'strip') place.putOnPage()
    setLook(next)
  }

  function setSecret(on) {
    setSecretUnlocked(on)
    setSecretUnlockedState(on)
    setJustFoundSecret(on)
  }

  const sections = [
    { id: 'profile', label: 'Profile', Icon: ProfileIcon },
    { id: 'layout', label: 'Layout', Icon: LayoutIcon, status: THEME_SAYS[mode] },
    { id: 'notifications', label: 'Notifications', Icon: BellIcon, status: glance.notificationsSay },
    { id: 'budgets', label: 'Budgets', Icon: BudgetIcon, status: glance.budgetsSay },
    { id: 'scan', label: 'Receipt scan', Icon: ScanIcon, status: glance.scanSay },
    { id: 'groups', label: 'Groups', Icon: GroupsNavIcon, status: glance.groupsSay },
    { id: 'help', label: 'Help and updates', Icon: GuideIcon, status: `You have ${APP_VERSION}` },
  ]

  const askSignOut = () => setSigningOut(true)
  const signOutLine = (
    <button type="button" className="set-line is-warn" onClick={askSignOut}>
      <PlaceIcon Icon={SignOutIcon} tone="warn" />
      <Words label="Sign out" />
    </button>
  )

  function content(id, open) {
    switch (id) {
      case 'layout':
        return <SettingsLayoutSection onLookChange={changeLook} />
      case 'notifications':
        return <SettingsNotificationsSection />
      case 'budgets':
        return <BudgetsSection />
      case 'scan':
        return <ScanSettingsSection />
      case 'groups':
        return <SettingsGroupsSection />
      case 'help':
        return <SettingsHelpSection pages={helpPages} onOpen={open} />
      case 'guide':
        return <GuideSection compact />
      case 'updates':
        return <SettingsUpdatesSection />
      case 'about':
        return (
          <AboutSection
            onMark={() => {
              if (!tapMark(true) || secretUnlocked) return
              setSecret(true)
              place.replace('secret')
            }}
          />
        )
      case 'secret':
        return (
          <SecretSettingsSection
            justFound={justFoundSecret}
            onHide={() => {
              place.replace('about')
              setSecret(false)
            }}
          />
        )
      default:
        return <SettingsProfileSection />
    }
  }

  return (
    <div className="page settings-page">
      <SettingsShell
        look={look}
        title="Settings"
        place={place}
        homeId="profile"
        sections={sections}
        subpages={helpPages}
        hero={{
          picture: (
            <span className="face set-hero-face" aria-hidden="true">
              <AvatarGlyph iconId={glance.avatarIcon} name={displayName} size={28} />
            </span>
          ),
          name: displayName,
          status: `Name, avatar, and ${code} for new groups`,
        }}
        cards={[
          { title: 'Your app', ids: ['layout', 'notifications', 'budgets', 'scan'] },
          { title: 'Everything else', ids: ['groups', 'help'], content: signOutLine },
        ]}
        tiles={[
          { id: 'layout', picture: <PagePicture /> },
          { id: 'notifications', picture: <BubblePicture isOn={glance.notifications?.isOn ?? false} /> },
          { id: 'budgets', picture: <BarsPicture bars={glance.budgetBars} /> },
          { id: 'scan', picture: <PlaceIcon Icon={ScanIcon} /> },
          {
            id: 'groups',
            picture: glance.groups?.length ? <FacesPicture people={glance.groups} max={4} /> : <PlaceIcon Icon={GroupsNavIcon} />,
          },
          { id: 'help', picture: <PlaceIcon Icon={GuideIcon} /> },
          { content: signOutLine },
        ]}
        back={{ onClick: goBack, page: 'your-settings' }}
        aside={
          <button type="button" className="icon-btn is-warn" onClick={askSignOut} aria-label="Sign out" title="Sign out">
            <SignOutIcon size={20} />
          </button>
        }
      >
        {content}
      </SettingsShell>

      {signingOut && <SignOutSheets onCancel={() => setSigningOut(false)} />}
    </div>
  )
}
