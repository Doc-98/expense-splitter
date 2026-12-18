# Spesa — Product & UX Plan of Action (Draft for Alignment)

This plan turns the product and UX opportunities from our codebase audit into concrete, prioritized sections. Review with Claude and the project owner first; once we agree on priorities and open product decisions, each approved section becomes a `docs/brief/<feature>.md` split across Claude and Antigravity without hot-file collisions.

---

## Section 1 — Quick UX Polish & Navigation Hygiene (Small / Low Risk)

**Why:** Removes day-to-day paper cuts with minimal architectural risk — great first parallel batch.

- **Unify app branding in header:** `src/components/AppHeader.jsx` still displays `"Expense Splitter"` while `index.html`, `Login.jsx`, and the design system brand book use `"Spesa"`.
- **Deep-linkable Settings & Group Settings:** Sync the active tab in `Settings.jsx` and `GroupSettings.jsx` with `?section=` via `useSearchParams` (so browser refresh keeps your tab and links like "Settings → Budgets" in `AccountStats.jsx` become clickable).
- **Safe `BackButton` fallback:** Pages using `navigate(-1)` (`Settings`, `Guide`, `About`, `ScanSettings`) dead-end when opened in a new tab or fresh PWA launch. Fall back to `/` (or the parent group) when `window.history.state?.idx === 0`.
- **iOS Safari install hint:** `InstallPrompt.jsx` only handles `beforeinstallprompt` (Chromium). Add a dismissible iOS Safari standalone-detection banner explaining Share → *Add to Home Screen* (matching the design system's `InstallPrompt` styling).

**Open decisions to confirm before briefing:**
1. Should `AppHeader` say `"Spesa"` everywhere (note: `AppHeader.test.jsx` currently queries `"Expense Splitter"` — test would update alongside it)?

---

## Section 2 — True Offline PWA Experience (Medium)

**Why:** Spesa already precaches its app shell, fonts, and PDF worker via Workbox, yet closing and reopening the PWA offline wipes `sessionStorage` caches and shows empty screens + raw Supabase fetch errors.

- **Connectivity awareness:** Add a tiny `useOnlineStatus()` hook (`navigator.onLine` + `online`/`offline` listeners) and a subtle top offline banner using the design system's `StatusMessage` styling (`"You're offline — showing saved data. Edits will be available once you're back online."`).
- **Persistent read-only cache:** Mirror critical read caches (`groupsListCache`, top N recent `groupViewCache` snapshots, `accountStatsCache`) to IndexedDB (or size-capped `localStorage` keyed by `user.id`, cleared on sign-out) so opening the installed PWA on a flight or in a supermarket basement still shows your groups, recent bills, and balances.
- **Graceful offline guards:** Disable or clearly inform on write actions when offline instead of surfacing raw `Failed to fetch` errors. *(Full offline write-queue / conflict resolution stays out of scope for this phase.)*

**Open decisions to confirm before briefing:**
1. Read-only offline cache first (recommended — simple, safe with Postgres settlement), or do we want an offline "draft bill" queue too?
2. IndexedDB (larger quota, async) vs `localStorage` (simpler, ~5 MB cap)?

---

## Section 3 — Weighted / Unequal Item Shares in the UI (Medium)

**Why:** `item_shares.shares` in Postgres and `settlement.js` **already support arbitrary numeric weights** — only the UI (`BuyerPicker.jsx` / `ItemRow.jsx`) restricts users to `0` or `1`, forcing workarounds like duplicate items when someone had 2 drinks or paid 70/30.

- **UI interaction (needs `designer` 2–3 mockup variants first):**
  - Keep one-tap toggle (`0 ↔ 1`) and double-tap ("only this person") untouched for speed.
  - Add an unobtrusive way to adjust weights (e.g., long-press / "Custom split" popover on an item or on simple one-item bills) supporting **shares (2×, 3×)** and optionally **exact amounts / percentages** converted into `shares`.
- **Display & recaps:** Show non-1 weights clearly on `ItemRow` (e.g., `2×` badge next to avatar, never colour-only, 44px touch targets) and in text/PDF recaps.

**Open decisions to confirm before briefing:**
1. Should v1 expose integer share multipliers (`1×`, `2×`, `3×`), exact amounts (`€12` / `€8`), or both?
2. Should simple one-item bills also support unequal splits directly under the amount, or itemized bills first?

---

## Section 4 — Server-Side Stats RPCs & Group Budgets (Medium-Large)

**Why:** Today `AccountStats` and `GroupStats` fetch every bill/item/share across all groups to aggregate client-side (slow on large histories, noted in `README.md` Roadmap). Moving aggregation to Postgres solves scaling *and* cleanly unlocks shared group budgets.

- **Phase 4a — Postgres stats RPCs:**
  - Add `get_group_stats(target_group_id, from_date, to_date)` and `get_account_stats(from_date, to_date)` returning per-category, per-month, and paid-vs-consumed totals computed server-side (incorporating `departure_snapshots` for departed groups).
  - Keep client-side math in `settlement.js` / `categoryStats.js` for unit tests and instant cache patching while removing full-history downloads on stats/graphs pages.
- **Phase 4b — Shared group budgets & category hygiene:**
  - Add optional group-level monthly budgets per category (separate from personal `spending_thresholds`, with RLS restricted to group members).
  - Normalize cross-group category merging case-insensitively (`Groceries` = `groceries`) in `AccountStats` (resolving the `README.md` v1 limitation).
  - Optional: effective-dated budget thresholds so editing a budget doesn't rewrite historical track-record months.

**Open decisions to confirm before briefing:**
1. For group budgets, is the budget tracked against the **whole group's total spend** or each member's share?
2. Who can edit a group budget — any active member, or group admin only?

---

## Section 5 — Shared-Group Bank Import & Receipt Photo Retention (Large)

**Why:** Bank import is already a flagship feature in Personal space, and receipt scanning is a core flow — both have natural next steps requested in real use.

- **Phase 5a — Bank statement import for shared groups:**
  - Lift the `is_personal`-only gate in `GroupDataSection.jsx` and `ImportBankStatement.jsx`.
  - Add a default split selector during import setup (e.g. "Split evenly with everyone" vs per-card buyer picker during review), with `paid_by` set to the importing user.
  - Keep existing PII stripping (`detailsForClassifier`) and cross-group duplicate detection.
- **Phase 5b — Optional receipt photo retention:**
  - Store client-compressed WebP/JPEG thumbnails in a private Supabase Storage bucket (`receipts/<group_id>/<bill_id>.webp`) with storage RLS tied to `is_group_member(group_id)`.
  - Show a "View receipt" thumbnail/lightbox inside `BillView` and delete the stored file when the bill or group is deleted.
  - Guard Free-tier storage quota (e.g. client-side resize to ≤1200px / ~150 KB, opt-in toggle per scan or per group).

**Open decisions to confirm before briefing:**
1. Should receipt storage be opt-in per scan ("Save photo with bill") or an account/group setting?
2. Do we want an automatic retention limit (e.g., keep originals 90 days or stay within Supabase's 1 GB Free Storage tier)?

---

## Section 6 — Subscriptions v2 & Multi-Currency Foundation (Large / Domain-Heavy)

**Why:** Current subscriptions are locked to `Europe/Rome` and single-payer fixed splits; currency in Settings is a display-only symbol swap.

- **Subscriptions v2:**
  - Store an optional IANA timezone per group (defaulting to creator's browser timezone, falling back to `Europe/Rome`) so `generate_due_recurring_bills()` fires on the group's local calendar date.
  - Support multi-payer recurring bills and optional "notify / highlight newly generated bills" badge in the group list.
  - Add lightweight failure visibility for `pg_cron` runs (or surface last-generated date cleanly in `GroupSubscriptionsSection`).
- **Multi-currency (requires `domain-research` role first):**
  - **Step 1 (low complexity):** Per-group currency (`groups.currency_code`, e.g. a trip group in `JPY` or `USD` while your home group is `EUR`) — zero FX complexity, huge real-world value for travel!
  - **Step 2 (optional, higher complexity):** Per-bill currency with frozen exchange rate at bill creation time (requires `domain-research` on how Splitwise/Tricount handle FX rounding and cross-group `AccountStats` totals).

**Open decisions to confirm before briefing:**
1. Is **per-group currency** enough for now, or do you want mixed currencies within the same group?
2. Should push notifications (Web Push / VAPID via Supabase Edge Function) be part of this roadmap or stay deferred?

---

## Suggested Work-Division Order (Once Agreed)

| Wave | Claude Track | Antigravity Track | Shared Hot Files |
|---|---|---|---|
| **Now (in flight)** | Brief 1 (`fix/audit-bugfixes`) + Brief 2 (`perf/engineering-hardening`) | Setup PR (`chore/agy-setup-and-optimizations`), then black-box tests & cross-review for Briefs 1 & 2 | `schema.sql` (Brief 1 only), `App.jsx` (Brief 2 only) |
| **Wave 1** | Section 4a (Postgres stats RPCs — backend heavy) | Section 1 (UX polish & navigation) + Section 2 (Offline read-only PWA) | Minimal overlap |
| **Wave 2** | Section 3 (Weighted item shares — after `designer` mockups) | Section 5a (Shared-group bank import) | Claim `BillView` / `GroupDataSection` cleanly on `#74` |
| **Wave 3** | Section 4b (Group budgets) + Section 6 (Per-group currency / Subscriptions v2) | Section 5b (Receipt thumbnails in Supabase Storage) | Coordinate `schema.sql` migrations sequentially via `#74` |
