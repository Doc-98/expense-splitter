# Stats in Postgres (Roadmap Section 4a)

**Branch:** claude/stats-rpcs-4a-96297c · **Implements:** Claude (backend + frontend subagents) · **Black-box tests:** Antigravity
**Areas:** Supabase (migration, `schema.sql`, db-checks) / lib / pages · **Claimed shared files:** `supabase/schema.sql`, `WHATS_NEW` (`src/lib/appVersion.js`)

## Goal

Group Stats (`/groups/:id/stats`) and Your Stats (`/stats`) today download every bill, item and share of every group
(`get_group_bills`, plus one `get_group_balances` call per group) and aggregate on the phone. After this change each
page makes **one** RPC call that returns compact, per-day aggregates computed in Postgres; the page only sums days
inside the selected period. Numbers on screen stay the same (exceptions listed under "Behaviour that changes"), the
"Still loading full history" notices disappear, and the payload is the shape Section 2 (offline) will later cache in
IndexedDB.

## Decisions already made

- 4a ships before Section 2 and never in parallel with it (#77).
- SQL and the existing JS money maths must give **identical numbers on shared fixtures** (#77, owner's condition).
- Personal "spent" = own consumed share, not fronted (CLAUDE.md). Your Stats keeps showing both, labelled as today.
- Time zone belongs to the user/device (#77, Section 6). Until `profiles.time_zone` exists, the device zone is passed in.
- Per-group currency (Section 6) is not in this work; the payload keeps per-group rows so Section 6 can split by
  currency later without a shape change.

## Inventory: what the two pages render today, and where each number comes from

All of today's maths runs on `rawBills/rawItems/rawShares` (from `deriveBillsItemsShares`) after
`filterByDateRange(start, end)` for the selected period (`getPeriodRange(granularity, offset)`, **device local time**,
weeks Monday-start, `[start, end)`; `all` = no filter). An item's portion for a person is
`total_price × shares / Σ shares of that item` (items whose Σ shares ≤ 0 are skipped). A bill's payer credit is
`bill_payers` amounts when any rows exist, else the bill total (Σ items, 0 if no items) to `paid_by`, else nobody
(`creditPayers`). Payments (`payments` table) and `bills.settled` play **no part** in any stats figure. Values are
floats in euros; "round2" = `Math.round(x*100)/100`.

### Group Stats (`src/pages/GroupStats.jsx`)

| # | Shown | Produced by | Rounding |
|---|---|---|---|
| G1 | "total spent" | Σ `totalsByBill(items)` over bills in period | none needed (cents) |
| G2 | "bills" count | number of bills in period (itemless bills included) | — |
| G3 | "avg. bill" | G1 / G2 (0 when no bills) | displayed via `format` |
| G4 | By person: Fronted / Their share (hidden for personal groups) | `computeSpendingTotals` → `.paid` / `.consumed` per member; a member is listed iff they have a totals entry (credited as payer, even €0, or hold a share row on an item with Σ shares > 0) **and** are in `fetchAllGroupMembers` (guests "(guest)", inactive "(left)") | round2 per member at end of period |
| G5 | By category bars (by category **id**, "Uncategorized" for none) | `computeCategoryTotals` (item's category, else bill's, else `uncategorized`), sorted by amount desc | round2 per category at end |
| G6 | Comparison badges on G1 and each G5 row (not for `all`) | `comparePeriods(current, previous)` with previous = same granularity, `offset - 1` | inside `comparePeriods` |
| G7 | By month (only `year`/`all`) | Σ bill totals by **local** month of `created_at`, months desc | cents |
| G8 | Biggest bills (top 5) + "paid by" names (hidden for personal) | bills sorted by total desc; ties keep `get_group_bills` order (`created_at desc, id desc`); payers = `bill_payers` names in `member_id` order, else `paid_by`, else "Someone" | cents |
| G9 | Share recap / PDF | same values as G1–G8 | — |
| — | `GroupBudgetsSection` | own fetch, **out of scope** (unchanged) | — |

### Your Stats (`src/pages/AccountStats.jsx`)

Live groups = the caller's `group_members` rows with `active = true` (personal group included). Departed groups =
caller's `departure_snapshots` whose `group_id` is not a live group. Snapshot `daily_totals` is
`{ "YYYY-MM-DD": { paid, consumed, categories?: { "<trimmed name>": amount } } }`, values already round2'd per day,
keys in the leaver's device zone; day keys are compared to period bounds as local dates (`sumDailyInRange`).

| # | Shown | Produced by | Rounding |
|---|---|---|---|
| A1 | "you fronted" | Σ over live groups of `computeSpendingTotals(group slice)[myMemberId].paid` + Σ snapshots `sumDailyInRange(...).paid` | round2 per group, then round2 of the sum |
| A2 | "your share" | same with `.consumed` | same |
| A3 | Comparison badges on A1, A2 (not for `all`) | `comparePeriods` vs previous period | — |
| A4 | "overall balance (now)", never period-scoped | `overallBalanceFrom`: Σ `get_group_balances(g)[myMemberId]` over live groups + Σ `balance` of snapshots with `balance_settled = false` | Postgres `round(…,2)` per group, round2 of sum |
| A5 | By category (your share only) + badges | `computeMyCategorySpend` (key = lower(trim(name)); items where my shares > 0; Uncategorized when no category) merged with `sumCategoryDailyInRange` of snapshots via `mergeCategorySpend`; colour from `mergeCategoriesByName` (categories ordered `created_at asc`) | round2 per key, round2 again on merge |
| A6 | By group table: Fronted / Your share; departed rows "(left)", only shown in `all` or when paid > 0 or consumed > 0; unsettled snapshot balance (`|balance| > 0.01`) + "Mark settled" | `myGroupTotals` per live group; `sumDailyInRange` per snapshot | round2 |
| A7 | By month (fronted) (only `year`/`all`) | per live bill: my `bill_payers.amount`, or bill total if I'm `paid_by`; **skipped when ≤ 0**; + `monthlyFromDaily(snapshot).paid` (not skipped) | none (sum of cents / round2'd values) |
| A8 | Budgets section (own week/month picker, up to 52 weeks / 12 months back, 6-period track record) | `makeSpendForRange` = `computeMyCategorySpend` + snapshot categories, against `spending_thresholds` | as A5 |
| A9 | Share recap / PDF | same values as A1–A7 | — |

`AccountGraphs.jsx`, `GroupGraphs.jsx` and `GroupBudgetsSection.jsx` also download histories; they are **out of
scope** and keep working unchanged (they don't depend on anything this work removes — see "Client switch").

## Behaviour

### B1. Units, time zone, day buckets

1. Every money value in both RPC payloads is an **integer number of cents** (JSON number). Pages divide by 100 only when
   handing a figure to `format()` / existing components.
2. Both RPCs take `time_zone text`, an IANA name. The client passes
   `Intl.DateTimeFormat().resolvedOptions().timeZone`, falling back to `'UTC'` if that is empty.
3. A bill's **day** is `(bills.created_at AT TIME ZONE time_zone)::date`, written `"YYYY-MM-DD"`. Every aggregate is
   per day. Days with nothing to report are omitted.
4. An unknown or null `time_zone` raises an error with SQLSTATE `22023`; the page shows it like any load error.
5. Snapshot day keys are taken **verbatim** (they are already local dates); they are never re-zoned.
6. Each per-day amount is the exact `numeric` sum for that day and bucket, then rounded **once** to cents with
   Postgres `round(x, 2)` (half away from zero; see Open question 1). Paid amounts, bill totals and group totals are
   always whole cents already; only consumed (portion) figures ever round.
7. Why per day: days are the only bucket that nests exactly into Monday-start weeks, months, years, the Graphs "last 4
   months" span and the Budgets week/month history, so every client-side period picker keeps working with no
   re-query. Payload grows with active days, not with bills/items/shares.

### B2. `get_group_stats(target_group_id uuid, time_zone text) → jsonb`

Returns `null` when the caller is not an **active** member of the group (or it doesn't exist). Otherwise:

```json
{
  "version": 1,
  "time_zone": "Europe/Rome",
  "days": [
    {
      "day": "2026-02-01",
      "bill_count": 2,
      "total": 4500,
      "categories": { "<category uuid>": 900, "uncategorized": 3000 },
      "members": { "<group_members.id>": { "paid": 3500, "consumed": 1283 } },
      "top_bills": [
        { "id": "<bill uuid>", "title": "Dinner", "created_at": "2026-02-01T19:00:00+00:00",
          "total": 3000, "payer_ids": ["<member id>", "<member id>"] }
      ]
    }
  ]
}
```

- `days`: one entry per day with ≥ 1 bill in the group, ordered by `day` ascending.
- `bill_count`: bills that day, itemless bills included. `total`: Σ `items.total_price` of those bills (may be 0 or
  negative).
- `categories`: Σ `total_price` per effective category id (item's, else bill's, else the literal key
  `"uncategorized"`). A key is present iff at least one item that day resolves to it (so a net-zero category is
  present with 0). `{}` when the day's bills have no items.
- `members`: a member key is present iff that day they are credited as a payer (even €0 — e.g. `paid_by` of an itemless
  bill) or hold an `item_shares` row on an item whose Σ shares > 0. `paid` = payer credit (B rule above), `consumed` =
  Σ portions, rounded per (day, member). Guests and inactive members included; payments never.
- `top_bills`: at most 5 bills of that day, ordered `total desc, created_at desc, id desc`. `payer_ids`: `bill_payers`
  member ids ordered by `member_id` when any exist, else `[paid_by]`, else `[]`. `created_at` is the ISO timestamp as
  stored (used only for tie-breaking).

### B3. `get_account_stats(time_zone text) → jsonb`

Only ever the **caller's own** figures (`auth.uid()`); never another member's amounts.

```json
{
  "version": 1,
  "time_zone": "Europe/Rome",
  "groups": [
    { "id": "<group uuid>", "name": "Flat", "is_personal": false, "member_id": "<my group_members.id>", "balance": -37783 }
  ],
  "categories": [ { "key": "groceries", "name": "Groceries", "color": "teal" } ],
  "days": [
    { "day": "2026-02-01", "group_id": "<group uuid>", "paid": 3500, "consumed": 1283,
      "categories": { "groceries": 283, "uncategorized": 1000 } }
  ],
  "departed": [
    { "snapshot_id": "<uuid>", "group_id": "<uuid>", "group_name": "Old trip", "left_at": "2026-02-20T10:00:00+00:00",
      "balance": -1230, "balance_settled": false,
      "days": [ { "day": "2026-02-03", "paid": 1250, "consumed": 625, "categories": { "groceries": 625 } } ] }
  ]
}
```

- `groups`: every group where the caller's member row is active, ordered by `lower(name), id` (Open question 7).
  `balance` = caller's row of `get_group_balances(group)` in cents, `0` when there is no row.
- `days`: one entry per (day, live group) where the caller is credited as payer or holds a share row on an item with
  Σ shares > 0 in that group that day (same presence rule as B2 `members`). Ordered `day asc, group_id asc`.
  `paid`/`consumed` rounded per (day, group). `categories`: the caller's portion per key
  `lower(trim(category name))` (`"uncategorized"` when the effective category is none or not found), only for items
  where the caller's shares > 0 (same as `computeMyCategorySpend`), rounded per (day, group, key).
- `categories` (top level): one entry per key appearing anywhere in `days` or `departed`, plus every category of every
  live group. `name`/`color`: from the caller's live groups' categories ordered `created_at asc, id asc`, first per key
  wins (same as `mergeCategoriesByName`); a key only found in snapshots gets the snapshot's trimmed name (first by
  `left_at asc`, then day asc, then raw name asc) and `color: null`; `uncategorized` → `"Uncategorized"`, `null`.
  Ordered by `key`.
- `departed`: the caller's snapshots whose `group_id` is not in `groups`, ordered `left_at asc, snapshot_id asc`.
  `balance` = `round(balance*100)`. Each day: `round(value*100)` of the stored figures; category keys lowercased +
  trimmed, keys colliding after that are summed; `categories` is `{}` for days recorded before category tracking.
  Days ordered ascending.
- No groups and no snapshots → all four arrays empty (page shows the existing "No stats yet" empty state).

### B4. Page figures from the payload (client, `src/lib/statsPayload.js`)

A day `"YYYY-MM-DD"` is in a period iff `new Date(y, m-1, d)` is in `[start, end)` (same as `sumDailyInRange`);
`start/end = null` means all days. All sums are integer cents; outputs are euros (`cents / 100`).

- G1 = Σ `total`; G2 = Σ `bill_count`; G3 = G1/G2 (0 if G2 = 0).
- G4: per member key, Σ `paid` and Σ `consumed` over days in the period; listed iff the key appears in any such day
  and the member is in the roster.
- G5: Σ per category key; name/colour from `fetchCategories` as today.
- G7: Σ `total` by `day.slice(0, 7)`, months desc.
- G8: merge `top_bills` of days in the period, sort `total desc, created_at desc, id desc`, take 5.
- A1/A2: Σ over live rows' per-group period sums + Σ snapshot days in period.
- A4 = (Σ `groups[].balance` + Σ `departed[].balance` where `balance_settled = false`) / 100.
- A5/A8: Σ per key across `days` and `departed[].days`; name/colour from top-level `categories`.
- A6: live rows in `groups` order with their period sums (0/0 when none), then departed rows filtered as today.
- A7: Σ `paid` by month over `days` and `departed[].days` (see Open question 3 on the "≤ 0 skipped" rule).
- G6/A3 comparisons: the same functions run for the previous period on the same payload; no extra request.

### B5. Worked example (fixture "flat", tz `Europe/Rome`)

Group **Flat**: members A (account Ua), B (account Ub), guest Gi, C (account Uc, `active = false`). Categories
Groceries, Household, Rent. A's personal group **Me** has category `groceries` (lowercase, created later than Flat's).

| Bill | created_at (UTC) | Rome day | Payers | Items (price → shares) |
|---|---|---|---|---|
| Supermarket, cat Groceries | 2026-01-31T23:30Z | 2026-02-01 | `paid_by` A | €10.00 → A1 B1 Gi1; −€1.00 → A1 B1; €6.00 item cat Household → B2 Gi1 |
| Dinner, no cat | 2026-02-01T19:00Z | 2026-02-01 | `bill_payers` A €20.00, B €10.00 | €30.00 → A1 B1 C1 |
| Empty | 2026-02-10T10:00Z | 2026-02-10 | `paid_by` Gi | none |
| Rent, cat Rent | 2026-02-28T23:30Z | 2026-03-01 | `paid_by` B | €900.00 → A1 B1 |
| Coffee (group Me), cat groceries | 2026-02-01T08:00Z | 2026-02-01 | `paid_by` A | €2.50 → A1 |

Plus a payment A→B €50.00 on 2026-02-05 in Flat, and A's snapshot for left group **Old trip**:
`{"2026-01-15": {"paid": 0, "consumed": 4}, "2026-02-03": {"paid": 12.5, "consumed": 6.25, "categories": {"Groceries ": 6.25}}}`,
`balance -12.30`, not settled.

`get_group_stats(Flat, 'Europe/Rome')` → days:
- `2026-02-01`: `bill_count 2`, `total 4500`, categories `{Groceries: 900, Household: 600, uncategorized: 3000}`,
  members `A {3500, 1283}`, `B {1000, 1683}`, `Gi {0, 533}`, `C {0, 1000}`, top_bills Dinner (3000, payers A,B by id
  order), Supermarket (1500, `[A]`).
- `2026-02-10`: `bill_count 1`, `total 0`, `categories {}`, members `Gi {0, 0}`, top_bills Empty (0, `[Gi]`).
- `2026-03-01`: `bill_count 1`, `total 90000`, `{Rent: 90000}`, `A {0, 45000}`, `B {90000, 45000}`.

Group Stats, month Feb 2026: total €45.00, 3 bills, avg €15.00; A €35.00/€12.83, B €10.00/€16.83, Gi €0.00/€5.33,
C (left) €0.00/€10.00; Uncategorized €30.00, Groceries €9.00, Household €6.00. With `America/Los_Angeles` the
Supermarket bill is on 2026-01-31 and Rent on 2026-02-28 instead.

`get_account_stats('Europe/Rome')` as Ua → `groups`: Flat `balance -37783`, Me `balance 0`; days:
`(2026-02-01, Flat) {3500, 1283, {groceries: 283, uncategorized: 1000}}`, `(2026-02-01, Me) {250, 250, {groceries: 250}}`,
`(2026-03-01, Flat) {0, 45000, {rent: 45000}}`; departed Old trip `balance -1230`, days
`2026-01-15 {0, 400, {}}`, `2026-02-03 {1250, 625, {groceries: 625}}`. Category `groceries` is named "Groceries"
(Flat's is older). Your Stats, Feb 2026: fronted €50.00, your share €21.58, By category Groceries €11.58,
Uncategorized €10.00; By group Flat €35.00/€12.83, Me €2.50/€2.50, Old trip (left) €12.50/€6.25 with "−€12.30 left
unsettled"; overall balance −€390.13. As Uc (inactive in Flat): Flat is not in `groups` and contributes nothing unless
Uc has a snapshot.

## Behaviour that changes (owner-confirmed, see Open questions)

1. A period figure that contains fractional portions on **two or more days** is now the sum of per-day cent-rounded
   values, not one rounding at the end: e.g. €10.00 split 3 ways on 1 Feb and again on 2 Feb gives your share
   €6.66 (333 + 333) where today shows €6.67. At most ½ cent per day in the period, usually 0. Departed groups and
   both Graphs pages already work this way. (Q2)
2. Exact half-cent portions round half away from zero (Postgres), where today's float `round2` is inconsistent
   (€2.01 split 1:1 → today €1.00, new €1.01; −€0.01 split 1:1 → today €0.00, new −€0.01). (Q1)
3. Your Stats' category labels use the oldest category's spelling when two groups differ only by case. (Q4)
4. "By month (fronted)" may include a negative-total bill you fronted. (Q3)
5. No more "Still loading full history" notices; the first visit to Group Stats from the group page shows the
   skeleton for one round trip instead of painting instantly. (Q5)
6. "By group" row order becomes alphabetical. (Q7)
7. Q1's shared rounding helper (`src/lib/money.js`) also feeds `computeSpendingTotals` (the bill list's per-bill "your
   share", `groupViewSnapshot.js`) and `computeDailyTotalsForUser` (new departure snapshots, both Graphs pages): exact
   half-cent splits move one cent there too. `computeBalances` keeps its own rounding (balances unchanged).
8. "By month (fronted)" now applies the selected year to departed groups' months as well (today a left group's months
   from other years leaked into a year view).
9. A device zone Postgres doesn't know (`22023`) is retried once in `UTC` instead of failing the page.

Implementation notes: the pending DB-hardening batch adds `item_shares.shares > 0`, so the 0-weight share edge case is
not in the fixture (a Σ-shares-0 item is an item with no share rows). SQL rounds consumed sums to 9 decimals before
cents to absorb `numeric` division noise; JS uses a 1e-6-cent slack — both only matter within 1e-9 € of a half cent.
Category keys: SQL trims with `\s` and Postgres `lower()`, JS with `trim()`/`toLowerCase()`; they can differ for
non-ASCII letters or NBSP (not in the fixture; follow-up if it ever shows up).

## Edge cases (all must be in the parity fixture)

- Multi-payer bill (`bill_payers`, `paid_by` null) and a bill with both `paid_by` set **and** payer rows (payers win).
- Unequal weights (2:1, 0.5:1.5) and a 0-weight share row (member present in `members`, absent from account `categories`).
- Negative item (discount) inside a bill; a whole bill with negative total; an item with Σ shares = 0 (skipped for
  portions, still counted in `total`/`categories`).
- Itemless bill (counts in `bill_count`, payer present with 0).
- Item category overriding the bill's; category deleted (`category_id` null → falls back) → `uncategorized`.
- Guest member; inactive (left) member still in group stats; caller inactive → `get_group_stats` returns `null`.
- Departed group with snapshot: old-format days (no `categories`), names differing only by case/whitespace, settled
  and unsettled balances; a snapshot for a group the caller has **rejoined** (must be excluded).
- Personal group (in account stats like any group; group page data unchanged).
- Payments present (must change nothing except `balance`).
- Rounding: thirds (10.00/3), exact half cents positive and negative (per Q1), many items whose per-day sum crosses
  a cent boundary.
- Time zone: bills at 23:30Z on a month's last day and 00:30 local on the 1st; a DST-change day (2026-03-29 and
  2026-10-25 in `Europe/Rome`); same fixture run under `Europe/Rome`, `America/Los_Angeles` and `UTC`.
- Ties in `top_bills` (same total, different `created_at`; same total and `created_at`, different id); a day with > 5 bills.
- Non-member, nonexistent group id, signed-out call (`anon` → permission denied), invalid zone (`22023`).

## Security

- Both functions: `language plpgsql stable security definer set search_path = public`, same pattern as
  `get_group_balances` / `get_group_bills` (`20260925011000`, `20260925030000`): one explicit gate up front, then plain
  set-based SQL that never relies on RLS row-by-row.
- `get_group_stats`: `if not public.is_group_member(target_group_id) then return null`. Exposes per-member figures only
  to active members, who can already read every bill of the group.
- `get_account_stats`: `auth.uid()` null → raise `42501`. Reads only `group_members where user_id = auth.uid() and
  active`, those groups' bills/items/shares/payers/categories, and `departure_snapshots where user_id = auth.uid()`.
  Output contains only the caller's own paid/consumed/balance; no other member id or amount appears.
- Privileges: `revoke execute … from public, anon; grant execute … to authenticated;` explicitly in the migration
  (default privileges from `20260925040000` already revoke, state it anyway).
- New migration `supabase/migrations/<timestamp after 20261218170500>_stats_rpcs.sql`, plus the same functions in
  `supabase/schema.sql`. No table, column, policy or index changes; nothing dropped. Existing indexes suffice
  (`bills(group_id, created_at)`, `items(bill_id)`, `item_shares(member_id)`, `bill_payers(member_id)`,
  `departure_snapshots(user_id)`).

## Parity tests

One input fixture, one golden output, two independent producers:

1. **Input** `supabase/db-checks/fixtures/stats-parity.json`: table-shaped, column names exactly as in `schema.sql`
   (`users` (for `auth.users`), `groups`, `group_members`, `categories`, `bills`, `items`, `item_shares`,
   `bill_payers`, `payments`, `departure_snapshots`), fixed UUIDs that don't collide with `seed.sql`, plus
   `"cases": [{ "name", "fn": "get_group_stats" | "get_account_stats", "as_user", "args": {...} }]` covering every
   group × each of the three zones and every user × the three zones. Contains the B5 example and every edge case above.
2. **JS reference** `src/lib/statsParity.test.js` (vitest, runs in CI): for each case, sets `process.env.TZ` to the
   case's zone (first asserting the switch took effect, e.g. `new Date('2026-01-31T23:30:00Z').getDate()`; if
   `vmThreads` workers ignore it, use a vitest project per zone with `env.TZ`), then builds the expected payload from
   the fixture using **only existing functions**: `computeDailyTotalsForUser` (per member / per caller-in-group: day
   presence, paid, consumed), `computeDailyTotalsForGroup` (day totals and category totals), `computeMyCategorySpend`
   on each (day, group) slice (account categories), `totalsByBill` + bill order (`bill_count`, `top_bills`), and
   `computeBalances` with payments for `balance`. Snapshot days are converted with `Math.round(v*100)`. It compares
   the result to the golden file `supabase/db-checks/fixtures/stats-parity.expected.json`
   (`{ "<case name>": <payload> }`); `UPDATE_STATS_GOLDEN=1 npx vitest run src/lib/statsParity.test.js` rewrites it.
3. **SQL** (local, Docker): `run-local.sh` loads the fixture after `seed.sql` with
   `insert into <table> select * from jsonb_populate_recordset(null::<table>, :'fixture'::jsonb -> '<table>')` in FK
   order; a new `== stats parity` section in `cases.sh` runs each case through `as_user` and prints
   `match=<case>` when `rpc_result = golden::jsonb` (jsonb equality: key order free, array order pinned by B2/B3),
   or the diff otherwise. A `base` run must fail them all.
4. **Page parity** `src/lib/statsPayload.test.js`: feeding the golden payload through `statsPayload.js` gives the same
   figures as today's page maths (`filterByDateRange` + `computeSpendingTotals` / `computeCategoryTotals` /
   `computeMyCategorySpend` / `sumDailyInRange` / `overallBalanceFrom`) for every week, month and year touched by
   the fixture plus `all`, exactly, on fixture data that has fractional portions on at most one day per person per
   period; plus dedicated tests pinning each item in "Behaviour that changes" to its new value.

Note: db-checks need Docker and are not in CI; CI guards the JS side (reference == golden), and the backend
implementer runs `bash supabase/db-checks/run-local.sh upgrade` (green) and `base` (stats cases red) before handing
over, and pastes both summaries in the PR.

## Client switch

- New `src/lib/statsApi.js`: `fetchGroupStats(supabase, groupId, timeZone) → payload | null` and
  `fetchAccountStats(supabase, timeZone) → payload` (thin `supabase.rpc` wrappers that throw on `error`), and
  `deviceTimeZone() → string`.
- New `src/lib/statsPayload.js` (pure, see Public surface) implementing B4.
- `GroupStats.jsx`: replace `fetchGroupBills` + `statsRawFromBills` + the two-phase window/backfill with one
  `fetchGroupStats` call, in parallel with `fetchAllGroupMembers`, `fetchCategories` and the `groups` row (kept: name,
  `is_personal`, and not-found → navigate home with "This group is no longer available."; a `null` payload is
  treated the same way). Remove `historyStatus`, `historyWindowStart`, `isViewCovered` usage and both notices.
  Cache-then-revalidate stays, in a new in-memory cache keyed `groupId + '|' + timeZone` storing
  `{ payload, members, categories, groupName, isPersonal }`; GroupStats stops reading and writing `groupStatsCache`
  (which `GroupGraphs.jsx` and `useGroupViewData.js` keep using unchanged).
- `AccountStats.jsx`: replace the `group_members`, `departure_snapshots`, `groups`, `categories`,
  `fetchBillsForGroups` and per-group `fetchGroupBalances` queries with one `fetchAccountStats` call, in parallel with
  `fetchThresholds` (kept). Remove history window/backfill state and notice. New cache keyed
  `user.id + '|' + timeZone` replaces `accountStatsCache` usage on this page. "Mark settled" unchanged, then reloads.
- Unchanged: loading skeletons, error texts ("Couldn't load stats: …", "Couldn't load your stats: …"), empty states,
  `TimeRangeSelector`, `comparePeriods`, `budgets.js` (fed by a payload-based `spendForRange`), recaps/PDF, all
  labels and layout. No design or token change.
- `GroupStats.test.jsx` / `AccountStats.test.jsx`: mocks move from table queries to `supabase.rpc`.
- `WHATS_NEW`: one line, e.g. "Stats pages load in one step, without waiting for your full history."

## Public surface (what tests may call)

- RPC `get_group_stats(target_group_id uuid, time_zone text) → jsonb | null` (B2).
- RPC `get_account_stats(time_zone text) → jsonb` (B3).
- `src/lib/statsPayload.js` (inputs are payloads as above; `range = { start: Date|null, end: Date|null }`; money
  outputs in euros, computed from integer cents):
  - `dayInRange(day, range) → boolean`
  - `groupStatsForRange(payload, range) → { total, billCount, avgBill, members: { [memberId]: { paid, consumed } },
    categories: { [categoryIdOrUncategorized]: amount }, monthly: [[ 'YYYY-MM', amount ], …] (desc),
    biggestBills: [{ id, title, total, payerIds }] (≤ 5) }`
  - `accountStatsForRange(payload, range) → { paid, consumed, byGroup: [{ id, name, left, paid, consumed,
    snapshotId?, balance?, balanceSettled? }], categories: { [key]: { name, amount } }, monthly: [[ 'YYYY-MM', amount ], …] (desc) }`
    (`byGroup` includes departed rows unfiltered; the page applies today's `all`/> 0 filter)
  - `overallBalance(payload) → number`
  - `makeSpendForRangeFromPayload(payload) → (range) => { [key]: { name, amount } }` (drop-in for `makeSpendForRange`)
- `src/lib/statsApi.js`: `fetchGroupStats`, `fetchAccountStats`, `deviceTimeZone` as above.
- Fixture/golden paths in "Parity tests".

## Out of scope

- Section 4b (group budgets, admin toggle, category case-normalisation beyond the display-name rule in B3).
- `GroupGraphs.jsx`, `AccountGraphs.jsx`, `GroupBudgetsSection.jsx` (Q6), offline/IndexedDB (Section 2),
  per-group currency and `profiles.time_zone` (Section 6), changing `computeBalances`/`get_group_balances`.

## Done when

- Migration + `schema.sql` in step; db-checks `upgrade` green, `base` red on the stats cases (summaries in the PR).
- `npx vitest run` and `npx oxlint` green, including parity, payload and page tests.
- Both pages render the B5 figures from mocked RPC payloads; no `get_group_bills`/`get_group_balances` call from
  either page.
- `WHATS_NEW` updated; README "Time period controls"/"Personal spending" and "How the data model works" mention the
  two RPCs and per-day bucketing; #74 updated (claims `schema.sql`, `WHATS_NEW`).

## Open questions (decided)

Status: **decided** — the owner accepted the recommended answer to all seven ([#77](https://github.com/Doc-98/expense-splitter/issues/77#issuecomment-7858156218)).

1. **Half-cent rounding.** SQL rounds half away from zero; today's JS `round2` is float-dependent (€2.01 / 2 → €1.00,
   −€0.01 / 2 → €0.00). Identical numbers need one rule on both sides. Recommended: half away from zero, and switch
   the per-day rounding inside `computeDailyTotalsForUser`, `computeDailyTotalsForGroup`, `computeMyCategorySpend`
   to a shared float-safe helper (this also slightly changes newly written departure snapshots, in the same
   direction). Alternative: keep JS as is and keep exact half-cents out of the fixture (parity then not guaranteed on
   such data).
2. **Per-day rounding drift** (Behaviour that changes #1): accept sums of per-day cents (recommended: exact,
   compact, same as departed groups and Graphs), or keep end-of-period rounding by sending unrounded per-day values
   (bigger payload, back to float sums on the client).
3. **"By month (fronted)" and negative bills:** today a bill you fronted with total ≤ 0 is skipped in that chart only
   (but counted in "you fronted", and never skipped for departed groups). Recommended: drop the skip, chart =
   Σ daily paid. Alternative: add a positive-only `paid_chart` field per day.
4. **Category label casing in Your Stats** when groups spell a category differently ("Groceries" vs "groceries"):
   recommended the oldest category's spelling (deterministic, matches how its colour is already picked); today it
   depends on download order.
5. **First visit from the group page:** Group Stats currently paints instantly from bills the group page already
   downloaded; with the RPC it shows the skeleton for one round trip. Accept (recommended), or keep a JS fallback
   from `groupStatsCache` (two code paths for the same numbers, which is what 4a is meant to remove).
6. **Graphs pages and group budgets:** switch `GroupGraphs`, `AccountGraphs` and `GroupBudgetsSection` to these
   payloads in this PR, or a follow-up (recommended follow-up; the payload already carries what they need).
7. **"By group" row order:** today it's whatever order the database returns. Recommended alphabetical
   (`lower(name)`); alternatives: personal group first, or oldest group first.
