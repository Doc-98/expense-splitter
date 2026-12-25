# Motion and polish

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `WHATS_NEW`, `src/styles/tokens.css`, `docs/design-system/`

## Goal
Make Spesa feel polished, with movement as part of its look and not only where it explains something.

## Decisions already made
Owner, 2026-12-25 (logged on issue #77). Mock-ups, all four approved: https://claude.ai/artifact/XUjAsMDsN5BHDiLVopnTb6
- Animations no longer need a practical reason. The brand book's Motion rule is rewritten.
- "Reduce motion" is still respected everywhere.

## Behaviour
1. **Groups page.** On top, the overall balance across groups, in words and one large figure, with what's owed each way
   when it goes both ways. One line per currency. The same total as Your stats; a note when it includes a group you've
   left. Each card shows the group's name, where you stand there ("You're owed", "You owe", "All even") and its people.
   If balances can't load, the cards show just their names.
2. **Opening a group.** A tap or click grows the card into the page, and the page's back arrow shrinks it back. The
   keyboard, a new tab and the browser's own Back don't animate.
3. **Saving a single bill.** Ink spreads from Save with the bill's name and total, then leaves the group page, where the
   bill drops into the list and the balance rolls and says how far it moved. This replaces "it opens the saved bill"
   (point 10 of `new-bill-page.md`) on phones; from 1024px the bill still opens beside the list. Back never returns to
   the form. Several receipts and offline drafts work as before.
4. **Bill rows** show their category's colour and name.
5. **Scanning.** Items appear under a sweeping light with a running total.
6. **Settle up.** A seesaw shows what's left to settle in the group and levels out as debts are paid. A paid debt can't be
   paid twice; its row leaves with "Paid" stamped on it, and comes back if the payment couldn't be saved. The group's
   last debt ends in ink saying "Everyone's even". Neither the ink nor the page says so until the balances fetched after
   the payment confirm it.
7. **Your month** (`/stats/month?m=YYYY-MM`). Up to five pages: the month, your share, categories, one certain price
   change, a summary. Every amount is your own share, except the summary's "You fronted". "So far" and no comparison for the month going on. Offered on the groups
   page in the first ten days of a month until opened, and always from Your stats when the month has spending.
8. **Fixes.** The graph line never goes below zero between points. Balances on Your stats use words, not signs.

## Edge cases
- Any tap on the ink skips to its end; the bill or payment is already saved.
- A bill added with an earlier date, or hidden by filters: a message with a link instead of a moving row.
- A price page is about items you had a share in, needs the exact same price on two earlier bills, and a change of 2–60%.
- The month going on doesn't count as opened, so its story is still offered when it's over.
- Going back while the bill saves, or while the ink spreads, leaves you where you went.
- Leaving the group page within a few seconds of adding a bill: it isn't announced again later.
- Several currencies: never added together. The story is told in the one used on most days; the others get a line at the
  end.
- With reduced motion: no ink, no rolling, no growing cards, no row leaving. Everything shows its final state at once.
- Offline: the groups page shows the last balances saved on the device; Mark paid is disabled.
- Sign-out clears the saved balances, the last shown amounts, the added bill and which story was opened.

## Public surface (what tests may call)
Months are `'2026-11'`. "Cents" are integers, positive when you're owed.
- `src/lib/currency.js`: `balanceDirection(amount) → "you're owed" | 'you owe' | 'all even'`;
  `balancePhrase(amount, formatAbsolute) →` "you owe €5.00", or just "all even". Less than half a cent either way counts as even.
- `src/lib/smoothPath.js`: `smoothPath([[x, y], …]) →` an SVG path, `Mx,y Cx1,y1 x2,y2 x,y …`, one curve per pair of
  points. The curve between two points stays within their two `y` values. Fewer than two points: `''`.
- `src/lib/homeBalances.js`: `homeBalances(payload) → { byGroup: { [groupId]: { cents, code } }, totals: [{ code, owed,
  owe, left }] }`. `payload.groups`: `{ id, name, is_personal, currency_code, balance }`; `payload.departed` (groups
  you've left): `{ group_id, currency_code, balance, balance_settled }`; balances in cents. The personal space is left
  out. `left` counts the groups you've left whose balance is still open.
- `src/lib/monthStory.js`: `buildMonthStory(payload, month, now) → null` (nothing spent) or `{ month, name, ongoing,
  currency, share, fronted, days, months: [{ key, label, amount }], change: { percent, than } | null, categories: [{ key,
  name, color, amount }], hasCategories, others: [{ code, share }] }`, amounts in units (301.86). `months` has up to six,
  oldest first; `categories` up to five, largest first. Here `payload` also needs `categories: [{ key, name, color }]`
  and `days: [{ day: '2026-11-05', group_id, paid, consumed, categories: { [key]: cents } }]`, and its groups a
  `member_id`. Also `lastMonthKey(now)`, `isMonthKey(text)`.
- `src/lib/priceChange.js`: `findPriceChange(rows, month) → { name, from, to, percent } | null`, `rows`: `{ name,
  unitPrice, billId, at: Date }`. Names match whatever their capitals and spaces.
- `src/lib/storySeen.js`: `lastStorySeen()`, `rememberStorySeen(month)` (never goes back to an earlier month, and
  ignores anything that isn't one),
  `clearStorySeen()`; localStorage key `spesa-month-story-seen`.
- `src/lib/addedBill.js`: `announceAddedBill({ id, groupId, title, total })`, `clearAddedBill()`, `expireAddedBill(ms)`,
  hook `useAddedBill(groupId) →` that bill or null.
- `src/context/InkContext.js` and `InkProvider.jsx` (named export `InkProvider`): `useInk() → { covering, spill }`;
  `spill({ from: { x, y }, title, amount, caption, onCovered })` calls `onCovered` exactly once, also when skipped or with
  reduced motion. While it's there the ink is a button whose name says "Tap to skip". Without a provider there is no
  ink, and `onCovered` runs at once.
- Components (default exports): `RollingAmount` (`text`, `name`), `HomeBalance` (`totals` as above), `GroupCard` (`group:
  { id, name }`, `balance: { cents, code }`, `people: [{ id, name, avatarIcon }]`; needs a router), `MonthStoryInvite`
  (`months: ['2026-11']`, `now`; needs a router), `SettleSeesaw` (`debts: [{ from, to, amount }]`, `members: [{ id, name
  }]`) and `FoundSoFar` (`items: [{ name, quantity, total_price }]`), both inside `CurrencyProvider`.
- `src/pages/MonthStory.jsx`: reads its payload from `fetchAccountStats` (`src/lib/statsApi.js`) and its prices from
  `fetchPriceRows` (`priceChange.js`). Buttons "Next page", "Previous page", "Close"; on the last page also "Watch it
  again" and "Done". Each page is a region named "Page 1 of 4". `←`, `→` and Escape work too.
- `src/pages/SettleUp.jsx`: buttons "Mark paid". A row on its way out is `.paid-debt`, hidden from screen readers.

## Out of scope
- The opening animation (`claude/app-launch-animation-6fcb42`), sharing a month's story, tracking prices beyond that page.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
