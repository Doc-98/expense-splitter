# Database Hardening Batch 2 — Structural Integrity & Atomic RPCs

**Branch:** `chore/db-hardening-batch-2` (to be cut once owner approves the `DROP` items below) · **Implements:** Antigravity | Claude · **Cross-review:** the other one
**Areas:** Supabase (migration, `schema.sql`, db-checks) / lib / pages / `package.json` · **Claimed shared files:** `supabase/schema.sql`, `supabase/db-checks/cases.sh`, `package.json`, `README.md`
**Status:** **Draft — awaiting explicit owner approval for `DROP CONSTRAINT` / `DROP FUNCTION` steps** (per `GEMINI.md`: anything with `DROP` needs explicit owner yes first).

## Goal

Complete the second hardening pass from our Supabase & Postgres audit (`docs/roadmap-plan.md`), closing structural integrity gaps (cross-group FK references, direct `claim_token` column updates, multi-step non-atomic client writes, `SECURITY DEFINER` helpers exposed in `public`, non-deterministic pagination ordering, and floating `@supabase/supabase-js` semver range).

## Items requiring explicit owner "yes" before implementation

None of these drop tables, columns, or rows — they only replace existing constraints/functions:

1. **`DROP CONSTRAINT` (to upgrade single-column FKs to same-group composite FKs):**
   - `bills_paid_by_fkey`, `bills_category_id_fkey`
   - `payments_from_member_fkey`, `payments_to_member_fkey`
   - `recurring_bills_paid_by_fkey`, `recurring_bills_category_id_fkey`
   - Replaced in the same transaction with composite FKs referencing `group_members(group_id, id)` and `categories(group_id, id)` (requiring `UNIQUE (group_id, id)` on `group_members` and `categories`).
   - **Pre-merge live check required (read-only SELECT):** verify 0 existing rows in live `bills`, `payments`, or `recurring_bills` reference a `member_id` or `category_id` belonging to a different `group_id`.
2. **`DROP FUNCTION` (or thin-wrapper deprecation) when moving internal helpers to `private` schema:**
   - Moving `is_group_member`, `is_group_admin` (once 4b lands), `generate_due_recurring_bills`, `recurring_next_due`, `guard_member_active_change`, `handle_new_user` into a non-exposed `private` schema (not exposed by PostgREST) requires updating RLS policies, triggers, and `pg_cron` job to call `private.*` and then dropping the `public.*` copies.
   - *(Note: `public` copies already have `REVOKE EXECUTE FROM public, anon`, so moving to `private` is defense-in-depth; if zero `DROP FUNCTION` is preferred, we can keep this item optional.)*

## Scope & Behaviour

### B1. Same-group composite FKs & immutable `group_id`
1. Add `unique (group_id, id)` on `group_members` and `categories`.
2. Replace single-column FKs on `bills(paid_by, category_id)`, `payments(from_member, to_member)`, and `recurring_bills(paid_by, category_id)` with composite FKs enforcing the referenced member/category belongs to the same `group_id` (preserving exact `ON DELETE` rules from Batch 1).
3. Add a `BEFORE UPDATE` trigger blocking `group_id` mutation on `bills`, `payments`, `categories`, `group_members`, and `recurring_bills` (a row can never be moved across groups).

### B2. Server-generated guest `claim_token` & higher-entropy `invite_code`
1. Add RPC `public.get_or_create_guest_claim_token(target_member_id uuid) returns uuid` (`security definer set search_path = public`):
   - Checks `auth.uid() is not null`, verifies target is a guest (`user_id is null`) in a group where caller is an active member.
   - Returns existing `claim_token` or atomically generates `gen_random_uuid()` and saves it.
2. Narrow `grant update (display_name, active, avatar_icon) on group_members to authenticated;` (removing `claim_token` from direct client `UPDATE` grants!).
3. Update `GroupGuestsSection.jsx` to call `get_or_create_guest_claim_token` instead of updating `group_members.claim_token` directly.
4. Widen default `groups.invite_code` for **new** groups from 8 hex chars (32 bits) to 16 hex chars (64 bits, `substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)`) — existing 8-char invite codes remain valid and untouched!

### B3. Atomic Postgres RPCs for multi-step client writes
1. `public.set_bill_payers(target_bill_id uuid, payers jsonb) returns void` (`security definer set search_path = public`):
   - Verifies caller is an active member of the bill's group.
   - Validates every `member_id` belongs to the bill's group and `payers` is a non-empty array (or empty array + single `paid_by` helper).
   - Atomically deletes old `bill_payers`, inserts new `bill_payers`, and sets `bills.paid_by = null` in a single Postgres transaction (eliminating partial-failure states in `BillView.jsx` where `delete` succeeded and `insert` failed!).
2. `public.delete_recurring_bill(target_template_id uuid, delete_generated_bills boolean default false) returns integer` (`security definer set search_path = public`):
   - Verifies caller is an active member of the template's group.
   - Atomically deletes generated `bills` (if requested) and the `recurring_bills` row in one transaction.
3. Update `BillView.jsx` and `GroupSubscriptionsSection.jsx` to use the new atomic RPCs.

### B4. Internal `SECURITY DEFINER` helpers in `private` schema
1. `create schema if not exists private;` with `revoke all on schema private from public, anon, authenticated;`.
2. Move internal-only helpers (`is_group_member`, `generate_due_recurring_bills`, `recurring_next_due`, `guard_member_active_change`, `handle_new_user`) into `private` schema, update RLS policies, triggers, and `pg_cron` job (`select private.generate_due_recurring_bills()`).

### B5. Deterministic pagination & pinned Supabase SDK
1. Add deterministic `.order('id', { ascending: true })` tie-breakers to every `fetchAllRows()` call site across `src/` so concurrent inserts with equal timestamps can never skip or duplicate rows across pages.
2. Pin `@supabase/supabase-js` to an exact version in `package.json` (remove `^` per Supabase supply-chain security guidance) and commit `package-lock.json`.

## Edge cases

- **Existing 8-char invite codes:** continue redeeming cleanly via `join_group_by_code()`.
- **Multi-payer refund bills (`bill_payers.amount <= 0`):** `set_bill_payers` preserves Batch 1's settled decision to allow `0` and negative amounts.
- **Cross-group `member_id` in `set_bill_payers`:** rejected atomically before deleting existing payers (zero data loss on invalid input).
- **`anon` lock-out:** `REVOKE EXECUTE FROM public, anon` on all new RPCs; `private` schema completely inaccessible to `anon` and `authenticated`.

## Done when

- Owner explicitly approves the `DROP CONSTRAINT` / `DROP FUNCTION` replacements above.
- Read-only live data pre-check confirms 0 cross-group FK violations before merge.
- Local Postgres checks (`fresh`, `upgrade`, `base` control) + `npm run check` green.
- Cross-reviewed by the other agent before merge.
