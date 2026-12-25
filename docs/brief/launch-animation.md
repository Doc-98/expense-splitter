# Opening animation, and the secret settings

**Branch:** claude/app-launch-animation-6fcb42 · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `src/styles/tokens.css`,
`WHATS_NEW`, `docs/design-system/`

## Goal
Opening Spesa plays a quick animation that starts from the app icon and ends on the page, instead of the icon with a
loading ring. It also covers the loading behind it. Which animation plays is chosen in a hidden settings section.

## Decisions already made
Owner, 2026-12-24 (logged on #77). Animations: https://claude.ai/artifact/1opKrVsm2vGaQNEX1qDxAF
- Both favourites stay: **The split** (the default) and **The name**.
- The switch lives in a secret settings section, unlocked by tapping About 7 times in the settings menu. It's the home
  for small extras like this one.
- In The name, the "p" must not show while it's still behind the "S".

Chosen by Claude while building, open to change: the 1 second between taps, the 2.5 second limit, the still logo on a
refresh, and both choices being per device.

## Behaviour
### Opening the app
1. Opening Spesa covers the screen with the app icon, plays the chosen animation once, then the cover is gone from the
   page. It doesn't play again when moving between pages.
2. The split: the icon fills the screen in brand green, a line cuts through the S, and the two halves slide apart.
3. The name: the S leaves the icon, "pesa" follows it, and the name flies to its place in the header. On a page without
   the header's name (signed out, for example), it fades out instead.
4. The cover stays while we don't know yet whether someone is signed in, however long that takes.
5. Once that's known, it also stays while the page shows a loading placeholder, for at most 2.5 seconds. After that the
   page is shown with its placeholders.
6. While waiting, the split's line creeps towards the S, and the name has a thin moving line under it.
7. A refresh, a device set to reduce motion, and a browser that can't animate all get the still logo and a short fade.
8. If an animation fails, the cover still goes away as soon as there's a page to show.
9. The cover is hidden from screen readers. While we don't know who's signed in, they get a "Loading Spesa…" status.
10. Taps reach the page as soon as it starts to appear.
11. The theme is set before anything is drawn, so opening in dark mode never flashes a light page.

### The secret section
12. The settings menu has no "Secret" entry until it's found, and `/settings?section=secret` opens Profile.
13. Seven taps in a row on **About** in the settings menu add **Secret** after About and open it. Six don't.
14. Two taps count as in a row when at most 1 second apart. A longer pause, or choosing another section, starts over.
15. When just found it says "You found the secret settings. They stay in the menu on this device." The message goes once
    another section is chosen.
16. It stays in the menu after reloading, on that device only. `/settings?section=secret` then opens it.
17. "Opening animation" offers "The split" and "The name", the current one marked as pressed. Picking one saves it and
    plays it straight away, also when it's the one already chosen.
18. Picking the other one while one is playing starts the new one from the beginning; there's never more than one.
19. With reduced motion on, it says "Your device is set to reduce motion, so Spesa opens with the still logo instead."
20. "Hide secret settings" removes the entry and opens About. The chosen animation is kept. Seven taps bring it back.

## Edge cases
- Nothing stored, or a value that isn't one of the two: The split.
- Storage blocked: nothing throws. The split is used, and the section is there until the page is left.
- Seven more taps on About when it's already found do nothing special.
- Several placeholders on screen at once: the page counts as loading until the last one is gone.
- Leaving the page while the animation plays cancels it, without `onDone`.
- The header's own name is always visible again afterwards, also when The name is cancelled or fails.

## Public surface (what tests may call)
- `src/lib/launchPreference.js`: `getLaunchLook() → 'split' | 'name'`; `setLaunchLook(look) →` the look saved (an
  unknown one saves `'split'`); `LAUNCH_LOOKS`. localStorage key `spesa-launch-look`.
- `src/lib/secretSettings.js`: `isSecretUnlocked() → boolean`; `setSecretUnlocked(boolean)`, key
  `spesa-secret-settings` (`'on'`, or not there); `createTapRun(taps = 7, gapMs = 1000, now = () => Date.now())`
  returns `tap(hit)`, which is true only on the tap that completes the run. `hit` is false for a tap on something else.
- `src/lib/launchGate.js`: `holdLaunch() → release` (calling it twice counts once); `isPageLoading() → boolean`;
  `MAX_PAGE_WAIT_MS` (2500).
- `src/components/Skeleton.jsx`: `<LoadingState>` makes `isPageLoading()` true for as long as it's mounted.
- `src/components/LaunchAnimation.jsx` (default export): props `look` (`'split'`, `'name'` or `'still'`),
  `isReady() → boolean` (asked again until true; always true if left out), `onDone()` (once, when the page is showing).
  It has no time limit of its own: the 2.5 seconds are the app's. It renders `.launch` into `<body>`, with
  `aria-hidden="true"` and `data-look` = what is really playing (`still` for reduced motion or no animation support).
- `src/components/SecretSettingsSection.jsx` (default export): props `justFound`, `onHide()`.
- `src/pages/Settings.jsx`: the menu entries are buttons named "About", "Secret" and so on.
- The name in the header has the class `app-header-wordmark`.

## Out of scope
- Sound, vibration, other looks, animations between pages, saving the choice to the account.
- Mentioning the secret section in the in-app guide. `WHATS_NEW` only hints at it, on purpose.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README and design system updated.
