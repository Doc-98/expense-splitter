-- A bill's items survive its becoming one amount. Additive and idempotent.

-- items.set_aside: on the one amount of a bill that used to list items, those
-- items as they were: [{ name, unit_price, quantity, total_price, category_id,
-- printed_name, name_suggested, created_at, set_aside, shares: [{ member_id,
-- shares }] }]. They count for nothing until they're brought back, and go
-- with the amount if it's removed.
alter table public.items add column if not exists set_aside jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'items_set_aside_is_list') then
    alter table public.items add constraint items_set_aside_is_list
      check (set_aside is null or jsonb_typeof(set_aside) = 'array');
  end if;
end;
$$;

-- Puts one amount, shared by buyer_ids, in place of everything a bill lists.
-- All or nothing. With fewer than two items there's nothing to set aside:
-- somebody else may just have done it. Runs with the caller's own access.
create or replace function public.set_items_aside(target_bill_id uuid, buyer_ids uuid[])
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
create or replace function public.bring_items_back(target_item_id uuid)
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

-- A guest on an item that's set aside can't be deleted for good either: the
-- item would come back without them. Otherwise unchanged.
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
    or exists(
      select 1 from items i join bills b on b.id = i.bill_id
      where b.group_id = target_group_id and i.set_aside::text like '%' || target_member_id || '%'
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
