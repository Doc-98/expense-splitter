-- ============================================================================
-- Database hardening — Batch 1 (from Supabase & Postgres best-practices review).
-- Re-runnable: every statement is idempotent (ALTER POLICY, REVOKE,
-- DROP/CREATE INDEX, DO blocks checking pg_constraint, CREATE OR REPLACE).
--
-- What this migration changes:
--   1. Scope every RLS policy explicitly to `TO authenticated` and revoke
--      table DML privileges from `anon` (+ default privileges for future tables).
--   2. Uniqueness & concurrency guards:
--      - One personal group per user (`groups_one_personal_per_user_idx`) +
--        race-safe `get_or_create_personal_group()`.
--      - Replace `group_members_claim_token_idx` with a UNIQUE partial index +
--        `FOR UPDATE` row lock in `claim_guest_profile()`.
--      - Explicit `auth.uid() is null` guards in `create_group()`,
--        `get_or_create_personal_group()`, `join_group_by_code()`, and
--        `claim_guest_profile()`.
--      - Harden `handle_new_user()` against blank display_name metadata.
--   3. Core CHECK constraints (negative items prices and bill_payers amounts
--      remain intentionally unconstrained for receipt discounts/refunds and
--      multi-payer edge cases).
--   4. Foreign key ON DELETE hygiene:
--      - `created_by` FKs and `groups.admin_id` -> ON DELETE SET NULL so
--        deleting an auth user isn't blocked by audit columns.
--      - `item_shares.member_id` -> ON DELETE NO ACTION (removing CASCADE so
--        deleting a member can never silently drop their shares and inflate
--        groupmates' balances, while still allowing `delete_group()` to
--        cascade both tables in one step).
--      - Admin checks across all admin-gated RPCs use `IS DISTINCT FROM` so a
--        NULL `groups.admin_id` (now reachable via ON DELETE SET NULL) never
--        lets a non-admin pass `caller <> current_admin_id`.
--      - Index `groups(admin_id)` for `groups_admin_id_fkey`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Scope every RLS policy to `TO authenticated` & revoke `anon` table DML
-- ----------------------------------------------------------------------------
alter policy "profiles are visible to groupmates" on public.profiles to authenticated;
alter policy "users can update their own profile" on public.profiles to authenticated;

alter policy "members can view their groups" on public.groups to authenticated;
alter policy "members can rename their group" on public.groups to authenticated;

alter policy "members can view group rosters" on public.group_members to authenticated;
alter policy "members can add guests to their group" on public.group_members to authenticated;
alter policy "members can update guests and their own membership" on public.group_members to authenticated;

alter policy "members can manage categories" on public.categories to authenticated;
alter policy "members can manage recurring bills" on public.recurring_bills to authenticated;
alter policy "members can manage bank import drafts" on public.bank_import_drafts to authenticated;

alter policy "members can view bills" on public.bills to authenticated;
alter policy "members can create bills" on public.bills to authenticated;
alter policy "members can update bills" on public.bills to authenticated;
alter policy "members can delete bills" on public.bills to authenticated;

alter policy "members can manage items" on public.items to authenticated;
alter policy "members can manage item shares" on public.item_shares to authenticated;
alter policy "members can manage bill payers" on public.bill_payers to authenticated;

alter policy "members can view payments" on public.payments to authenticated;
alter policy "members can record payments" on public.payments to authenticated;
alter policy "members can delete payments" on public.payments to authenticated;

alter policy "users can view their own departure snapshots" on public.departure_snapshots to authenticated;
alter policy "users can update their own departure snapshots" on public.departure_snapshots to authenticated;

alter policy "users can view their own thresholds" on public.spending_thresholds to authenticated;
alter policy "users can add their own thresholds" on public.spending_thresholds to authenticated;
alter policy "users can update their own thresholds" on public.spending_thresholds to authenticated;
alter policy "users can delete their own thresholds" on public.spending_thresholds to authenticated;

revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- ----------------------------------------------------------------------------
-- 2. Uniqueness, race guards & explicit auth.uid() checks
-- ----------------------------------------------------------------------------
create unique index if not exists groups_one_personal_per_user_idx
  on public.groups (created_by)
  where is_personal and created_by is not null;

-- Replace the non-unique claim_token partial index with a UNIQUE one so no two
-- guests can ever share a claim token.
drop index if exists public.group_members_claim_token_idx;
create unique index group_members_claim_token_idx
  on public.group_members (claim_token)
  where claim_token is not null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      nullif(btrim(new.raw_user_meta_data->>'display_name'), ''),
      nullif(btrim(split_part(new.email, '@', 1)), ''),
      'Member'
    )
  );
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create or replace function public.create_group(name text)
returns groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  g groups;
  new_member_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into groups (name, created_by) values (name, uid) returning * into g;
  insert into group_members (group_id, user_id) values (g.id, uid) returning id into new_member_id;
  update groups set admin_id = new_member_id where id = g.id;
  g.admin_id := new_member_id;

  insert into categories (group_id, name, color) values
    (g.id, 'Groceries', '#534195'),
    (g.id, 'Eating out', '#c77510'),
    (g.id, 'Household', '#359e59'),
    (g.id, 'Bills & utilities', '#b572a0'),
    (g.id, 'Transport', '#2384d8'),
    (g.id, 'Health', '#a52030'),
    (g.id, 'Other', '#6a6966');

  return g;
end;
$$;

revoke execute on function public.create_group(text) from public, anon;
grant execute on function public.create_group(text) to authenticated;

create or replace function public.get_or_create_personal_group()
returns groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  g groups;
  new_member_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select gr.* into g
  from groups gr
  join group_members gm on gm.group_id = gr.id
  where gr.is_personal = true
    and gm.user_id = uid
    and gm.active = true
  limit 1;

  if g.id is not null then
    return g;
  end if;

  -- Guard against concurrent first-opens racing on the unique personal-group
  -- index: if another transaction created it first, return that row instead.
  begin
    insert into groups (name, created_by, is_personal)
    values ('Personal', uid, true)
    returning * into g;
  exception when unique_violation then
    select gr.* into g
    from groups gr
    where gr.is_personal = true
      and gr.created_by = uid
    limit 1;

    if g.id is not null then
      insert into group_members (group_id, user_id, active)
      values (g.id, uid, true)
      on conflict (group_id, user_id) do update set active = true;
      return g;
    end if;
    raise;
  end;

  insert into group_members (group_id, user_id) values (g.id, uid) returning id into new_member_id;
  update groups set admin_id = new_member_id where id = g.id;
  g.admin_id := new_member_id;

  insert into categories (group_id, name, color) values
    (g.id, 'Groceries', '#534195'),
    (g.id, 'Eating out', '#c77510'),
    (g.id, 'Household', '#359e59'),
    (g.id, 'Bills & utilities', '#b572a0'),
    (g.id, 'Transport', '#2384d8'),
    (g.id, 'Health', '#a52030'),
    (g.id, 'Other', '#6a6966');

  return g;
end;
$$;

revoke execute on function public.get_or_create_personal_group() from public, anon;
grant execute on function public.get_or_create_personal_group() to authenticated;

create or replace function public.join_group_by_code(invite text)
returns groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  g groups;
  participant_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into g from groups where invite_code = invite;

  if g.id is null then
    raise exception 'Invalid invite code';
  end if;

  if g.is_personal then
    raise exception 'Invalid invite code';
  end if;

  insert into group_members (group_id, user_id, active)
  values (g.id, uid, true)
  on conflict (group_id, user_id) do update set active = true
  returning id into participant_id;

  if g.admin_id is null then
    update groups set admin_id = participant_id where id = g.id;
    g.admin_id := participant_id;
  end if;

  return g;
end;
$$;

revoke execute on function public.join_group_by_code(text) from public, anon;
grant execute on function public.join_group_by_code(text) to authenticated;

create or replace function public.claim_guest_profile(token uuid)
returns groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  target_member group_members;
  g groups;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into target_member
  from group_members
  where claim_token = token and user_id is null
  for update;

  if target_member.id is null then
    raise exception 'That claim link is invalid or has already been used.';
  end if;

  if exists (
    select 1 from group_members
    where group_id = target_member.group_id and user_id = uid
  ) then
    raise exception 'You are already a member of this group.';
  end if;

  update group_members
  set user_id = uid, display_name = null, claim_token = null, active = true
  where id = target_member.id;

  select * into g from groups where id = target_member.group_id;
  return g;
end;
$$;

revoke execute on function public.claim_guest_profile(uuid) from public, anon;
grant execute on function public.claim_guest_profile(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Core CHECK constraints (idempotent via pg_constraint checks)
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'payments_amount_positive' and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments add constraint payments_amount_positive check (amount > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payments_distinct_members' and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments add constraint payments_distinct_members check (from_member <> to_member);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'item_shares_shares_positive' and conrelid = 'public.item_shares'::regclass
  ) then
    alter table public.item_shares add constraint item_shares_shares_positive check (shares > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'recurring_bills_amount_positive' and conrelid = 'public.recurring_bills'::regclass
  ) then
    alter table public.recurring_bills add constraint recurring_bills_amount_positive check (amount > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'recurring_bills_day_of_month_valid' and conrelid = 'public.recurring_bills'::regclass
  ) then
    alter table public.recurring_bills add constraint recurring_bills_day_of_month_valid
      check (day_of_month is null or (day_of_month >= 1 and day_of_month <= 31));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_display_name_not_blank' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles add constraint profiles_display_name_not_blank
      check (char_length(btrim(display_name)) > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'groups_name_not_blank' and conrelid = 'public.groups'::regclass
  ) then
    alter table public.groups add constraint groups_name_not_blank
      check (char_length(btrim(name)) > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'categories_name_not_blank' and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories add constraint categories_name_not_blank
      check (char_length(btrim(name)) > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'group_members_display_name_not_blank' and conrelid = 'public.group_members'::regclass
  ) then
    alter table public.group_members add constraint group_members_display_name_not_blank
      check (display_name is null or char_length(btrim(display_name)) > 0);
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Foreign-key ON DELETE hygiene + groups(admin_id) index
-- ----------------------------------------------------------------------------
alter table public.groups drop constraint if exists groups_created_by_fkey;
alter table public.groups add constraint groups_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.groups drop constraint if exists groups_admin_id_fkey;
alter table public.groups add constraint groups_admin_id_fkey
  foreign key (admin_id) references public.group_members(id) on delete set null;

alter table public.group_members drop constraint if exists group_members_created_by_fkey;
alter table public.group_members add constraint group_members_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.recurring_bills drop constraint if exists recurring_bills_created_by_fkey;
alter table public.recurring_bills add constraint recurring_bills_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.bills drop constraint if exists bills_created_by_fkey;
alter table public.bills add constraint bills_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.payments drop constraint if exists payments_created_by_fkey;
alter table public.payments add constraint payments_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

-- Remove ON DELETE CASCADE from item_shares.member_id so deleting a member
-- cannot silently drop their shares and inflate groupmates' balances.
-- `delete_group()` below deletes bills/payments/recurring_bills before the
-- group row so group_members cascade never races 2-hop children (item_shares,
-- bill_payers).
alter table public.item_shares drop constraint if exists item_shares_member_id_fkey;
alter table public.item_shares add constraint item_shares_member_id_fkey
  foreign key (member_id) references public.group_members(id) on delete no action;

create or replace function public.remove_group_member(
  target_group_id uuid,
  target_user_id uuid,
  group_name text,
  snapshot_balance numeric,
  snapshot_daily jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  target_participant_id uuid;
  current_admin_id uuid;
  next_admin_id uuid;
  frozen_balance numeric;
begin
  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;

  if caller_participant_id is null then
    raise exception 'Not authorized to remove members from this group';
  end if;

  select id into target_participant_id from group_members
    where group_id = target_group_id and user_id = target_user_id;

  if target_participant_id is null then
    raise exception 'That person is not a member of this group';
  end if;

  select admin_id into current_admin_id from groups where id = target_group_id;

  if caller_participant_id <> target_participant_id and caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can remove other members';
  end if;

  select b.balance into frozen_balance
    from public.get_group_balances(target_group_id) b
    where b.member_id = target_participant_id;

  update group_members
  set active = false
  where group_id = target_group_id and user_id = target_user_id;

  if target_participant_id = current_admin_id then
    select id into next_admin_id from group_members
      where group_id = target_group_id
        and active = true
        and user_id is not null
        and id <> target_participant_id
      order by joined_at asc
      limit 1;

    update groups set admin_id = next_admin_id where id = target_group_id;
  end if;

  insert into departure_snapshots (group_id, user_id, group_name, left_at, balance, daily_totals)
  values (target_group_id, target_user_id, group_name, now(), coalesce(frozen_balance, 0), snapshot_daily)
  on conflict (group_id, user_id) do update
    set group_name = excluded.group_name,
        left_at = excluded.left_at,
        balance = excluded.balance,
        daily_totals = excluded.daily_totals,
        balance_settled = false;
end;
$$;

revoke execute on function public.remove_group_member(uuid, uuid, text, numeric, jsonb) from public, anon;
grant execute on function public.remove_group_member(uuid, uuid, text, numeric, jsonb) to authenticated;

create or replace function public.transfer_admin(target_group_id uuid, new_admin_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  current_admin_id uuid;
begin
  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;

  select admin_id into current_admin_id from groups where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the current admin can transfer this role';
  end if;

  if not exists (
    select 1 from group_members
    where id = new_admin_id and group_id = target_group_id and active = true and user_id is not null
  ) then
    raise exception 'That person is not an active member of this group';
  end if;

  update groups set admin_id = new_admin_id where id = target_group_id;
end;
$$;

revoke execute on function public.transfer_admin(uuid, uuid) from public, anon;
grant execute on function public.transfer_admin(uuid, uuid) to authenticated;

create or replace function public.delete_guest_permanently(target_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_group_id uuid;
  target_user_id uuid;
  target_active boolean;
  caller_participant_id uuid;
  current_admin_id uuid;
  has_history boolean;
begin
  select group_id, user_id, active into target_group_id, target_user_id, target_active
    from group_members where id = target_member_id;

  if target_group_id is null then
    raise exception 'Guest not found';
  end if;

  if target_user_id is not null then
    raise exception 'Only guests can be permanently deleted';
  end if;

  if target_active then
    raise exception 'Remove this guest before deleting them permanently';
  end if;

  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;

  select admin_id into current_admin_id from groups where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can permanently delete a guest';
  end if;

  select
    exists(select 1 from bills where paid_by = target_member_id)
    or exists(select 1 from bill_payers where member_id = target_member_id)
    or exists(select 1 from item_shares where member_id = target_member_id)
    or exists(select 1 from payments where from_member = target_member_id or to_member = target_member_id)
    or exists(
      select 1 from recurring_bills
      where paid_by = target_member_id or target_member_id = any(split_member_ids)
    )
  into has_history;

  if has_history then
    raise exception 'This guest is still on at least one bill, payment, or recurring template — remove them from those first';
  end if;

  delete from group_members where id = target_member_id;
end;
$$;

revoke execute on function public.delete_guest_permanently(uuid) from public, anon;
grant execute on function public.delete_guest_permanently(uuid) to authenticated;

create or replace function public.delete_all_group_bills(target_group_id uuid, delete_payments boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  current_admin_id uuid;
begin
  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;

  select admin_id into current_admin_id from groups where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can delete every bill in a group';
  end if;

  delete from bills where group_id = target_group_id;

  if delete_payments then
    delete from payments where group_id = target_group_id;
  end if;
end;
$$;

revoke execute on function public.delete_all_group_bills(uuid, boolean) from public, anon;
grant execute on function public.delete_all_group_bills(uuid, boolean) to authenticated;

create or replace function public.delete_group(target_group_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  current_admin_id uuid;
  target_is_personal boolean;
begin
  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;

  select admin_id, is_personal into current_admin_id, target_is_personal
    from groups where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can delete this group';
  end if;

  if target_is_personal then
    raise exception 'Your personal space can''t be deleted this way';
  end if;

  -- Clear member-referencing tables first so cascading group_members cannot
  -- fail against 2-hop non-cascading FKs (item_shares.member_id,
  -- bill_payers.member_id) or 1-hop member FKs.
  delete from bills where group_id = target_group_id;
  delete from payments where group_id = target_group_id;
  delete from recurring_bills where group_id = target_group_id;
  delete from groups where id = target_group_id;
end;
$$;

revoke execute on function public.delete_group(uuid) from public, anon;
grant execute on function public.delete_group(uuid) to authenticated;

create index if not exists groups_admin_id_idx on public.groups (admin_id) where admin_id is not null;
