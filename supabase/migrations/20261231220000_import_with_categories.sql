-- Bills brought in from Splitwise can come with one of the group's own
-- categories: add_import() reads a category_id on each of new_bills. Without
-- one, as an app from before this sends them, a bill comes in uncategorized as
-- it did. Nothing else about the function changes, or about who may call it.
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
