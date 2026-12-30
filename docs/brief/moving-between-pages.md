# Moving between pages, a back arrow that goes back, and payments saved in ink

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `WHATS_NEW`, `docs/design-system/`

Covers everything on the branch since #114 (`ca5922e`). Written after the build, from the owner's decisions. It replaces
two points of `stats-and-bills.md`: bills now also animate from 1024px, and `billGrowsOn` is gone.

## Goal
Every page opens and closes with a movement that shows where it came from, also with the phone's own back gesture and on
a computer. Going back always means the same thing, whichever way it's done.

## Decisions already made
Owner, 2026-12-27 and 2026-12-28:
- What you tap comes along to its place on the new page. A sheet from below and a page from the side stay available,
  chosen per device in the hidden settings section. The app and its guide don't mention that section.
- A bill keeps opening out of its row, whatever the choice above, on a phone and on a computer.
- The phone's back gesture moves like the back arrow.
- The back arrow takes a real step back, instead of adding the page it leads to as a new step.
- A recorded payment ends in the same green ink as a saved bill.
- The amount in the middle of the stats ring is 28px.

Chosen by Claude while building, open to change: timings and curves, how long a tap waits for a page's code, fading a
bill whose row can't be seen, the ink for bills and payments saved offline, and a payment's form giving its place in the
history to the group page.

After Antigravity's tests and review (2026-12-28): 4, 6 and 17 made exact, and the public surface says what an address, a
sentence and reduced motion mean.

## Behaviour
### Pages that open and close
1. It applies to: a group (from the home page), Settle up, Record payment, History, stats and settings (from the group), Your
   stats (from the home page) and the account settings (from anywhere).
2. Three ways, kept on the device: `along` (default), `sheet`, `side`. An unknown stored value counts as `along`. In
   Settings → Secret, "Moving between pages" has the buttons "Comes along", "Sheet" and "Slide" (`aria-pressed`).
3. Only a plain tap or click moves. The keyboard, a modifier key, another mouse button, reduced motion, or a browser
   without View Transitions: the page just changes, to the same address.
4. A page's code is loaded before it moves. When that takes over 250ms or fails, the page just changes. When something else
   was opened or tapped meanwhile, the first tap is dropped: the last one opens.
5. A double tap opens the page once. A link to the page you're already on doesn't move.
6. A page opens at its top. Going back finds the page under it at the scroll you left, also when it opened without
   moving, and after two quick swipes. Only a refresh forgets it.

### A bill
7. A tap on its row grows it into the bill's page; the back arrow, Done and the phone's back shrink it into the row.
8. From 1024px the bill opens beside the list. It moves the same way, and the list keeps its scroll. A tap on the row of the
   bill that's already open doesn't move. A bill always opens at its top, also when the one before was scrolled down.
9. When the row can't be seen on the way back (scrolled out of the list beside it, or on another page of the list),
   the bill only fades and nothing flies.

### Back
10. **The browser's own back and forward** (the phone's gesture or button) play the movement of the page being closed or
    opened. What counts is which page is inside which, not the direction: forward into a bill opens it. From one bill to
    another in the same group opens the one you reach. Between pages where neither is inside the other, nothing moves.
11. When the browser says it already showed a movement of its own (`hasUAVisualTransition`: iPhones, and Chrome on newer Androids), ours is left out.
    A site can't turn the phone's own off (confirmed on the owner's Android phone, 2026-12-29: it stays at that).
12. **The back arrow** goes back to the last place in this tab's history where the page it names was on screen, even several pages
    back. When it isn't behind this page (opened from a notification or a link), the page it names takes this one's place.
    So the phone's back after the arrow never reopens the page just left.
13. This also holds after a refresh. The arrow is still a link: a modifier key or a middle click opens a new tab.
14. About, the guide, scan settings and the account settings have no fixed page to go to: there the arrow goes to wherever you
    came from, as before.

### Saving
15. **Record payment:** once saved, ink spreads from the button with who paid whom ("Marta paid you", "You paid Bob", "Alice
    paid Bob") and the amount. Then the group is there, saying "Payment recorded. Marta paid you €18.20.".
16. Saved offline, a payment or a bill does the same, with "Saved offline" as well.
17. Saving a payment, or a bill offline, steps back to the group page with its notice at the top, without a movement under the
    ink. When the group isn't behind the form, it takes the form's place. So back never returns to a filled-in form, and
    never finds the group twice.
18. While the ink spreads the payment can't be sent again. Going back in the meantime leaves you where you went: the
    page doesn't change under you afterwards. A payment that fails shows its error, without ink, and can be sent again.
19. With reduced motion there's no ink: the group page is simply there.

## Edge cases
- `sessionStorage` or `localStorage` not available: everything works, and is only forgotten on a refresh.
- The same page twice in the history: the arrow goes to the nearest one behind.
- Going back and then opening something else: what was further on no longer counts.
- A new page tapped while one is still moving: the first ends at once and leaves nothing behind (no `data-travel*` on
  `<html>`, no `view-transition-name` on elements).
- A bill you're not in may show no total in its row: only its name flies.

## Public surface (what tests may call)
- `src/lib/pageOpening.js`: `PAGE_OPENINGS` (`['along', 'sheet', 'side']`), `getPageOpening()`, `setPageOpening(way) →` the one
  kept. Stored under `spesa-page-opening` in `localStorage`.
- `src/lib/pageTrail.js`: `rememberPage(path)` notes the page at the current place in the history, which is
  `window.history.state.idx` (0 when missing). `stepsBackTo(path) →` how many steps back it was last on screen, 0 when it
  isn't behind. Stored under `spesa-page-trail` in `sessionStorage` and read when the module loads. In a test, set the place
  with `history.replaceState({ idx }, '')`. `useStepBack() → (path) => void` goes there (inside a router).
- `src/lib/browserMoves.js`: `movementBetween(before, after)`, two `location.pathname`s (no query, no slash at the end), `→ { direction: 'open' | 'close', page, id } | null`.
  `page` is `group`, `settle`, `record`, `history`, `stats`, `settings`, `bill`, `your-stats` or `your-settings`; `id` only for a
  group or a bill. Addresses: `/stats`, `/settings`, `/groups/:id` and under it `settle-up`, `record-payment`, `history`, `stats`,
  `settings`, `bills/:billId`. The new bill page (`bills/new`) is none of these. `listenForBrowserMoves()` has to run before the
  router is rendered, and `useShownPage()` inside it.
- `src/lib/pageGrowth.js`: `canGrow()`, `growsOn(event)`; `openPage(page, changePage, id)`, `closePage(page, changePage, id)`,
  `growIntoBill(id, changePage)` and `shrinkIntoRow(id, changePage)` call `changePage` once (not at all when a page is already about to
  change, which is until the browser calls the update of `startViewTransition`); `pageArrived()` says the new page can be shown; `isTravelling()`, `travelEnded() → Promise`.
- `src/lib/payments.js`: `describeSides({ from, to, members: [{ id, name }], myParticipantId })`, `describePayment({ …the same,
  amount, format })`, a sentence with its full stop.
- `src/components/PageLink.jsx` (default): `to`, `page` (a key of `src/lib/pageChunks.js`), otherwise a link.
- `src/components/BackButton.jsx` (default): with `to` a link named `label` ("Back" unless given); with only `onClick` a button.
- `src/context/InkContext.js`: `InkContext.Provider value={{ covering: false, spill }}`; `spill({ from, title, amount, caption,
  onCovered })`, where calling `onCovered` changes the page. With reduced motion it's still called: `InkProvider` leaves out
  the ink.
- **Pages:** `src/pages/RecordPayment.jsx`, `NewBill.jsx`, `GroupSplit.jsx` (default exports). Their `.test.jsx` files, and
  `src/lib/pageGrowth.test.js` and `browserMoves.test.jsx`, hold the mocks they need: reuse the set-up, but don't read
  the test cases.
- jsdom has no View Transitions and no layout. Stub `document.startViewTransition = (update) => ({ ready, finished })` calling
  `update()`, and give elements a `getBoundingClientRect` where 9 matters. The wide screen is
  `matchMedia('(min-width: 1024px)')`. jsdom doesn't know `view-transition-name`: spy on `style.setProperty`.

## Out of scope
- How the movements look: colours, timings, curves.
- Real gestures on a phone: these need trying by hand.
- Everything already covered by `motion-and-polish.md` and `stats-and-bills.md`.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README and design system updated.
