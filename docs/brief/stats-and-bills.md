# Stats as one figure, and bills that grow into their page

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `WHATS_NEW`, `docs/design-system/`

Covers everything on the branch since #113 (`1547b07`). Written after the build, from the owner's decisions.

## Goal
Your stats and Group stats become cleaner without losing information: one figure on top that turns between three
pictures of the same spending, and everything else in tabs. Opening a bill feels like opening a group already does.

## Decisions already made
Owner, 2026-12-26 and 2026-12-27 (logged on #77). Mock-ups: https://claude.ai/artifact/S3Zu451vRtj8941WjiZQry and
https://claude.ai/artifact/5rCghkbLgLyEHFxdBG8q41
- A bill opens by its row growing into the page, like a group's card.
- Stats: ring and tabs, drawn as the page opens. Group stats matches, adapted where its content differs.
- The graphs pages, their button and the "Last 4 months" view are gone. The ring turns into the graphs instead.
- Swiping turns between the pictures; touching focuses. Dots under the figure say which one is up.
- Several categories can be picked, and their sum is shown. The others fade, the picked ones grow.
- The ring's slices are in the list's order, largest first, clockwise from the top.

Chosen by Claude while building, open to change: how far or fast a swipe has to go, columns by month for a year and all
time, the average month's line, keeping picked categories when the period changes.

## Behaviour
### The figure (both pages)
1. Three pictures, in this order and round again both ways: **Ring**, **Columns**, **Running total**. The page opens on
   the ring.
2. A swipe left shows the next one, a swipe right the one before. It counts when it goes further than
   55px, or further than 12px when it's quick (over 0.25px a millisecond as it's let go) and isn't going back the way it
   came. A smaller one, or one that is mostly vertical, changes nothing. Three buttons under it do the same.
3. **Ring:** what each category is of the whole. Touching a slice picks its category, and touching it again lets go. The
   hole in the middle or the space around lets go of all of them.
4. **Columns:** one per day for a week or month, one per month for a year or all time, categories stacked. Days still to
   come are empty. For months, a dashed line marks the average month: whole months only, from the first with a bill in
   it, not the one going on or any after it, and only when there are at least two and they come to zero or more.
5. **Running total:** everything spent so far, day by day, up to today (or to a later bill in the period), with the
   period before beside it. It's compared with the same day of the week, month or date of the period before, or its last
   day when that one was shorter. All time has nothing to compare with.
6. **Picked categories** (from the ring or the Categories tab, any number): the figure is their sum in every picture, and
   the columns and the line show only them. They stay picked in the other pictures and in other periods, also in one
   where nothing was spent on them. Changing currency lets go of them.
7. **Reading a day or month:** touching the columns or the line shows that one. In the columns a touch on an empty day
   right beside one with spending counts as that one. The same touch again, another picture or another period lets go.
8. While a day is read, the Categories tab shows that day's amounts (columns) or the amounts up to that day (line).
9. What the figure says, for a month with "Your share" as its label:

| Picture | Nothing picked | One picked | Several picked |
|---|---|---|---|
| Ring | "Your share", "22% less than November" | "Groceries", "54% of your share" | "2 categories", "78% of your share" |
| Columns | the same | the same | the same |
| Columns, a day read | the day, "29% of February" | "Groceries, " and the day, "54% of €11.58" | "2 categories, " and the day |
| Running total | "Your share by " and the day, "€17.58 more than by " and the day it's compared with | "Groceries by …" | "2 categories by …" |

   Group stats says "Total spent" and "of the total". A day with nothing says "Nothing spent". Days are written in the
   device's own language ("3 February" or "February 3").
10. A link above the category list goes back one step: first the day ("Show all of December", "Show the whole week", "Show
    all time"), then the categories ("Show every category").
11. Keyboard, with the figure focused: on the columns and the line `←`/`→` move through the days (or months), starting
    from the last one; `Esc` goes back a step. On the ring the arrows change the period, as on the rest of the page.
12. `/stats/graphs` and `/groups/:id/stats/graphs` lead to the stats.

### The rest of the page
13. **Period:** its name between two arrows. The name opens a sheet with every week, month and year, and "All time".
    Nothing before the first bill or after today can be picked. `←`/`→` do what the arrows do.
14. **Under the figure:** Your stats has what you fronted and your overall balance in words; Group stats has the number of
    bills and the average bill.
15. **Tabs:** Your stats has Categories, Groups, Months, Budgets; Group stats has Categories, People, Months, Bills,
    Budgets. Months is there only for a year or all time, Budgets only when there are any, People not in the personal
    space. A tab without content isn't shown; if the open one goes, the first takes over.
16. **Budgets** can be hidden with a switch in Settings → Layout ("Show your budgets on the stats pages").
17. **Several currencies:** the figure is in one, picked above it. The others are a line each under it, never added up.

### Opening a bill
18. On a phone a tap or click on a bill's row grows it into the bill's page. The page's back arrow and Done shrink it back.
    The keyboard, a new tab, reduced motion, a browser without View Transitions, and screens from 1024px (where the bill
    opens beside the list) don't animate: the page just changes.
19. The bill shows its name, date and total at once from what the list knew, and can't be edited until it has loaded.
20. Going back returns to the same page of the list and the same scroll. Not when a filter was on that isn't kept, or
    when a bill was just added.

## Edge cases
- Refunds: a category below zero has no slice. A percentage that would be of more than the whole is left out. A day's
  spending is still drawn when a later refund brings its category to zero or less for the period.
- Spending without a category is "Uncategorized", like any other. A group you left before categories were saved: part
  of the ring stays empty, and the columns have an outlined piece.
- A bill dated ahead inside the period counts in the total, so it's in the columns and the line too.
- One of the two years has a 29 February: days are compared by date, so 1 March with 1 March.
- Amounts are added in whole cents (3.33 + 3.33 is 6.66).
- A second finger on the figure while the first is down changes nothing.
- A touch that catches a turn half way only stops it; it doesn't pick anything.
- Reduced motion: another picture is simply there, and the page opens finished.
- No spending in the period: "No spending in this period." (with no bills at all, the page's own empty state), and nothing breaks in any of the three.

## Public surface (what tests may call)
Amounts are units (20.5) unless "cents" is said. Offsets: 0 is the current period, -1 the one before. `daily` is
`{ '2026-02-03': { total, categories: { [key]: amount } } }`. Dates come from the device's clock, so fake `Date`.
- `src/lib/spendingViews.js`:
  - `pickedKeys` is an array of category keys, empty for none.
  - `buildSpendingViews(daily, { granularity: 'week' | 'month' | 'year' | 'all', offset }) → views`: `columns: [{ date,
    total, categories, ahead }]`, `ahead` (nothing to draw yet: after today and after the last bill
    dated ahead), `lastColumn` (index of the last not `ahead`), `line: [{ date, total, categories }]`
    where item 0 is nothing yet and item n is everything up to day n, `before` (the same for the period before, or null
    when it had nothing), `days`, `span`.
  - `amountOf(point, pickedKeys) →` its total, or the sum of those picked. `twinOf(views, index) →` the item of `before`
    that `line[index]` is compared with, or null. `averageOf(views, pickedKeys) →` the average month, or null.
  - `sliceAt(x, y, slices: [{ key, amount }], whole) → key | null`: x to the right and y down from the ring's centre, in
    px; the ring runs from about 82 to 134px out.
- `src/lib/useStageTurn.js`: `viewOf(turns) → 0 | 1 | 2`; `turnsFor({ distance, speed, moving }) → -1 | 0 | 1`, `distance`
  in px and `speed` in px/ms, both negative to the left, 1 being the next picture. `moving`: it was caught in the middle of a turn, where any quick
  flick counts.
- `src/lib/periodComparison.js`: `comparePeriods(current, previous)`, `describeComparison(comparison, before)`: "Same
  as November", "Nothing in November", and empty when both were zero or November came out below zero.
- `src/lib/timeRange.js`: `getPeriodRange(granularity, offset) → { start, end, label }`, `end` not included;
  `periodOffset(granularity, date)`, 0 for all time. Weeks start on Monday.
- `src/lib/pageGrowth.js`: `growsOn(event) → boolean` (any width), `billGrowsOn(event)` (the same, under 1024px), both false for
  an event already dealt with (`defaultPrevented`); `growIntoBill(id, changePage)`,
  `shrinkIntoRow(id, changePage)` always call `changePage` once; `isGrowingInto(id)`.
- `src/lib/statsPreferences.js`: `setStatsPreferences({ defaultGranularity: 'month' })`, `{ thresholdsPosition: 'hidden' }`.
- `src/components/PeriodPicker.jsx` (default): `granularity`, `offset`, `onChange(granularity, offset)`, `firstDay: Date`.
  Buttons "Previous period", "Next period" and "<name>. Change period"; the sheet is a dialog named "Show me",
  with short month names ("Feb").
- `src/components/StatsTabs.jsx` (default): `tabs: [{ key, name, content }]`, `open`, `onOpen(key)`.
- **Pages** `src/pages/AccountStats.jsx` and `GroupStats.jsx` (default exports, inside `CurrencyProvider` and a router).
  `src/pages/AccountStats.test.jsx` and `GroupStats.test.jsx` hold the mocks and payloads they need: reuse their set-up
  (up to and including `renderPage`), but don't read their test cases. In the page:
  - The figure is the group (role) named "Your share, by category" / ", by day" / ", by month" / ", running total"
    ("Total spent, …" in Group stats), class `spending-stage`. Its texts: `.spending-ring-label`, `.spending-ring-amount`
    (the plain amount is in its `.visually-hidden`), `.spending-ring-note`.
  - The dots are buttons "Ring", "Columns", "Running total" in the group "Show spending as", with `aria-pressed`.
  - The pictures are hidden from screen readers: `.spending-ring-arc`, `.spending-column`, `.spending-plot`.
  - The Categories rows are buttons with `aria-pressed`; `.stats-caption` says what the amounts are.
  - Swipes and touches: `pointerDown`, `pointerMove`, `pointerUp` on `.spending-stage` with the same `pointerId`,
    `isPrimary: true`, `button: 0`. jsdom has no layout, so give `.spending-stage` (350 × 250) and each `.spending-plot` a
    `getBoundingClientRect`. The ring is 244px, centred across, at the top. Stub `matchMedia` to match "reduce", or a touch
    right after a turn lands while it's still moving. For a slow drag, space the events' `timeStamp`s.

## Out of scope
- Colours, exact sizes and timings of the movement; how the pictures are drawn inside their svg.
- Everything already covered by `motion-and-polish.md`.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
