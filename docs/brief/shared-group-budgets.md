# Shared Group Budgets & Category Hygiene (Roadmap Section 4b)

**Branch:** `feat/shared-group-budgets` · **Implements:** Antigravity · **Black-box tests:** Claude
**Areas:** Supabase (migration, `schema.sql`, db-checks) / lib / components / pages · **Claimed shared files:** `supabase/schema.sql`, `supabase/db-checks/cases.sh`, `src/lib/appVersion.js` (`WHATS_NEW`), `README.md`

## Goal

Today Spesa only supports personal budgets (`spending_thresholds`), which measure your own consumed share across all your groups. Shared households and trips also want a shared budget against the **group's total spending** (all members combined), controlled by the group admin and visible to every member when turned on. This feature adds opt-in shared group budgets with Postgres RLS enforcement and ensures cross-group category matching stays case-insensitively normalized everywhere.

## Decisions already made

- **Tracked against the group's total spending**, not each member's personal share (#77).
- **Separate from personal budgets (`spending_thresholds`):** stored in its own `group_budgets` table so personal budgets remain untouched (#77).
- **Admin-only switch in Group settings, off by default:** every new (and existing) group starts with `group_budgets_enabled = false`, and only the group admin sees the switch (#77).
- **Admin-only edits enforced by RLS:** only the group admin can enable/disable group budgets or create/edit/delete `group_budgets` rows — enforced in Postgres RLS/RPC, not just by hiding UI buttons (#77).
- **Visible with progress to all members when enabled:** when `group_budgets_enabled = true`, every active member sees the group budgets and their progress against total group spending (#77).
- **Category hygiene:** cross-group category merging is normalized case-insensitively (`Groceries` = `groceries`, trimmed) across `AccountStats` and personal `BudgetsSection` (#77, #83).

## Behaviour

### B1. Database schema, RPC, and RLS
1. `groups.group_budgets_enabled boolean not null default false` — additive column; every new and existing group defaults to `false`.
2. Direct `UPDATE` on `groups` remains limited to `(name)` for `authenticated`, so no member can flip `group_budgets_enabled` via a direct table update.
3. `public.is_group_admin(target_group_id uuid) returns boolean` (`stable security definer set search_path = public`):
   - Returns `true` iff `auth.uid()` is not null and matches an **active** `group_members` row whose `id = groups.admin_id` for `target_group_id`.
   - Returns `false` for non-admins, inactive/left members, non-members, missing groups, null `auth.uid()`, or groups with `admin_id IS NULL`.
   - `EXECUTE` revoked from `public, anon`; granted to `authenticated`.
4. `public.set_group_budgets_enabled(target_group_id uuid, enabled boolean) returns boolean` (`security definer set search_path = public`):
   - Rejects unauthenticated callers (`Not authenticated`).
   - Rejects personal groups (`is_personal = true`) — personal spaces use personal budgets.
   - Rejects any caller who is not the active admin of `target_group_id` (including when `admin_id IS NULL`).
   - Updates `groups.group_budgets_enabled = coalesce(enabled, false)` and returns the new boolean.
   - `EXECUTE` revoked from `public, anon`; granted to `authenticated`.
5. New table `public.group_budgets`:
   - Columns: `id uuid primary key default gen_random_uuid()`, `group_id uuid not null references groups(id) on delete cascade`, `category_id uuid not null references categories(id) on delete cascade`, `amount numeric(10,2) not null check (amount > 0)`, `created_at timestamptz not null default now()`.
   - Constraint: `unique (group_id, category_id)`.
   - Indexes: `group_budgets_group_id_idx` on `(group_id)` and `group_budgets_category_id_idx` on `(category_id)`.
   - `amount` always stores the canonical **monthly** group budget (same convention as `spending_thresholds.amount`; week view divides by 4).
   - RLS enabled; all privileges revoked from `anon`; `SELECT, INSERT, UPDATE, DELETE` granted to `authenticated`.
   - RLS policies (all scoped `TO authenticated`):
     - `SELECT`: allowed if `public.is_group_admin(group_id)` OR (`public.is_group_member(group_id)` AND the group has `group_budgets_enabled = true`). Non-members, departed members, `anon`, and non-admin members of a group with `group_budgets_enabled = false` see 0 rows.
     - `INSERT`: `WITH CHECK (public.is_group_admin(group_id) AND exists (select 1 from categories c where c.id = category_id and c.group_id = group_budgets.group_id))`.
     - `UPDATE`: `USING (public.is_group_admin(group_id))` AND `WITH CHECK (public.is_group_admin(group_id) AND exists (select 1 from categories c where c.id = category_id and c.group_id = group_budgets.group_id))`.
     - `DELETE`: `USING (public.is_group_admin(group_id))`.

### B2. Group Settings → Budgets (`?section=budgets`)
1. `GroupSettings` exposes a `Budgets` section (`id: 'budgets'`, hidden on personal spaces).
2. **Admin view:**
   - Sees the `"Shared group budgets"` toggle switch (reflecting `groups.group_budgets_enabled`, off by default). Toggling calls `set_group_budgets_enabled(groupId, next)` and updates state.
   - When turned on, sees every category in the group with a numeric monthly/weekly budget input (following the viewer's `budgetPeriod` preference from `statsPreferences`, defaulting to monthly; blank clears/deletes the row on blur, positive number upserts via `saveGroupBudget`, invalid `<= 0` or NaN shows an inline error).
   - When turned off, existing saved amounts stay preserved in the DB (so toggling off and back on doesn't wipe them), and the inputs are hidden with a short note explaining members won't see group budgets while switched off.
3. **Non-admin member view:**
   - Never sees the `"Shared group budgets"` switch (neither when on nor when off).
   - When `group_budgets_enabled = false`: the `Budgets` tab is hidden from the nav rail; direct navigation to `?section=budgets` shows a read-only note that shared group budgets are turned off and only the group admin can turn them on.
   - When `group_budgets_enabled = true`: sees the `Budgets` tab as a read-only list of configured group budgets (formatted amounts, no editable inputs, no toggle switch) with a muted note `"Only the group admin can edit group budgets."`.

### B3. Group Stats — Shared Group Budgets progress
1. On `GroupStats` (`/groups/:groupId/stats`) for non-personal groups, when `groups.group_budgets_enabled = true` and at least one group budget exists, render `<SharedGroupBudgetsSection />` titled **"Group budgets"**.
2. Progress is measured against the **group's total spending** for each budgeted `category_id` from the `get_group_stats` payload already loaded by `GroupStats` (via `groupStatsForRange(payload, range)` — never individual member shares!).
3. Supports week/month display matching the viewer's `budgetPeriod` preference, period stepping (`‹` / `›` back up to 52 weeks / 12 months), `BudgetBars` progress bars (marking over-budget rows with `spent > amount`), and a 6-period track record summary using `describeTrackRecord`.
4. Every active member (admin and non-admin alike) sees **"Group budgets"** and its progress when enabled. When `group_budgets_enabled = false`, nothing renders for anyone.
5. Personal **"Your budgets"** (`GroupBudgetsSection`) continues to work independently and remains separate from shared **"Group budgets"**.

### B4. Category hygiene
1. Cross-group category merging normalizes names with `.trim().toLowerCase()` consistently in `AccountStats` (`get_account_stats` + `statsPayload.js`), `mergeCategoriesByName`, `budgets.js`, and `BudgetsSection.jsx` (so `'Groceries'` and `' groceries '` always merge into one key).

## Edge cases

- **Non-admin attempts direct DB write:** `INSERT` / `UPDATE` / `DELETE` on `group_budgets` and `set_group_budgets_enabled()` fail under RLS / RPC guard.
- **Cross-group category injection:** admin of Group A attempting to insert a `group_budgets` row pointing to Group B's `category_id` is rejected by RLS `WITH CHECK`.
- **Category deleted:** `group_budgets.category_id` cascades cleanly (`ON DELETE CASCADE`); `groupBudgetRows` also skips any budget whose category isn't in `categories`.
- **Group deleted:** `group_budgets.group_id` cascades cleanly (`ON DELETE CASCADE`).
- **`groups.admin_id IS NULL`:** `is_group_admin` returns `false`; nobody can toggle or edit group budgets.
- **Personal group:** `set_group_budgets_enabled` raises an error; UI hides the Budgets section on personal groups.
- **Zero / negative / blank budget input:** `<= 0` rejected both client-side (friendly inline error) and by Postgres `CHECK (amount > 0)`. Clearing an input deletes the row.
- **All members see progress, including non-admins:** verified by both Postgres RLS test (member B reads `group_budgets` when enabled, sees 0 rows when disabled) and UI component test.

## Public surface (what tests may call)

- **Supabase:**
  - Column `groups.group_budgets_enabled boolean not null default false`
  - Table `public.group_budgets (id, group_id, category_id, amount, created_at)`
  - Function `public.is_group_admin(target_group_id uuid) → boolean`
  - RPC `public.set_group_budgets_enabled(target_group_id uuid, enabled boolean) → boolean`
- **`src/lib/groupBudgets.js`:**
  - `fetchGroupBudgets(groupId) → Promise<Array<{ id, group_id, category_id, amount }>>`
  - `saveGroupBudget(groupId, categoryId, monthlyAmount) → Promise<void>`
  - `deleteGroupBudget(groupId, categoryId) → Promise<void>`
  - `setGroupBudgetsEnabled(groupId, enabled) → Promise<boolean>`
  - `groupBudgetRows(budgets, categories, spendByCategoryId, period) → Array<{ key, categoryId, name, color, spent, amount, over }>`
  - `groupBudgetTrackRecord(budgets, categories, spendForRange, period, count?) → Array<{ key, name, color, overCount, periods }>`
- **`src/lib/groupBudgetsCache.js`:**
  - `groupBudgetsCache` (`createLruCache(5, 'spesa-cache-group-budgets')`)
- **Components & pages:**
  - `src/components/GroupBudgetsSettingsSection.jsx` — rendered in `GroupSettings` under `?section=budgets`
  - `src/components/SharedGroupBudgetsSection.jsx` — rendered in `GroupStats` when `group_budgets_enabled` is true

## Out of scope

- Per-group budget period stored in Postgres (uses the viewer's existing Week/Month `budgetPeriod` preference, storing monthly amounts just like personal budgets).
- Push notifications or email alerts when a group budget is exceeded.
- Per-group currency formatting (handled in Section 6).

## Done when

- Additive migration `supabase/migrations/20261219140000_shared_group_budgets.sql` matches `supabase/schema.sql`.
- Local Postgres checks (`bash supabase/db-checks/run-local.sh`) pass in `fresh`, `upgrade`, and `base` control modes.
- Behaviour B1–B4 and edge cases covered by Vitest unit, schema-contract, and component tests; `npm run check` passes with 0 warnings and 0 errors.
- `WHATS_NEW` in `src/lib/appVersion.js` and `README.md` (`## Budgets` / `## Group settings page`) updated.
