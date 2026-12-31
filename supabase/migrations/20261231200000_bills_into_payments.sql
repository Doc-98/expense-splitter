-- Bills that were only money handed over, turned into payments, and back.
-- Additive and idempotent.

alter table public.bills add column if not exists real_bill boolean not null default false;

-- The bill a payment was, for turning it back into one.
create table if not exists public.turned_bills (
  payment_id uuid primary key references public.payments(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  bill jsonb not null,
  turned_by uuid references auth.users(id) on delete set null,
  turned_at timestamptz not null default now()
);

create index if not exists turned_bills_group_id_idx on public.turned_bills (group_id);
create index if not exists turned_bills_turned_by_idx on public.turned_bills (turned_by);

alter table public.turned_bills enable row level security;

-- Read only: turn_into_payments() and turn_into_bills() do the writing.
revoke all on table public.turned_bills from public, anon, authenticated;
grant select on table public.turned_bills to authenticated;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'turned_bills') then
    create policy "members can view turned bills" on public.turned_bills
      for select to authenticated using (private.is_group_member(group_id));
  end if;
end;
$$;

-- Whether anything in their group still counts on this person: a bill, an
-- item (one set aside too, also on a bill that's a payment now), a payment or
-- a subscription.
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
    )
    or exists(
      select 1 from turned_bills t
      join group_members gm on gm.group_id = t.group_id
      where gm.id = target_member_id and (t.bill->'items')::text like '%' || target_member_id || '%'
    );
$$;

revoke execute on function private.member_has_history(uuid) from public, anon, authenticated;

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
create or replace function public.turn_into_payments(target_group_id uuid, turning jsonb)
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

create or replace function public.turn_into_bills(target_group_id uuid, payment_ids uuid[])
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
