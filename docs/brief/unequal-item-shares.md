# Unequal Item Shares in the UI (Roadmap Section 3)

**Branch:** `feat/unequal-item-shares` (to be cut once owner picks design variant) · **Implements:** Antigravity | Claude · **Black-box tests:** the other one
**Areas:** frontend / lib / design-system · **Claimed shared files:** `src/lib/appVersion.js` (`WHATS_NEW`), `docs/design-system/*`, `README.md` (zero `supabase/` changes)
**Status:** **Awaiting owner pick of design variant (A, B, or C)** — interactive mockups in `docs/brief/unequal-item-shares-mockups.html`.

## Goal

Today Postgres (`item_shares.shares numeric(10,2)`), `settlement.js`, `get_group_balances()`, and `get_group_stats()` already split each item proportionally to share weights, but the UI only writes `0` or `1` per member. Users splitting an item unevenly (e.g. Alice €12 / Bob €8 on a €20 wine bottle) have to enter fake duplicate items. After this change, users can enter **exact amounts** on both itemized items and one-item bills, see a live remaining-amount indicator before saving, get automatic proportional scaling if the item's price changes later, and see unequal splits clearly in `ItemRow` and recaps — with **zero database migration**.

## Decisions already made (#77)

- **Exact amounts stored as `item_shares.shares` weights (zero migration):** e.g. €12.00 / €8.00 on a €20.00 item saves `shares = 12` and `shares = 8` (already positive `numeric(10,2)`). Proportional math (`20 × 12 / 20 = 12`, `20 × 8 / 20 = 8`) reproduces the exact euro amounts without schema changes.
- **Validation & live remainder:** Custom amounts must add up to the item's `total_price` (within exact cents) before saving, with a live remaining-amount indicator (`"€3.50 left to assign"` / `"€1.00 over"` / `"Matches €20.00"`).
- **Scaling on price edit:** When an item with custom unequal shares has its `total_price` (or `unit_price`/`quantity`) edited later, custom amounts scale proportionally (e.g. €12 / €8 on €20 → €15 / €10 on €25, preserving weights or rescaling to new cents cleanly) and a calm inline note explains the custom split was adjusted.
- **One-item bills included:** Both simple one-item bills (`SimpleBillAmount`) and itemized bills (`ItemRow`) support exact-amount splits.
- **Existing quick gestures untouched:** One-tap toggle and double-tap ("only this person") on `BuyerPicker` avatars keep working identically for equal splits.
- **Design first:** Owner picks from 3 design variants before UI implementation begins (`docs/brief/unequal-item-shares-mockups.html`).

## Design Variants for Owner Pick

Open `docs/brief/unequal-item-shares-mockups.html` in a browser (supports **Light / Dark** toggle, **Phone 390px / Desktop 1440px** toggle, and live interactive amount/price-scaling controls):

| Variant | One-line idea | Good at | Trade-offs |
|---|---|---|---|
| **A — Inline Amount Drawer** | Adds an `Equal \| Exact` segmented switch right beside `Split with` inside `ItemRow` / `SimpleBillAmount`, expanding per-person amount rows directly inline. | Zero modal jump; stays in context next to the item's price; reuses existing `.tab-row` and `.item-body-row` patterns. | Taller expanded `ItemRow` on 390px phones when splitting among 5+ members. |
| **B — Bottom Sheet (`CustomSplitSheet`)** | Keeps `ItemRow` and `SimpleBillAmount` slim with a `"Custom split…"` button (44px target) next to `BuyerPicker` that opens a bottom sheet mirroring `MultiPayerModal`. | Scales cleanly to 8+ members on 390px phones; mirrors existing `MultiPayerModal` UX; keeps `ItemRow` uncluttered. | One extra tap to open/close when editing several uneven items in a row. |
| **C — Compact Person Chips Below Avatars** | Keeps `BuyerPicker` untouched; tapping `"Edit amounts"` reveals a wrapping grid of compact `[Avatar] Name [€12.00]` chips directly beneath the avatars with one-tap auto-fill for the remaining amount. | Fast for 2–3 person splits (couples/roommates); ties each amount visually to its avatar; minimal vertical growth for 2 people. | Tighter horizontal budget on 360px phones with long names or 4+ people (wraps to 1-per-row). |

**Design-system guarantees shared by all 3 variants:**
- Tokens only (`--bg`, `--surface`, `--surface-tint`, `--ink`, `--ink-soft`, `--accent`, `--accent-dark`, `--accent-light`, `--negative`, `--warn`, `--warn-light`, `--border`, `--border-strong`, `--text-*`, `--space-*`, `--radius-*`).
- WCAG AAA (≥ 7:1 text contrast) in both light and dark themes.
- 44×44px minimum touch targets on every control.
- Never colour-only: custom split indicator carries text (`"Custom split"`), balanced/over/under remainder carries text + icon, scaling notice carries plain text.

## Behaviour (variant-independent contract)

### B1. Detecting equal vs custom splits
1. An item's `item_shares` is **equal** when `shares.length === 0` OR every row has the same numeric `shares` weight (within `1e-6`, e.g. all `1` or all `10`).
2. An item's `item_shares` is **custom (unequal)** when `shares.length >= 2` and at least two rows have different `shares` weights.
3. For any item with `total_price` and `item_shares`, each member's resolved display amount is computed proportionally with half-away-from-zero cent rounding (`roundCents`), allocating any 1-cent rounding residual deterministically so displayed exact amounts match `total_price` when weights already represent exact cents.

### B2. Exact-amount validation & live remainder
1. Each member's input accepts decimal numbers via `parseNumber` (blank or `0` excludes that member from `item_shares` — remember Postgres `CHECK (item_shares.shares > 0)`!).
2. Negative per-person share inputs are rejected on positive items; on negative/discount items (`total_price < 0`), custom amounts are entered as positive magnitudes summing to `Math.abs(total_price)` (stored as positive `shares` weights so `CHECK (shares > 0)` holds and `total_price × shares / Σ shares` produces the exact negative discount share!).
3. Live remainder = `roundCents(targetAbsCents - sumAssignedCents)`:
   - `remainder > 0`: `"€X.XX left to assign"`
   - `remainder < 0`: `"€X.XX over"`
   - `remainder === 0` (and at least 1 member assigned): `"Matches €Y.YY"` (save button enabled).
4. Saving replaces `item_shares` for `item.id` with one row per member with `amount > 0`, storing `shares = amount` (rounded to 2 decimals, matching `numeric(10,2)`).
5. Switching back to Equal (or tapping avatars in Equal mode) resets every selected member's `shares` to `1`.

### B3. Proportional scaling when item price changes
1. When an item with a **custom** split has its `total_price` changed from `oldTotal` to `newTotal` (via `total_price`, `unit_price`, or `quantity` edit):
   - Because `item_shares.shares` already stores proportional weights, the settlement math naturally scales proportionally (`12:8` on `€25` = `€15:€10`).
   - Additionally, update the stored `shares` weights to the new exact euro amounts (e.g. `15.00` and `10.00`, largest-remainder cent distribution summing to `|newTotal|`) so reopening the exact-amount editor shows exact scaled amounts summing to the new price without drift.
   - Surface a calm inline note on that item: `"Custom split adjusted proportionally to €25.00."`
2. When an item has an **equal** split, editing its price shows no scaling note.

### B4. Recaps & CSV
1. `formatBillRecap` (`src/lib/recapText.js`) and `PrintableBillRecap`:
   - Equal split: unchanged — `Wine — €20.00 (Alice, Bob)`
   - Custom unequal split: shows each person's exact amount — `Wine — €20.00 (Alice €12.00, Bob €8.00)`
2. `buildBillCsvRows` (`src/lib/csv.js`): reflects each member's resolved exact share when custom.

## Edge cases

- **Zero-price item (`total_price === 0`):** custom exact-amount mode disabled with clear note ("Set a price before entering custom amounts").
- **Negative / discount item (`total_price < 0`):** custom amounts entered as positive magnitudes summing to `|total_price|`; stored as positive `shares > 0` so Postgres `item_shares_shares_positive` check is always respected.
- **Former member still on an old custom split:** shown in the split editor (with `(left)` label and dashed avatar ring) so their existing share isn't silently dropped.
- **Single member selected:** automatically equal (`shares = 1`), no custom-split badge shown.
- **Personal space (`group.is_personal === true`):** split UI stays completely hidden (only 1 member).
- **Database `numeric(10,2)` & `CHECK (shares > 0)`:** zero-amount rows are never inserted; every inserted `shares` value is strictly `> 0` and rounded to 2 decimal places.

## Public surface (planned, finalized after variant pick)

- `src/lib/itemSplits.js`:
  - `isCustomSplit(itemShares) → boolean`
  - `resolveItemShareAmounts(totalPrice, itemShares) → Map<memberId, number>` (exact euro amounts summing to `totalPrice`)
  - `validateCustomSplit(targetTotal, entries) → { valid, remainderCents, assignedCents, targetCents, normalizedShares }`
  - `scaleCustomShares(oldTotal, newTotal, itemShares) → Array<{ member_id, shares }>`
  - `formatSplitSummary(item, members, formatMoney) → string`
- `src/components/ItemRow.jsx`, `src/components/SimpleBillAmount.jsx`, `src/pages/BillView.jsx` (per chosen variant A / B / C)
- `src/lib/recapText.js`, `src/components/PrintableRecap.jsx`, `src/lib/csv.js`

## Out of scope

- Percentage-only or ratio-only entry modes (exact amounts cover every case without extra mode clutter).
- Database migrations (none needed).

## Done when

- Owner picks Variant A, B, or C.
- Selected variant implemented with unit + component tests, `npm run check` green, `WHATS_NEW` + `README.md` + `docs/design-system/` updated.
