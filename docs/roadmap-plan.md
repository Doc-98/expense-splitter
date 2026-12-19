# Spesa — Internal Roadmap & Plan of Action

This is our internal working plan for coordinating work between the project owner, Claude Code, and Antigravity. The public short list lives in [`README.md` → Roadmap](../README.md#roadmap).

Product and architectural decisions live in pinned GitHub issue **[#77 — Decisions](https://github.com/Doc-98/expense-splitter/issues/77)** (the discussion history); settled decisions are copied here and into each feature's `docs/brief/<feature>.md` so agents work from the repo copy. Only the project owner decides.

*(Scope cuts — [Decided in #77](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848691996): Section 5 from the initial draft was removed — bank statement import stays in Personal space only, receipt photo storage is deferred to the README Roadmap as a later idea due to Supabase free-tier limits, and Trello is no longer used. Section 6 keeps its number to match `#77` references.)*

---

## Section 1 — Quick UX Polish & Navigation Hygiene (Small / Low Risk)

**Why:** Removes day-to-day paper cuts with minimal architectural risk and zero overlap with backend stats work.

- **Unify app branding in header:** `src/components/AppHeader.jsx` displays `"Spesa"`, matching `index.html`, `Login.jsx`, and the design system (`AppHeader.test.jsx` updated alongside it).
- **Deep-linkable Settings & Group Settings:** Sync the active tab in `Settings.jsx` and `GroupSettings.jsx` with `?section=` via `useSearchParams` (so browser refresh keeps your tab and links like "Settings → Budgets" in `AccountStats.jsx` become clickable).
- **Safe `BackButton` fallback:** Pages using `navigate(-1)` (`Settings`, `Guide`, `About`, `ScanSettings`) fall back to `/` (or the parent group) when `window.history.state?.idx === 0`.
- **iOS Safari install hint:** Add a dismissible iOS Safari standalone-detection banner in `InstallPrompt.jsx` explaining Share → *Add to Home Screen*, matching the design system's `InstallPrompt` styling.

**Decided:**
- `AppHeader` says `"Spesa"` and `AppHeader.test.jsx` updates with it ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848943112)).

---

## Section 2 — Read-Only Offline PWA Mode (Medium — Runs After Section 4a)

**Why:** Spesa already precaches its app shell, fonts, and PDF worker via Workbox, yet closing and reopening the PWA offline wipes `sessionStorage` caches and shows empty screens + raw Supabase fetch errors.

- **Read-only offline view:** Offline, the app shows groups, recent bills, balances, and stats as they were last seen online.
- **Connectivity banner:** Add `useOnlineStatus()` (`navigator.onLine` + `online`/`offline` listeners) and a clear offline banner using `StatusMessage` styling that tells you you're offline and when the saved data was **last updated**.
- **Graceful offline guards:** Adding and editing are turned off offline with a clear message instead of raw `Failed to fetch` errors.
- **Storage & privacy:** Stored in **IndexedDB** (not `localStorage` — more room, non-blocking writes; a tiny helper library is fine), keyed by **`user.id`**, and **deleted on sign-out** so financial data never stays readable on a shared or borrowed device.
- **Future work (out of scope here):** Offline drafts (adding bills offline and syncing later with conflict handling) stay on the list for a later phase.

**Decided:**
- Read-only offline mode in IndexedDB, keyed by `user.id`, deleted on sign-out, with "last updated" banner; offline drafts deferred as future work ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848693717)).
- Runs **after Section 4a**, never in parallel with 4a ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411)).

---

## Section 3 — Unequal Item Shares in the UI (Medium)

**Why:** `item_shares.shares` (`numeric(10,2)`) in Postgres and `settlement.js` / `get_group_balances` already split proportionally to weights — only the UI restricts users to `0` or `1`, forcing duplicate-item workarounds on uneven splits.

- **Exact amounts, zero migration:** Users can enter exact amounts (e.g. `€12` / `€8`), saved directly as share weights (`12` and `8` split `€20` into `€12` / `€8`), so **no database migration is needed**.
- **Validation & live remainder:** Amounts must add up to the item's price before saving, with a live remaining-amount indicator (e.g. `"€3.50 left to assign"`).
- **Scaling on price edit:** If the item's price is edited later, custom amounts scale proportionally (`€12` / `€8` on `€20` → `€15` / `€10` on `€25`) with a small note explaining the custom split was adjusted.
- **One-item bills included:** Both simple one-item bills and itemized bills support exact-amount splits.
- **Design first:** Current one-tap toggle and double-tap ("only this person") stay untouched. The `designer` role prepares 2–3 mockups first (clear display on `ItemRow` and recaps, never colour-only, 44px targets).

**Decided:**
- Exact amounts stored as `item_shares.shares` weights (no migration), must sum to item price with live remainder, scale on price change with note, one-item bills included, `designer` mockups first ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692872)).

---

## Section 4 — Server-Side Stats RPCs (4a) & Group Budgets (4b) (Medium-Large)

### Phase 4a — Stats in Postgres (First in Wave 1)

**Why:** `AccountStats` and `GroupStats` currently download full bill/item/share histories across all groups just to aggregate client-side. Moving stats aggregation to Postgres solves scaling and establishes the compact payload shape before Section 2 caches it in IndexedDB.

- Add Postgres RPCs (`get_group_stats`, `get_account_stats`) computing per-category, per-month, and paid-vs-consumed totals server-side (incorporating `departure_snapshots` for departed groups).
- **Parity tests required:** Run identical fixtures through the SQL functions and existing JS (`settlement.js` / `categoryStats.js`) and assert identical numbers so the two versions of the money maths cannot drift apart.

### Phase 4b — Shared Group Budgets & Category Hygiene

- **Group-level budgets:** Separate from personal budgets (`spending_thresholds`), tracked against the **group's total spending** (not each member's share).
- **Admin-only controls, enforced by RLS:** An admin-only switch in Group settings turns budgets on (**off** by default for every new group; only admins see the switch). Only admins can edit group budgets — enforced in Postgres RLS, not just in the UI.
- **Member visibility:** When budgets are turned on, every member of the group sees the budgets and their progress.
- **Category hygiene:** Normalize cross-group category merging case-insensitively (`Groceries` = `groceries`) in `AccountStats`.

**Decided:**
- 4a comes first with SQL-vs-JS fixture parity tests; Section 2 runs after 4a ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411)).
- Group budgets track group total, admin-only toggle (off by default) & edit enforced by RLS, visible with progress to all members when enabled, separate from `spending_thresholds` ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848694243)).

---

## Section 6 — Per-Group Currency & User Time Zones for Subscriptions (Large)

*(Numbered Section 6 to match `#77` comments; Section 5 was cut per `#77`.)*

### Per-Group Currency
- Add a currency per group (`groups.currency_code`, e.g. a trip group in `JPY` alongside a home group in `EUR`) with no currency conversion.
- Wherever figures from groups in different currencies meet (`AccountStats`, personal totals), display **separate totals per currency** — never add mixed currencies together.
- Per-bill currencies and exchange rates stay out of scope (`domain-research` first if ever picked up).

### Subscriptions Time Zones (User Account / Device, Not Per Group)
- Time zone belongs to the **user** (their account and device), not to the group.
- **Proposal to confirm when writing the brief:**
  - Add `profiles.time_zone` (IANA name), auto-populated from the device (`Intl.DateTimeFormat().resolvedOptions().timeZone`) and editable in Settings.
  - Server-side subscription generation (`pg_cron` → `generate_due_recurring_bills()`) uses the subscription creator's stored time zone, falling back to `Europe/Rome` if unset.
  - Dates and times display in each viewer's own time zone.
  - Generation stays idempotent so a time zone change cannot create the same recurring bill twice.
- **Deferred:** Multi-payer recurring bills and push notifications stay deferred (push notifications remain on the public README Roadmap as a later item).

**Decided:**
- Per-group currency with separate totals per currency wherever groups meet; no mixed-currency sums or FX ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848693308)).
- Time zone follows user account/device (not group); multi-payer recurring bills deferred; `profiles.time_zone` mechanics to confirm in brief ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848943507)).
- Push notifications stay deferred ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848943965)).

---

## Database Hardening — Supabase & Postgres Audit

Follow-up batches from reviewing `supabase/schema.sql`, migrations, app queries, and live Supabase advisors against `supabase` and `supabase-postgres-best-practices` (negative `items` prices and `bill_payers` amounts stay unconstrained so receipt discounts/refunds and multi-payer edge cases remain supported; HaveIBeenPwned leaked-password protection is skipped as a Pro-plan feature).

### Batch 1 — Quick Hardening Wins (In Progress: `chore/db-hardening-batch-1`)
- Scope every RLS policy explicitly with `TO authenticated` and revoke table DML privileges from `anon`.
- Add `groups_one_personal_per_user_idx` (unique partial index) + race-safe handling in `get_or_create_personal_group()`, replace `group_members_claim_token_idx` with a `UNIQUE` partial index, add `FOR UPDATE` in `claim_guest_profile()`, and add explicit `auth.uid() is null` guards in user-acting `SECURITY DEFINER` RPCs.
- Add core `CHECK` constraints (`payments.amount > 0`, `payments.from_member <> to_member`, `item_shares.shares > 0`, `recurring_bills.amount > 0`, `recurring_bills.day_of_month between 1 and 31`, non-blank names where required).
- Fix FK `ON DELETE` rules (`created_by` FKs and `groups.admin_id` → `ON DELETE SET NULL`; `item_shares.member_id` → `ON DELETE NO ACTION` while keeping `item_shares.item_id` `ON DELETE CASCADE`, plus an index on `groups(admin_id)`).

### Batch 2 — Structural Integrity & Atomic RPCs (Next Hardening Pass)
- Enforce same-group FK integrity (`UNIQUE (group_id, id)` + composite FKs on `bills`, `payments`, `recurring_bills`) and block `group_id` mutation.
- Move guest `claim_token` generation into a server RPC (dropping `claim_token` from direct `UPDATE` grants) and widen new `groups.invite_code` entropy.
- Wrap multi-step writes (`set_bill_payers` in `BillView.jsx`, `delete_recurring_bill`) in atomic Postgres RPCs.
- Move internal `SECURITY DEFINER` helpers (`is_group_member`, `generate_due_recurring_bills`, `recurring_next_due`, `guard_member_active_change`, `handle_new_user`) into a non-exposed `private` schema.
- Add deterministic `.order('id')` to `fetchAllRows()` call sites and pin `@supabase/supabase-js`.

### Later (At Scale)
- Replace unfiltered Realtime subscriptions on `items` / `item_shares` with group-scoped Broadcast or denormalized `group_id`.
- Batch Splitwise imports into chunked RPCs if large imports become common.

---

## Wave Order & Work Division

*(Agreed wave order — [#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411); do not brief or start any wave until the owner gives the go-ahead.)*

| Wave | Track A | Track B | Hot-file / ordering notes |
|---|---|---|---|
| **Now (in flight)** | `chore/db-hardening-batch-1` — Database Hardening Batch 1 | — | PRs #76, #78, #79, #80, #81 merged to `master`; land Batch 1 (and cross-review) before Wave 1 touches `supabase/schema.sql` |
| **Wave 1** | **Section 4a** — Stats in Postgres (with SQL vs JS parity tests) | **Section 1** — Quick UX polish & navigation hygiene | Zero file overlap (`supabase/` + stats RPCs vs header/Settings/InstallPrompt) |
| **Wave 2** | **Section 2** — Read-only offline mode (IndexedDB, after 4a lands) | **Section 3** — Unequal item shares (`designer` mockups → UI, no migration) | Section 2 strictly after 4a; Section 3 touches `BillView`/`ItemRow`/`BuyerPicker` only |
| **Wave 3** | **Section 4b** — Shared group budgets (RLS + admin toggle) | **Section 6** — Per-group currency + user account/device time zones | Coordinate `supabase/schema.sql` migrations sequentially via `#74` |
| **Hardening follow-up** | **Database Hardening Batch 2** — composite FKs, atomic RPCs, `private` schema helpers | — | Can slot between waves via `#74` (`supabase/schema.sql`) |
