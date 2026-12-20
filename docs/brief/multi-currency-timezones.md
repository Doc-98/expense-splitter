# Per-Group Currency & User Time Zones for Subscriptions (Roadmap Section 6)

**Branch:** `feat/multi-currency-timezones` · **Implements:** Antigravity · **Black-box tests:** Claude
**Areas:** Supabase (migration, `schema.sql`, db-checks) / lib / context / pages · **Claimed shared files:** `supabase/schema.sql`, `supabase/db-checks/cases.sh`, `src/lib/appVersion.js` (`WHATS_NEW`), `README.md`
**Status:** **Approved by owner on #77 (2026-12-20)** — all Q1–Q4 recommendations confirmed.

## Goal

Today Spesa stores a single display currency per device in `localStorage` (`CurrencyProvider`) and generates recurring bills in a hardcoded `'Europe/Rome'` time zone (`generate_due_recurring_bills()`). People who share a trip group in `JPY` or `USD` alongside a home group in `EUR` see the wrong currency symbol on one of them, and users outside Italy get recurring bills created on the wrong calendar day. After this change, each group carries its own `currency_code` (with separate totals per currency everywhere groups meet — never mixed-currency sums), and time zones belong to each user's account/device (`profiles.time_zone`) so recurring bills generate on the creator's due date and display in every viewer's own local time zone.

## Decisions already made (#77)

- **Per-group currency, no FX conversion:** each group has a `currency_code` (e.g. `EUR`, `USD`, `GBP`, `JPY`, `CHF`, etc.). No exchange rates or currency conversion (#77).
- **Separate totals per currency wherever groups meet:** on `AccountStats` (`Your Stats`), `AccountGraphs`, and personal budgets/balances, show **one total per currency** — never sum `EUR` + `JPY` together (#77).
- **Per-bill currencies & FX stay out of scope** (`domain-research` first if ever picked up) (#77).
- **Time zone belongs to the user's account/device, not the group:** dates/times display in each viewer's own time zone; server-side subscription generation uses the creator's stored time zone, falling back to `'Europe/Rome'` if unset; generation stays idempotent across time-zone changes (#77).
- **Multi-payer recurring bills and push notifications stay deferred** (#77).

## Open questions to confirm before implementing

1. **Q1 — Who can change a group's currency (`groups.currency_code`)?**
   - **Recommended:** **Group admin only** (via a `SECURITY DEFINER` RPC `set_group_currency(target_group_id, currency_code)`), since changing currency relabels every historical bill in the group. (Alternative: any active member, like group name.)
2. **Q2 — Default currency for existing & newly created groups:**
   - **Recommended:** Existing groups backfill to `'EUR'` (the current app default); `create_group(name, currency_code default 'EUR')` passes the creator's current default currency from Settings → Currency (so the Settings currency preference becomes "default for new groups & Personal space").
3. **Q3 — Personal budgets (`spending_thresholds`) when you belong to groups in multiple currencies:**
   - **Recommended:** Personal budgets apply to your default currency (matching your Personal space), or filter `AccountStats` budgets by the active currency tab when you have groups in >1 currency — avoiding adding `JPY` spend into an `EUR` budget cap.
4. **Q4 — Confirm `profiles.time_zone` mechanics (proposed in `#77`):**
   - Add `profiles.time_zone text` (validated against `pg_timezone_names.name`), auto-populated once from `Intl.DateTimeFormat().resolvedOptions().timeZone` on login if null, and editable in **Settings → Profile**.
   - `generate_due_recurring_bills()` computes each subscription's `"today"` in `coalesce(creator_profile.time_zone, 'Europe/Rome')` and stamps `bills.created_at` at `due::timestamp at time zone tz`.
   - Idempotency: `recurring_bills.next_due_date` advances atomically inside the `FOR UPDATE` row lock, so changing `profiles.time_zone` west/east can never create a duplicate bill for a `due` date already passed (additionally guarded by an optional `unique (recurring_bill_id, due_date)` or `last_generated_due_date` check).

## Behaviour

### B1. Database schema & RPCs (strictly additive)
1. `groups.currency_code text not null default 'EUR'` with `CHECK (currency_code ~ '^[A-Z]{3}$')`.
2. `departure_snapshots.currency_code text not null default 'EUR'` (snapshotted when leaving a group so departed groups keep their currency forever, even if the group is later deleted).
3. `profiles.time_zone text` (nullable; validated against `pg_timezone_names` when non-null via trigger and `set_profile_time_zone()` RPC). Column-level `SELECT` on `profiles.time_zone` is revoked from `authenticated` so groupmates never see another user's time zone; callers read their own via `get_my_time_zone()`.
4. `get_group_stats(target_group_id, time_zone)` includes `'currency_code'` on the top-level payload (additive JSON field, backwards-compatible with existing tests).
5. `get_account_stats(time_zone)` includes `'currency_code'` on every entry in `groups[]` and `departed[]` (and passes it on `days[]` or resolves via `group_id`), enabling `statsPayload.js` to group every figure strictly by currency without ever summing across currencies!
6. `generate_due_recurring_bills(target_group_id)`:
   - Joins `profiles` on `recurring_bills.created_by` to read `tz = coalesce(p.time_zone, 'Europe/Rome')` (validated via `pg_timezone_names`, falling back to `'Europe/Rome'` if invalid).
   - Evaluates `today_in_tz := (now() at time zone tz)::date` per subscription row and only fires when `t.next_due_date <= today_in_tz`.
   - Advances `next_due_date` atomically under `FOR UPDATE SKIP LOCKED` and never creates duplicate occurrences if the user changes time zones.

### B2. Client currency formatting
1. Add `formatMoney(amount, currencyCode)` in `src/lib/currency.js` (zero-decimal currencies like `JPY` formatted with 0 decimals or standardized 2 decimals — confirm with `CURRENCIES` list: `EUR`, `USD`, `GBP`, `CHF`, `JPY`, `CAD`, `AUD`, `SEK`, `NOK`, `DKK`, `PLN`, `CZK`, etc.).
2. Inside any group route (`/groups/:groupId/**`), format every amount using that group's `currency_code` (not the device's `localStorage` currency).
3. In `GroupSettings → General`, display the group's currency (editable by admin per Q1).
4. On `AccountStats` (`/stats`) and `AccountGraphs` (`/stats/graphs`):
   - When all live + departed groups share **one** currency: UI looks identical to today (zero visual clutter for single-currency users!).
   - When groups span **2+ currencies**:
     - Summary tiles ("You fronted", "Your share", "Overall balance") show one cleanly stacked line per currency (never summed together!).
     - "By group" table formats each row in its own currency.
     - "By category", "By month (fronted)", "Budgets", and Graphs provide a clean currency selector pill (`EUR | JPY`) so every bar chart & budget compares apples to apples!

### B3. User time zone in Settings
1. On login, if `profiles.time_zone` is `null` and `Intl.DateTimeFormat().resolvedOptions().timeZone` returns a valid IANA name, persist it once automatically.
2. **Settings → Profile** shows a `"Time zone"` selector (defaulting to detected device zone, searchable or grouped by common IANA zones) explaining it controls when your scheduled subscriptions generate.

## Edge cases

- **Single-currency user (90%+ of users):** zero extra currency tabs or clutter on `AccountStats` / `AccountGraphs`.
- **Mixed-currency user with departed group in `JPY` and live group in `EUR`:** `overallBalance` returns `{ EUR: ..., JPY: ... }` — never sums `-¥5,000` + `+€20.00`.
- **DST transitions & time-zone change from `Pacific/Honolulu` to `Pacific/Auckland`:** `generate_due_recurring_bills()` never double-creates a recurring bill for the same `next_due_date`.
- **Invalid IANA string in `profiles.time_zone`:** rejected on write; generator defensively falls back to `'Europe/Rome'`.
- **Zero-decimal currencies (`JPY`):** keep integer-cent storage and 2 decimal places consistently across all currencies (`formatMoney(1500, 'JPY')` → `¥1,500.00`) under Spesa's "cents everywhere" model so `numeric(10,2)` storage, `get_group_stats` cents math, and display formatting stay uniform.

## Public surface (planned)

- **Supabase:** `groups.currency_code`, `departure_snapshots.currency_code`, `profiles.time_zone`, `set_group_currency()`, updated `create_group()`, `get_group_stats()`, `get_account_stats()`, `generate_due_recurring_bills()`.
- **`src/lib/currency.js`:** `CURRENCIES`, `formatMoney(amount, currencyCode)`, `currencySymbol(currencyCode)`.
- **`src/lib/statsPayload.js`:** `accountStatsByCurrency(payload, range)`, `overallBalanceByCurrency(payload)`.
- **`src/lib/timeZone.js`:** `detectDeviceTimeZone()`, `syncUserTimeZone(supabase, userId)`.

## Out of scope

- Per-bill currency overrides inside a group.
- Automatic or manual exchange rates / FX conversion.
- Multi-payer recurring bills and push notifications.

## Done when

- Owner confirms Q1–Q4 (recorded on `#77`).
- Additive migration + `schema.sql` + local Postgres checks (`fresh` & `upgrade`) green (including multi-currency stats parity & timezone idempotency tests).
- `npm run check` green, `WHATS_NEW` + `README.md` updated.
