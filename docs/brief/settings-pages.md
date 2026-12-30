# The settings pages, yours and a group's: one design, three layouts

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `WHATS_NEW`, `docs/design-system/`

Written after the build, from the owner's decision and the approved mock-ups. Covers what's on the branch since `9b81060`.

## Goal
Both settings pages were a side menu with forms of different kinds. Now each says how everything is set before you open it, in the layout you like best, and
every section is made of the same few controls.

## Decisions already made
Owner, 2026-12-30: all three layouts are built, and the switch is an ordinary, visible setting in Settings > Layout.

Chosen by Claude while building, open to change: Overview is the default; one choice covers both pages; press and hold replaces typing the group's name; Members and
Guests are one page, People; a guest is removed with a button instead of a swipe; a subscription is added and edited in a drawer.

## Behaviour
### The three layouts
1. Settings > Layout has "Settings pages": "Overview", "Strip", "Tiles" (`aria-pressed`). It's kept on the device, counts for your own settings and every group's, and
   changes the page you're on at once, staying in Layout. An unknown saved value counts as Overview.
2. The open section is `?section=<id>`. Yours: `profile`, `layout`, `notifications`, `budgets`, `scan`, `groups`, `help`, and under Help `guide`, `updates`, `about`. A group's: `general`,
   `people`, `categories`, `subscriptions`, `budgets`, `data`, `danger`. `members` and `guests` open People. Nothing, or something unknown, is the page itself.
3. **Overview:** a card on top (your name, or the group's), then a line per section with how it's set now. A line opens the section as a page with its own title. "Back" returns to the
   overview, or to Help and updates from the three under it.
4. **Strip:** a `nav` with a button per section, the open one with `aria-current="page"`, and the section under it. With no section asked for it's Profile, or Name and currency.
   Swiping sideways goes to the next or previous one. Tapping "Help and updates" while in the guide goes back to Help.
5. **Tiles:** a button per section, which opens it in a drawer (a `dialog` with the section's name, and "Close"). A page under Help opens in the same drawer, with "Back" too.
6. In Overview and Tiles opening a section is a step in the history; in Strip changing section replaces it, except for the pages under Help. The phone's own back and the arrow do the same.
7. What a line or tile says is the current state. Not known yet, it says what the section is for:

   | Section | Known | Not known |
   | --- | --- | --- |
   | Layout | "Light theme", "Dark theme", "Light or dark, like your device" | |
   | Notifications | "Off on this device", "All on", "3 of 4 on", then ", quiet 22:00 to 07:00" | "What Spesa tells you about" |
   | Budgets, Group budgets | "None set", "2 set, monthly", "2 set, weekly" (Week or Month, chosen under your own Budgets and kept on the device, counts for a group's too); a group's also "Off" | "Limits for your own spending" / "Limits for the whole group" |
   | Receipt scan | "Read by this device", "… Google Gemini", "… Anthropic Claude", "… your own computer" | |
   | Groups | "None yet", "1 group", "7 groups" | "The ones you’re in" |
   | People | "1 member", "6 members, 1 guest" | "Members, guests and the invite link" |
   | Categories | "7 categories" | "Names and colors" |
   | Subscriptions | "None yet", "Next: Rent, Jan 1", "All paused" | "What repeats by itself" |
   | Import and tidy up | "34 bills without a category" | "From Splitwise, and older bills" |

8. **Sign out** is a line at the end, in Strip a button in the header. It asks "Sign out of Spesa?"; with drafts not sent yet, "Sign out with unsynced drafts?", with "Sync & sign out" only when that can work.
9. A Personal space has no People, no Group budgets and no mute. A member who isn't the admin sees Group budgets only once the admin has turned them on; a link there still opens, and says they're off.
10. Offline everything can be opened, unfolded and read from what's saved; what needs a connection is disabled.

### Your settings
11. **Profile:** the avatar opens the choice under it. A name's save button is seen, and works, only when it's changed and not empty; Enter saves too. Currency ("Default currency") unfolds into its choices. The time zone is a list.
    A name, avatar or time zone that can't be saved shows the message, and the avatar and time zone go back.
12. **Layout:** a picture on top follows whatever was changed last. All of it is per device.
13. **Budgets:** Week or Month, then a field per category, "Groceries budget". Leaving the field or Enter saves it, empty removes it, and "abc", 0 and negatives show an error and save nothing. Next to it "€127.25 so far", or
    "€158.73 spent, over" past the limit: your own share, in the current week or month.
14. **Notifications:** one switch for this device. The kinds, what the lock screen shows, quiet hours and your devices are there while at least one of your devices gets them. The quiet hours move by the hour with − and +, saved once
    after the last tap, also when you leave the page straight away.
15. **Groups:** each group with "7 people" (guests counted) and ", you’re the admin", leading to that group's settings. Back from there returns here. "Keep my search and filters" is here too.
16. **What's new** offers "Check for updates", and "Reload to update" whenever a new version is waiting.

### A group's settings
17. **Name and currency:** anybody can rename; only the admin changes the currency. A shared group has "Mute this group", for you only.
18. **People:** "Share an invite link", and "QR code", which unfolds. Everyone's face with their name, "you", "admin".
    - The admin taps somebody else for "Change avatar", "Make admin" and "Remove", each of the last two asking first. Tapping yourself opens your avatars. For a member who isn't the admin, other members aren't buttons.
    - A guest unfolds, for anybody: name, avatar, "Send their claim link" (disabled until the link is ready) and "Remove", which puts them under "Archived guests" with "Restore". Only the admin has "Delete" there, by typing the name.
    - `?section=people&avatar=<member id>` opens on that person.
19. **Categories:** each unfolds into its name, colour and "Delete", which asks. A colour is saved as it's tapped, and goes back if that fails. "Add a category" is the last line.
20. **Subscriptions:** a line each, with the day it's next due, how often, who pays, the amount. It unfolds into "Edit", "Pause" or "Resume", and "Delete", which offers to keep the bills it made. "New subscription" opens a drawer.
    The button at its end is disabled until there's a title, an amount above zero and, in a shared group, a payer and somebody to split with. Pressing twice adds one. Adding one empties the title and amount, and keeps the payer, category and split
    for the next. Resuming one whose payer has left (isn't among the group's active members any more) opens the drawer to choose another first.
21. **Group budgets:** the admin has a switch and a field per category; members see only those that have a limit, as text.
22. **Leave or delete:** "Leave this group" (shared only), "Delete all bills" (admin only) and "Delete this group" (admin, shared only). One is open at a time. Each has a button to hold for 1.2 seconds:
    letting go, or sliding off, earlier does nothing and says "Keep it pressed until it fills up.".
    From a keyboard or a screen reader (a click with no pointer) the button asks instead: a yes or no for leaving, the group's name to be typed for the two deletes.
23. "Also delete all settle-up (payment) records" is unticked, and only then are payments deleted with the bills.

## Edge cases
- A section that can't be loaded says so in the section, never as a wrong summary on the overview.
- The group is gone: back to your groups with "This group is no longer available.".
- Escape, the × or a tap outside closes the drawer all the way, also from a page under Help. The phone’s back goes up one step.
- An amount still being typed in a budget is saved when the section goes away without the field losing focus.
- A swipe that starts at the edge of the screen, on a field, or on something that scrolls sideways doesn't change section.
- Quiet hours pass midnight: 23:00 and + is 00:00.
- Changing layout keeps you in Layout, and one step back still leaves it.

## Public surface (what tests may call)
- `src/lib/settingsLook.js`: `SETTINGS_LOOKS` (`list`, `strip`, `tiles`), `getSettingsLook()`, `setSettingsLook(look)`, kept in `localStorage` as `spesa-settings-look`. Set it before rendering.
- `src/lib/useSettingsPlace.js`: `useSettingsPlace({ ids, aliases, parents, stacked }) → { activeId, parent, wasOpened, open(id), close(), leave(), putOnPage(), replace(id) }`: `close` is one step, `leave` all the way out, `putOnPage` puts the page itself under the open section, for a change from Strip to another layout.
- `src/lib/settingsGlance.js`: `describeNotifications(glance | null)`, `glance` being `{ isOn, preferences }`.
- `src/components/SettingsParts.jsx`: `Card`, `Cap`, `Note`, `Failed`, `Toggle({ label, hint, name, checked, disabled, onChange })`, `Segments({ label, options: [[value, label]], value, onChange })`, `Pick` (as `Segments`, unfolding),
  `NameField({ label, saveLabel, saved, disabled, onSave })` (what it's in shows why a save failed), `Hold({ children, busy, disabled, onHeld, onAsk })`.
- **Pages:** `src/pages/Settings.jsx` at `/settings`, `src/pages/GroupSettings.jsx` at `/groups/:groupId/settings` (default exports), and the sections in `src/components/` named in README's two tables. Their `.test.jsx` files hold
  the mocks they need: reuse the set-up, but don't read the test cases.
- Holding needs `pointerdown` with `button: 0`, and fake timers. A keyboard press is a `click` with `detail: 0`, as `fireEvent.click` does.
- Dates follow the device's language: compare with `toLocaleDateString` rather than fixed text. jsdom has no layout and no swipes of its own: `touchstart` and `touchend` with `clientX` and `clientY`, away from the edges.

## For the cross-review
Most worth the time: something you could do before and can't any more, or that somebody can do who shouldn't. `GroupDangerZoneSection.jsx` (what the hold does, and for whom), `GroupPeopleSection.jsx` and `GroupGuests.jsx` (rights, claim links),
`GroupSubscriptionsSection.jsx` (add, edit, resume), `SettingsNotificationsSection.jsx` (saves that overlap), `useSettingsPlace.js` with `SettingsShell.jsx` (steps back in each layout), and the budgets' weekly and monthly figures.

## Out of scope
- How it looks and moves: colours, timings, curves.
- Real swipes, holds and notifications on a phone: these need trying by hand.
- Scanning, importing and the database: unchanged.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
