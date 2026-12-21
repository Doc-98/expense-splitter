-- ============================================================================
-- Offline drafts & sync: atomic, idempotent creation RPCs
--
-- Client-generated UUIDs (crypto.randomUUID()) are submitted through these two
-- SECURITY DEFINER RPCs so retries after a dropped response never create
-- duplicates or half-saved bills (a bill without its fast-path item/shares).
-- Purely additive: no DROP statements, no new tables or columns.
-- ============================================================================

create or replace function public.create_bill_draft(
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

  -- Serialize concurrent retries of the exact same draft id.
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

create or replace function public.create_payment_draft(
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
