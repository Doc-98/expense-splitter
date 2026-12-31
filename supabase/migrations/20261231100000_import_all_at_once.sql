-- Bringing in bills from another app: all at once or not at all, never twice,
-- and it can be taken back. Additive and idempotent.

-- One row for each time somebody brought bills in. guest_ids are the people
-- who joined with it.
create table if not exists public.imports (
  id uuid primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  bill_count integer not null,
  payment_count integer not null,
  guest_ids uuid[] not null default '{}'
);

-- What each of them added. entry_key is how src/lib/splitwiseImport.js
-- recognises a line of the file when it's chosen again. Deleting the bill or
-- the payment forgets the line too, so it can be brought in again.
create table if not exists public.import_entries (
  group_id uuid not null references public.groups(id) on delete cascade,
  entry_key text not null,
  import_id uuid not null references public.imports(id) on delete cascade,
  bill_id uuid unique references public.bills(id) on delete cascade,
  payment_id uuid unique references public.payments(id) on delete cascade,
  primary key (group_id, entry_key),
  constraint import_entries_one_thing check (num_nonnulls(bill_id, payment_id) = 1)
);

create index if not exists imports_group_id_idx on public.imports (group_id, created_at desc);
create index if not exists imports_created_by_idx on public.imports (created_by);
create index if not exists import_entries_import_id_idx on public.import_entries (import_id);

alter table public.imports enable row level security;
alter table public.import_entries enable row level security;

-- Read only: add_import() and undo_import() do the writing.
revoke all on table public.imports from public, anon, authenticated;
revoke all on table public.import_entries from public, anon, authenticated;
grant select on table public.imports to authenticated;
grant select on table public.import_entries to authenticated;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'imports') then
    create policy "members can view imports" on public.imports
      for select to authenticated using (private.is_group_member(group_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'import_entries') then
    create policy "members can view import entries" on public.import_entries
      for select to authenticated using (private.is_group_member(group_id));
  end if;
end;
$$;

-- Whether anything in their group still counts on this person: a bill, an
-- item (one set aside too), a payment or a subscription.
create or replace function private.member_has_history(target_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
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
    );
$$;

revoke execute on function private.member_has_history(uuid) from public, anon, authenticated;

-- The same check, now shared; nothing else about it changes.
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
-- add_import & undo_import: bills, payments and guests from another app,
-- all of them or none.
--
-- add_import takes ids made by the client (new_import_id, and each bill's and
-- guest's), so asking again after a lost answer adds nothing. new_bills are
-- [{ id, key, title, note, at, paid_by, payers: [{ member_id, amount }],
-- shares: [{ member_id, amount }] }], with either paid_by or payers; each
-- share becomes an item of its own, for that person. new_payments are
-- [{ id, key, from_member, to_member, amount, at }]. `key` is import_entries'.
--
-- Nobody is told about each of them: the pushes the triggers queue for bills
-- dated today are taken out again.
-- ============================================================================
create or replace function public.add_import(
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

  insert into bills (id, group_id, title, note, paid_by, created_by, created_at)
    select b.id, target_group_id, b.title, b.note, b.paid_by, uid, coalesce(b.at, now())
    from jsonb_to_recordset(new_bills) b(id uuid, title text, note text, paid_by uuid, at timestamptz);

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
create or replace function public.undo_import(target_import_id uuid)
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
