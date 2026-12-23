# Spesa — Internal Roadmap & Plan of Action

This is our internal working plan for coordinating work between the project owner, Claude Code, and Antigravity. The public short list lives in [`README.md` → Roadmap](../README.md#roadmap).

Product and architectural decisions live in pinned GitHub issue **[#77 — Decisions](https://github.com/Doc-98/expense-splitter/issues/77)** (the discussion history); settled decisions are copied here and into each feature's `docs/brief/<feature>.md` so agents work from the repo copy. Only the project owner decides.

*(Scope cuts — [Section 5 cut in #77](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848691996): bank statement import stays in Personal space only, receipt photo storage is deferred to the README Roadmap as a later idea due to Supabase free-tier limits, and Trello is no longer used. [Section 3 cut in #77](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7892929923): unequal per-item shares UI dropped because Spesa's itemized bill model already covers uneven splits cleanly without the extra UI/edge-case complexity — `item_shares.shares` proportional math stays intact under the hood for Splitwise imports. Sections 4 and 6 keep their numbers to match `#77` references.)*

*(Progress through v1.98: Sections 1, 2, 4a, 4b, 6, Database Hardening Batches 1 & 2, v1.94 visual QA polish, and Wave 4 — Offline drafts & sync and Push notifications — are all merged: PRs #82–#98.)*

---

## Section 1 — Quick UX Polish & Navigation Hygiene (Shipped — PR #84)

**Why:** Removes day-to-day paper cuts with minimal architectural risk and zero overlap with backend stats work.

- **Unify app branding in header:** `src/components/AppHeader.jsx` displays `"Spesa"`, matching `index.html`, `Login.jsx`, and the design system (`AppHeader.test.jsx` updated alongside it).
- **Deep-linkable Settings & Group Settings:** Sync the active tab in `Settings.jsx` and `GroupSettings.jsx` with `?section=` via `useSearchParams` (so browser refresh keeps your tab and links like "Settings → Budgets" in `AccountStats.jsx` become clickable).
- **Safe `BackButton` fallback:** Pages using `navigate(-1)` (`Settings`, `Guide`, `About`, `ScanSettings`) fall back to `/` (or the parent group) when `window.history.state?.idx === 0`.
- **iOS Safari install hint:** Add a dismissible iOS Safari standalone-detection banner in `InstallPrompt.jsx` explaining Share → *Add to Home Screen*, matching the design system's `InstallPrompt` styling.

**Decided & shipped:**
- `AppHeader` says `"Spesa"` and `AppHeader.test.jsx` updates with it ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848943112)).
- Merged as PR #84 (`845ac80`), including in-text link styling (`--accent-dark`, underlined), Guide links into `/settings?section=...`, and a 44×44 touch-target guard (`touchTargets.test.js`). Follow-up fixes for regex `v`-flag amount input validation and sticky price filter bounds shipped in PR #85 (`3deb431`).

---

## Section 2 — Read-Only Offline PWA Mode (Shipped — PR #89; icon mirror PR #92)

**Why:** Spesa already precaches its app shell, fonts, and PDF worker via Workbox, yet closing and reopening the PWA offline wipes `sessionStorage` caches and shows empty screens + raw Supabase fetch errors.

- **Read-only offline view:** Offline, the app shows groups, recent bills, balances, and stats as they were last seen online.
- **Connectivity banner:** Add `useOnlineStatus()` (`navigator.onLine` + `online`/`offline` listeners) and a clear offline banner using `StatusMessage` styling that tells you you're offline and when the saved data was **last updated**.
- **Graceful offline guards:** Adding and editing are turned off offline with a clear message instead of raw `Failed to fetch` errors.
- **Storage & privacy:** Stored in **IndexedDB** (not `localStorage` — more room, non-blocking writes; a tiny helper library is fine), keyed by **`user.id`**, and **deleted on sign-out** so financial data never stays readable on a shared or borrowed device.
- **Future work (out of scope here):** Offline drafts (adding bills offline and syncing later with conflict handling) stay on the list for a later phase.

**Decided & shipped:**
- Read-only offline mode in IndexedDB, keyed by `user.id`, deleted on sign-out, with "last updated" banner; offline drafts deferred to the next wave ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848693717)).
- Ran **after Section 4a**, never in parallel with 4a ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411)).
- Merged as PR #89 (`2675415`), with the design-system `offline` icon mirror in PR #92 (`5d77861`).

---

## Section 4 — Server-Side Stats RPCs (4a) & Group Budgets (4b) (Shipped)

### Phase 4a — Stats in Postgres (Shipped — PRs #83, #86, #87, #91)

**Why:** `AccountStats` and `GroupStats` previously downloaded full bill/item/share histories across all groups just to aggregate client-side. Moving stats aggregation to Postgres solved scaling and established the compact payload shape before Section 2 cached it in IndexedDB.

- Added Postgres RPCs (`get_group_stats`, `get_account_stats`) computing per-category, per-month, and paid-vs-consumed totals server-side (incorporating `departure_snapshots` for departed groups).
- **Parity tests required:** Run identical fixtures through the SQL functions and existing JS (`settlement.js` / `categoryStats.js`) and assert identical numbers so the two versions of the money maths cannot drift apart.
- **Merged:** PR #83 (`eea1191`, core RPCs & parity fixture), PR #86 (`fb3be5e`, Graphs pages & personal group budgets moved to the per-day payloads), PR #87 (`c8ecbf9`, snapshot cast guard, negative bar clamp, golden parity test), and PR #91 (`2f3d68d`, wider golden parity, independent balance check, sub-second `day_top` precision, `GroupStats` cancel guard).

### Phase 4b — Shared Group Budgets & Category Hygiene (Shipped — PR #90)

- **Group-level budgets:** Separate from personal budgets (`spending_thresholds`), tracked against the **group's total spending** (not each member's share).
- **Admin-only controls, enforced by RLS:** An admin-only switch in Group settings turns budgets on (**off** by default for every new group; only admins see the switch). Only admins can edit group budgets — enforced in Postgres RLS, not just in the UI.
- **Member visibility:** When budgets are turned on, every member of the group sees the budgets and their progress.
- **Category hygiene:** Normalize cross-group category merging case-insensitively (`Groceries` = `groceries`, trimmed) across `AccountStats`, `budgets.js`, and `BudgetsSection.jsx`.

**Decided & shipped:**
- 4a came first with SQL-vs-JS fixture parity tests; Section 2 ran after 4a ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411)).
- Group budgets track group total, admin-only toggle (off by default) & edit enforced by RLS, visible with progress to all members when enabled, separate from `spending_thresholds` ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848694243)). Merged as PR #90 (`f37d0fd`).

---

## Section 6 — Per-Group Currency & User Time Zones for Subscriptions (Shipped — PR #94)

*(Numbered Section 6 to match `#77` comments; Section 5 was cut per `#77`.)*

### Per-Group Currency
- Added a currency per group (`groups.currency_code`, e.g. a trip group in `JPY` alongside a home group in `EUR`, defaulting to `'EUR'` or the creator's Settings → Currency default) with no currency conversion.
- Only group admins can change a group's currency (`set_group_currency(target_group_id, currency_code)`).
- Wherever figures from groups in different currencies meet (`AccountStats`, `AccountGraphs`, recaps), Spesa displays **separate totals per currency** — never adding mixed currencies together. Personal budgets filter by the active currency tab.
- Per-bill currencies and exchange rates remain out of scope (`domain-research` first if ever picked up).

### Subscriptions Time Zones (User Account / Device, Not Per Group)
- Time zone belongs to the **user** (their account and device), not to the group.
- Added `profiles.time_zone` (validated against `pg_timezone_names`), auto-populated once from the device on sign-in if null (`set_profile_time_zone(tz, only_if_null)`) and editable in Settings → Profile.
- Server-side subscription generation (`pg_cron` → `private.generate_due_recurring_bills()`) uses the subscription creator's stored time zone, falling back to `Europe/Rome` if unset, and stays idempotent across time-zone changes.
- Dates and times display in each viewer's own time zone.
- `profiles.time_zone` is kept private from groupmates via column-level `SELECT` grants + `public.get_my_time_zone()` (note: #77 earlier recorded that past groupmates could keep reading it; the stricter column grant shipped in PR #94).
- **Still deferred:** Multi-payer recurring bills remain deferred until someone asks for them. Web Push notifications shipped in Wave 4 (PR #98).

**Decided & shipped:**
- Per-group currency with separate totals per currency wherever groups meet; no mixed-currency sums or FX ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848693308)).
- Time zone follows user account/device (not group); multi-payer recurring bills deferred ([#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848943507)).
- Section 6 Q1–Q4 confirmed and merged as PR #94 (`5119614`).

---

## Database Hardening — Supabase & Postgres Audit

Follow-up batches from reviewing `supabase/schema.sql`, migrations, app queries, and live Supabase advisors against `supabase` and `supabase-postgres-best-practices` (negative `items` prices and `bill_payers` amounts stay unconstrained so receipt discounts/refunds and multi-payer edge cases remain supported; HaveIBeenPwned leaked-password protection is skipped as a Pro-plan feature).

### Batch 1 — Quick Hardening Wins (Shipped — PR #82)
- Scoped every RLS policy explicitly with `TO authenticated` and revoked table DML privileges from `anon`.
- Added `groups_one_personal_per_user_idx` (unique partial index) + race-safe handling in `get_or_create_personal_group()`, replaced `group_members_claim_token_idx` with a `UNIQUE` partial index, added `FOR UPDATE` in `claim_guest_profile()`, and added explicit `auth.uid() is null` guards in user-acting `SECURITY DEFINER` RPCs.
- Added core `CHECK` constraints (`payments.amount > 0`, `payments.from_member <> to_member`, `item_shares.shares > 0`, `recurring_bills.amount > 0`, `recurring_bills.day_of_month between 1 and 31`, non-blank names where required).
- Fixed FK `ON DELETE` rules (`created_by` FKs and `groups.admin_id` → `ON DELETE SET NULL`; `item_shares.member_id` → `ON DELETE NO ACTION` while keeping `item_shares.item_id` `ON DELETE CASCADE`, plus an index on `groups(admin_id)`). Merged as PR #82 (`e565b6f`).

### Batch 2 — Structural Integrity & Atomic RPCs (Shipped — PR #93)
- Enforced same-group FK integrity (`UNIQUE (group_id, id)` + composite FKs on `bills`, `payments`, `recurring_bills`, and `group_budgets.category_id` per #77 approval) and blocked `group_id` mutation across group-scoped tables.
- Moved guest `claim_token` generation into `get_or_create_guest_claim_token()` (dropping `claim_token` from direct `UPDATE` grants) and widened new `groups.invite_code` entropy to 16 hex chars.
- Wrapped multi-step writes (`set_bill_payers()`, `delete_recurring_bill()`) in atomic Postgres RPCs.
- Moved internal `SECURITY DEFINER` helpers (`is_group_member`, `generate_due_recurring_bills`, `recurring_next_due`, `guard_member_active_change`, `prevent_group_id_change`, `handle_new_user`) into a non-exposed `private` schema and rebound all RLS policies, triggers, RPCs, and `pg_cron`.
- Added deterministic `.order('id')` tie-breakers to `fetchAllRows()` call sites and pinned `@supabase/supabase-js` to `2.110.8`. Merged as PR #93 (`aaa4824`).

### Later (At Scale)
- Replace unfiltered Realtime subscriptions on `items` / `item_shares` with group-scoped Broadcast or denormalized `group_id`.
- Batch Splitwise imports into chunked RPCs if large imports become common.

---

## Wave 4 — Offline Drafts & Push Notifications (Shipped — PRs #97, #98)

Both tracks shipped after PR #96 (v1.94 visual QA polish) with independent black-box tests, cross-reviews, and design-system mirrors:

### Track A — Offline Drafts & Sync (Shipped — PR #97, `0069d66`)
- Built on Section 2's read-only IndexedDB mode (PR #89).
- Allows creating new bills and recording payments while offline, storing queued drafts per `user.id` (wiped on sign-out, with an unsynced-drafts safeguard modal), and syncing automatically without duplicates via atomic idempotent Postgres RPCs (`create_bill_draft`, `create_payment_draft`), `SyncQueueSheet`, and `DraftBillSheet`.
- Brief: [`docs/brief/offline-drafts-sync.md`](brief/offline-drafts-sync.md).

### Track B — Push Notifications (Shipped — PR #98, `ad8df74`)
- Opt-in Web Push notifications (`injectManifest` SW in `src/sw.js` + `src/swPush.js`, `public.push_outbox`, `supabase/functions/send-push`, **Settings → Notifications**, and per-group mute toggle) for new bills, recorded payments, recurring bills, and 80%/100% monthly budget alerts (private by default, opt-in quiet hours, 2-minute debounce, actor excluded on group alerts).
- Brief: [`docs/brief/push-notifications.md`](brief/push-notifications.md).
- Migration `20261221020000_push_notifications.sql` sequenced after `20261221010000_offline_draft_rpcs.sql`.

---

## Next up — Handling Multiple Files (Not started)

Requested by the owner on 2026-12-23. Today the new bill page takes one receipt at a time, and dropping several files at once only shows "Drop one receipt at a time."

**To decide with the owner before a brief:**
- Whether several files mean one bill (a long receipt in several photos), several bills (one per receipt), or a choice between the two.
- Where it applies: drop area and file picker on a computer, Camera and Gallery on a phone, scanning into an existing bill.
- How many files at once, and what happens when one of them can't be read.

---

## Wave Order & Work Division

*(Agreed wave order — [#77 comment](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7848692411); coordinate hot files and brief approvals via `#74` and `#77`.)*

| Wave | Track A | Track B | Status / ordering notes |
|---|---|---|---|
| **Batch 1 (shipped)** | **DB Hardening Batch 1** (`PR #82`) | — | Merged (`e565b6f`); PRs #76–#81 merged earlier |
| **Wave 1 (shipped)** | **Section 4a** — Stats in Postgres (`PRs #83, #86, #87, #91`) | **Section 1** — Quick UX polish (`PR #84`) + input/filter fixes (`PR #85`) | Merged; SQL-vs-JS parity pinned |
| **Wave 2 (shipped)** | **Section 2** — Read-only offline mode (`PR #89`, icon mirror `PR #92`) | — *(Section 3 cut — see `#77` / `PR #88`)* | Merged after Section 4a |
| **Wave 3 (shipped)** | **Section 4b** — Shared group budgets & category hygiene (`PR #90`) | **Section 6** — Per-group currency & user time zones (`PR #94`) | Merged |
| **Batch 2 (shipped)** | **DB Hardening Batch 2** (`PR #93`) | — | Merged (`aaa4824`) before PR #94 |
| **Wave 4 (shipped)** | **Offline drafts & sync** (`PR #97`, `0069d66`) | **Push notifications** (`PR #98`, `ad8df74`) | Shipped after PR #96 visual QA polish (`358096c`); PR #97 merged first, PR #98 rebased with migration `20261221020000` |
