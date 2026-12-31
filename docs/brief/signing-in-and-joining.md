# Signing in, joining a group, claiming a guest's history

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, one migration (a new read-only function) · **Claimed shared files:** `WHATS_NEW`, `src/App.jsx`, `src/styles/tokens.css`, `supabase/schema.sql`, `docs/design-system/`

Written after the build, from the owner's decisions and the approved mock-ups. Points 1 to 23 are `9b55791`; 24 to 26 are the smaller changes before it (`3e2f876..3f10e69`).

## Goal
The three pages people see first were plain forms and a loading line. Now they show what Spesa is: people around a receipt, and a place for you.

## Decisions already made
Owner, 2026-12-30: version A of each mock-up. An invite link still joins at once; the group then opens with a welcome that has the way out. Claiming asks first. Your circle is white from the start and becomes the button with your name.

Chosen by Claude while building, open to change: somebody returning to a group they had left gets a shorter welcome, without the way out; past 11 others the table shows ten and "+N" for the rest (14 others: "+4").

## Behaviour
### Signing in (`/login`)
1. The page has a picture (hidden from screen readers), the title "Spesa", "Create an account" and "I already have one". Each button opens a `dialog`.
2. Brought by an invite link it says "You've been invited to a group. You'll go straight to it."; by a claim link "Someone kept your place in a group. You'll go straight to it.". The way back to that link works as before.
3. **"Take your place"** (new account): "Your name", "Email", "Password" (6 characters at least: the browser itself refuses fewer), "Create account". The empty place in the picture shows "?", then the initial of what's typed, in capitals; "?" again when it's emptied. A name of only spaces falls back to the part of the email before the @.
4. **"Welcome back"**: "Email", "Password", "Sign in", and two ways on, "Email me a link" and "Forgot it?".
5. **"Sign in by email"**: an email without an account says so and creates none. **"A new password"**: "Check your email" whether or not the email has an account (Supabase answers the same); an error it does give, like too many emails, shows. Their buttons: "Email me a link" and "Use my password instead", "Email me a reset link" and "Back to signing in". Both keep the email already typed, and can go back.
6. Where an email was sent, the dialog is "Check your email", says to which address, and has "Done".
7. An error shows in the dialog as an `alert`, and the button can be pressed again. While a request is under way the button says "Please wait…" and is disabled. An answer to a form that was left in the meantime changes nothing.
8. Once in, the circle flies to the header and becomes the button with your name. The real button is hidden until then, and always comes back: also when the name is slow or never comes. With reduced motion there's no flight. What's left of the page for a moment never holds the typed password.
9. `/reset-password` has the same look: "Choose a new password", two fields, "Set new password" ("Saving…" while it's under way); an invalid link says so.

### An invite link (`/join/<code>`)
10. Already in the group: the group opens, with no scene and no welcome, and nothing is written.
11. Otherwise it joins once, without asking. The scene: "There's a place for you", the group's name, how many people, their faces; then "You're in", you in the empty place, one more in the count. After about 3.1 seconds the group opens. A tap, Enter, Space or Escape goes straight in.
12. The scene waits for what's over it to be gone, the launch animation or the sign-in page on its way out; until then a tap or a key doesn't skip it. With reduced motion, or a browser that can't animate, the group opens at once.
13. The group opens with a dialog, once: "Welcome to Household", "With Marta and Luca." (up to six names; past six, five and how many more: "…, Elena and 2 others"), three things to know, "Look around", and "Not my group, take me out". A refresh, or coming back to the group, doesn't bring it again.
14. **"Not my group, take me out"** leaves the group the way Group settings does, then goes home with "You're out of Household.". While that's under way the dialog can't be closed. If it fails, it says why and stays.
15. **Somebody who had left and comes back**: "Welcome back to Household", without the three things and without the way out, because old debts may be open. If it can't tell, it counts as coming back.
16. If it can't tell whether you're in the group already, it joins nothing and says "Couldn't join that group — try again.".
17. A code that matches nothing: "This invite link doesn't work". Offline: "You're offline — reconnect to join this group.".
18. If joining worked but the people can't be read, the group just opens.

### A claim link (`/claim/<token>`)
19. "Are you Franco?", the group's name, everybody's faces and how many they are, Franco's place kept among them, and what saying yes means. Nothing is claimed until "Yes, I'm Franco".
20. Yes: "It's yours", then the group opens with "Franco's bills are yours". "No, that's not me" goes home and claims nothing; the link still works.
21. A refused claim shows the reason. A link that's wrong or used: "That claim link is invalid or has already been used.".
22. If who's in the group can't be read (an older database, a failed request), it asks all the same, without faces and count.
23. `get_claim_people(token)` returns the names and avatars of the group's active members, without the guest; nothing without somebody signed in, or for a token that's wrong or used. Not callable signed out.

### The smaller changes before it
24. On a phone the floating buttons step aside while the page scrolls down, and return when it scrolls up or is near the top. They stay while one of them has the keyboard's focus.
25. Every pop-up slides away when it closes. What was asked happens at once: the leaving pop-up is only a picture, hidden from screen readers.
26. The guide has its topics by name in a row at the top; one is open at a time.

## Edge cases
- Pressing "Create account", "Yes, I'm Franco" or "take me out" twice does it once. So does React's double effect in development for joining.
- A group with one person says "1 person"; a very long name is cut after three lines; fourteen people fit on a 320px phone.
- The install banner doesn't cover the two buttons.

## Public surface (what tests may call)
- **Pages** (default exports): `src/pages/Login.jsx` (needs `CurrencyProvider`), `ResetPassword.jsx`, `JoinGroup.jsx` at `/join/:code`, `ClaimGuest.jsx` at `/claim/:token`. Their `.test.jsx` files hold the set-up. The group page gets `location.state.welcome = { names, back }`.
- `src/components/WelcomeDrawer.jsx`: `{ group, member, categories, names, back, onClose }`, there after 850 ms.
- `src/components/GroupTable.jsx`: `{ name, people, count, seat: { name, person, look: 'empty' | 'kept' | 'arrived' | 'turned' } }`.
- `src/components/Drawer.jsx`: `locked` keeps it open.
- `src/lib/listNames.js`: `listNames(names)`. `src/lib/launchGate.js`: `onceUncovered(start)` → how to call it off.
- `src/lib/takeSeat.js`: `takeSeat()`, called just before leaving `/login`; it needs a `.door` with a `[data-seat]`, and then a `.app-header .account-chip`.
- The scene and the flight into the group need `document.startViewTransition`, which jsdom lacks: without it the group opens at once.
- Supabase calls: `join_group_by_code({ invite })`, `get_claim_preview({ token })`, `get_claim_people({ token })`, `claim_guest_profile({ token })`. Joining and claiming answer with the group's row, `{ id, name, … }`; `get_claim_preview` with `[{ guest_name, group_name }]`; `get_claim_people` with `[{ name, avatar_icon }]`. Joining first looks for the group by its code (a member can read it), then reads its members and your `departure_snapshots`: a row there, or an error, means coming back.

## For the cross-review
- `supabase/migrations/20261230230000_claim_people.sql`: who can call it, what it gives away. New: somebody signed in with an unused link sees the members' names and avatars before claiming. Nothing is dropped or changed.
- Anything that could leave someone stuck: the button in the header hidden for good, a picture left over the page, a scene that never ends.
- Being taken out of a group by mistake, or offered the way out with money open.

## Not checked yet
A real phone, and a real email link opened on another device.
