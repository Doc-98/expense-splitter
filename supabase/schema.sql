-- ============================================================================
-- Spesa — database schema
-- Run this in your Supabase project: SQL Editor -> New query -> paste -> Run.
--
-- Section index (search for the marker below instead of reading the whole file):
--   "create table profiles"           — Tables (profiles, groups, group_members,
--                                       categories, recurring_bills, bills, items,
--                                       item_renames, item_shares, bill_payers, payments,
--                                       imports, import_entries, turned_bills, departure_snapshots, spending_thresholds,
--                                       group_budgets, bank_import_drafts,
--                                       push_subscriptions, notification_preferences,
--                                       group_notification_settings, push_outbox,
--                                       budget_alert_sent)
--   "-- Row Level Security"           — RLS enable + policies on all tables
--   "-- remove_group_member:"         — Member & group lifecycle RPCs (remove,
--                                       transfer_admin, set_member_avatar,
--                                       delete_guest_permanently, delete_all_group_bills,
--                                       add_import, undo_import,
--                                       turn_into_payments, turn_into_bills,
--                                       delete_group, create_group, personal group,
--                                       join_group_by_code, get_claim_people,
--                                       claim_guest_profile)
--   "-- get_group_balances:"          — Read RPCs (get_group_balances, get_group_bills,
--                                       get_group_stats, get_account_stats)
--   "-- Subscriptions (recurring_bills)" — pg_cron + generate_due_recurring_bills
--   "-- Everybody picks their own items"  — start_picking ... leave_pick_link
--   "-- API privileges."              — revoke/grant defaults & column-level UPDATEs
--   "-- Realtime:"                    — Realtime publication table list
-- ============================================================================

create extension if not exists pgcrypto;

-- Non-exposed schema for internal SECURITY DEFINER / trigger helpers.
-- PostgREST never exposes `private`. `authenticated` gets USAGE solely so RLS
-- policies can call private.is_group_member(); every other function here has
-- EXECUTE revoked from public, anon, and authenticated.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles: one row per signed-up user, auto-created on signup (see trigger
-- below). Lets us show a real display name instead of a raw email/UUID.
-- ---------------------------------------------------------------------------
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null constraint profiles_display_name_not_blank check (char_length(btrim(display_name)) > 0),
  created_at timestamptz not null default now(),
  -- One of AVATAR_ICONS' ids (src/components/avatarIcons.jsx), e.g.
  -- 'bomb' — this account's default avatar across every group; null means
  -- "no icon set", falling back to the initial-circle avatar this app has
  -- always shown. See group_members.avatar_icon below for the per-group
  -- override on top of this.
  default_avatar_icon text,
  -- User's preferred IANA time zone (e.g. 'Europe/Rome', 'America/New_York'),
  -- auto-populated once on login if null and editable in Settings -> Profile.
  -- Controls when scheduled subscriptions created by this user generate.
  time_zone text
);

create function private.validate_profile_time_zone()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.time_zone is not null then
    if not exists (select 1 from pg_timezone_names where name = new.time_zone) then
      raise exception 'Unknown time zone: %', new.time_zone using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.validate_profile_time_zone() from public, anon, authenticated;

create trigger validate_profile_time_zone_trigger
  before insert or update of time_zone on profiles
  for each row execute function private.validate_profile_time_zone();

create function private.handle_new_user()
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

revoke execute on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure private.handle_new_user();

-- ---------------------------------------------------------------------------
-- groups: a household / trip / friend circle. invite_code is the shareable
-- "password" — anyone with the link can join via the join_group_by_code() RPC.
-- ---------------------------------------------------------------------------
create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint groups_name_not_blank check (char_length(btrim(name)) > 0),
  invite_code text unique not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- One per account, auto-created the first time someone opens the
  -- "Personal" tab (see get_or_create_personal_group() below) — a
  -- single-member group under the hood, so every other feature (bills,
  -- items, categories, thresholds, stats, receipt scanning, recurring
  -- bills, CSV export) just works with zero duplication. Still has a
  -- real invite_code column (every group does), but it's never surfaced —
  -- join_group_by_code() below refuses to redeem it, so it's dead data,
  -- not a real invite.
  is_personal boolean not null default false,
  -- Admin-controlled opt-in for shared group budgets (tracked against total
  -- group spending, separate from personal spending_thresholds). Off by default
  -- and toggled only via set_group_budgets_enabled().
  group_budgets_enabled boolean not null default false,
  currency_code text not null default 'EUR' constraint groups_currency_code_iso check (currency_code ~ '^[A-Z]{3}$')
);

-- ---------------------------------------------------------------------------
-- group_members: every "person" a bill/item/payment can be about — a real
-- signed-up account (user_id set, display_name comes from profiles) OR a
-- guest with no account at all (user_id null, display_name set directly on
-- this row). Exactly one of the two is always set — see the check
-- constraint below. This is the one column that changed shape for every
-- other table: bills.paid_by, item_shares.member_id, and
-- payments.from_member/to_member all point at group_members.id now,
-- instead of pointing at a real account directly — which is what makes a
-- guest usable everywhere a real member is, with zero changes needed to the
-- settlement math itself (it already just sums things up by whatever ID
-- it's given).
--
-- `active` still means "removed/left" for real members exactly as before
-- (see departure_snapshots below); for a guest it just means "archived,
-- don't offer them for new things" — a guest never had login-gated access
-- to lose, so there's nothing to preserve a snapshot of.
--
-- Keeping user_id nullable (rather than never reusing this row) is also
-- what leaves room for a future "claim this guest profile" flow: someone
-- signing up for real later would just be this same row gaining a user_id,
-- not a fresh identity that needs their old history relinked to it.
-- claim_token is that flow's actual mechanism — generated lazily (see
-- get_claim_preview/claim_guest_profile below) only when someone actually
-- requests a claim link for a specific guest, cleared the moment it's
-- used so it can't be replayed.
create table group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  display_name text constraint group_members_display_name_not_blank check (display_name is null or char_length(btrim(display_name)) > 0),
  active boolean not null default true,
  claim_token uuid,
  created_by uuid references auth.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  -- Per-group override of the account's default_avatar_icon (profiles,
  -- above), settable from Group Settings > General — null means "use my
  -- account default", same fallback chain either way ends at the plain
  -- initial-circle avatar. A guest row (no profiles row to default from)
  -- can only ever have this set directly; there's no picker for that yet
  -- — guests don't sign in to reach one.
  avatar_icon text,
  constraint group_members_person_shape check (
    (user_id is not null and display_name is null)
    or (user_id is null and display_name is not null)
  ),
  constraint group_members_group_id_id_key unique (group_id, id),
  unique (group_id, user_id)
);

-- admin_id has to be added after group_members exists — groups.admin_id
-- references group_members(id), and group_members.group_id references
-- groups(id), so neither table can be created with the other's FK already
-- in place. The one admin per group (not "any active member," which is how
-- removal used to work) can kick someone else out; anyone can still remove
-- themselves. See remove_group_member() and transfer_admin() below for how
-- that's enforced, and how the role automatically passes to the
-- longest-standing remaining member if the admin leaves.
alter table groups add column admin_id uuid references group_members(id) on delete set null;

-- ---------------------------------------------------------------------------
-- categories: a small, per-group list of spending categories (Groceries,
-- Eating out, etc), seeded with a starter set the moment a group is
-- created (see create_group() below) so tagging is useful immediately
-- without any setup. Scoped per-group rather than shared globally, same
-- reasoning as everything else here — a household's categories shouldn't
-- leak into an unrelated trip group.
-- ---------------------------------------------------------------------------
create table categories (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  name text not null constraint categories_name_not_blank check (char_length(btrim(name)) > 0),
  color text,
  created_at timestamptz not null default now(),
  constraint categories_group_id_id_key unique (group_id, id)
);

-- ---------------------------------------------------------------------------
-- recurring_bills: a template for a bill that repeats (rent, a
-- subscription, a recurring utility) — one fixed amount per occurrence,
-- covering the common "same amount every time" case rather than trying to
-- templatize a fully itemized receipt. A template represents a single
-- payer and a fixed set of people splitting it each time; a specific
-- occurrence can always be edited normally afterward (including switching
-- it to multiple payers) since once created it's just an ordinary bill.
--
-- next_due_date advances every time an occurrence is generated, which
-- happens in the database (generate_due_recurring_bills(), near the end of
-- this file): every hour on its own via pg_cron, and for one group straight
-- away whenever someone opens it (process_due_recurring_bills(), called by
-- processDueRecurringBills() in recurringBills.js). A group that's been
-- quiet still gets each occurrence on its own date, since every occurrence
-- is dated to its due day rather than to when it was generated.
-- day_of_month is only meaningful for 'monthly'/'yearly' frequency, and is
-- clamped against each landing month's actual length rather than drifting
-- permanently short after a month like February (see advanceDate() in
-- recurringBills.js, and its tests, for exactly how).
-- ---------------------------------------------------------------------------
create table recurring_bills (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  title text not null,
  note text,
  amount numeric(10,2) not null constraint recurring_bills_amount_positive check (amount > 0),
  category_id uuid,
  paid_by uuid,
  split_member_ids uuid[],
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly')),
  day_of_month integer constraint recurring_bills_day_of_month_valid check (day_of_month is null or (day_of_month >= 1 and day_of_month <= 31)),
  next_due_date date not null,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint recurring_bills_paid_by_same_group_fkey
    foreign key (group_id, paid_by) references group_members (group_id, id) on delete no action,
  constraint recurring_bills_category_same_group_fkey
    foreign key (group_id, category_id) references categories (group_id, id) on delete set null (category_id)
);

-- ---------------------------------------------------------------------------
-- bills: one receipt / expense event. paid_by is whoever fronted the money
-- — a group_members.id, so a guest can front the money just as well as a
-- real member can. default_buyer_ids is who new items on *this* bill get
-- split with by default (null/empty means "everyone currently active") —
-- lets a household set it to just the two people actually shopping today
-- instead of unchecking everyone else on every single item. category_id is
-- the bill-level default category — the common case, one tap categorizes
-- the whole receipt; individual items can override it (see items.category_id
-- below). "on delete set null" on both category columns is deliberate:
-- deleting a category should just uncategorize whatever used it, never
-- block the deletion or (far worse) cascade into deleting actual bills.
-- ---------------------------------------------------------------------------
create table bills (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  title text not null default 'New bill',
  note text,
  paid_by uuid,
  default_buyer_ids uuid[],
  category_id uuid,
  recurring_bill_id uuid references recurring_bills(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  -- It looks like money handed over, and somebody said it isn't.
  real_bill boolean not null default false,
  constraint bills_paid_by_same_group_fkey
    foreign key (group_id, paid_by) references group_members (group_id, id) on delete no action,
  constraint bills_category_same_group_fkey
    foreign key (group_id, category_id) references categories (group_id, id) on delete set null (category_id)
);

-- ---------------------------------------------------------------------------
-- items: one line on a bill, either typed manually or extracted by a
-- receipt scan. category_id is null by default, meaning "inherit the
-- bill's category" — only set when a specific item genuinely belongs
-- somewhere else (a gift bought during a grocery run). printed_name is the
-- receipt's own text for a scanned item, kept however it's renamed;
-- name_suggested means `name` is an AI's suggestion nobody has kept or refused
-- yet. set_aside, on the one amount of a bill that used to list items: those
-- items as they were, [{ name, unit_price, quantity, total_price, category_id,
-- printed_name, name_suggested, created_at, set_aside, shares: [{ member_id,
-- shares }] }]. They count for nothing until bring_items_back(), and go with
-- the amount if it's removed.
-- ---------------------------------------------------------------------------
create table items (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references bills(id) on delete cascade,
  name text not null,
  unit_price numeric(10,2) not null default 0,
  quantity numeric(10,2) not null default 1,
  total_price numeric(10,2) not null default 0,
  category_id uuid references categories(id) on delete set null,
  created_at timestamptz not null default now(),
  printed_name text,
  name_suggested boolean not null default false,
  set_aside jsonb constraint items_set_aside_is_list check (set_aside is null or jsonb_typeof(set_aside) = 'array')
);

-- ---------------------------------------------------------------------------
-- item_renames: what a group calls an item that's printed some way, from
-- names somebody typed or kept. printed_key is the printed text as
-- itemNames.js compares it; shop is the bill's name, '' without one.
-- ---------------------------------------------------------------------------
create table item_renames (
  group_id uuid not null references groups(id) on delete cascade,
  printed_key text not null check (printed_key <> ''),
  shop text not null default '',
  name text not null check (char_length(btrim(name)) > 0),
  updated_at timestamptz not null default now(),
  primary key (group_id, printed_key, shop)
);

-- ---------------------------------------------------------------------------
-- item_shares: who is buying how much of an item. member_id is a
-- group_members.id (real or guest). `shares` lets one person be
-- responsible for more than an equal split (e.g. they took 2 of the 3
-- units), matching the old app's per-buyer amount tracking.
-- ---------------------------------------------------------------------------
create table item_shares (
  item_id uuid not null references items(id) on delete cascade,
  member_id uuid not null references group_members(id) on delete no action,
  shares numeric(10,2) not null default 1 constraint item_shares_shares_positive check (shares > 0),
  primary key (item_id, member_id)
);

-- ---------------------------------------------------------------------------
-- bill_payers: when a bill was fronted by more than one person, one row per
-- payer with exactly how much *they* contributed. bills.paid_by covers the
-- common single-payer case on its own; a bill only has rows here once it's
-- been switched to "multiple payers" in the UI, at which point paid_by is
-- cleared and this table becomes the source of truth for who fronted the
-- money. Amounts here are expected to sum to the bill's total — enforced in
-- the app (a red validation error blocks saving otherwise), not by a
-- database constraint, since the total itself lives on items that can
-- change after the fact.
-- ---------------------------------------------------------------------------
create table bill_payers (
  bill_id uuid not null references bills(id) on delete cascade,
  member_id uuid not null references group_members(id),
  amount numeric(10,2) not null,
  primary key (bill_id, member_id)
);

-- ---------------------------------------------------------------------------
-- payments: a recorded cash transfer between two group members (real or
-- guest), settling some amount of what one owes the other. Separate from
-- bills/items — this is money moving between people directly, not a
-- purchase.
-- ---------------------------------------------------------------------------
create table payments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  from_member uuid not null,
  to_member uuid not null,
  amount numeric(10,2) not null constraint payments_amount_positive check (amount > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint payments_distinct_members check (from_member <> to_member),
  constraint payments_from_member_same_group_fkey
    foreign key (group_id, from_member) references group_members (group_id, id) on delete no action,
  constraint payments_to_member_same_group_fkey
    foreign key (group_id, to_member) references group_members (group_id, id) on delete no action
);

-- ---------------------------------------------------------------------------
-- imports: one row for each time somebody brought bills in from another app.
-- guest_ids are the people who joined with it. Written only by add_import()
-- and undo_import().
-- ---------------------------------------------------------------------------
create table imports (
  id uuid primary key,
  group_id uuid not null references groups(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  bill_count integer not null,
  payment_count integer not null,
  guest_ids uuid[] not null default '{}'
);

-- ---------------------------------------------------------------------------
-- import_entries: what each of them added. entry_key is how
-- src/lib/splitwiseImport.js recognises a line of the file when it's chosen
-- again. Deleting the bill or the payment forgets the line too, so it can be
-- brought in again.
-- ---------------------------------------------------------------------------
create table import_entries (
  group_id uuid not null references groups(id) on delete cascade,
  entry_key text not null,
  import_id uuid not null references imports(id) on delete cascade,
  bill_id uuid unique references bills(id) on delete cascade,
  payment_id uuid unique references payments(id) on delete cascade,
  primary key (group_id, entry_key),
  constraint import_entries_one_thing check (num_nonnulls(bill_id, payment_id) = 1)
);

-- ---------------------------------------------------------------------------
-- turned_bills: the bill a payment was, whole, for turning it back into one:
-- its row, with `items`, each with `shares`. Written only by
-- turn_into_payments() and turn_into_bills().
-- ---------------------------------------------------------------------------
create table turned_bills (
  payment_id uuid primary key references payments(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  bill jsonb not null,
  turned_by uuid references auth.users(id) on delete set null,
  turned_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- bill_pickings: one bill's round of everybody picking their own items. Who
-- has `link` can open it without signing in, until it's settled, turned off
-- (closed_at) or a week old. told_at: when everybody was told that all have
-- picked. changed_at changes with every pick, so open pages hear about it.
--   bill_pickers  its people; link_key belongs to the phone that picks as
--                 somebody by link, and before_link is what they had before
--                 that ({ item: units }). `unsigned` is somebody with an
--                 account whose items were picked that way, unsigned_before
--                 that they already were when this phone began, and
--                 unsigned_told that they've had a notification about it
--   picked_items  its items: 'everyone' (nobody has to pick it), 'open', or
--                 'decided' (item_shares stays as it is)
--   item_picks    who has how many of an open item. item_shares always
--                 follows: see private.spread_item()
-- All of it is read and changed through the functions near the end of this
-- file; only bill_pickings can be read directly, for live updates.
-- ---------------------------------------------------------------------------
create table bill_pickings (
  bill_id uuid primary key references bills(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  link uuid not null default gen_random_uuid() constraint bill_pickings_link_key unique,
  started_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  closed_at timestamptz,
  settled_at timestamptz,
  told_at timestamptz,
  changed_at timestamptz not null default now()
);

create table bill_pickers (
  bill_id uuid not null references bill_pickings(bill_id) on delete cascade,
  member_id uuid not null references group_members(id) on delete cascade,
  started_at timestamptz,
  done_at timestamptz,
  link_key uuid,
  before_link jsonb,
  unsigned boolean not null default false,
  unsigned_before boolean not null default false,
  unsigned_told boolean not null default false,
  primary key (bill_id, member_id)
);

create table picked_items (
  item_id uuid primary key references items(id) on delete cascade,
  bill_id uuid not null references bill_pickings(bill_id) on delete cascade,
  state text not null default 'open' constraint picked_items_state_valid check (state in ('everyone', 'open', 'decided'))
);

create table item_picks (
  item_id uuid not null references picked_items(item_id) on delete cascade,
  member_id uuid not null references group_members(id) on delete cascade,
  units integer not null constraint item_picks_units_positive check (units > 0),
  primary key (item_id, member_id)
);

-- ---------------------------------------------------------------------------
-- departure_snapshots: a frozen personal record of a *real account's*
-- history in a group, written the moment they leave/are removed (see
-- remove_group_member below), while they still have access to compute it.
-- This is deliberately unaffected by guests existing at all — a guest never
-- had their own login-gated access to a group in the first place, so
-- there's no "loss of access" to compensate for, and archiving one is just
-- a plain update to group_members.active with no snapshot involved.
-- daily_totals is keyed by ISO date ('YYYY-MM-DD') -> {paid, consumed,
-- categories}; days nest cleanly into any week/month/year view with no
-- approximation. categories is itself {category name -> consumed amount}
-- for that day — paid has no category breakdown, nothing else in the app
-- tracks paid-by-category either. A snapshot written before this breakdown
-- existed just has no categories key on its days; readers (see
-- get_account_stats() below) treat that as contributing nothing, not an
-- error. One row per (group, person) —
-- leaving a second time overwrites it with a fresh, complete recomputation
-- rather than stacking duplicates.
-- ---------------------------------------------------------------------------
create table departure_snapshots (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  group_name text not null,
  currency_code text not null default 'EUR' constraint departure_snapshots_currency_code_iso check (currency_code ~ '^[A-Z]{3}$'),
  left_at timestamptz not null default now(),
  balance numeric(10,2) not null default 0,
  balance_settled boolean not null default false,
  daily_totals jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (group_id, user_id)
);

-- ---------------------------------------------------------------------------
-- spending_thresholds: a personal monthly budget per category *name*, not
-- per category_id — deliberately. Every group has its own separate
-- categories row even for the same name ("Groceries" in Group A and
-- "Groceries" in Group B are two different UUIDs), but a personal budget is
-- about total spending on "Groceries" everywhere you spend, not any one
-- group's specific row. The app is what guarantees category_name is always
-- the deduped, canonical name it already decided on when merging same-named
-- categories together (see mergeCategoriesByName() in src/lib/categories.js)
-- — this table itself does no case-folding, so the plain unique constraint
-- below is enough. One row per (user, category_name); a category with no
-- row here simply has no budget tracked. Always monthly — see the Thresholds
-- page for why a single fixed period was chosen over a selector.
-- ---------------------------------------------------------------------------
create table spending_thresholds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_name text not null,
  amount numeric(10,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (user_id, category_name)
);

-- ---------------------------------------------------------------------------
-- group_budgets: shared monthly budgets per group and category, tracked
-- against the group's total spending (all members combined) rather than each
-- member's personal share. Separate from personal spending_thresholds. Only
-- the group admin can create/edit/delete rows or toggle
-- groups.group_budgets_enabled; all active members see them when enabled.
-- ---------------------------------------------------------------------------
create table group_budgets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  category_id uuid not null,
  amount numeric(10,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (group_id, category_id),
  constraint group_budgets_category_same_group_fkey
    foreign key (group_id, category_id) references categories (group_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- bank_import_drafts: one in-progress bank-statement import per group — the
-- transactions a file was parsed into, plus each one's review state,
-- surviving a closed tab/browser so the one-at-a-time review wizard
-- (ImportBankStatement.jsx) can be resumed later instead of losing
-- everything not yet gotten through. Only ever holds what's still *unread*
-- as far as review is concerned — a transaction that's been reviewed is a
-- real row in `bills` by that point, not something this table needs to
-- remember too; see bankImportDrafts.js for the read/write shape both
-- columns are expected to hold.
--
-- `unique (group_id)` — deliberately only one draft at a time per group
-- (Personal is the only group this feature is offered on today, so in
-- practice one per account): starting a new import while one's still
-- unfinished means resuming or discarding it first, rather than juggling
-- two statements' worth of pending review state and duplicate-checking
-- against each other.
create table bank_import_drafts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  -- The full parsed list, immutable for the life of the draft — every
  -- other column here is either a position into this array or a parallel
  -- per-transaction review state, never a copy of the transaction data
  -- itself. Shape: [{ date, description, amount, direction }, ...].
  transactions jsonb not null,
  -- Parallel to transactions — shape: [{ include, categoryId,
  -- description, reviewed, billId, itemId }, ...]. billId/itemId are
  -- null until `reviewed` is first set true (the transaction was
  -- included and actually committed); going back to re-edit an
  -- already-reviewed one updates those same rows instead of inserting a
  -- duplicate. A `reviewed: true` entry with `include: false` means "you
  -- looked at this one and chose not to import it" — still remembered on
  -- resume, not re-offered as if untouched.
  review jsonb not null,
  -- Computed once at draft creation from the personal group's own
  -- history and the account's other groups (see loadExistingHistory /
  -- loadCrossGroupBills in ImportBankStatement.jsx) and then left alone
  -- for the life of the draft, rather than recomputed on every resume —
  -- recomputing partway through would let a transaction already
  -- committed by *this same import* feed back into its own duplicate
  -- check for whatever's still pending. Shapes: an array of transaction
  -- indexes, and an object mapping transaction index (as a string key,
  -- jsonb's own requirement) to the other group's name.
  duplicate_indexes jsonb not null default '[]'::jsonb,
  cross_group_matches jsonb not null default '{}'::jsonb,
  -- Position within the *reviewable* (debit-only) subset of
  -- transactions, not a raw index into transactions itself — a credit
  -- can never be imported, so it's never given its own review card to
  -- begin with (see ImportBankStatement.jsx), and this column has
  -- nothing to record for one.
  current_position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id)
);

-- ---------------------------------------------------------------------------
-- Push notifications: user-owned Web Push device endpoints, account-level
-- notification preferences, per-group mutes, plus internal outbox & monthly
-- budget-alert dedupe tables (locked down from Data API via RLS + REVOKE ALL).
-- ---------------------------------------------------------------------------
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique
    constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://.+'),
  p256dh text not null
    constraint push_subscriptions_p256dh_not_blank check (char_length(btrim(p256dh)) > 0),
  auth text not null
    constraint push_subscriptions_auth_not_blank check (char_length(btrim(auth)) > 0),
  device_label text not null default 'Browser'
    constraint push_subscriptions_label_not_blank check (char_length(btrim(device_label)) > 0),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error_at timestamptz
);

create table notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bills_enabled boolean not null default true,
  payments_enabled boolean not null default true,
  subscriptions_enabled boolean not null default true,
  budget_alerts_enabled boolean not null default true,
  content_privacy text not null default 'private'
    constraint notification_preferences_privacy_valid check (content_privacy in ('private', 'detailed')),
  quiet_hours_enabled boolean not null default false,
  quiet_hours_start time not null default time '22:00',
  quiet_hours_end time not null default time '08:00',
  updated_at timestamptz not null default now()
);

create table group_notification_settings (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  muted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, group_id)
);

create table push_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null
    constraint push_outbox_event_type_valid
      check (event_type in ('bill_created', 'payment_recorded', 'recurring_bill_created', 'budget_alert', 'test_push', 'everybody_picked', 'picked_as_you')),
  group_id uuid references groups(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete cascade,
  entity_id uuid not null,
  payload_meta jsonb not null default '{}'::jsonb,
  deliver_after timestamptz not null default now(),
  attempts integer not null default 0 constraint push_outbox_attempts_non_negative check (attempts >= 0),
  last_error text,
  locked_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

create table budget_alert_sent (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null constraint budget_alert_sent_scope_valid check (scope in ('personal', 'group')),
  scope_id uuid references groups(id) on delete cascade,
  category_key text not null constraint budget_alert_sent_category_not_blank check (char_length(btrim(category_key)) > 0),
  month_key text not null constraint budget_alert_sent_month_valid check (month_key ~ '^\d{4}-\d{2}$'),
  threshold_pct integer not null constraint budget_alert_sent_threshold_valid check (threshold_pct in (80, 100)),
  sent_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes: Postgres never auto-indexes a foreign key column, only primary
-- keys and explicit unique constraints — item_shares/bill_payers already
-- get one for free since their own primary keys lead with item_id/bill_id,
-- but every column below is a plain FK with no index of its own otherwise.
-- Each one is hit by a plain `.eq('group_id', …)` / `.eq('user_id', …)` /
-- `.eq('bill_id', …)` on every group-page, stats, or graphs load — without
-- an index that's a full sequential scan of the *entire* table, across
-- every group and user, not just the one being asked for. See
-- supabase/migrations/20260827225336_add_indexes.sql (and the later
-- *_index*.sql migrations) for the same statements as migrations for an
-- already-deployed database.
-- ---------------------------------------------------------------------------
-- Composite, not just (group_id) — nearly every bills query filters by
-- group_id *and* either orders by created_at, ranges over it (the
-- "recent window first, backfill after" pattern used throughout
-- GroupStats/AccountStats/GroupGraphs/AccountGraphs/GroupView), or both.
-- A plain group_id index narrows to the group; created_at desc as the
-- second column lets Postgres satisfy the range/order in the same index
-- scan too, rather than filtering by group then sorting/scanning
-- unindexed within it. Supersedes a plain (group_id) index entirely (its
-- own leading column already serves every place that alone used to be
-- asked for), so there's deliberately only this one, not both.
create index bills_group_id_created_at_idx on bills (group_id, created_at desc);
create index items_bill_id_idx on items (bill_id);
create index payments_group_id_idx on payments (group_id);
create index imports_group_id_idx on imports (group_id, created_at desc);
create index imports_created_by_idx on imports (created_by);
create index import_entries_import_id_idx on import_entries (import_id);
create index turned_bills_group_id_idx on turned_bills (group_id);
create index turned_bills_turned_by_idx on turned_bills (turned_by);
create index bill_pickings_group_id_idx on bill_pickings (group_id);
create index bill_pickings_started_by_idx on bill_pickings (started_by);
create index bill_pickers_member_id_idx on bill_pickers (member_id);
create index picked_items_bill_id_idx on picked_items (bill_id);
create index item_picks_member_id_idx on item_picks (member_id);
create index categories_group_id_idx on categories (group_id);
create index item_renames_group_id_updated_at_idx on item_renames (group_id, updated_at desc);
create index recurring_bills_group_id_idx on recurring_bills (group_id);
create index group_members_user_id_idx on group_members (user_id);
create index departure_snapshots_user_id_idx on departure_snapshots (user_id);
-- Member-reference columns that deleting a guest (delete_guest_permanently's
-- "still on any bill/payment?" check) and cascading a member deletion scan.
create index item_shares_member_id_idx on item_shares (member_id);
create index bill_payers_member_id_idx on bill_payers (member_id);
create index bills_paid_by_idx on bills (paid_by);
create index payments_from_member_idx on payments (from_member);
create index payments_to_member_idx on payments (to_member);
-- Deleting a category sets these to null ("on delete set null").
create index bills_category_id_idx on bills (category_id);
create index items_category_id_idx on items (category_id);
-- Subscriptions: a template's occurrences (counting or deleting them with
-- it), the hourly job's "what's due" scan, and deleting a category or a
-- member a template points at. Plus unique guest claim links, one personal
-- space per account, and groups.admin_id lookups. See
-- 20261218170500_audit_bugfixes_and_indexes.sql and
-- 20261218193500_db_hardening_batch_1.sql.
create index bills_recurring_bill_id_idx on bills (recurring_bill_id) where recurring_bill_id is not null;
create index recurring_bills_category_id_idx on recurring_bills (category_id) where category_id is not null;
create index recurring_bills_paid_by_idx on recurring_bills (paid_by);
create index recurring_bills_next_due_date_idx on recurring_bills (next_due_date) where active;
create unique index group_members_claim_token_idx on group_members (claim_token) where claim_token is not null;
create unique index groups_one_personal_per_user_idx on groups (created_by) where is_personal and created_by is not null;
create index groups_admin_id_idx on groups (admin_id) where admin_id is not null;
create index group_budgets_group_id_idx on group_budgets (group_id);
create index group_budgets_category_id_idx on group_budgets (category_id);
create index push_subscriptions_user_id_idx on push_subscriptions (user_id);
create index group_notification_settings_group_id_idx on group_notification_settings (group_id);
create unique index push_outbox_pending_dedupe_idx
  on push_outbox (
    event_type,
    entity_id,
    coalesce(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where processed_at is null;
create index push_outbox_due_idx on push_outbox (deliver_after) where processed_at is null;
create unique index budget_alert_sent_unique_idx
  on budget_alert_sent (
    user_id,
    scope,
    coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid),
    category_key,
    month_key,
    threshold_pct
  );

-- ============================================================================
-- Row Level Security — every table is locked to "active [real-account]
-- members of the same group". Access checks are entirely about *who is
-- asking* (always a real authenticated account — a guest never asks
-- anything, they're only ever data), which is exactly why adding guests
-- required zero changes to any policy's actual logic below beyond one new
-- insert policy for creating them in the first place.
-- ============================================================================

alter table profiles enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table categories enable row level security;
alter table recurring_bills enable row level security;
alter table bills enable row level security;
alter table items enable row level security;
alter table item_renames enable row level security;
alter table item_shares enable row level security;
alter table bill_payers enable row level security;
alter table payments enable row level security;
alter table imports enable row level security;
alter table import_entries enable row level security;
alter table turned_bills enable row level security;
alter table bill_pickings enable row level security;
alter table bill_pickers enable row level security;
alter table picked_items enable row level security;
alter table item_picks enable row level security;
alter table departure_snapshots enable row level security;
alter table spending_thresholds enable row level security;
alter table group_budgets enable row level security;
alter table bank_import_drafts enable row level security;
alter table push_subscriptions enable row level security;
alter table notification_preferences enable row level security;
alter table group_notification_settings enable row level security;
alter table push_outbox enable row level security;
alter table budget_alert_sent enable row level security;

-- Helper: checks *active* group membership from inside a SECURITY DEFINER
-- function, so it runs with the function owner's privileges and doesn't
-- re-trigger group_members' own RLS policy. Needed because that policy
-- itself has to check "is this user a member of this group" — if it did
-- that with a plain subquery against group_members, Postgres would recurse
-- into the same policy infinitely ("infinite recursion detected in policy
-- for relation group_members"). Other tables' policies below query
-- group_members directly (not a problem — they're a different table's
-- policy), but group_members' own policy must go through this function.
create function private.is_group_member(target_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.group_members
    where group_id = target_group_id
      and user_id = auth.uid()
      and active = true
  );
$$;

revoke execute on function private.is_group_member(uuid) from public, anon;
grant execute on function private.is_group_member(uuid) to authenticated;

-- Helper: checks whether auth.uid() is the active admin of target_group_id.
-- NULL-safe when groups.admin_id is NULL (join matches 0 rows).
create function public.is_group_admin(target_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from groups g
      join group_members gm on gm.id = g.admin_id
      where g.id = target_group_id
        and gm.group_id = target_group_id
        and gm.user_id = auth.uid()
        and gm.active = true
    );
$$;

-- Whether anything in their group still counts on this person: a bill, an
-- item (one set aside too, also on a bill that's a payment now), a payment or
-- a subscription.
create function private.member_has_history(target_member_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return
    exists(select 1 from bills where paid_by = target_member_id)
    or exists(select 1 from bill_payers where member_id = target_member_id)
    or exists(select 1 from item_shares where member_id = target_member_id)
    or exists(select 1 from payments where from_member = target_member_id or to_member = target_member_id)
    or exists(
      select 1 from recurring_bills
      where paid_by = target_member_id or target_member_id = any(split_member_ids)
    )
    or exists(
      select 1 from items i
      join bills b on b.id = i.bill_id
      join group_members gm on gm.group_id = b.group_id
      where gm.id = target_member_id and i.set_aside::text like '%' || target_member_id || '%'
    )
    or exists(
      select 1 from turned_bills t
      join group_members gm on gm.group_id = t.group_id
      where gm.id = target_member_id and (t.bill->'items')::text like '%' || target_member_id || '%'
    )
    or exists(
      select 1 from bill_pickers k join bill_pickings p on p.bill_id = k.bill_id
      where k.member_id = target_member_id and p.settled_at is null
        and private.picking_summary(p.bill_id)->>'phase' <> 'settled'
    );
end;
$$;

revoke execute on function private.member_has_history(uuid) from public, anon, authenticated;

create function private.prevent_group_id_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.group_id is distinct from old.group_id then
    raise exception 'Changing group_id is not allowed';
  end if;
  return new;
end;
$$;

revoke execute on function private.prevent_group_id_change() from public, anon, authenticated;

create trigger prevent_bills_group_id_change
  before update of group_id on bills
  for each row execute function private.prevent_group_id_change();

create trigger prevent_payments_group_id_change
  before update of group_id on payments
  for each row execute function private.prevent_group_id_change();

create trigger prevent_categories_group_id_change
  before update of group_id on categories
  for each row execute function private.prevent_group_id_change();

create trigger prevent_group_members_group_id_change
  before update of group_id on group_members
  for each row execute function private.prevent_group_id_change();

create trigger prevent_recurring_bills_group_id_change
  before update of group_id on recurring_bills
  for each row execute function private.prevent_group_id_change();

create trigger prevent_group_budgets_group_id_change
  before update of group_id on group_budgets
  for each row execute function private.prevent_group_id_change();
-- profiles: see your own profile, and profiles of anyone you have EVER
-- shared a group with — deliberately not filtered to active membership, so
-- a removed person's name still resolves on old bills for the people who
-- remain in the group.
create policy "profiles are visible to groupmates" on profiles
  for select to authenticated using (
    id = (select auth.uid())
    or exists (
      select 1 from group_members gm1
      join group_members gm2 on gm1.group_id = gm2.group_id
      where gm1.user_id = (select auth.uid()) and gm2.user_id = profiles.id
    )
  );

create policy "users can update their own profile" on profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- groups: only visible to active members. Joining a new group happens
-- through the join_group_by_code() function below (so the invite_code
-- doesn't need to be publicly selectable).
create policy "members can view their groups" on groups
  for select to authenticated using (
    exists (
      select 1 from group_members gm
      where gm.group_id = groups.id and gm.user_id = (select auth.uid()) and gm.active = true
    )
  );

-- Groups are only ever created through create_group() /
-- get_or_create_personal_group(), which also make the creator a member and
-- admin — so there's no insert policy. Members may rename their group and
-- nothing else: the column grants at the end of this file limit a direct
-- UPDATE to `name` (admin_id, invite_code, is_personal only change through
-- the admin-checked functions below).
create policy "members can rename their group" on groups
  for update to authenticated using (private.is_group_member(id)) with check (private.is_group_member(id));

-- group_members: see membership rows for groups you're (still) an active
-- member of, or your own row regardless (so a removed person can still see
-- that they were removed, rather than the row just vanishing on them).
-- Joining (join_group_by_code), leaving or removing someone
-- (remove_group_member) and claiming a guest (claim_guest_profile) all go
-- through functions — there's deliberately no policy letting a user insert
-- themselves, which would skip the invite code for any group whose id they
-- knew.
create policy "members can view group rosters" on group_members
  for select to authenticated using (
    user_id = (select auth.uid())
    or private.is_group_member(group_id)
  );

-- A guest row is never self-inserted (a guest never authenticates at all)
-- — an active member adds one on the group's behalf instead.
create policy "members can add guests to their group" on group_members
  for insert to authenticated with check (
    user_id is null
    and display_name is not null
    and private.is_group_member(group_id)
  );

-- Direct updates: any member can rename/archive a guest or set a guest's
-- claim token; you can change your own row (in practice, your avatar in
-- this group). The column grants at the end of this file limit both to
-- display_name/active/avatar_icon/claim_token — user_id and group_id never
-- change directly. Deactivating a real member only happens through
-- remove_group_member(), which checks for the admin and writes their
-- departure snapshot. One policy for both, not two: Postgres evaluates
-- every permissive policy on every row (see
-- 20261018085615_member_update_policy_category_indexes.sql).
create policy "members can update guests and their own membership" on group_members
  for update to authenticated
  using (
    private.is_group_member(group_id)
    and (user_id is null or user_id = (select auth.uid()))
  )
  with check (
    (user_id is null and private.is_group_member(group_id))
    or user_id = (select auth.uid())
  );

-- The policy above lets you update your own row and the column grant
-- includes `active` (for archiving guests), which together would let a
-- member deactivate themselves directly — leaving without
-- remove_group_member()'s departure snapshot or admin hand-over. This
-- trigger stops the API roles changing `active` on a real account's row;
-- guests (user_id is null) are untouched. The SECURITY DEFINER functions
-- (remove_group_member, join_group_by_code, claim_guest_profile) run as
-- the table owner, so current_user isn't an API role inside them and they
-- pass. See 20261218170500_audit_bugfixes_and_indexes.sql.
create function private.guard_member_active_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.user_id is not null
     and new.active is distinct from old.active
     and current_user in ('authenticated', 'anon') then
    raise exception 'Leaving or removing a member goes through remove_group_member()';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_member_active_change() from public, anon, authenticated;

create trigger guard_member_active_change
  before update of active on group_members
  for each row execute function private.guard_member_active_change();

-- categories: open to any active member, same as guest management — this
-- is shared group configuration, not the "only the admin can remove a
-- person" concern that real-member removal is specifically about.
create policy "members can manage categories" on categories
  for all to authenticated using (private.is_group_member(group_id));

-- item_renames: the group's own names for printed items, so any active member.
create policy "members can manage item renames" on item_renames
  for all to authenticated using (private.is_group_member(group_id)) with check (private.is_group_member(group_id));

-- recurring_bills: same reasoning as categories — shared group
-- configuration any active member can set up or adjust, not a
-- removing-a-person concern.
create policy "members can manage recurring bills" on recurring_bills
  for all to authenticated using (private.is_group_member(group_id));

-- bank_import_drafts: same single group-membership check as recurring
-- bills — no separate "view" vs "manage" split needed, since unlike bills
-- (guests can be *paid_by* a bill without being the one asking) every
-- draft's own creator is necessarily the same active member reading and
-- writing it.
create policy "members can manage bank import drafts" on bank_import_drafts
  for all to authenticated using (private.is_group_member(group_id));

-- bills / items / item_shares: gated on *active* group membership, walking
-- the chain down. Untouched by guests existing — these checks are about
-- who's asking (always a real account), never about who a row is *about*.
-- All four bills policies route through is_group_member() (a STABLE
-- function — see below) rather than an inline exists(), same reasoning as
-- items/item_shares/bill_payers just below: bills is the table every one
-- of those three ultimately walks back to, and the single most
-- row-heavy, most-queried table in the app, so a query returning many
-- bills for one group benefits from this the most, not least.
create policy "members can view bills" on bills
  for select to authenticated using (private.is_group_member(bills.group_id));
create policy "members can create bills" on bills
  for insert to authenticated with check (private.is_group_member(bills.group_id));
create policy "members can update bills" on bills
  for update to authenticated using (private.is_group_member(bills.group_id));
create policy "members can delete bills" on bills
  for delete to authenticated using (private.is_group_member(bills.group_id));

-- One "manage" (for all) policy each — it covers reads too, so there's no
-- separate "view" policy evaluating the identical check a second time.
-- These three all route through is_group_member() (a STABLE function)
-- rather than a hand-rolled join, and that's deliberate, not just style:
-- called this way, repeated invocations with the same group_id within one
-- query become Memoize candidates, so Postgres evaluates the membership
-- check once per distinct group rather than re-deriving it via a fresh
-- bills/group_members join on every single item/share/payer row. On a
-- group with a real amount of history (the case that actually surfaced
-- this — ~1100 bills, ~2150 items) the join-per-row version measured
-- ~9s for the bill list's full nested load (well past a statement
-- timeout); this version measures ~340ms for the exact same result set.
-- Semantics are identical either way — same active-membership check.
create policy "members can manage items" on items
  for all to authenticated using (
    private.is_group_member((select b.group_id from bills b where b.id = items.bill_id))
  );

create policy "members can manage item shares" on item_shares
  for all to authenticated using (
    private.is_group_member((select b.group_id from items i join bills b on b.id = i.bill_id where i.id = item_shares.item_id))
  );

create policy "members can manage bill payers" on bill_payers
  for all to authenticated using (
    private.is_group_member((select b.group_id from bills b where b.id = bill_payers.bill_id))
  );

-- payments: any active member can view and record payments within their own
-- group — including ones involving a guest, since is_group_member() checks
-- the *viewer*, never who the payment is between.
create policy "members can view payments" on payments
  for select to authenticated using (private.is_group_member(group_id));

create policy "members can record payments" on payments
  for insert to authenticated with check (private.is_group_member(group_id));

create policy "members can delete payments" on payments
  for delete to authenticated using (private.is_group_member(group_id));

-- What was brought in from another app: only add_import() and undo_import()
-- write these.
create policy "members can view imports" on imports
  for select to authenticated using (private.is_group_member(group_id));
create policy "members can view import entries" on import_entries
  for select to authenticated using (private.is_group_member(group_id));
create policy "members can view turned bills" on turned_bills
  for select to authenticated using (private.is_group_member(group_id));

-- Everybody picking their own items: changed by functions only, and the rest of
-- it is only read through them too, since a phone's link_key is in there.
create policy "members can view pickings" on bill_pickings
  for select to authenticated using (private.is_group_member(group_id));

-- departure_snapshots: strictly personal — only ever visible to and
-- editable by the person it belongs to. Writing a new snapshot happens
-- through remove_group_member() below (since the person removing someone
-- else needs to write it on their behalf); the "mark settled" toggle is a
-- plain update the owner does themselves.
create policy "users can view their own departure snapshots" on departure_snapshots
  for select to authenticated using (user_id = (select auth.uid()));

create policy "users can update their own departure snapshots" on departure_snapshots
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- spending_thresholds: strictly personal, same as departure_snapshots —
-- nobody but the owner ever reads or writes their own budget figures, and
-- unlike departure_snapshots there's no "someone else writes it on my
-- behalf" case, so this is a plain full set of CRUD policies rather than
-- select+update only.
create policy "users can view their own thresholds" on spending_thresholds
  for select to authenticated using (user_id = (select auth.uid()));

create policy "users can add their own thresholds" on spending_thresholds
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "users can update their own thresholds" on spending_thresholds
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "users can delete their own thresholds" on spending_thresholds
  for delete to authenticated using (user_id = (select auth.uid()));

-- group_budgets: admin-managed shared budgets per group and category.
-- Every active member can read them when groups.group_budgets_enabled is true;
-- the admin can always read/write them; cross-group category_id injection is
-- rejected in WITH CHECK.
create policy "members can view enabled group budgets" on group_budgets
  for select to authenticated using (
    public.is_group_admin(group_id)
    or (
      private.is_group_member(group_id)
      and exists (
        select 1 from groups g
        where g.id = group_budgets.group_id
          and g.group_budgets_enabled = true
      )
    )
  );

create policy "admins can add group budgets" on group_budgets
  for insert to authenticated with check (
    public.is_group_admin(group_id)
    and exists (
      select 1 from categories c
      where c.id = category_id
        and c.group_id = group_budgets.group_id
    )
  );

create policy "admins can update group budgets" on group_budgets
  for update to authenticated
  using (public.is_group_admin(group_id))
  with check (
    public.is_group_admin(group_id)
    and exists (
      select 1 from categories c
      where c.id = category_id
        and c.group_id = group_budgets.group_id
    )
  );

create policy "admins can delete group budgets" on group_budgets
  for delete to authenticated using (public.is_group_admin(group_id));

-- push_subscriptions: strictly owner-only; endpoints & encryption keys are
-- never visible to groupmates or admins.
create policy "users can view their own push subscriptions" on push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

create policy "users can add their own push subscriptions" on push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "users can update their own push subscriptions" on push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users can delete their own push subscriptions" on push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- notification_preferences: strictly owner-only.
create policy "users can view their own notification preferences" on notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));

create policy "users can add their own notification preferences" on notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "users can update their own notification preferences" on notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users can delete their own notification preferences" on notification_preferences
  for delete to authenticated using (user_id = (select auth.uid()));

-- group_notification_settings: personal per-group mute, only for active
-- members of that group; invisible to other members and admins.
create policy "users can view their own group notification settings" on group_notification_settings
  for select to authenticated using (user_id = (select auth.uid()));

create policy "users can add their own group notification settings" on group_notification_settings
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

create policy "users can update their own group notification settings" on group_notification_settings
  for update to authenticated
  using (user_id = (select auth.uid()) and private.is_group_member(group_id))
  with check (user_id = (select auth.uid()) and private.is_group_member(group_id));

create policy "users can delete their own group notification settings" on group_notification_settings
  for delete to authenticated using (user_id = (select auth.uid()));

-- ============================================================================
-- remove_group_member: deactivates a *real account's* membership AND writes
-- their departure snapshot in one step. Never used for guests — archiving
-- a guest is just a plain update to group_members.active (see the update
-- policy above), since there's no access to lose and so nothing to
-- snapshot. Has to be a SECURITY DEFINER function rather than a plain
-- client-side update, because the person doing the removing (which might
-- be someone removing a groupmate, not just themselves) needs to write a
-- snapshot row owned by the *other* person — something the plain "users
-- can update their own departure snapshots" policy above deliberately does
-- not allow on its own.
--
-- Only the current admin can remove someone *else*; anyone can remove
-- themselves (leave). If the admin is the one leaving, the role
-- automatically passes to whoever's been in the group longest among the
-- remaining active real members — deterministic, no group is ever left
-- without an admin as long as a real member remains in it.
--
-- The frozen balance is get_group_balances()' figure (the same one the
-- group page shows), taken before the member is deactivated;
-- snapshot_balance is accepted but ignored, for older app versions. The
-- daily_totals breakdown is computed client-side (settlement.js) and
-- passed in — it's a personal, display-only record for the person leaving.
-- ============================================================================
create function public.remove_group_member(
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
  group_currency text;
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

  select admin_id, coalesce(currency_code, 'EUR')
    into current_admin_id, group_currency
  from groups where id = target_group_id;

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

  insert into departure_snapshots (group_id, user_id, group_name, currency_code, left_at, balance, daily_totals)
  values (target_group_id, target_user_id, group_name, group_currency, now(), coalesce(frozen_balance, 0), snapshot_daily)
  on conflict (group_id, user_id) do update
    set group_name = excluded.group_name,
        currency_code = excluded.currency_code,
        left_at = excluded.left_at,
        balance = excluded.balance,
        daily_totals = excluded.daily_totals,
        balance_settled = false;
end;
$$;

-- ============================================================================
-- transfer_admin: hands the admin role to another active real member.
-- Only the current admin can call this. It's the only way admin_id changes:
-- the column grants at the end of this file keep a direct UPDATE to a
-- group's name.
-- ============================================================================
create function public.transfer_admin(target_group_id uuid, new_admin_id uuid)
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

-- ============================================================================
-- set_member_avatar: lets a group's admin choose another member's avatar in
-- that group, to sort out two people who look the same on bills (the group
-- page points it out — see GroupAvatarClashNotice.jsx). Everyone still sets
-- their own (and any member a guest's) directly on group_members; this only
-- adds the admin's reach to other real members, and only to avatar_icon,
-- which is why it's a function rather than a wider update policy (a policy
-- would also let the admin rename or deactivate them).
--
-- icon is one of AVATAR_ICONS' ids (src/components/avatarIcons.jsx), or
-- null for "use their account default". Not validated against that list,
-- same as the direct updates: an unknown id just draws as the initial.
-- ============================================================================
create function public.set_member_avatar(target_member_id uuid, icon text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_group_id uuid;
  caller_participant_id uuid;
begin
  select group_id into target_group_id from group_members
    where id = target_member_id and active = true;
  if target_group_id is null then
    raise exception 'That person is not an active member of this group';
  end if;

  select id into caller_participant_id from group_members
    where group_id = target_group_id and user_id = auth.uid() and active = true;
  if caller_participant_id is null
     or caller_participant_id is distinct from (select admin_id from groups where id = target_group_id) then
    raise exception 'Only the group admin can change someone else''s avatar';
  end if;

  if icon is not null and length(icon) > 40 then
    raise exception 'Unknown avatar';
  end if;

  update group_members set avatar_icon = icon where id = target_member_id;
end;
$$;

revoke execute on function public.set_member_avatar(uuid, text) from public, anon;
grant execute on function public.set_member_avatar(uuid, text) to authenticated;

-- ============================================================================
-- delete_guest_permanently: hard-deletes an *archived* guest's
-- group_members row — unlike every other "guest is gone" path (see
-- setGuestActive in members.js), this can't be undone, so it's both
-- admin-gated and only allowed once the guest has zero history anywhere
-- in the group: not a bill's paid_by, not a bill_payers row, not an
-- item_shares row, not a payment on either side, not referenced by a
-- recurring template, and not on an item set aside (items.set_aside), which
-- would come back without them.
--
-- That last check matters more than it looks. bills.paid_by, bill_payers,
-- and payments all reference group_members.id with a plain (non-cascading)
-- foreign key, so a raw delete against any of those would simply fail —
-- annoying, but safe. item_shares.member_id is declared `on delete
-- cascade`, though, specifically so deleting an *item* cleans up its own
-- shares; deleting a *person* through that same cascade would instead
-- silently vanish their share off of someone else's item, leaving its
-- total_price divided among fewer people and quietly inflating what
-- everyone else still on it owes — no error, just a wrong number the next
-- time anyone looks. Requiring zero references everywhere, rather than
-- leaning on whichever tables happen to have a blocking FK, is what
-- actually makes this safe rather than safe-by-accident.
--
-- Restricted to an *archived* guest (active = false) on top of all that —
-- one more small guard against deleting someone still genuinely part of
-- the group's day-to-day, on the theory that "remove, then delete" is a
-- deliberate two-step you had to mean, not "delete" alone catching
-- somebody active by mistake.
-- ============================================================================
create function public.delete_guest_permanently(target_member_id uuid)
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

  if private.member_has_history(target_member_id) then
    raise exception 'This guest is still on at least one bill, payment, or recurring template — remove them from those first';
  end if;

  delete from group_members where id = target_member_id;
end;
$$;

-- ============================================================================
-- delete_all_group_bills: wipes every bill in a group in one step, optionally
-- taking its payment (settle-up) history along with it.
--
-- Has to be a SECURITY DEFINER function rather than a plain client-side
-- `delete from bills where group_id = ...` — the existing "members can
-- delete bills" policy deliberately still lets any active member delete a
-- single bill, or a chosen handful, same as always; only wiping a group's
-- *entire* bill history in one action is admin-gated, on the theory that
-- "some remaining trace to dispute" is a much smaller ask of trust than
-- "everything is gone." The client decides *how* this gets invoked — the
-- Danger Zone button, or a bulk selection that happens to cover every bill
-- currently in the group — this function doesn't know or care which; it
-- just enforces the one rule that actually matters. Deleting one bill at a
-- time down to zero (including the literal last bill via the ordinary
-- per-bill delete) is deliberately left alone — this only gates the
-- explicit "delete everything at once" action, not an incidental empty
-- group arrived at one bill at a time.
--
-- delete_payments defaults to false so a plain "delete every bill" call
-- (from whichever entry point) never silently takes the settle-up ledger
-- with it unless that was actually asked for.
-- ============================================================================
create function public.delete_all_group_bills(target_group_id uuid, delete_payments boolean default false)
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

-- ============================================================================
-- add_import & undo_import: bills, payments and guests from another app,
-- all of them or none.
--
-- add_import takes ids made by the client (new_import_id, and each bill's and
-- guest's), so asking again after a lost answer adds nothing. new_bills are
-- [{ id, key, title, note, at, category_id, paid_by,
-- payers: [{ member_id, amount }], shares: [{ member_id, amount }] }], with
-- either paid_by or payers; each share becomes an item of its own, for that
-- person. A category that isn't the group's, or not any more, is left out. new_payments are
-- [{ id, key, from_member, to_member, amount, at }]. `key` is import_entries'.
--
-- Nobody is told about each of them: the pushes the triggers queue for bills
-- dated today are taken out again.
-- ============================================================================
create function public.add_import(
  target_group_id uuid,
  new_import_id uuid,
  guests jsonb,
  new_bills jsonb,
  new_payments jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  if not private.is_group_member(target_group_id) then
    raise exception 'Group not found';
  end if;

  -- One at a time for each group, so two people with the same file can't both
  -- find that none of it is here.
  perform pg_advisory_xact_lock(hashtextextended('import:' || target_group_id, 0));

  if exists (select 1 from imports where id = new_import_id and group_id = target_group_id and created_by = uid) then
    return;
  end if;
  if jsonb_array_length(new_bills) + jsonb_array_length(new_payments) = 0 then
    raise exception 'There is nothing to add';
  end if;
  if exists (
    select 1 from jsonb_array_elements(new_bills || new_payments) line
    join import_entries e on e.group_id = target_group_id and e.entry_key = line->>'key'
  ) then
    raise exception 'Some of these are already here';
  end if;

  insert into group_members (id, group_id, display_name, created_by)
    select g.id, target_group_id, btrim(g.name), uid
    from jsonb_to_recordset(guests) g(id uuid, name text);

  -- Bills and payments can only name the group's own people by their foreign
  -- keys; shares and payers have no such key.
  if exists (
    select 1
    from jsonb_array_elements(new_bills) b
    cross join lateral jsonb_array_elements(coalesce(nullif(b->'payers', 'null'::jsonb), '[]'::jsonb) || (b->'shares')) part
    where not exists (
      select 1 from group_members gm
      where gm.group_id = target_group_id and gm.id = (part->>'member_id')::uuid
    )
  ) then
    raise exception 'Everyone on a bill must belong to this group';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(new_bills) b
    cross join lateral (
      select coalesce(sum((s->>'amount')::numeric(10,2)), 0) as total,
             coalesce(bool_and((s->>'amount')::numeric(10,2) > 0), false) as each_counts
      from jsonb_array_elements(b->'shares') s
    ) shared
    cross join lateral (
      select count(*) as people, sum((p->>'amount')::numeric(10,2)) as total,
             coalesce(bool_and((p->>'amount')::numeric(10,2) > 0), true) as each_counts
      from jsonb_array_elements(coalesce(nullif(b->'payers', 'null'::jsonb), '[]'::jsonb)) p
    ) paid
    where not (shared.each_counts and paid.each_counts)
      or (b->>'paid_by' is null) = (paid.people = 0)
      or (paid.people > 0 and paid.total <> shared.total)
  ) then
    raise exception 'A bill has to be paid and shared in full';
  end if;

  insert into imports (id, group_id, created_by, bill_count, payment_count, guest_ids)
    values (
      new_import_id, target_group_id, uid, jsonb_array_length(new_bills), jsonb_array_length(new_payments),
      array(select g.id from jsonb_to_recordset(guests) g(id uuid))
    );

  insert into bills (id, group_id, title, note, category_id, paid_by, created_by, created_at)
    select b.id, target_group_id, b.title, b.note,
      (select c.id from categories c where c.id = b.category_id and c.group_id = target_group_id),
      b.paid_by, uid, coalesce(b.at, now())
    from jsonb_to_recordset(new_bills) b(id uuid, title text, note text, category_id uuid, paid_by uuid, at timestamptz);

  insert into bill_payers (bill_id, member_id, amount)
    select b.id, p.member_id, p.amount
    from jsonb_to_recordset(new_bills) b(id uuid, payers jsonb)
    cross join lateral jsonb_to_recordset(coalesce(b.payers, '[]'::jsonb)) p(member_id uuid, amount numeric(10,2));

  with lines as materialized (
    select gen_random_uuid() as id, b.id as bill_id, b.title, s.member_id, s.amount
    from jsonb_to_recordset(new_bills) b(id uuid, title text, shares jsonb)
    cross join lateral jsonb_to_recordset(b.shares) s(member_id uuid, amount numeric(10,2))
  ), added as (
    insert into items (id, bill_id, name, unit_price, quantity, total_price)
      select id, bill_id, title, amount, 1, amount from lines
  )
  insert into item_shares (item_id, member_id, shares)
    select id, member_id, 1 from lines;

  insert into payments (id, group_id, from_member, to_member, amount, created_by, created_at)
    select p.id, target_group_id, p.from_member, p.to_member, p.amount, uid, coalesce(p.at, now())
    from jsonb_to_recordset(new_payments) p(id uuid, from_member uuid, to_member uuid, amount numeric(10,2), at timestamptz);

  insert into import_entries (group_id, entry_key, import_id, bill_id)
    select target_group_id, b.key, new_import_id, b.id
    from jsonb_to_recordset(new_bills) b(id uuid, key text);
  insert into import_entries (group_id, entry_key, import_id, payment_id)
    select target_group_id, p.key, new_import_id, p.id
    from jsonb_to_recordset(new_payments) p(id uuid, key text);

  delete from push_outbox o
    using import_entries e
    where e.import_id = new_import_id
      and o.group_id = target_group_id
      and o.event_type in ('bill_created', 'payment_recorded')
      and o.entity_id = coalesce(e.bill_id, e.payment_id);
end;
$$;

revoke execute on function public.add_import(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.add_import(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;

-- Everything an import added goes, with whatever was changed on it since. So
-- do the guests who came with it, unless they have an account now or are on
-- something else. For whoever brought it in, and the group's admin.
create function public.undo_import(target_import_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  the_import imports%rowtype;
begin
  -- Nothing it added becomes a payment, or a bill again, while it goes.
  perform pg_advisory_xact_lock(hashtextextended('import:' || group_id, 0)) from imports where id = target_import_id;
  select * into the_import from imports where id = target_import_id for update;
  if not found or not private.is_group_member(the_import.group_id) then
    raise exception 'Import not found';
  end if;
  if the_import.created_by is distinct from auth.uid() and not public.is_group_admin(the_import.group_id) then
    raise exception 'Only whoever brought these in, or the group''s admin, can take them back';
  end if;

  delete from bills where id in (select bill_id from import_entries where import_id = target_import_id);
  delete from payments where id in (select payment_id from import_entries where import_id = target_import_id);
  delete from group_members gm
    where gm.id = any(the_import.guest_ids)
      and gm.group_id = the_import.group_id
      and gm.user_id is null
      and not private.member_has_history(gm.id);
  delete from imports where id = target_import_id;
end;
$$;

revoke execute on function public.undo_import(uuid) from public, anon;
grant execute on function public.undo_import(uuid) to authenticated;

-- ============================================================================
-- turn_into_payments & turn_into_bills: a bill one person paid and one other
-- owes all of, "Debt", is money handed over. As a payment it stops counting
-- as spending, and nobody's balance changes.
--
-- turn_into_payments takes [{ bill_id, payment_id }], the payment's id made by
-- the client, so asking again after a lost answer changes nothing. All of
-- them or none: if one has changed meanwhile, or isn't that kind of bill
-- (handedOver() in src/lib/handedMoney.js has the same rule), nothing is
-- turned. The payment has the bill's date and whoever wrote it down.
--
-- turn_into_bills puts back the very same bills, items and ids included. What
-- isn't there any more, a category say, is left out. Payments that were never
-- bills, or are bills again already, are passed over.
--
-- What an import added stays on its record either way. Nobody is notified.
-- ============================================================================
create function public.turn_into_payments(target_group_id uuid, turning jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ids uuid[];
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  if not private.is_group_member(target_group_id) then
    raise exception 'Group not found';
  end if;

  -- One at a time for each group, with undo_import() too: it would miss a bill
  -- that's turned back while it looks.
  perform pg_advisory_xact_lock(hashtextextended('import:' || target_group_id, 0));

  -- Those already turned by this same request are done.
  select coalesce(array_agg(t.bill_id order by t.bill_id), '{}') into ids
    from jsonb_to_recordset(turning) t(bill_id uuid, payment_id uuid)
    where not exists (
      select 1 from turned_bills d
      where d.payment_id = t.payment_id and d.group_id = target_group_id and (d.bill->>'id')::uuid = t.bill_id
    );
  if cardinality(ids) = 0 then
    return;
  end if;

  -- Nobody changes them from here on.
  perform 1 from bills where id = any(ids) order by id for update;
  perform 1 from items where bill_id = any(ids) order by id for update;
  perform 1 from item_shares s where s.item_id in (select i.id from items i where i.bill_id = any(ids)) order by s.item_id, s.member_id for update;

  if (
    select count(*) from bills b
    where b.id = any(ids)
      and b.group_id = target_group_id
      and b.paid_by is not null
      and not exists (select 1 from bill_payers p where p.bill_id = b.id)
      and (select coalesce(sum(i.total_price), 0) from items i where i.bill_id = b.id) > 0
      -- Every item is one person's, always the same one, and not the payer.
      and not exists (
        select 1 from items i
        where i.bill_id = b.id and (select count(*) from item_shares s where s.item_id = i.id) <> 1
      )
      and (
        select count(distinct s.member_id) = 1 and bool_and(s.member_id <> b.paid_by)
        from items i join item_shares s on s.item_id = i.id
        where i.bill_id = b.id
      )
  ) <> cardinality(ids) then
    raise exception 'Some of these have changed';
  end if;

  insert into payments (id, group_id, from_member, to_member, amount, created_by, created_at)
    select t.payment_id, b.group_id, b.paid_by,
      (select s.member_id from items i join item_shares s on s.item_id = i.id where i.bill_id = b.id limit 1),
      (select sum(i.total_price) from items i where i.bill_id = b.id),
      b.created_by, b.created_at
    from jsonb_to_recordset(turning) t(bill_id uuid, payment_id uuid)
    join bills b on b.id = t.bill_id
    where b.id = any(ids);

  insert into turned_bills (payment_id, group_id, bill, turned_by)
    select t.payment_id, b.group_id,
      to_jsonb(b) || jsonb_build_object('items', (
        select jsonb_agg(
          to_jsonb(i) || jsonb_build_object('shares', (
            select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'shares', s.shares))
            from item_shares s where s.item_id = i.id
          ))
          order by i.created_at, i.ctid
        )
        from items i where i.bill_id = b.id
      )),
      uid
    from jsonb_to_recordset(turning) t(bill_id uuid, payment_id uuid)
    join bills b on b.id = t.bill_id
    where b.id = any(ids);

  update import_entries e
    set bill_id = null, payment_id = t.payment_id
    from jsonb_to_recordset(turning) t(bill_id uuid, payment_id uuid)
    where e.bill_id = t.bill_id and t.bill_id = any(ids);

  delete from bills where id = any(ids);

  delete from push_outbox o
    using jsonb_to_recordset(turning) t(bill_id uuid, payment_id uuid)
    where o.event_type = 'payment_recorded' and o.entity_id = t.payment_id and t.bill_id = any(ids);
end;
$$;

revoke execute on function public.turn_into_payments(uuid, jsonb) from public, anon;
grant execute on function public.turn_into_payments(uuid, jsonb) to authenticated;

create function public.turn_into_bills(target_group_id uuid, payment_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  ids uuid[];
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not private.is_group_member(target_group_id) then
    raise exception 'Group not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('import:' || target_group_id, 0));
  perform 1 from payments where id = any(payment_ids) and group_id = target_group_id order by id for update;
  select coalesce(array_agg(payment_id), '{}') into ids
    from turned_bills where payment_id = any(payment_ids) and group_id = target_group_id;

  -- Column by column: one added to bills or items later belongs here too
  -- (supabase/db-checks/cases.sh fails without it).
  insert into bills (id, group_id, title, note, paid_by, default_buyer_ids, category_id, recurring_bill_id, created_by, settled, created_at, real_bill)
    select b.id, target_group_id, b.title, b.note, b.paid_by, b.default_buyer_ids,
      (select c.id from categories c where c.id = b.category_id and c.group_id = target_group_id),
      (select r.id from recurring_bills r where r.id = b.recurring_bill_id and r.group_id = target_group_id),
      (select u.id from auth.users u where u.id = b.created_by),
      b.settled, b.created_at, coalesce(b.real_bill, false)
    from turned_bills t
    cross join lateral jsonb_populate_record(null::bills, t.bill) b
    where t.payment_id = any(ids);

  insert into items (id, bill_id, name, unit_price, quantity, total_price, category_id, created_at, printed_name, name_suggested, set_aside)
    select i.id, (t.bill->>'id')::uuid, i.name, i.unit_price, i.quantity, i.total_price,
      (select c.id from categories c where c.id = i.category_id and c.group_id = target_group_id),
      i.created_at, i.printed_name, coalesce(i.name_suggested, false), nullif(i.set_aside, 'null'::jsonb)
    from turned_bills t
    cross join lateral jsonb_array_elements(t.bill->'items') with ordinality listed(item, place)
    cross join lateral jsonb_populate_record(null::items, listed.item) i
    where t.payment_id = any(ids)
    order by listed.place;

  insert into item_shares (item_id, member_id, shares)
    select (listed.item->>'id')::uuid, (share->>'member_id')::uuid, (share->>'shares')::numeric
    from turned_bills t
    cross join lateral jsonb_array_elements(t.bill->'items') listed(item)
    cross join lateral jsonb_array_elements(listed.item->'shares') share
    where t.payment_id = any(ids);

  update import_entries e
    set payment_id = null, bill_id = (t.bill->>'id')::uuid
    from turned_bills t
    where e.payment_id = t.payment_id and t.payment_id = any(ids);

  delete from push_outbox o
    using turned_bills t
    where t.payment_id = any(ids)
      and o.event_type in ('bill_created', 'recurring_bill_created')
      and o.entity_id = (t.bill->>'id')::uuid
      and o.created_at = now();

  delete from payments where id = any(ids);
end;
$$;

revoke execute on function public.turn_into_bills(uuid, uuid[]) from public, anon;
grant execute on function public.turn_into_bills(uuid, uuid[]) to authenticated;

-- ============================================================================
-- set_group_budgets_enabled: admin-only toggle for groups.group_budgets_enabled.
-- Direct UPDATE on groups stays limited to (name), so non-admins cannot bypass
-- this gate. Rejected on personal spaces (which use personal budgets).
-- ============================================================================
create function public.set_group_budgets_enabled(
  target_group_id uuid,
  enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  current_admin_id uuid;
  target_is_personal boolean;
  next_enabled boolean := coalesce(enabled, false);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select id into caller_participant_id
  from group_members
  where group_id = target_group_id
    and user_id = auth.uid()
    and active = true;

  select admin_id, is_personal into current_admin_id, target_is_personal
  from groups
  where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can change group budgets';
  end if;

  if target_is_personal then
    raise exception 'Personal spaces use your own budgets in Settings';
  end if;

  update groups
  set group_budgets_enabled = next_enabled
  where id = target_group_id;

  return next_enabled;
end;
$$;

-- ============================================================================
-- delete_group: the actual "delete this entire group" nuclear option — not
-- just its bills (see delete_all_group_bills above), the group itself:
-- members, guests, categories, recurring templates, payments, and every
-- departed member's own frozen snapshot of what they spent here, all gone
-- with it via each table's own `on delete cascade` back to groups(id).
-- Nothing left to clean up client-side afterward.
--
-- Same admin gate as every other Danger Zone action, plus one more that
-- doesn't apply to any of them: a personal space can never be deleted this
-- way. It isn't really "a group" someone manages the lifecycle of — it's
-- recreated automatically (see get_or_create_personal_group below) the
-- next time its owner opens the Personal tab, so "deleting" it would just
-- wipe today's history and hand them back an empty one, not actually
-- remove anything durable. The client never even offers this option for a
-- personal space, but the check lives here too, not just there.
-- ============================================================================
create function public.delete_group(target_group_id uuid)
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

-- ============================================================================
-- create_group: creates a group, adds the creator as its first member, and
-- seeds a starter set of categories, all in one atomic step. Doing the
-- group/membership part as two separate client-side inserts caused a race
-- against the "members can view their groups" policy above — the group row
-- existed but wasn't readable yet, since the membership row that grants
-- read access hadn't been written. This sidesteps that entirely. The
-- starter categories exist so tagging is useful the moment a group exists,
-- with no setup required — someone can rename, delete, or add to them
-- freely afterward from Group Settings; nothing here is fixed in place.
-- ============================================================================
create function public.create_group(
  name text,
  currency_code text
)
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

  if currency_code is null or currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency code' using errcode = '22023';
  end if;

  insert into groups (name, created_by, currency_code)
  values (name, uid, currency_code)
  returning * into g;

  insert into group_members (group_id, user_id)
  values (g.id, uid)
  returning id into new_member_id;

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

revoke execute on function public.create_group(text, text) from public, anon;
grant execute on function public.create_group(text, text) to authenticated;

create function public.create_group(name text)
returns groups
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.create_group(name, 'EUR');
end;
$$;

create function public.set_group_currency(
  target_group_id uuid,
  new_currency_code text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  caller_participant_id uuid;
  current_admin_id uuid;
  normalized text := upper(btrim(coalesce(new_currency_code, '')));
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if normalized !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency code' using errcode = '22023';
  end if;

  select id into caller_participant_id from public.group_members
    where group_id = target_group_id and user_id = uid and active = true;

  select admin_id into current_admin_id from public.groups where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can change the group currency';
  end if;

  update public.groups
  set currency_code = normalized
  where id = target_group_id;

  return normalized;
end;
$$;

revoke execute on function public.set_group_currency(uuid, text) from public, anon;
grant execute on function public.set_group_currency(uuid, text) to authenticated;

create function public.get_or_create_personal_group_with_currency(
  currency_code text default 'EUR'
)
returns public.groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  normalized text := upper(btrim(coalesce(currency_code, 'EUR')));
  g public.groups;
  new_member_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if normalized !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency code' using errcode = '22023';
  end if;

  select gr.* into g
  from public.groups gr
  join public.group_members gm on gm.group_id = gr.id
  where gr.is_personal = true
    and gm.user_id = uid
    and gm.active = true
  limit 1;

  if g.id is not null then
    return g;
  end if;

  begin
    insert into public.groups (name, created_by, is_personal, currency_code)
    values ('Personal', uid, true, normalized)
    returning * into g;
  exception when unique_violation then
    select gr.* into g
    from public.groups gr
    where gr.is_personal = true
      and gr.created_by = uid
    limit 1;

    if g.id is not null then
      insert into public.group_members (group_id, user_id, active)
      values (g.id, uid, true)
      on conflict (group_id, user_id) do update set active = true;
      return g;
    end if;
    raise;
  end;

  insert into public.group_members (group_id, user_id)
  values (g.id, uid)
  returning id into new_member_id;

  update public.groups set admin_id = new_member_id where id = g.id;
  g.admin_id := new_member_id;

  insert into public.categories (group_id, name, color) values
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

revoke execute on function public.get_or_create_personal_group_with_currency(text) from public, anon;
grant execute on function public.get_or_create_personal_group_with_currency(text) to authenticated;

create function public.get_my_time_zone()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tz text;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select time_zone into tz
  from public.profiles
  where id = uid;

  return tz;
end;
$$;

revoke execute on function public.get_my_time_zone() from public, anon;
grant execute on function public.get_my_time_zone() to authenticated;

create function public.set_profile_time_zone(
  tz text,
  only_if_null boolean default false
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cleaned text := nullif(btrim(tz), '');
  result_tz text;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if cleaned is not null and not exists (
    select 1 from pg_timezone_names where name = cleaned
  ) then
    raise exception 'Unknown time zone: %', cleaned using errcode = '22023';
  end if;

  if coalesce(only_if_null, false) then
    update public.profiles
    set time_zone = cleaned
    where id = uid and time_zone is null;
    select time_zone into result_tz from public.profiles where id = uid;
    return result_tz;
  end if;

  update public.profiles
  set time_zone = cleaned
  where id = uid;

  return cleaned;
end;
$$;

revoke execute on function public.set_profile_time_zone(text, boolean) from public, anon;
grant execute on function public.set_profile_time_zone(text, boolean) to authenticated;

-- ============================================================================
-- get_or_create_personal_group: the "Personal" tab on the groups landing
-- page calls this every time it's opened rather than requiring any explicit
-- setup step — idempotent, so the common case (already have one) is just a
-- lookup. Mirrors create_group() above almost exactly (same starter
-- categories, same admin bookkeeping), just scoped to is_personal = true and
-- keyed off the caller's account instead of a chosen name. Backed by
-- groups_one_personal_per_user_idx so concurrent first-opens never create
-- duplicates.
-- ============================================================================
create function public.get_or_create_personal_group()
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

-- ============================================================================
-- join_group_by_code: lets someone who isn't a member yet (or who left and
-- is coming back) redeem an invite code, without needing broad SELECT
-- access to the groups table. If they already have a group_members row
-- (they were removed or left before), this just reactivates it — same row,
-- same history, nothing to relink.
-- ============================================================================
create function public.join_group_by_code(invite text)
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

  -- Defense in depth: a personal group's invite_code is never shown to
  -- anyone (see the is_personal comment on the groups table above), but
  -- refuse it here too rather than relying solely on the UI never
  -- displaying it.
  if g.is_personal then
    raise exception 'Invalid invite code';
  end if;

  insert into group_members (group_id, user_id, active)
  values (g.id, uid, true)
  on conflict (group_id, user_id) do update set active = true
  returning id into participant_id;

  -- Safety net: if the group somehow has no admin (every real member left
  -- at some point), whoever joins next becomes admin rather than the group
  -- staying permanently unadministered.
  if g.admin_id is null then
    update groups set admin_id = participant_id where id = g.id;
    g.admin_id := participant_id;
  end if;

  return g;
end;
$$;

-- ============================================================================
-- get_claim_preview / claim_guest_profile: the "claim this guest profile"
-- flow — a guest's row already has everything a real member's row has
-- except a user_id (see the comment above group_members), so claiming is
-- just that row gaining one, not a migration of history from one identity
-- to another.
--
-- A claim link is generated per-guest, on request, from Group Settings
-- (see requestClaimLink() in members.js) — never shown to the whole group
-- the way the general invite link is, specifically so claiming someone
-- else's guest identity requires having been sent *that specific* link,
-- not just being in the group. get_claim_preview lets the claim page show
-- who/which group *before* signing in commits to anything, without needing
-- the caller to already be a member (the normal group_members SELECT
-- policy requires that, which is exactly why this needs to be its own
-- SECURITY DEFINER function rather than a plain client-side query).
-- claim_guest_profile clears the token the moment it's used, so a claim
-- link only ever works once.
-- ============================================================================
create function public.get_or_create_guest_claim_token(target_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  target_group_id uuid;
  target_user_id uuid;
  target_active boolean;
  existing_token uuid;
  new_token uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Check group membership before taking FOR UPDATE so a non-member cannot
  -- briefly lock a row in another group.
  select group_id into target_group_id
  from public.group_members
  where id = target_member_id;

  if target_group_id is null or not private.is_group_member(target_group_id) then
    raise exception 'Guest not found';
  end if;

  select user_id, active, claim_token
    into target_user_id, target_active, existing_token
  from public.group_members
  where id = target_member_id
  for update;

  if target_user_id is not null then
    raise exception 'Only guests can have claim links';
  end if;

  if not target_active then
    raise exception 'Restore this guest before creating a claim link';
  end if;

  if existing_token is not null then
    return existing_token;
  end if;

  new_token := gen_random_uuid();
  update public.group_members
  set claim_token = new_token
  where id = target_member_id;

  return new_token;
end;
$$;

revoke execute on function public.get_or_create_guest_claim_token(uuid) from public, anon;
grant execute on function public.get_or_create_guest_claim_token(uuid) to authenticated;

create function public.set_bill_payers(
  target_bill_id uuid,
  single_paid_by uuid default null,
  payers jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  target_group_id uuid;
  effective_payers jsonb := coalesce(payers, '[]'::jsonb);
  payer_count integer;
  invalid_member_count integer;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select group_id into target_group_id
  from public.bills
  where id = target_bill_id
  for update;

  if target_group_id is null or not private.is_group_member(target_group_id) then
    raise exception 'Bill not found';
  end if;

  if jsonb_typeof(effective_payers) <> 'array' then
    raise exception 'payers must be a JSON array';
  end if;

  payer_count := jsonb_array_length(effective_payers);

  if payer_count > 0 and single_paid_by is not null then
    raise exception 'Pass either single_paid_by or payers, not both';
  end if;

  if payer_count > 0 then
    if exists (
      select 1
      from jsonb_array_elements(effective_payers) as elem
      where jsonb_typeof(elem) <> 'object'
         or (elem->>'member_id') is null
         or (elem->>'amount') is null
    ) then
      raise exception 'Each payer must include member_id and amount';
    end if;

    -- Any member of this group (including departed members) may remain a payer
    -- so historical bills stay editable; the caller must still be active above.
    select count(*) into invalid_member_count
    from jsonb_array_elements(effective_payers) as elem
    where not exists (
      select 1 from public.group_members gm
      where gm.id = (elem->>'member_id')::uuid
        and gm.group_id = target_group_id
    );

    if invalid_member_count > 0 then
      raise exception 'Every payer must belong to this group';
    end if;

    delete from public.bill_payers where bill_id = target_bill_id;

    insert into public.bill_payers (bill_id, member_id, amount)
    select target_bill_id, (elem->>'member_id')::uuid, (elem->>'amount')::numeric(10,2)
    from jsonb_array_elements(effective_payers) as elem;

    update public.bills set paid_by = null where id = target_bill_id;
  else
    if single_paid_by is not null and not exists (
      select 1 from public.group_members gm
      where gm.id = single_paid_by
        and gm.group_id = target_group_id
    ) then
      raise exception 'Payer must belong to this group';
    end if;

    delete from public.bill_payers where bill_id = target_bill_id;
    update public.bills set paid_by = single_paid_by where id = target_bill_id;
  end if;
end;
$$;

revoke execute on function public.set_bill_payers(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_bill_payers(uuid, uuid, jsonb) to authenticated;

-- Puts one amount, shared by buyer_ids, in place of everything a bill lists.
-- All or nothing. With fewer than two items there's nothing to set aside:
-- somebody else may just have done it. Runs with the caller's own access.
create function public.set_items_aside(target_bill_id uuid, buyer_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  the_bill bills%rowtype;
  listed jsonb;
  amount numeric;
  amount_id uuid;
begin
  select * into the_bill from bills where id = target_bill_id for update;
  if not found then
    raise exception 'Bill not found';
  end if;
  if public.get_picking(target_bill_id)->>'phase' <> 'settled' then
    raise exception 'People are still picking their items on this bill';
  end if;

  -- ctid: a scan's items share one created_at, and this is how they're listed.
  select
    jsonb_agg(
      to_jsonb(i) - 'id' - 'bill_id' || jsonb_build_object('shares', (
        select coalesce(jsonb_agg(jsonb_build_object('member_id', s.member_id, 'shares', s.shares)), '[]'::jsonb)
        from item_shares s where s.item_id = i.id
      ))
      order by i.created_at, i.ctid
    ),
    sum(i.total_price)
  into listed, amount
  from items i
  where i.bill_id = target_bill_id;

  if listed is null or jsonb_array_length(listed) < 2 then
    return;
  end if;

  delete from items where bill_id = target_bill_id;
  insert into items (bill_id, name, unit_price, quantity, total_price, set_aside)
    values (target_bill_id, the_bill.title, amount, 1, amount, listed)
    returning id into amount_id;
  insert into item_shares (item_id, member_id, shares)
    select amount_id, gm.id, 1 from group_members gm
    where gm.group_id = the_bill.group_id and gm.id = any(buyer_ids);
end;
$$;

revoke execute on function public.set_items_aside(uuid, uuid[]) from public, anon;
grant execute on function public.set_items_aside(uuid, uuid[]) to authenticated;

-- The other way: the items an amount stands in for take its place again, with
-- their own people and categories. A category deleted meanwhile is left out.
-- Does nothing if the amount is gone or has none: somebody else brought them back.
create function public.bring_items_back(target_item_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  the_bill bills%rowtype;
  listed jsonb;
  entry jsonb;
  new_id uuid;
begin
  -- The bill first, like set_items_aside, so the two take turns.
  select b.* into the_bill from bills b
    where b.id = (select i.bill_id from items i where i.id = target_item_id)
    for update;
  select set_aside into listed from items where id = target_item_id;
  if coalesce(jsonb_array_length(listed), 0) = 0 then
    return;
  end if;

  delete from items where id = target_item_id;
  for entry in select value from jsonb_array_elements(listed) with ordinality order by ordinality loop
    insert into items (bill_id, name, unit_price, quantity, total_price, category_id, created_at, printed_name, name_suggested, set_aside)
      values (
        the_bill.id,
        entry->>'name',
        (entry->>'unit_price')::numeric,
        (entry->>'quantity')::numeric,
        (entry->>'total_price')::numeric,
        (select c.id from categories c where c.group_id = the_bill.group_id and c.id = (entry->>'category_id')::uuid),
        (entry->>'created_at')::timestamptz,
        entry->>'printed_name',
        coalesce((entry->>'name_suggested')::boolean, false),
        nullif(entry->'set_aside', 'null'::jsonb)
      )
      returning id into new_id;
    insert into item_shares (item_id, member_id, shares)
      select new_id, gm.id, (share->>'shares')::numeric
      from jsonb_array_elements(entry->'shares') share
      join group_members gm on gm.id = (share->>'member_id')::uuid and gm.group_id = the_bill.group_id;
  end loop;
end;
$$;

revoke execute on function public.bring_items_back(uuid) from public, anon;
grant execute on function public.bring_items_back(uuid) to authenticated;

-- ============================================================================
-- create_bill_draft & create_payment_draft: atomic, idempotent RPCs for
-- syncing offline-created drafts with client-generated UUIDs. Retrying after
-- a lost HTTP response returns { id, created: false } without duplicating rows.
-- ============================================================================
create function public.create_bill_draft(
  p_id uuid,
  p_group_id uuid,
  p_title text,
  p_note text default null,
  p_paid_by uuid default null,
  p_category_id uuid default null,
  p_created_at timestamptz default null,
  p_item_id uuid default null,
  p_amount numeric default null,
  p_buyer_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing_group_id uuid;
  trimmed_title text;
  rounded_amount numeric(10,2);
  effective_item_id uuid;
  clean_buyers uuid[];
  valid_buyer_count integer;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_id is null or p_group_id is null then
    raise exception 'Bill id and group id are required' using errcode = '22023';
  end if;

  if not private.is_group_member(p_group_id) then
    raise exception 'Not a member of this group' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));

  select group_id into existing_group_id
  from public.bills
  where id = p_id;

  if found then
    if existing_group_id <> p_group_id then
      raise exception 'Bill id conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('id', p_id, 'created', false);
  end if;

  trimmed_title := btrim(coalesce(p_title, ''));
  if char_length(trimmed_title) = 0 then
    raise exception 'Title is required' using errcode = '22023';
  end if;

  if p_amount is not null and (
    p_amount = 'NaN'::numeric
    or p_amount = 'Infinity'::numeric
    or p_amount = '-Infinity'::numeric
  ) then
    raise exception 'Invalid amount' using errcode = '22023';
  end if;

  if p_paid_by is not null and not exists (
    select 1
    from public.group_members gm
    where gm.id = p_paid_by
      and gm.group_id = p_group_id
  ) then
    raise exception 'Payer not found in group'
      using errcode = '23503', detail = 'member_missing';
  end if;

  if p_category_id is not null and not exists (
    select 1
    from public.categories c
    where c.id = p_category_id
      and c.group_id = p_group_id
  ) then
    raise exception 'Category not found in group'
      using errcode = '23503', detail = 'category_missing';
  end if;

  if p_amount is not null and p_buyer_ids is not null and cardinality(p_buyer_ids) > 0 then
    select array_agg(distinct b_id) into clean_buyers
    from unnest(p_buyer_ids) as b_id
    where b_id is not null;

    if clean_buyers is not null and cardinality(clean_buyers) > 0 then
      select count(*) into valid_buyer_count
      from public.group_members gm
      where gm.group_id = p_group_id
        and gm.id = any(clean_buyers);

      if valid_buyer_count <> cardinality(clean_buyers) then
        raise exception 'Buyer not found in group'
          using errcode = '23503', detail = 'member_missing';
      end if;
    end if;
  end if;

  insert into public.bills (
    id, group_id, title, note, paid_by, category_id, created_by, created_at
  )
  values (
    p_id,
    p_group_id,
    trimmed_title,
    nullif(btrim(coalesce(p_note, '')), ''),
    p_paid_by,
    p_category_id,
    uid,
    coalesce(p_created_at, now())
  );

  if p_amount is not null then
    rounded_amount := round(p_amount, 2);
    effective_item_id := coalesce(p_item_id, gen_random_uuid());

    if exists (select 1 from public.items where id = effective_item_id) then
      raise exception 'Item id conflict' using errcode = '23505';
    end if;

    insert into public.items (
      id, bill_id, name, unit_price, quantity, total_price, category_id
    )
    values (
      effective_item_id,
      p_id,
      trimmed_title,
      rounded_amount,
      1,
      rounded_amount,
      null
    );

    if clean_buyers is not null and cardinality(clean_buyers) > 0 then
      insert into public.item_shares (item_id, member_id, shares)
      select effective_item_id, member_id, 1
      from unnest(clean_buyers) as member_id;
    end if;
  end if;

  return jsonb_build_object('id', p_id, 'created', true);
end;
$$;

revoke execute on function public.create_bill_draft(uuid, uuid, text, text, uuid, uuid, timestamptz, uuid, numeric, uuid[]) from public, anon;
grant execute on function public.create_bill_draft(uuid, uuid, text, text, uuid, uuid, timestamptz, uuid, numeric, uuid[]) to authenticated;

create function public.create_payment_draft(
  p_id uuid,
  p_group_id uuid,
  p_from_member uuid,
  p_to_member uuid,
  p_amount numeric,
  p_created_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing_group_id uuid;
  rounded_amount numeric(10,2);
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_id is null or p_group_id is null then
    raise exception 'Payment id and group id are required' using errcode = '22023';
  end if;

  if not private.is_group_member(p_group_id) then
    raise exception 'Not a member of this group' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));

  select group_id into existing_group_id
  from public.payments
  where id = p_id;

  if found then
    if existing_group_id <> p_group_id then
      raise exception 'Payment id conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('id', p_id, 'created', false);
  end if;

  if p_from_member is null or p_to_member is null or p_from_member = p_to_member then
    raise exception 'Two distinct group members are required' using errcode = '22023';
  end if;

  if p_amount is null
    or p_amount = 'NaN'::numeric
    or p_amount = 'Infinity'::numeric
    or p_amount = '-Infinity'::numeric
  then
    raise exception 'Payment amount must be positive' using errcode = '22023';
  end if;

  rounded_amount := round(p_amount, 2);
  if rounded_amount <= 0 then
    raise exception 'Payment amount must be positive' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.group_members gm
    where gm.id = p_from_member and gm.group_id = p_group_id
  ) or not exists (
    select 1 from public.group_members gm
    where gm.id = p_to_member and gm.group_id = p_group_id
  ) then
    raise exception 'Member not found in group'
      using errcode = '23503', detail = 'member_missing';
  end if;

  insert into public.payments (
    id, group_id, from_member, to_member, amount, created_by, created_at
  )
  values (
    p_id,
    p_group_id,
    p_from_member,
    p_to_member,
    rounded_amount,
    uid,
    coalesce(p_created_at, now())
  );

  return jsonb_build_object('id', p_id, 'created', true);
end;
$$;

revoke execute on function public.create_payment_draft(uuid, uuid, uuid, uuid, numeric, timestamptz) from public, anon;
grant execute on function public.create_payment_draft(uuid, uuid, uuid, uuid, numeric, timestamptz) to authenticated;

create function public.delete_recurring_bill(
  target_template_id uuid,
  delete_generated_bills boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  target_group_id uuid;
  deleted_bills integer := 0;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select group_id into target_group_id
  from public.recurring_bills
  where id = target_template_id
  for update;

  if target_group_id is null or not private.is_group_member(target_group_id) then
    raise exception 'Subscription not found';
  end if;

  if coalesce(delete_generated_bills, false) then
    delete from public.bills
    where recurring_bill_id = target_template_id
      and group_id = target_group_id;
    get diagnostics deleted_bills = row_count;
  end if;

  delete from public.recurring_bills where id = target_template_id;
  return deleted_bills;
end;
$$;

revoke execute on function public.delete_recurring_bill(uuid, boolean) from public, anon;
grant execute on function public.delete_recurring_bill(uuid, boolean) to authenticated;

create function public.get_claim_preview(token uuid)
returns table(guest_name text, group_name text)
language sql
security definer
set search_path = public
stable
as $$
  select gm.display_name, g.name
  from group_members gm
  join groups g on g.id = gm.group_id
  where gm.claim_token = token and gm.user_id is null;
$$;

-- Who's in the group a claim link is for: a name and an avatar each, no ids,
-- for the claim page to show the guest's place among them before anything is
-- taken over. Holding the link is what lets somebody see it, as with
-- get_claim_preview. Leaves out the guest, and people who have left.
create function public.get_claim_people(token uuid)
returns table(name text, avatar_icon text)
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(p.display_name, gm.display_name),
         coalesce(gm.avatar_icon, p.default_avatar_icon)
  from group_members guest
  join group_members gm on gm.group_id = guest.group_id and gm.id <> guest.id and gm.active
  left join profiles p on p.id = gm.user_id
  where auth.uid() is not null
    and guest.claim_token = token
    and guest.user_id is null
  order by gm.joined_at, gm.id;
$$;

create function public.claim_guest_profile(token uuid)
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

-- ============================================================================
-- get_group_balances: each member's net balance for a group, computed
-- server-side — a straight SQL translation of computeBalances()/
-- creditPayers() in src/lib/settlement.js (see
-- supabase/migrations/20260923213308_group_balances_rpc.sql for how it was
-- verified). Security definer with one is_group_member() check up front
-- rather than per-row RLS, which made it ~30x slower — see
-- supabase/migrations/20260925011000_fast_group_balances.sql.
-- ============================================================================
create function public.get_group_balances(target_group_id uuid)
returns table(member_id uuid, balance numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not private.is_group_member(target_group_id) then
    return;
  end if;

  return query
  with bill_totals as (
    select b.id as bill_id, b.paid_by, coalesce(sum(i.total_price), 0) as total
    from bills b
    left join items i on i.bill_id = b.id
    where b.group_id = target_group_id
    group by b.id, b.paid_by
  ),
  payer_credits as (
    select bp.member_id, bp.amount as amount
    from bill_payers bp
    join bills b on b.id = bp.bill_id
    where b.group_id = target_group_id
  ),
  single_payer_credits as (
    select bt.paid_by as member_id, bt.total as amount
    from bill_totals bt
    where bt.paid_by is not null
      and not exists (select 1 from bill_payers bp where bp.bill_id = bt.bill_id)
  ),
  item_shares_totals as (
    select i.id as item_id, i.total_price, coalesce(sum(s.shares), 0) as total_shares
    from items i
    join bills b on b.id = i.bill_id
    left join item_shares s on s.item_id = i.id
    where b.group_id = target_group_id
    group by i.id, i.total_price
  ),
  debits as (
    select s.member_id, (ist.total_price * s.shares / ist.total_shares) as amount
    from item_shares s
    join item_shares_totals ist on ist.item_id = s.item_id
    where ist.total_shares > 0
  ),
  payment_credits as (
    select p.from_member as member_id, p.amount as amount from payments p where p.group_id = target_group_id
  ),
  payment_debits as (
    select p.to_member as member_id, -p.amount as amount from payments p where p.group_id = target_group_id
  ),
  all_movements as (
    select m.member_id, m.amount from payer_credits m
    union all
    select m.member_id, m.amount from single_payer_credits m
    union all
    select m.member_id, -m.amount from debits m
    union all
    select m.member_id, m.amount from payment_credits m
    union all
    select m.member_id, m.amount from payment_debits m
  )
  select am.member_id, round(sum(am.amount), 2)
  from all_movements am
  where am.member_id is not null
  group by am.member_id;
end;
$$;

-- ============================================================================
-- get_group_bills: the group page's bill list (bill rows with nested items/
-- item_shares and bill_payers, newest first) in one call. Security definer
-- with one is_group_member() check up front, same as get_group_balances —
-- see supabase/migrations/20260925020000_group_bills_rpc.sql. Optional
-- bill_ids refreshes just those bills (20260925030000_group_bills_by_id.sql).
-- ============================================================================
create function public.get_group_bills(
  target_group_id uuid,
  since timestamptz default null,
  bill_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not private.is_group_member(target_group_id) then
    return '[]'::jsonb;
  end if;

  return (
    with gb as (
      select b.* from bills b
      where b.group_id = target_group_id
        and (since is null or b.created_at >= since)
        and (bill_ids is null or b.id = any(bill_ids))
    ),
    shares as (
      select s.item_id,
             jsonb_agg(jsonb_build_object('member_id', s.member_id, 'shares', s.shares) order by s.member_id) as item_shares
      from item_shares s
      join items i on i.id = s.item_id
      join gb on gb.id = i.bill_id
      group by s.item_id
    ),
    bill_items as (
      select i.bill_id,
             jsonb_agg(jsonb_build_object(
               'id', i.id,
               'total_price', i.total_price,
               'category_id', i.category_id,
               'item_shares', coalesce(sh.item_shares, '[]'::jsonb)
             ) order by i.created_at, i.id) as items
      from items i
      join gb on gb.id = i.bill_id
      left join shares sh on sh.item_id = i.id
      group by i.bill_id
    ),
    payers as (
      select bp.bill_id,
             jsonb_agg(jsonb_build_object('member_id', bp.member_id, 'amount', bp.amount) order by bp.member_id) as bill_payers
      from bill_payers bp
      join gb on gb.id = bp.bill_id
      group by bp.bill_id
    ),
    -- Only the bills still being picked have this.
    pickings as (
      select p.bill_id, private.picking_summary(p.bill_id, (
        select gm.id from group_members gm where gm.group_id = target_group_id and gm.user_id = auth.uid()
      )) as picking
      from bill_pickings p
      join gb on gb.id = p.bill_id
      where p.settled_at is null
    )
    select coalesce(
      jsonb_agg(
        to_jsonb(gb) || jsonb_build_object(
          'items', coalesce(bi.items, '[]'::jsonb),
          'bill_payers', coalesce(p.bill_payers, '[]'::jsonb)
        ) || case when pk.picking->>'phase' <> 'settled' then jsonb_build_object('picking', pk.picking - 'live') else '{}'::jsonb end
        order by gb.created_at desc, gb.id desc
      ),
      '[]'::jsonb
    )
    from gb
    left join bill_items bi on bi.bill_id = gb.id
    left join payers p on p.bill_id = gb.id
    left join pickings pk on pk.bill_id = gb.id
  );
end;
$$;

-- ============================================================================
-- get_group_stats / get_account_stats: compact per-day aggregates for Group
-- Stats and Your Stats, computed here instead of on the phone (money as
-- integer cents, day = bill's created_at in the passed time zone). Security
-- definer with one gate up front, like get_group_balances. See
-- docs/brief/stats-rpcs.md and
-- supabase/migrations/20261219120000_stats_rpcs.sql.
-- ============================================================================
-- ----------------------------------------------------------------------------
-- get_group_stats
-- ----------------------------------------------------------------------------
create function public.get_group_stats(target_group_id uuid, time_zone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  group_currency text;
begin
  if not private.is_group_member(target_group_id) then
    return null;
  end if;

  if time_zone is null then
    raise exception 'time_zone is required' using errcode = '22023';
  end if;
  perform now() at time zone time_zone; -- unknown zone: raises 22023

  select coalesce(currency_code, 'EUR') into group_currency
  from groups where id = target_group_id;

  return (
    with gb as (
      select b.id, b.title, b.created_at, b.paid_by, b.category_id,
             (b.created_at at time zone time_zone)::date as day
      from bills b
      where b.group_id = target_group_id
    ),
    it as (
      select i.id as item_id, i.bill_id, gb.day, i.total_price,
             coalesce(coalesce(i.category_id, gb.category_id)::text, 'uncategorized') as cat_key
      from items i
      join gb on gb.id = i.bill_id
    ),
    tot_shares as (
      select s.item_id, sum(s.shares) as ts
      from item_shares s
      join it on it.item_id = s.item_id
      group by s.item_id
    ),
    bill_tot as (
      select gb.id as bill_id, gb.day, coalesce(sum(it.total_price), 0) as total
      from gb
      left join it on it.bill_id = gb.id
      group by gb.id, gb.day
    ),
    -- Who is credited as payer: bill_payers rows when any exist, else the
    -- bill total to paid_by, else nobody (same as creditPayers()).
    credits as (
      select gb.day, bp.member_id, bp.amount
      from bill_payers bp
      join gb on gb.id = bp.bill_id
      union all
      select bt.day, gb.paid_by, bt.total
      from gb
      join bill_tot bt on bt.bill_id = gb.id
      where gb.paid_by is not null
        and not exists (select 1 from bill_payers bp where bp.bill_id = gb.id)
    ),
    portions as (
      select it.day, s.member_id, it.total_price * s.shares / ts.ts as portion
      from item_shares s
      join it on it.item_id = s.item_id
      join tot_shares ts on ts.item_id = s.item_id
      where ts.ts > 0
    ),
    paid_m as (
      select day, member_id, sum(amount) as paid from credits group by day, member_id
    ),
    cons_m as (
      select day, member_id, sum(portion) as consumed from portions group by day, member_id
    ),
    members as (
      select day, member_id,
             coalesce(p.paid, 0) as paid,
             coalesce(c.consumed, 0) as consumed
      from paid_m p
      full join cons_m c using (day, member_id)
    ),
    day_members as (
      select m.day,
             jsonb_object_agg(m.member_id::text, jsonb_build_object(
               'paid', (round(m.paid, 2) * 100)::bigint,
               'consumed', (round(round(m.consumed, 9), 2) * 100)::bigint
             )) as members
      from members m
      group by m.day
    ),
    day_cats as (
      select c.day,
             jsonb_object_agg(c.cat_key, (round(c.amount, 2) * 100)::bigint) as categories
      from (
        select it.day, it.cat_key, sum(it.total_price) as amount
        from it
        group by it.day, it.cat_key
      ) c
      group by c.day
    ),
    day_totals as (
      select bt.day, count(*) as bill_count, sum(bt.total) as total
      from bill_tot bt
      group by bt.day
    ),
    ranked as (
      select gb.day, gb.id, gb.title, gb.created_at, gb.paid_by, bt.total,
             row_number() over (
               partition by gb.day order by bt.total desc, gb.created_at desc, gb.id desc
             ) as rn
      from gb
      join bill_tot bt on bt.bill_id = gb.id
    ),
    day_top as (
      select r.day,
             jsonb_agg(
               jsonb_build_object(
                 'id', r.id,
                 'title', r.title,
                 'created_at', case
                   when r.created_at = date_trunc('second', r.created_at)
                     then to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"')
                   else to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"')
                 end,
                 'total', (round(r.total, 2) * 100)::bigint,
                 'payer_ids', coalesce(
                   (select jsonb_agg(bp.member_id order by bp.member_id)
                    from bill_payers bp where bp.bill_id = r.id),
                   case when r.paid_by is not null then jsonb_build_array(r.paid_by) else '[]'::jsonb end
                 )
               )
               order by r.total desc, r.created_at desc, r.id desc
             ) as top_bills
      from ranked r
      where r.rn <= 5
      group by r.day
    )
    select jsonb_build_object(
      'version', 1,
      'time_zone', time_zone,
      'currency_code', coalesce(group_currency, 'EUR'),
      'days', coalesce(
        (select jsonb_agg(
           jsonb_build_object(
             'day', to_char(dt.day, 'YYYY-MM-DD'),
             'bill_count', dt.bill_count,
             'total', (round(dt.total, 2) * 100)::bigint,
             'categories', coalesce(dc.categories, '{}'::jsonb),
             'members', coalesce(dm.members, '{}'::jsonb),
             'top_bills', coalesce(tp.top_bills, '[]'::jsonb)
           )
           order by dt.day
         )
         from day_totals dt
         left join day_cats dc on dc.day = dt.day
         left join day_members dm on dm.day = dt.day
         left join day_top tp on tp.day = dt.day),
        '[]'::jsonb)
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- get_account_stats
-- ----------------------------------------------------------------------------
create function public.get_account_stats(time_zone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  if time_zone is null then
    raise exception 'time_zone is required' using errcode = '22023';
  end if;
  perform now() at time zone time_zone; -- unknown zone: raises 22023

  return (
    -- The caller's live groups (their member row is active).
    with mine as (
      select gm.group_id, gm.id as member_id, g.name, g.is_personal, coalesce(g.currency_code, 'EUR') as currency_code
      from group_members gm
      join groups g on g.id = gm.group_id
      where gm.user_id = me and gm.active
    ),
    gb as (
      select b.id, b.group_id, b.paid_by, b.category_id,
             (b.created_at at time zone time_zone)::date as day
      from bills b
      join mine on mine.group_id = b.group_id
    ),
    it as (
      select i.id as item_id, i.bill_id, gb.group_id, gb.day, i.total_price,
             coalesce(i.category_id, gb.category_id) as cat_id
      from items i
      join gb on gb.id = i.bill_id
    ),
    tot_shares as (
      select s.item_id, sum(s.shares) as ts
      from item_shares s
      join it on it.item_id = s.item_id
      group by s.item_id
    ),
    bill_tot as (
      select gb.id as bill_id, coalesce(sum(it.total_price), 0) as total
      from gb
      left join it on it.bill_id = gb.id
      group by gb.id
    ),
    my_credits as (
      select gb.day, gb.group_id, bp.amount
      from bill_payers bp
      join gb on gb.id = bp.bill_id
      join mine on mine.group_id = gb.group_id and mine.member_id = bp.member_id
      union all
      select gb.day, gb.group_id, bt.total
      from gb
      join bill_tot bt on bt.bill_id = gb.id
      join mine on mine.group_id = gb.group_id and mine.member_id = gb.paid_by
      where not exists (select 1 from bill_payers bp where bp.bill_id = gb.id)
    ),
    my_portions as (
      select it.day, it.group_id, it.cat_id, s.shares,
             it.total_price * s.shares / ts.ts as portion
      from item_shares s
      join it on it.item_id = s.item_id
      join tot_shares ts on ts.item_id = s.item_id
      join mine on mine.group_id = it.group_id and mine.member_id = s.member_id
      where ts.ts > 0
    ),
    paid_d as (
      select day, group_id, sum(amount) as paid from my_credits group by day, group_id
    ),
    cons_d as (
      select day, group_id, sum(portion) as consumed from my_portions group by day, group_id
    ),
    day_rows as (
      select day, group_id,
             coalesce(p.paid, 0) as paid,
             coalesce(c.consumed, 0) as consumed
      from paid_d p
      full join cons_d c using (day, group_id)
    ),
    -- caller's portion per (day, group, category key); key = lower(trim(name))
    cat_rows as (
      select mp.day, mp.group_id,
             coalesce(lower(regexp_replace(c.name, '^\s+|\s+$', '', 'g')), 'uncategorized') as cat_key,
             sum(mp.portion) as amount
      from my_portions mp
      left join categories c on c.id = mp.cat_id and c.group_id = mp.group_id
      where mp.shares > 0
      group by mp.day, mp.group_id,
               coalesce(lower(regexp_replace(c.name, '^\s+|\s+$', '', 'g')), 'uncategorized')
    ),
    day_cats as (
      select cr.day, cr.group_id,
             jsonb_object_agg(cr.cat_key, (round(round(cr.amount, 9), 2) * 100)::bigint) as categories
      from cat_rows cr
      group by cr.day, cr.group_id
    ),
    -- Departed groups: my snapshots for groups I'm no longer active in
    -- (a rejoined group is live again, so it drops out here).
    snaps as (
      select ds.id, ds.group_id, ds.group_name, coalesce(ds.currency_code, 'EUR') as currency_code,
             ds.left_at, ds.balance, ds.balance_settled, ds.daily_totals
      from departure_snapshots ds
      where ds.user_id = me
        and not exists (select 1 from mine where mine.group_id = ds.group_id)
    ),
    snap_days as (
      select s.id as snapshot_id, s.left_at, d.key as day, d.value as v
      from snaps s
      cross join lateral jsonb_each(
        case when jsonb_typeof(s.daily_totals) = 'object' then s.daily_totals else '{}'::jsonb end
      ) d
      where jsonb_typeof(d.value) = 'object'
    ),
    snap_cat_raw as (
      select sd.snapshot_id, sd.left_at, sd.day, c.key as raw_name,
             regexp_replace(c.key, '^\s+|\s+$', '', 'g') as trimmed,
             lower(regexp_replace(c.key, '^\s+|\s+$', '', 'g')) as cat_key,
             round(case when jsonb_typeof(c.value) = 'number' then (c.value #>> '{}')::numeric end * 100) as cents
      from snap_days sd
      cross join lateral jsonb_each(
        case when jsonb_typeof(sd.v -> 'categories') = 'object' then sd.v -> 'categories' else '{}'::jsonb end
      ) c
      where jsonb_typeof(c.value) = 'number'
    ),
    snap_cat_day as (
      select r.snapshot_id, r.day,
             jsonb_object_agg(r.cat_key, r.cents::bigint) as categories
      from (
        select snapshot_id, day, cat_key, sum(cents) as cents
        from snap_cat_raw
        group by snapshot_id, day, cat_key
      ) r
      group by r.snapshot_id, r.day
    ),
    snap_day_json as (
      select sd.snapshot_id,
             jsonb_agg(
               jsonb_build_object(
                 'day', sd.day,
                 'paid', round(case when jsonb_typeof(sd.v -> 'paid') = 'number' then (sd.v ->> 'paid')::numeric else 0 end * 100)::bigint,
                 'consumed', round(case when jsonb_typeof(sd.v -> 'consumed') = 'number' then (sd.v ->> 'consumed')::numeric else 0 end * 100)::bigint,
                 'categories', coalesce(scd.categories, '{}'::jsonb)
               )
               order by sd.day
             ) as days
      from snap_days sd
      left join snap_cat_day scd on scd.snapshot_id = sd.snapshot_id and scd.day = sd.day
      group by sd.snapshot_id
    ),
    -- Top-level category list: names/colours from my live groups' categories,
    -- oldest first, first per key wins; snapshot-only keys get the snapshot's
    -- trimmed name and no colour.
    live_cats as (
      select distinct on (k.cat_key collate "C") k.cat_key, k.trimmed, k.color
      from (
        select c.id, c.created_at, c.color,
               regexp_replace(c.name, '^\s+|\s+$', '', 'g') as trimmed,
               lower(regexp_replace(c.name, '^\s+|\s+$', '', 'g')) as cat_key
        from categories c
        join mine on mine.group_id = c.group_id
      ) k
      order by k.cat_key collate "C", k.created_at asc, k.id asc
    ),
    snap_cats as (
      select distinct on (r.cat_key collate "C") r.cat_key, r.trimmed
      from snap_cat_raw r
      order by r.cat_key collate "C", r.left_at asc, r.day asc, r.raw_name collate "C" asc
    ),
    all_keys as (
      select cat_key from live_cats
      union
      select cat_key from cat_rows
      union
      select cat_key from snap_cat_raw
    ),
    cat_json as (
      select jsonb_agg(
               jsonb_build_object(
                 'key', ak.cat_key,
                 'name', case when ak.cat_key = 'uncategorized' then 'Uncategorized'
                              else coalesce(lc.trimmed, sc.trimmed, ak.cat_key) end,
                 'color', case when ak.cat_key = 'uncategorized' then null else lc.color end
               )
               order by ak.cat_key collate "C"
             ) as categories
      from all_keys ak
      left join live_cats lc on lc.cat_key = ak.cat_key
      left join snap_cats sc on sc.cat_key = ak.cat_key
    )
    select jsonb_build_object(
      'version', 1,
      'time_zone', time_zone,
      'groups', coalesce(
        (select jsonb_agg(
           jsonb_build_object(
             'id', m.group_id,
             'name', m.name,
             'is_personal', m.is_personal,
             'currency_code', m.currency_code,
             'member_id', m.member_id,
             -- the caller's row of get_group_balances(group), in cents
             'balance', coalesce(
               (select round(gbal.balance * 100)::bigint
                from public.get_group_balances(m.group_id) gbal
                where gbal.member_id = m.member_id),
               0)
           )
           order by lower(m.name) collate "C", m.group_id
         )
         from mine m),
        '[]'::jsonb),
      'categories', coalesce((select categories from cat_json), '[]'::jsonb),
      'days', coalesce(
        (select jsonb_agg(
           jsonb_build_object(
             'day', to_char(dr.day, 'YYYY-MM-DD'),
             'group_id', dr.group_id,
             'paid', (round(dr.paid, 2) * 100)::bigint,
             'consumed', (round(round(dr.consumed, 9), 2) * 100)::bigint,
             'categories', coalesce(dc.categories, '{}'::jsonb)
           )
           order by dr.day, dr.group_id
         )
         from day_rows dr
         left join day_cats dc on dc.day = dr.day and dc.group_id = dr.group_id),
        '[]'::jsonb),
      'departed', coalesce(
        (select jsonb_agg(
           jsonb_build_object(
             'snapshot_id', sn.id,
             'group_id', sn.group_id,
             'group_name', sn.group_name,
             'currency_code', sn.currency_code,
             'left_at', to_char(sn.left_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
             'balance', round(sn.balance * 100)::bigint,
             'balance_settled', sn.balance_settled,
             'days', coalesce(sdj.days, '[]'::jsonb)
           )
           order by sn.left_at, sn.id
         )
         from snaps sn
         left join snap_day_json sdj on sdj.snapshot_id = sn.id),
        '[]'::jsonb)
    )
  );
end;
$$;

-- Signed-in users only; nothing is callable signed out.
revoke execute on function public.get_group_stats(uuid, text) from public, anon;
grant execute on function public.get_group_stats(uuid, text) to authenticated;
revoke execute on function public.get_account_stats(text) from public, anon;
grant execute on function public.get_account_stats(text) to authenticated;

-- ============================================================================
-- Subscriptions (recurring_bills) generate their bills here, in the
-- database: every hour on their own (pg_cron, scheduled at the end of this
-- file) and for one group whenever it's opened. One transaction per run,
-- each subscription locked while it's processed, so no occurrence is ever
-- created twice; "today" is the date in Europe/Rome. See
-- supabase/migrations/20261018085513_scheduled_subscriptions.sql.
-- ============================================================================
create extension if not exists pg_cron with schema pg_catalog;

create function private.recurring_next_due(d date, frequency text, target_day integer)
returns date
language sql
immutable
set search_path = public
as $$
  select case frequency
    when 'weekly' then d + 7
    when 'monthly' then (
      select m + (least(coalesce(target_day, extract(day from d)::int),
                        extract(day from (m + interval '1 month' - interval '1 day'))::int) - 1)
      from (select (date_trunc('month', d) + interval '1 month')::date as m) s
    )
    when 'yearly' then (
      select m + (least(coalesce(target_day, extract(day from d)::int),
                        extract(day from (m + interval '1 month' - interval '1 day'))::int) - 1)
      from (select (date_trunc('month', d) + interval '1 year')::date as m) s
    )
  end
$$;

revoke execute on function private.recurring_next_due(date, text, integer) from public, anon, authenticated;

-- All groups when target_group_id is null (the hourly job), else just that
-- one. Returns how many bills it created. Each occurrence is split between
-- the template's members who are still active; with none left, no bill is
-- made (the due date still moves on), and a subscription whose payer has
-- left the group is paused instead of generated — see
-- 20261218170500_audit_bugfixes_and_indexes.sql.
create function private.generate_due_recurring_bills(target_group_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
  today_in_tz date;
  due date;
  new_bill_id uuid;
  new_item_id uuid;
  occurrences integer;
  split_ids uuid[];
  created integer := 0;
begin
  -- Outer pre-filter uses UTC date + 1 day (covers UTC+14, the easternmost
  -- IANA zone on Earth) so the partial index on next_due_date is used while
  -- each row's exact "today" is evaluated in its creator's stored time zone.
  for t in
    select rb.*,
           case
             when p.time_zone is not null and exists (
               select 1 from pg_timezone_names tz where tz.name = p.time_zone
             ) then p.time_zone
             else 'Europe/Rome'
           end as effective_tz
    from recurring_bills rb
    left join profiles p on p.id = rb.created_by
    where rb.active
      and rb.next_due_date <= ((now() at time zone 'UTC')::date + 1)
      and (target_group_id is null or rb.group_id = target_group_id)
    order by rb.id
    for update of rb skip locked
  loop
    today_in_tz := (now() at time zone t.effective_tz)::date;
    if t.next_due_date > today_in_tz then
      continue;
    end if;

    -- A payer who has left the group would keep being credited for bills
    -- after their balance was frozen on leaving, so the subscription is
    -- paused instead (the same switch as Group Settings' Pause). Resuming
    -- it without choosing a new payer just pauses it again here.
    if t.paid_by is not null and not exists (
      select 1 from group_members gm
      where gm.id = t.paid_by and gm.group_id = t.group_id and gm.active
    ) then
      update recurring_bills set active = false where id = t.id;
      continue;
    end if;

    select coalesce(array_agg(distinct gm.id), '{}'::uuid[]) into split_ids
      from group_members gm
      where gm.group_id = t.group_id
        and gm.active
        and gm.id = any(coalesce(t.split_member_ids, '{}'::uuid[]));

    due := t.next_due_date;
    occurrences := 0;
    -- The cap only guards against corrupted data looping forever.
    while due is not null and due <= today_in_tz and occurrences < 1000 loop
      if cardinality(split_ids) > 0 then
        insert into bills (group_id, title, note, paid_by, category_id, default_buyer_ids,
                           recurring_bill_id, created_by, created_at)
        values (t.group_id, t.title, t.note, t.paid_by, t.category_id, split_ids,
                t.id, t.created_by, due::timestamp at time zone t.effective_tz)
        returning id into new_bill_id;

        insert into items (bill_id, name, unit_price, quantity, total_price, category_id)
        values (new_bill_id, t.title, t.amount, 1, t.amount, t.category_id)
        returning id into new_item_id;

        insert into item_shares (item_id, member_id, shares)
        select new_item_id, member_id, 1
        from unnest(split_ids) as member_id;

        created := created + 1;
      end if;

      due := private.recurring_next_due(due, t.frequency, t.day_of_month);
      occurrences := occurrences + 1;
    end loop;

    update recurring_bills set next_due_date = due where id = t.id;
  end loop;

  return created;
end;
$$;

revoke execute on function private.generate_due_recurring_bills(uuid) from public, anon, authenticated;

-- What the app calls when someone opens a group: that group's due bills,
-- for its members only.
create function public.process_due_recurring_bills(target_group_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if target_group_id is null or not private.is_group_member(target_group_id) then
    return 0;
  end if;
  return private.generate_due_recurring_bills(target_group_id);
end;
$$;

-- ============================================================================
-- Push notifications: user RPCs, service-role worker RPCs, outbox triggers,
-- and pg_cron dispatcher (see 20261221020000_push_notifications.sql).
-- ============================================================================
create function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_device_label text default 'Browser'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  clean_endpoint text := btrim(coalesce(p_endpoint, ''));
  clean_p256dh text := btrim(coalesce(p_p256dh, ''));
  clean_auth text := btrim(coalesce(p_auth, ''));
  clean_label text := coalesce(nullif(btrim(coalesce(p_device_label, '')), ''), 'Browser');
  sub_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;
  if clean_endpoint !~ '^https://.+' then
    raise exception 'Push endpoint must be a valid https URL' using errcode = '22023';
  end if;
  if char_length(clean_p256dh) = 0 or char_length(clean_auth) = 0 then
    raise exception 'Push encryption keys are required' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label, last_error_at)
  values (caller_id, clean_endpoint, clean_p256dh, clean_auth, left(clean_label, 120), null)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        last_error_at = null
  returning id into sub_id;

  insert into public.notification_preferences (user_id)
  values (caller_id)
  on conflict (user_id) do nothing;

  return sub_id;
end;
$$;

create function public.enqueue_test_push()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  outbox_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (select 1 from public.push_subscriptions where user_id = caller_id) then
    raise exception 'Enable notifications on this device before sending a test';
  end if;

  if exists (
    select 1 from public.push_outbox
    where event_type = 'test_push'
      and target_user_id = caller_id
      and created_at > now() - interval '30 seconds'
  ) then
    raise exception 'Please wait 30 seconds before sending another test notification';
  end if;

  insert into public.push_outbox (event_type, actor_user_id, target_user_id, entity_id, deliver_after)
  values ('test_push', caller_id, caller_id, gen_random_uuid(), now())
  returning id into outbox_id;

  return outbox_id;
end;
$$;

-- Service-role worker RPCs: live in `public` rather than `private` solely
-- because PostgREST only exposes RPCs in `public` (invoked by `send-push`
-- using the service-role key). Access is restricted by REVOKE ALL FROM PUBLIC,
-- anon, authenticated plus GRANT EXECUTE TO service_role.
create function public.claim_push_outbox(
  p_limit integer default 50,
  p_only_id uuid default null,
  p_only_user_id uuid default null
)
returns setof public.push_outbox
language plpgsql
security definer
set search_path = public
as $$
declare
  capped_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;

  return query
  with due as (
    select po.id
    from public.push_outbox po
    where po.processed_at is null
      and po.deliver_after <= now()
      and (po.locked_at is null or po.locked_at < now() - interval '5 minutes')
      and (p_only_id is null or po.id = p_only_id)
      and (p_only_user_id is null or (po.event_type = 'test_push' and po.target_user_id = p_only_user_id))
    order by po.deliver_after asc, po.created_at asc
    limit capped_limit
    for update skip locked
  )
  update public.push_outbox po
  set locked_at = now()
  from due
  where po.id = due.id
  returning po.*;
end;
$$;

create function public.evaluate_group_budget_alerts(p_group_id uuid)
returns table (
  scope text,
  group_id uuid,
  group_name text,
  currency_code text,
  target_user_id uuid,
  category_key text,
  category_name text,
  spent_amount numeric,
  limit_amount numeric,
  threshold_pct integer,
  actual_pct integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  group_tz text := 'Europe/Rome';
  group_month text;
  gb_row record;
  m_row record;
  st_row record;
  member_tz text;
  member_month text;
  actual integer;
  trigger_pct integer;
  inserted_id uuid;
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;

  if p_group_id is null then
    return;
  end if;

  select grp.id, grp.name, grp.is_personal, grp.group_budgets_enabled,
         coalesce(grp.currency_code, 'EUR') as currency_code,
         grp.admin_id
    into g
  from public.groups grp
  where grp.id = p_group_id;

  if not found then
    return;
  end if;

  if g.group_budgets_enabled and not g.is_personal then
    select case
      when p.time_zone is not null and exists (select 1 from pg_timezone_names tz where tz.name = p.time_zone)
        then p.time_zone
      else 'Europe/Rome'
    end into group_tz
    from public.group_members gm
    join public.profiles p on p.id = gm.user_id
    where gm.id = g.admin_id;

    group_tz := coalesce(group_tz, 'Europe/Rome');
    group_month := to_char((now() at time zone group_tz)::date, 'YYYY-MM');

    for gb_row in
      select
        gb.category_id,
        c.name as cat_name,
        gb.amount as cap_amount,
        coalesce((
          select round(sum(i.total_price)::numeric, 2)
          from public.bills b
          join public.items i on i.bill_id = b.id
          where b.group_id = g.id
            and to_char((b.created_at at time zone group_tz)::date, 'YYYY-MM') = group_month
            and coalesce(i.category_id, b.category_id) = gb.category_id
        ), 0) as spent
      from public.group_budgets gb
      join public.categories c on c.id = gb.category_id
      where gb.group_id = g.id
    loop
      if gb_row.cap_amount <= 0 or gb_row.spent <= 0 then
        continue;
      end if;
      actual := floor((gb_row.spent * 100.0) / gb_row.cap_amount)::integer;
      if actual < 80 then
        continue;
      end if;
      trigger_pct := case when actual >= 100 then 100 else 80 end;

      for m_row in
        select distinct gm.user_id
        from public.group_members gm
        where gm.group_id = g.id and gm.active and gm.user_id is not null
      loop
        if trigger_pct = 100 then
          insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
          values (m_row.user_id, 'group', g.id, gb_row.category_id::text, group_month, 80)
          on conflict do nothing;
        end if;

        inserted_id := null;
        insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
        values (m_row.user_id, 'group', g.id, gb_row.category_id::text, group_month, trigger_pct)
        on conflict do nothing
        returning id into inserted_id;

        if inserted_id is not null then
          scope := 'group';
          group_id := g.id;
          group_name := g.name;
          currency_code := g.currency_code;
          target_user_id := m_row.user_id;
          category_key := gb_row.category_id::text;
          category_name := gb_row.cat_name;
          spent_amount := gb_row.spent;
          limit_amount := gb_row.cap_amount;
          threshold_pct := trigger_pct;
          actual_pct := actual;
          return next;
        end if;
      end loop;
    end loop;
  end if;

  for m_row in
    select distinct gm.user_id, p.time_zone
    from public.group_members gm
    left join public.profiles p on p.id = gm.user_id
    where gm.group_id = g.id
      and gm.active
      and gm.user_id is not null
      and exists (select 1 from public.spending_thresholds st where st.user_id = gm.user_id)
  loop
    member_tz := case
      when m_row.time_zone is not null and exists (select 1 from pg_timezone_names tz where tz.name = m_row.time_zone)
        then m_row.time_zone
      else 'Europe/Rome'
    end;
    member_month := to_char((now() at time zone member_tz)::date, 'YYYY-MM');

    for st_row in
      select
        st.category_name as cat_name,
        lower(btrim(st.category_name)) as cat_key,
        st.amount as cap_amount,
        coalesce((
          with my_memberships as (
            select gm2.id as member_id, gm2.group_id
            from public.group_members gm2
            join public.groups g2 on g2.id = gm2.group_id
            where gm2.user_id = m_row.user_id
              and gm2.active
              and coalesce(g2.currency_code, 'EUR') = g.currency_code
          ),
          item_totals as (
            select
              i.id as item_id,
              i.total_price,
              coalesce(ic.name, bc.name) as eff_cat_name,
              (select sum(s2.shares) from public.item_shares s2 where s2.item_id = i.id) as total_shares,
              s.shares as my_shares
            from my_memberships mm
            join public.bills b on b.group_id = mm.group_id
            join public.items i on i.bill_id = b.id
            join public.item_shares s on s.item_id = i.id and s.member_id = mm.member_id
            left join public.categories ic on ic.id = i.category_id
            left join public.categories bc on bc.id = b.category_id
            where to_char((b.created_at at time zone member_tz)::date, 'YYYY-MM') = member_month
          )
          select round(sum(
            case when total_shares > 0 then (total_price * my_shares) / total_shares else 0 end
          )::numeric, 2)
          from item_totals
          where eff_cat_name is not null
            and lower(btrim(eff_cat_name)) = lower(btrim(st.category_name))
        ), 0) as spent
      from public.spending_thresholds st
      where st.user_id = m_row.user_id
    loop
      if st_row.cap_amount <= 0 or st_row.spent <= 0 then
        continue;
      end if;
      actual := floor((st_row.spent * 100.0) / st_row.cap_amount)::integer;
      if actual < 80 then
        continue;
      end if;
      trigger_pct := case when actual >= 100 then 100 else 80 end;

      if trigger_pct = 100 then
        insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
        values (m_row.user_id, 'personal', null, st_row.cat_key, member_month, 80)
        on conflict do nothing;
      end if;

      inserted_id := null;
      insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
      values (m_row.user_id, 'personal', null, st_row.cat_key, member_month, trigger_pct)
      on conflict do nothing
      returning id into inserted_id;

      if inserted_id is not null then
        scope := 'personal';
        group_id := g.id;
        group_name := g.name;
        currency_code := g.currency_code;
        target_user_id := m_row.user_id;
        category_key := st_row.cat_key;
        category_name := st_row.cat_name;
        spent_amount := st_row.spent;
        limit_amount := st_row.cap_amount;
        threshold_pct := trigger_pct;
        actual_pct := actual;
        return next;
      end if;
    end loop;
  end loop;
end;
$$;

create function private.enqueue_budget_check_for_group(
  p_group_id uuid,
  p_actor_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  has_budgets boolean;
begin
  if p_group_id is null then
    return;
  end if;

  select (
    exists (
      select 1 from public.groups g
      join public.group_budgets gb on gb.group_id = g.id
      where g.id = p_group_id and g.group_budgets_enabled and not g.is_personal
    )
    or exists (
      select 1 from public.group_members gm
      join public.spending_thresholds st on st.user_id = gm.user_id
      where gm.group_id = p_group_id and gm.active and gm.user_id is not null
    )
  ) into has_budgets;

  if not has_budgets then
    return;
  end if;

  insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
  values ('budget_alert', p_group_id, p_actor_user_id, p_group_id, now() + interval '2 minutes')
  on conflict (event_type, entity_id, coalesce(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid))
    where processed_at is null
  do update set
    actor_user_id = coalesce(excluded.actor_user_id, public.push_outbox.actor_user_id),
    deliver_after = least(
      public.push_outbox.created_at + interval '10 minutes',
      now() + interval '2 minutes'
    );
end;
$$;

revoke execute on function private.enqueue_budget_check_for_group(uuid, uuid) from public, anon, authenticated;

create function private.enqueue_bill_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g_is_personal boolean;
  actor_id uuid;
begin
  select is_personal into g_is_personal from public.groups where id = new.group_id;
  if not found then
    return new;
  end if;

  if new.recurring_bill_id is not null then
    insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
    values ('recurring_bill_created', new.group_id, new.created_by, new.id, now())
    on conflict do nothing;

    perform private.enqueue_budget_check_for_group(new.group_id, null);
    return new;
  end if;

  if new.created_at < now() - interval '24 hours' then
    return new;
  end if;

  actor_id := coalesce(auth.uid(), new.created_by);

  if not g_is_personal then
    insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
    values ('bill_created', new.group_id, actor_id, new.id, now() + interval '2 minutes')
    on conflict do nothing;
  end if;

  perform private.enqueue_budget_check_for_group(new.group_id, actor_id);
  return new;
end;
$$;

revoke execute on function private.enqueue_bill_push() from public, anon, authenticated;

create function private.bump_bill_push_debounce()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_bill_id uuid := coalesce(new.bill_id, old.bill_id);
  b_group_id uuid;
  b_created_at timestamptz;
  b_created_by uuid;
  b_recurring_bill_id uuid;
  actor_id uuid;
begin
  if target_bill_id is null then
    return coalesce(new, old);
  end if;

  update public.push_outbox
  set deliver_after = least(created_at + interval '10 minutes', now() + interval '2 minutes')
  where event_type = 'bill_created'
    and entity_id = target_bill_id
    and target_user_id is null
    and processed_at is null
    and created_at > now() - interval '10 minutes';

  select group_id, created_at, created_by, recurring_bill_id
    into b_group_id, b_created_at, b_created_by, b_recurring_bill_id
  from public.bills where id = target_bill_id;

  if found and b_created_at >= now() - interval '24 hours' then
    actor_id := coalesce(auth.uid(), case when b_recurring_bill_id is null then b_created_by else null end);
    perform private.enqueue_budget_check_for_group(b_group_id, actor_id);
  end if;

  return coalesce(new, old);
end;
$$;

revoke execute on function private.bump_bill_push_debounce() from public, anon, authenticated;

create function private.enqueue_payment_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g_is_personal boolean;
begin
  select is_personal into g_is_personal from public.groups where id = new.group_id;
  if not found or g_is_personal then
    return new;
  end if;

  if new.created_at < now() - interval '24 hours' then
    return new;
  end if;

  insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
  values ('payment_recorded', new.group_id, new.created_by, new.id, now() + interval '15 seconds')
  on conflict do nothing;

  return new;
end;
$$;

revoke execute on function private.enqueue_payment_push() from public, anon, authenticated;

create trigger trg_enqueue_bill_push
  after insert on public.bills
  for each row execute function private.enqueue_bill_push();

create trigger trg_bump_bill_push_debounce
  after insert or update or delete on public.items
  for each row execute function private.bump_bill_push_debounce();

create trigger trg_enqueue_payment_push
  after insert on public.payments
  for each row execute function private.enqueue_payment_push();

create function private.dispatch_push_outbox()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  base_url text;
  worker_secret text;
begin
  delete from public.push_outbox
  where processed_at is not null
    and processed_at < now() - interval '7 days';

  if not exists (
    select 1 from public.push_outbox
    where processed_at is null
      and deliver_after <= now()
      and (locked_at is null or locked_at < now() - interval '5 minutes')
  ) then
    return false;
  end if;

  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    return false;
  end if;

  if to_regclass('vault.decrypted_secrets') is null then
    return false;
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into base_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into worker_secret using 'push_worker_secret';

  if base_url is null or btrim(base_url) = '' or worker_secret is null or btrim(worker_secret) = '' then
    return false;
  end if;

  execute
    'select net.http_post(url := $1, headers := $2, body := $3)'
  using
    rtrim(btrim(base_url), '/') || '/functions/v1/send-push',
    jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-worker-secret', btrim(worker_secret)
    ),
    jsonb_build_object('trigger', 'pg_cron');

  return true;
end;
$$;

revoke execute on function private.dispatch_push_outbox() from public, anon, authenticated;

-- ============================================================================
-- Everybody picks their own items (docs/brief/pick-your-own-items.md). First
-- what the functions below share, then the group's own, then the ones that
-- work with only the link. Every change locks the bill, so two phones after
-- the same item take turns, and leaves item_shares complete: what nobody
-- picked is shared by everyone in it until somebody says otherwise.
-- ============================================================================

-- Picked piece by piece: "×6", but not 0.75 kg, nor 500 g.
create function private.is_counted(quantity numeric)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(quantity between 2 and 999 and quantity = trunc(quantity), false);
$$;

-- How many pieces of each open item are still nobody's. An item that isn't
-- counted is one piece.
create function private.picking_left(target_bill_id uuid)
returns table(item_id uuid, units_left integer)
language sql
stable
security definer
set search_path = public
as $$
  select p.item_id,
         case
           when private.is_counted(i.quantity) then greatest(i.quantity::integer - coalesce(sum(k.units), 0)::integer, 0)
           when count(k.member_id) = 0 then 1
           else 0
         end
  from picked_items p
  join items i on i.id = p.item_id
  left join item_picks k on k.item_id = p.item_id
  where p.bill_id = target_bill_id and p.state = 'open'
  group by p.item_id, i.quantity;
$$;

-- Where a bill's picking is: { phase, live, people, done, waiting, left, me }.
-- 'picking' while somebody is waited for, 'checking' while something is left
-- that nobody picked, otherwise 'settled'. Somebody who left the group isn't
-- waited for.
create function private.picking_summary(target_bill_id uuid, my_member_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'phase', case
      when p.settled_at is not null or (l.lines = 0 and (not x.live or w.waiting = 0)) then 'settled'
      when x.live and w.waiting > 0 then 'picking'
      else 'checking'
    end,
    'live', x.live,
    'people', w.people,
    'done', w.done,
    'waiting', w.waiting,
    'left', l.lines,
    'me', (
      select case
        when k.done_at is not null then 'done'
        when exists (
          select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
          where pi.bill_id = target_bill_id and ip.member_id = k.member_id
        ) then 'some'
        else 'none'
      end
      from bill_pickers k where k.bill_id = target_bill_id and k.member_id = my_member_id
    )
  )
  from bill_pickings p
  cross join lateral (
    select p.closed_at is null and p.settled_at is null and now() < p.expires_at as live
  ) x
  cross join lateral (
    select count(*) as people,
           count(*) filter (where k.done_at is not null) as done,
           count(*) filter (where k.done_at is null and gm.active) as waiting
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = p.bill_id
  ) w
  cross join lateral (
    select count(*) as lines from private.picking_left(p.bill_id) where units_left > 0
  ) l
  where p.bill_id = target_bill_id;
$$;

-- Whether a phone with only the link can choose this person: not done, and
-- nobody is picking as them yet. What a member tapped for a guest doesn't
-- count, nor what was picked by an earlier link. Somebody with an account may
-- have tapped it themselves.
create function private.can_claim_picker(k bill_pickers)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select k.done_at is null and gm.active and (
    (k.link_key is null and (gm.user_id is null or k.unsigned))
    or not exists (
      select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
      where pi.bill_id = k.bill_id and ip.member_id = k.member_id
    )
  )
  from group_members gm where gm.id = k.member_id;
$$;

-- The picking as the pages show it. Everything in here is also shown to
-- whoever has the link, signed in or not: nothing about the group, its
-- other bills or anybody's account beyond having one.
create function private.picking_state(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'phase', s.summary->>'phase',
    'live', (s.summary->>'live')::boolean,
    'bill', jsonb_build_object(
      'title', b.title,
      'currency', coalesce(g.currency_code, 'EUR'),
      'total', (select coalesce(sum(i.total_price), 0) from items i where i.bill_id = b.id),
      'payers', (
        select coalesce(jsonb_agg(jsonb_build_object('id', gm.id, 'name', coalesce(pr.display_name, gm.display_name, 'Someone')) order by gm.joined_at, gm.id), '[]'::jsonb)
        from group_members gm
        left join profiles pr on pr.id = gm.user_id
        where case
          when exists (select 1 from bill_payers bp where bp.bill_id = b.id)
            then exists (select 1 from bill_payers bp where bp.bill_id = b.id and bp.member_id = gm.id and bp.amount <> 0)
          else gm.id = b.paid_by
        end
        and gm.group_id = b.group_id
      )
    ),
    'people', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', gm.id,
        'name', coalesce(pr.display_name, gm.display_name, 'Someone'),
        'avatar', coalesce(gm.avatar_icon, pr.default_avatar_icon),
        'account', gm.user_id is not null,
        'active', gm.active,
        'status', case when k.done_at is not null then 'done' when k.started_at is not null then 'picking' else 'none' end,
        'unsigned', k.unsigned,
        'free', private.can_claim_picker(k)
      ) order by gm.joined_at, gm.id), '[]'::jsonb)
      from bill_pickers k
      join group_members gm on gm.id = k.member_id
      left join profiles pr on pr.id = gm.user_id
      where k.bill_id = b.id
    ),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id,
        'name', i.name,
        'price', i.total_price,
        'quantity', i.quantity,
        'state', pi.state,
        'picks', (select coalesce(jsonb_object_agg(ip.member_id, ip.units), '{}'::jsonb) from item_picks ip where ip.item_id = i.id),
        'shares', case when pi.state = 'decided' then
          (select coalesce(jsonb_object_agg(sh.member_id, sh.shares), '{}'::jsonb) from item_shares sh where sh.item_id = i.id)
          else '{}'::jsonb end
      ) order by i.created_at, i.ctid), '[]'::jsonb)
      from picked_items pi
      join items i on i.id = pi.item_id
      where pi.bill_id = b.id
    )
  )
  from bills b
  join groups g on g.id = b.group_id
  cross join lateral (select private.picking_summary(b.id) as summary) s
  where b.id = target_bill_id and s.summary is not null;
$$;

-- Writes what was picked of an item into item_shares. With n people, somebody
-- who has k pieces of an item of which l are left gets k * n + l shares: their
-- own pieces, and a part of the rest like everyone else. Only what's
-- different is written, so nobody's page reloads for nothing.
create function private.spread_item(target_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid;
  the_state text;
  counted boolean;
  people integer;
  taken integer;
  rest integer := 0;
begin
  select p.bill_id, p.state, private.is_counted(i.quantity), (select coalesce(sum(k.units), 0) from item_picks k where k.item_id = i.id)
    into the_bill_id, the_state, counted, taken
    from picked_items p join items i on i.id = p.item_id
    where p.item_id = target_item_id;
  if not found or the_state = 'decided' then
    return;
  end if;
  select count(*) into people from bill_pickers where bill_id = the_bill_id;
  if the_state = 'open' and counted then
    select l.units_left into rest from private.picking_left(the_bill_id) l where l.item_id = target_item_id;
  end if;

  with wanted as (
    select k.member_id, case
      when the_state = 'everyone' or taken = 0 then 1
      when not counted then (ip.units is not null)::integer
      when rest = 0 then coalesce(ip.units, 0)
      else coalesce(ip.units, 0) * people + rest
    end as shares
    from bill_pickers k
    left join item_picks ip on ip.item_id = target_item_id and ip.member_id = k.member_id
    where k.bill_id = the_bill_id
  ),
  gone as (
    delete from item_shares s
      where s.item_id = target_item_id
        and not exists (select 1 from wanted w where w.member_id = s.member_id and w.shares > 0)
  )
  insert into item_shares (item_id, member_id, shares)
    select target_item_id, w.member_id, w.shares from wanted w where w.shares > 0
    on conflict (item_id, member_id) do update set shares = excluded.shares
      where item_shares.shares <> excluded.shares;
end;
$$;

-- After any change: settled for good once nothing is left to do, and when the
-- last one is done (`actor`), a notification for everybody else, once. One
-- that hasn't gone out yet when somebody goes on picking is taken back.
create function private.picking_changed(target_bill_id uuid, actor uuid default auth.uid())
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  now_at jsonb;
  p bill_pickings%rowtype;
begin
  -- Its items go with a bill that's deleted, or a whole group.
  if not exists (select 1 from bills where id = target_bill_id) then
    return;
  end if;
  select * into p from bill_pickings where bill_id = target_bill_id for no key update;
  if not found then
    return;
  end if;
  -- Only now: whoever had it until here may have changed the last thing.
  now_at := private.picking_summary(target_bill_id);
  if now_at->>'phase' = 'picking' then
    delete from push_outbox where event_type = 'everybody_picked' and entity_id = target_bill_id
      and target_user_id is null and processed_at is null and locked_at is null;
    if found then
      p.told_at := null;
    end if;
  elsif p.settled_at is null and p.told_at is null and (now_at->>'live')::boolean then
    insert into push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
      values ('everybody_picked', p.group_id, actor, target_bill_id, now() + interval '15 seconds')
      on conflict do nothing;
    p.told_at := now();
  end if;
  update bill_pickings set
    changed_at = clock_timestamp(),
    told_at = p.told_at,
    settled_at = case when now_at->>'phase' = 'settled' then coalesce(settled_at, now()) else settled_at end
    where bill_id = target_bill_id;
end;
$$;

-- Everybody who changes who had what on a bill takes turns here, until the
-- end of the transaction. Not "for update": that would also hold up
-- everything that only points at the bill. Its items can't be removed
-- meanwhile either: who removes one has it locked before anything here runs,
-- so waiting for that has to come before the rest (keep_picking).
create function private.take_turns(target_bill_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from bills where id = target_bill_id for no key update;
  perform 1 from items where bill_id = target_bill_id order by id for key share;
end;
$$;

-- The same for somebody of the group, with the picking.
create function private.hold_picking(target_bill_id uuid)
returns bill_pickings
language plpgsql
security definer
set search_path = public
as $$
declare
  p bill_pickings%rowtype;
begin
  perform private.take_turns(target_bill_id);
  select * into p from bill_pickings where bill_id = target_bill_id;
  if p.bill_id is null or not private.is_group_member(p.group_id) then
    raise exception 'Nobody is picking on this bill';
  end if;
  return p;
end;
$$;

-- How many pieces of an item somebody has now. More than there are gives them
-- what's left. Anything changed means they aren't done. Says whether it did.
create function private.put_pick(target_bill_id uuid, target_item_id uuid, person_id uuid, units integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  the_quantity numeric;
  others integer;
  before integer;
  wanted integer := greatest(coalesce(units, 0), 0);
begin
  if not exists (select 1 from bill_pickers where bill_id = target_bill_id and member_id = person_id) then
    raise exception 'That person isn''t on this bill';
  end if;
  select i.quantity into the_quantity
    from picked_items p join items i on i.id = p.item_id
    where p.item_id = target_item_id and p.bill_id = target_bill_id and p.state = 'open';
  if not found then
    raise exception 'That item can''t be picked';
  end if;

  select coalesce(sum(k.units) filter (where k.member_id <> person_id), 0), coalesce(sum(k.units) filter (where k.member_id = person_id), 0)
    into others, before
    from item_picks k where k.item_id = target_item_id;
  if private.is_counted(the_quantity) then
    wanted := least(wanted, greatest(the_quantity::integer - others, 0));
  else
    wanted := least(wanted, 1);
  end if;
  if wanted = before then
    return false;
  end if;

  if wanted = 0 then
    delete from item_picks k where k.item_id = target_item_id and k.member_id = person_id;
  else
    insert into item_picks as k (item_id, member_id, units) values (target_item_id, person_id, wanted)
      on conflict (item_id, member_id) do update set units = excluded.units;
  end if;
  update bill_pickers set started_at = coalesce(started_at, now()), done_at = null
    where bill_id = target_bill_id and member_id = person_id;
  perform private.spread_item(target_item_id);
  return true;
end;
$$;

-- No phone picks as this person by link any longer, and nothing of theirs is
-- unsigned. A notification about it that hasn't gone out yet is taken back.
create function private.let_go_of_picker(target_bill_id uuid, person_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from push_outbox o using group_members gm
    where gm.id = person_id and o.target_user_id = gm.user_id
      and o.event_type = 'picked_as_you' and o.entity_id = target_bill_id
      and o.processed_at is null and o.locked_at is null;
  update bill_pickers set link_key = null, before_link = null, unsigned_before = false, unsigned = false,
      unsigned_told = unsigned_told and not found
    where bill_id = target_bill_id and member_id = person_id;
end;
$$;

-- The same once somebody with an account has picked or confirmed for
-- themselves, signed in.
create function private.take_over_picker(target_bill_id uuid, person_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select private.let_go_of_picker(k.bill_id, k.member_id)
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = target_bill_id and k.member_id = person_id
      and gm.user_id = auth.uid() and (k.unsigned or k.link_key is not null);
$$;

-- The same picking, for the group: with its link, while that works.
create function private.picking_for_group(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_state(target_bill_id) || jsonb_build_object(
    'link', case when p.closed_at is null and p.settled_at is null and now() < p.expires_at then p.link end,
    'expires_at', p.expires_at
  )
  from bill_pickings p where p.bill_id = target_bill_id;
$$;

-- null without one. Also null for a bill that isn't the caller's to see.
create function public.get_picking(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_for_group(p.bill_id) from bill_pickings p
  where p.bill_id = target_bill_id and private.is_group_member(p.group_id);
$$;

-- Starts it, or starts it again with a new link. Of a bill that isn't settled
-- yet the picks stay. Otherwise they start from who shares each item now: one
-- that only some of them share is theirs already, and one that's split in some
-- other way by hand is left as it is.
create function public.start_picking(target_bill_id uuid, person_ids uuid[], everyone_item_ids uuid[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill bills%rowtype;
  people uuid[];
  goes_on boolean;
  sharing integer; -- how many people were on the bill until now
  line record;
  the_state text;
begin
  perform private.take_turns(target_bill_id);
  select * into the_bill from bills where id = target_bill_id;
  if not found or not private.is_group_member(the_bill.group_id) then
    raise exception 'Bill not found';
  end if;
  if exists (select 1 from groups where id = the_bill.group_id and is_personal) then
    raise exception 'There is nobody to pick with in the Personal space';
  end if;
  if not exists (select 1 from items where bill_id = target_bill_id)
    or exists (select 1 from items where bill_id = target_bill_id and jsonb_array_length(coalesce(set_aside, '[]'::jsonb)) > 0) then
    raise exception 'This bill lists no items to pick';
  end if;
  select array_agg(gm.id) into people from group_members gm
    where gm.group_id = the_bill.group_id and gm.id = any(person_ids)
      and (gm.active or exists (select 1 from bill_pickers k where k.bill_id = target_bill_id and k.member_id = gm.id));
  if coalesce(cardinality(people), 0) < 2 then
    raise exception 'At least two people are needed to pick';
  end if;

  goes_on := coalesce(private.picking_summary(target_bill_id)->>'phase' <> 'settled', false);
  if not goes_on then
    delete from bill_pickings where bill_id = target_bill_id;
    insert into bill_pickings (bill_id, group_id, started_by) values (target_bill_id, the_bill.group_id, auth.uid());
  else
    update bill_pickings set link = gen_random_uuid(), started_by = auth.uid(),
      expires_at = now() + interval '7 days', closed_at = null
      where bill_id = target_bill_id;
    -- No phone can use its key with the new link.
    update bill_pickers set link_key = null, before_link = null, unsigned_before = false where bill_id = target_bill_id;
    delete from item_picks k using picked_items p
      where p.item_id = k.item_id and p.bill_id = target_bill_id and k.member_id <> all(people);
    delete from bill_pickers where bill_id = target_bill_id and member_id <> all(people);
  end if;
  insert into bill_pickers (bill_id, member_id) select target_bill_id, unnest(people) on conflict do nothing;

  select count(distinct s.member_id) into sharing
    from item_shares s join items i on i.id = s.item_id where i.bill_id = target_bill_id;
  for line in
    select i.id, private.is_counted(i.quantity) as counted, i.quantity, p.state,
           coalesce(s.sharers, 0) as sharers, coalesce(s.outside, 0) as outside, s.total, s.even, s.whole
    from items i
    left join picked_items p on p.item_id = i.id
    left join lateral (
      select count(*) as sharers, count(*) filter (where sh.member_id <> all(people)) as outside,
             sum(sh.shares) as total, min(sh.shares) = max(sh.shares) as even, bool_and(sh.shares = trunc(sh.shares)) as whole
      from item_shares sh where sh.item_id = i.id
    ) s on true
    where i.bill_id = target_bill_id
  loop
    if line.id = any(everyone_item_ids) then
      the_state := 'everyone';
    elsif line.state is not null then
      the_state := case when line.state = 'everyone' then 'open' else line.state end;
    -- Shared by everybody: nobody has said yet who had it. Somebody who's
    -- only just been added doesn't change that.
    elsif line.sharers = 0 or line.outside > 0 or (line.even and line.sharers in (cardinality(people), sharing)) then
      the_state := 'open';
    elsif line.counted and line.whole and line.total = line.quantity then
      the_state := 'units';
    elsif not line.counted and line.even then
      the_state := 'ones';
    else
      the_state := 'decided';
    end if;

    insert into picked_items (item_id, bill_id, state)
      values (line.id, target_bill_id, case when the_state in ('units', 'ones') then 'open' else the_state end)
      on conflict (item_id) do update set state = excluded.state;
    if the_state in ('units', 'ones') then
      insert into item_picks (item_id, member_id, units)
        select line.id, sh.member_id, case when the_state = 'units' then sh.shares::integer else 1 end
        from item_shares sh where sh.item_id = line.id;
    elsif the_state <> 'open' then
      delete from item_picks where item_id = line.id;
    end if;
    perform private.spread_item(line.id);
  end loop;
  if not exists (select 1 from picked_items where bill_id = target_bill_id and state = 'open') then
    raise exception 'Leave at least one item to pick';
  end if;

  -- Whoever is waited for now makes it worth telling everybody again.
  update bill_pickings set told_at = null
    where bill_id = target_bill_id and private.picking_summary(target_bill_id)->>'phase' = 'picking';
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Somebody of the group who wasn't on it yet, like a guest just added.
create function public.add_to_picking(target_bill_id uuid, person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p bill_pickings%rowtype := private.hold_picking(target_bill_id);
begin
  if private.picking_summary(target_bill_id)->>'phase' = 'settled' then
    raise exception 'This bill is settled';
  end if;
  insert into bill_pickers (bill_id, member_id)
    select target_bill_id, gm.id from group_members gm
    where gm.id = person_id and gm.group_id = p.group_id and gm.active
    on conflict do nothing;
  if not found then
    return private.picking_for_group(target_bill_id);
  end if;
  perform private.spread_item(pi.item_id) from picked_items pi where pi.bill_id = target_bill_id;
  update bill_pickings set told_at = null where bill_id = target_bill_id;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Turns the link off. What nobody picked is there to be checked.
create function public.stop_picking(target_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  update bill_pickings set closed_at = coalesce(closed_at, now()) where bill_id = target_bill_id;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Anybody in the group can pick for anybody on the bill.
create function public.set_pick(target_bill_id uuid, target_item_id uuid, person_id uuid, units integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  if not (private.picking_summary(target_bill_id)->>'live')::boolean then
    raise exception 'Picking is over on this bill';
  end if;
  perform private.put_pick(target_bill_id, target_item_id, person_id, units);
  perform private.take_over_picker(target_bill_id, person_id);
  -- Not the phone's own, so it stays if that turns out to be somebody else.
  update bill_pickers k set before_link = (k.before_link - target_item_id::text) || (
      select coalesce(jsonb_object_agg(ip.item_id, ip.units), '{}'::jsonb) from item_picks ip
      where ip.item_id = target_item_id and ip.member_id = person_id
    )
    where k.bill_id = target_bill_id and k.member_id = person_id and k.before_link is not null;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Done, or not (any more). Afterwards too, somebody can still say that what
-- was picked for them without signing in is right.
create function public.set_picking_done(target_bill_id uuid, person_id uuid, is_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  if not exists (select 1 from bill_pickers where bill_id = target_bill_id and member_id = person_id) then
    raise exception 'That person isn''t on this bill';
  end if;
  perform private.take_over_picker(target_bill_id, person_id);
  if (private.picking_summary(target_bill_id)->>'live')::boolean then
    update bill_pickers set started_at = coalesce(started_at, now()), done_at = case when is_done then coalesce(done_at, now()) end
      where bill_id = target_bill_id and member_id = person_id;
  elsif not is_done then
    raise exception 'Picking is over on this bill';
  end if;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- What nobody picked: it was for everyone (without person_ids), or those
-- people had it. Of a counted item only the pieces that are left. One that
-- somebody else settled meanwhile stays as they said.
create function public.settle_left(target_bill_id uuid, item_ids uuid[], person_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  line record;
  people uuid[];
begin
  perform private.hold_picking(target_bill_id);
  if private.picking_summary(target_bill_id)->>'phase' = 'picking' then
    raise exception 'Somebody is still picking';
  end if;
  if person_ids is not null then
    select array_agg(k.member_id) into people from bill_pickers k
      where k.bill_id = target_bill_id and k.member_id = any(person_ids);
    if coalesce(cardinality(people), 0) = 0 or cardinality(people) < (select count(distinct x) from unnest(person_ids) x) then
      raise exception 'That person isn''t on this bill';
    end if;
  end if;

  for line in
    select l.item_id, l.units_left, private.is_counted(i.quantity) as counted,
           exists (select 1 from item_picks k where k.item_id = l.item_id) as started
    from private.picking_left(target_bill_id) l
    join items i on i.id = l.item_id
    where l.units_left > 0 and l.item_id = any(item_ids)
  loop
    if people is null then
      -- Partly taken, the shares already say so: everyone has a part of the rest.
      update picked_items set state = case when line.started then 'decided' else 'everyone' end where item_id = line.item_id;
      delete from item_picks where item_id = line.item_id;
      perform private.spread_item(line.item_id);
    elsif line.counted then
      update picked_items set state = 'decided' where item_id = line.item_id;
      delete from item_shares where item_id = line.item_id;
      insert into item_shares (item_id, member_id, shares)
        select line.item_id, k.member_id,
               coalesce(ip.units, 0) * cardinality(people) + case when k.member_id = any(people) then line.units_left else 0 end
        from bill_pickers k
        left join item_picks ip on ip.item_id = line.item_id and ip.member_id = k.member_id
        where k.bill_id = target_bill_id and (ip.units is not null or k.member_id = any(people));
      delete from item_picks where item_id = line.item_id;
    else
      insert into item_picks (item_id, member_id, units) select line.item_id, x, 1 from unnest(people) x;
      perform private.spread_item(line.item_id);
    end if;
  end loop;

  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Whether an item by this name was for everyone the last time the group picked
-- one, so it can be ticked again: [{ name, printed_name, everyone }].
create function public.get_usual_for_everyone(target_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'printed_name', l.printed_name, 'everyone', l.everyone) order by l.changed_at desc), '[]'::jsonb)
  from (
    select * from (
      select distinct on (lower(btrim(i.name))) i.name, i.printed_name, pi.state = 'everyone' as everyone, p.changed_at
      from bill_pickings p
      join picked_items pi on pi.bill_id = p.bill_id
      join items i on i.id = pi.item_id
      where p.group_id = target_group_id and private.is_group_member(target_group_id)
      order by lower(btrim(i.name)), p.changed_at desc
    ) latest
    order by changed_at desc
    limit 1000
  ) l;
$$;

-- The group's bills that aren't settled: what somebody owes can still change.
create function public.get_unfinished_bills(target_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title) order by b.created_at desc), '[]'::jsonb)
  from bill_pickings p
  join bills b on b.id = p.bill_id
  where p.group_id = target_group_id and p.settled_at is null and private.is_group_member(target_group_id)
    and private.picking_summary(p.bill_id)->>'phase' <> 'settled';
$$;

-- ---------------------------------------------------------------------------
-- By link, also signed out. Whoever has it sees that one bill, and can only
-- pick as one person nobody is picking as. A link that's unknown, off or too
-- old answers null, all the same.
-- ---------------------------------------------------------------------------

-- The bill a link opens, or null.
create function private.linked_bill(link_token uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select bill_id from bill_pickings where link = link_token and closed_at is null and now() < expires_at;
$$;

-- What a phone with the link sees. `picker_key` says who it picks as. Once
-- it's settled only their own part is left to see.
create function private.picking_by_link(the_bill_id uuid, picker_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  state jsonb := private.picking_state(the_bill_id);
  my_id uuid;
  result jsonb;
begin
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  result := jsonb_build_object('me', my_id, 'member', (
    select jsonb_build_object('group_id', p.group_id, 'bill_id', p.bill_id)
    from bill_pickings p
    where p.bill_id = the_bill_id and auth.uid() is not null and private.is_group_member(p.group_id)
  ));
  if state->>'phase' <> 'settled' then
    return result || jsonb_build_object('picking', state);
  end if;
  result := result || jsonb_build_object('settled', true);
  if my_id is null then
    return result;
  end if;
  return result || jsonb_build_object(
    'title', state->'bill'->'title',
    'currency', state->'bill'->'currency',
    'payers', state->'bill'->'payers',
    'name', (select person->'name' from jsonb_array_elements(state->'people') person where person->>'id' = my_id::text),
    'part', (
      select coalesce(round(sum(i.total_price * s.shares / t.total), 2), 0)
      from items i
      join item_shares s on s.item_id = i.id and s.member_id = my_id
      cross join lateral (select sum(x.shares) as total from item_shares x where x.item_id = i.id) t
      where i.bill_id = the_bill_id
    )
  );
end;
$$;

-- Tells somebody with an account that their items are picked without signing
-- in, once a picking.
create function private.picked_unsigned(the_bill_id uuid, person_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  the_user_id uuid;
  told boolean;
begin
  select gm.user_id, k.unsigned_told into the_user_id, told
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = the_bill_id and k.member_id = person_id and not k.unsigned
      and gm.user_id is not null and gm.user_id is distinct from auth.uid();
  if not found then
    return;
  end if;
  update bill_pickers set unsigned = true, unsigned_told = true
    where bill_id = the_bill_id and member_id = person_id;
  if not told then
    insert into push_outbox (event_type, group_id, target_user_id, entity_id, deliver_after)
      select 'picked_as_you', p.group_id, the_user_id, the_bill_id, now() + interval '2 minutes'
      from bill_pickings p where p.bill_id = the_bill_id
      on conflict do nothing;
  end if;
end;
$$;

create function public.open_pick_link(link_token uuid, picker_key uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_by_link(x.id, picker_key) from private.linked_bill(link_token) x(id) where x.id is not null;
$$;

-- "I'm Franco": the phone gets a key to pick as him from now on. Without a
-- `key` in the answer somebody else already is. What was picked for them before,
-- by a member or with an earlier link, is remembered for leave_pick_link().
create function public.claim_pick_link(link_token uuid, person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  new_key uuid := gen_random_uuid();
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  update bill_pickers k set link_key = new_key, started_at = coalesce(started_at, now()),
      unsigned_before = case when k.before_link is null then k.unsigned else k.unsigned_before end,
      before_link = coalesce(k.before_link, (
        select jsonb_object_agg(ip.item_id, ip.units)
        from item_picks ip join picked_items pi on pi.item_id = ip.item_id
        where pi.bill_id = the_bill_id and ip.member_id = person_id
      ), '{}'::jsonb)
    where k.bill_id = the_bill_id and k.member_id = person_id and private.can_claim_picker(k)
      and private.picking_summary(the_bill_id)->>'phase' <> 'settled';
  if not found then
    return private.picking_by_link(the_bill_id, null);
  end if;
  perform private.picking_changed(the_bill_id);
  return private.picking_by_link(the_bill_id, new_key) || jsonb_build_object('key', new_key);
end;
$$;

-- With a key that isn't valid (any more) the three below change nothing, and
-- the answer has no `me`.
create function public.pick_by_link(link_token uuid, picker_key uuid, target_item_id uuid, units integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    if private.put_pick(the_bill_id, target_item_id, my_id, units) then
      perform private.picked_unsigned(the_bill_id, my_id);
      perform private.picking_changed(the_bill_id);
    end if;
  end if;
  return private.picking_by_link(the_bill_id, picker_key);
end;
$$;

create function public.finish_by_link(link_token uuid, picker_key uuid, is_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    update bill_pickers set done_at = case when is_done then now() end
      where bill_id = the_bill_id and member_id = my_id and (done_at is not null) <> coalesce(is_done, false);
    if found then
      if is_done then
        perform private.picked_unsigned(the_bill_id, my_id);
      end if;
      -- Somebody with an account was the last one, signed in or not.
      perform private.picking_changed(the_bill_id, coalesce((select user_id from group_members where id = my_id), auth.uid()));
    end if;
  end if;
  return private.picking_by_link(the_bill_id, picker_key);
end;
$$;

-- "Not you?": everything this phone picked as that person goes, and the name
-- is free. What they had before comes back, as far as it's still there, and is
-- still unsigned if it was.
create function public.leave_pick_link(link_token uuid, picker_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
  before jsonb;
  still_unsigned boolean;
  has_picks boolean;
  line uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id, coalesce(before_link, '{}'::jsonb), unsigned_before into my_id, before, still_unsigned
    from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    for line in select item_id from picked_items where bill_id = the_bill_id and state = 'open' loop
      perform private.put_pick(the_bill_id, line, my_id, coalesce((before->>line::text)::integer, 0));
    end loop;
    has_picks := exists (
      select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
      where pi.bill_id = the_bill_id and ip.member_id = my_id
    );
    update bill_pickers set done_at = null, started_at = case when has_picks then started_at end
      where bill_id = the_bill_id and member_id = my_id;
    if still_unsigned and has_picks then
      update bill_pickers set link_key = null, before_link = null, unsigned_before = false
        where bill_id = the_bill_id and member_id = my_id;
    else
      perform private.let_go_of_picker(the_bill_id, my_id);
    end if;
    perform private.picking_changed(the_bill_id);
  end if;
  return private.picking_by_link(the_bill_id, null);
end;
$$;

-- An item added while it isn't settled can be picked like the others, and is
-- everybody's at first. A corrected quantity changes what's left, and so does
-- an item that's removed, which can be the last thing to settle. Once the
-- items are one amount instead (set_items_aside) there's nothing to pick.
create function private.keep_picking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  line items%rowtype := case when tg_op = 'DELETE' then old else new end;
begin
  if not exists (select 1 from bill_pickings where bill_id = line.bill_id) then
    return line;
  end if;
  if tg_op = 'DELETE' then
    -- Not the bill: whoever holds that waits for this item (take_turns). Two
    -- who remove the last ones take turns here.
    perform 1 from bill_pickings where bill_id = line.bill_id for no key update;
  else
    perform 1 from bills where id = line.bill_id for no key update;
  end if;
  if tg_when = 'BEFORE' then
    -- What's settled by now stays so.
    if tg_op = 'UPDATE' and private.picking_summary(line.bill_id)->>'phase' = 'settled' then
      perform private.picking_changed(line.bill_id);
    end if;
    return line;
  end if;
  if tg_op = 'INSERT' and jsonb_array_length(coalesce(line.set_aside, '[]'::jsonb)) > 0 then
    delete from bill_pickings where bill_id = line.bill_id;
    return null;
  end if;
  if tg_op = 'INSERT' and private.picking_summary(line.bill_id)->>'phase' <> 'settled' then
    insert into picked_items (item_id, bill_id) values (line.id, line.bill_id) on conflict do nothing;
    perform private.spread_item(line.id);
  -- With the new quantity there may be nothing left, and then this settles it.
  elsif tg_op = 'UPDATE' and exists (select 1 from bill_pickings where bill_id = line.bill_id and settled_at is null) then
    perform private.spread_item(line.id);
  end if;
  perform private.picking_changed(line.bill_id);
  return null;
end;
$$;

-- First of all, before what else an item's triggers hold.
create trigger trg_keep_picking_added_first
  before insert on public.items
  for each row execute function private.keep_picking();

create trigger trg_keep_picking_added
  after insert on public.items
  for each row execute function private.keep_picking();

create trigger trg_keep_picking_quantity_first
  before update of quantity on public.items
  for each row when (old.quantity is distinct from new.quantity)
  execute function private.keep_picking();

create trigger trg_keep_picking_quantity
  after update of quantity on public.items
  for each row when (old.quantity is distinct from new.quantity)
  execute function private.keep_picking();

create trigger trg_keep_picking_removed
  after delete on public.items
  for each row execute function private.keep_picking();

-- Somebody who leaves the group isn't waited for any more, and is again once
-- they're back.
create function private.keep_picking_people()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  line uuid;
begin
  for line in
    select p.bill_id from bill_pickings p join bill_pickers k on k.bill_id = p.bill_id
    where k.member_id = new.id and p.settled_at is null order by p.bill_id
  loop
    perform 1 from bills where id = line for no key update;
    perform private.picking_changed(line);
  end loop;
  return null;
end;
$$;

create trigger trg_keep_picking_people
  after update of active on public.group_members
  for each row when (old.active is distinct from new.active)
  execute function private.keep_picking_people();

-- Only for the functions above: nobody calls these directly.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname in (
      'is_counted', 'picking_left', 'picking_summary', 'can_claim_picker', 'picking_state', 'spread_item',
      'picking_changed', 'hold_picking', 'put_pick', 'take_over_picker', 'picking_for_group', 'linked_bill',
      'picking_by_link', 'picked_unsigned', 'let_go_of_picker', 'take_turns', 'keep_picking', 'keep_picking_people'
    )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.signature);
  end loop;
end;
$$;

-- ============================================================================
-- API privileges. Nothing is callable signed out except what the link of a
-- bill being picked needs (granted further down): every other page is behind
-- a login, and the functions that act "as the caller" assume there is one.
-- Trigger functions aren't API endpoints at all (a trigger fires regardless
-- of EXECUTE). Direct UPDATEs are limited to the columns the app edits —
-- everything else changes through the admin-checked functions above, which
-- run as the table owner and aren't limited by these grants.
-- ============================================================================
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature,
           p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) as is_trigger
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon', f.signature);
    if f.is_trigger then
      execute format('revoke execute on function %s from authenticated', f.signature);
    else
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;
  end loop;
end;
$$;

alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

revoke select on profiles from authenticated;
grant select (id, display_name, created_at, default_avatar_icon) on profiles to authenticated;

revoke update on groups from anon, authenticated;
grant update (name) on groups to authenticated;

revoke update on group_members from anon, authenticated;
grant update (display_name, active, avatar_icon) on group_members to authenticated;

revoke all on table public.item_renames from public, anon, authenticated;
grant select, insert, update on table public.item_renames to authenticated;

revoke all on table public.imports from public, anon, authenticated;
grant select on table public.imports to authenticated;
revoke all on table public.import_entries from public, anon, authenticated;
grant select on table public.import_entries to authenticated;
revoke all on table public.turned_bills from public, anon, authenticated;
grant select on table public.turned_bills to authenticated;

revoke all on table public.bill_pickings from public, anon, authenticated;
grant select on table public.bill_pickings to authenticated;
revoke all on table public.bill_pickers from public, anon, authenticated;
revoke all on table public.picked_items from public, anon, authenticated;
revoke all on table public.item_picks from public, anon, authenticated;

-- The only functions that can be called signed out: what the link of a bill
-- that's being picked needs. Each one checks the link, and the phone's key.
grant execute on function public.open_pick_link(uuid, uuid) to anon;
grant execute on function public.claim_pick_link(uuid, uuid) to anon;
grant execute on function public.pick_by_link(uuid, uuid, uuid, integer) to anon;
grant execute on function public.finish_by_link(uuid, uuid, boolean) to anon;
grant execute on function public.leave_pick_link(uuid, uuid) to anon;

revoke all on table public.push_outbox from public, anon, authenticated;
revoke all on table public.budget_alert_sent from public, anon, authenticated;
revoke execute on function public.claim_push_outbox(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_push_outbox(integer, uuid, uuid) to service_role;
revoke execute on function public.evaluate_group_budget_alerts(uuid) from public, anon, authenticated;
grant execute on function public.evaluate_group_budget_alerts(uuid) to service_role;

select cron.schedule(
  'generate-due-subscriptions',
  '5 * * * *',
  $$select private.generate_due_recurring_bills()$$
);

select cron.schedule(
  'dispatch-push-outbox',
  '*/2 * * * *',
  $$select private.dispatch_push_outbox()$$
);

-- ============================================================================
-- Realtime: after running this file, go to
-- Database -> Replication -> supabase_realtime in the Supabase dashboard and
-- turn on replication for: bills, items, item_shares, bill_payers, payments,
-- group_members, categories, bill_pickings.
-- That's what makes changes show up live on everyone's phone.
-- ============================================================================
