-- ============================================================================
-- Per-Group Currency & User Time Zones for Subscriptions (Roadmap Section 6)
-- Strictly additive migration (no DROP statements), built on top of PR #91
-- (day_top sub-second precision) and PR #93 (private schema & Batch 2).
-- See docs/brief/multi-currency-timezones.md and #77.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columns, constraints & private time_zone validation trigger
-- ----------------------------------------------------------------------------
alter table public.groups
  add column if not exists currency_code text not null default 'EUR';

alter table public.departure_snapshots
  add column if not exists currency_code text not null default 'EUR';

alter table public.profiles
  add column if not exists time_zone text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'groups_currency_code_iso'
  ) then
    alter table public.groups
      add constraint groups_currency_code_iso check (currency_code ~ '^[A-Z]{3}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'departure_snapshots_currency_code_iso'
  ) then
    alter table public.departure_snapshots
      add constraint departure_snapshots_currency_code_iso check (currency_code ~ '^[A-Z]{3}$');
  end if;
end;
$$;

-- Keep profiles.time_zone private: groupmates can read display_name and
-- default_avatar_icon, never another user's time_zone. Callers read their own
-- time_zone through get_my_time_zone().
revoke select on public.profiles from authenticated;
grant select (id, display_name, created_at, default_avatar_icon) on public.profiles to authenticated;

-- Validate profiles.time_zone against pg_timezone_names whenever written.
create or replace function private.validate_profile_time_zone()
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

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'validate_profile_time_zone_trigger'
      and tgrelid = 'public.profiles'::regclass
  ) then
    create trigger validate_profile_time_zone_trigger
      before insert or update of time_zone on public.profiles
      for each row execute function private.validate_profile_time_zone();
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. RPCs: set_group_currency (admin-only), create_group(name, currency_code),
--    get_or_create_personal_group_with_currency, get_my_time_zone,
--    set_profile_time_zone
-- ----------------------------------------------------------------------------
create or replace function public.set_group_currency(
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

-- Two-argument overload (no default so one-argument create_group(name) stays
-- unambiguous without dropping the original function). Validates strictly as
-- 3 uppercase ASCII ISO 4217 letters.
create or replace function public.create_group(
  name text,
  currency_code text
)
returns public.groups
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  g public.groups;
  new_member_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if currency_code is null or currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency code' using errcode = '22023';
  end if;

  insert into public.groups (name, created_by, currency_code)
  values (name, uid, currency_code)
  returning * into g;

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

revoke execute on function public.create_group(text, text) from public, anon;
grant execute on function public.create_group(text, text) to authenticated;

-- Keep the original one-argument create_group(name) delegating to the
-- two-argument version with 'EUR' so the two can never drift apart.
create or replace function public.create_group(name text)
returns public.groups
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.create_group(name, 'EUR');
end;
$$;

create or replace function public.get_or_create_personal_group_with_currency(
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

create or replace function public.get_my_time_zone()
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

create or replace function public.set_profile_time_zone(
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

-- ----------------------------------------------------------------------------
-- 3. Snapshot group currency when removing/leaving a group
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 4. Stats RPCs: include currency_code while preserving PR #91 day_top
--    sub-second precision, PR #87 numeric guard, and PR #93 private schema.
-- ----------------------------------------------------------------------------
create or replace function public.get_group_stats(target_group_id uuid, time_zone text)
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
  perform now() at time zone time_zone;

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

create or replace function public.get_account_stats(time_zone text)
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
  perform now() at time zone time_zone;

  return (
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
    cat_rows as (
      select mp.day, mp.group_id,
             coalesce(lower(regexp_replace(c.name, '^\s+|\s+$', '', 'g')), 'uncategorized') as cat_key,
             sum(mp.portion) as amount
      from my_portions mp
      left join categories c on c.id = mp.cat_id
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

-- ----------------------------------------------------------------------------
-- 5. User time zones in private.generate_due_recurring_bills (Batch 2 private
--    schema preserved; strictly idempotent across TZ changes)
-- ----------------------------------------------------------------------------
create or replace function private.generate_due_recurring_bills(target_group_id uuid default null)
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
    from public.recurring_bills rb
    left join public.profiles p on p.id = rb.created_by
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

    if t.paid_by is not null and not exists (
      select 1 from public.group_members gm
      where gm.id = t.paid_by and gm.group_id = t.group_id and gm.active
    ) then
      update public.recurring_bills set active = false where id = t.id;
      continue;
    end if;

    select coalesce(array_agg(distinct gm.id), '{}'::uuid[]) into split_ids
      from public.group_members gm
      where gm.group_id = t.group_id
        and gm.active
        and gm.id = any(coalesce(t.split_member_ids, '{}'::uuid[]));

    due := t.next_due_date;
    occurrences := 0;
    while due is not null and due <= today_in_tz and occurrences < 1000 loop
      if cardinality(split_ids) > 0 then
        insert into public.bills (group_id, title, note, paid_by, category_id, default_buyer_ids,
                           recurring_bill_id, created_by, created_at)
        values (t.group_id, t.title, t.note, t.paid_by, t.category_id, split_ids,
                t.id, t.created_by, due::timestamp at time zone t.effective_tz)
        returning id into new_bill_id;

        insert into public.items (bill_id, name, unit_price, quantity, total_price, category_id)
        values (new_bill_id, t.title, t.amount, 1, t.amount, t.category_id)
        returning id into new_item_id;

        insert into public.item_shares (item_id, member_id, shares)
        select new_item_id, member_id, 1
        from unnest(split_ids) as member_id;

        created := created + 1;
      end if;

      due := private.recurring_next_due(due, t.frequency, t.day_of_month);
      occurrences := occurrences + 1;
    end loop;

    update public.recurring_bills set next_due_date = due where id = t.id;
  end loop;

  return created;
end;
$$;

revoke execute on function private.generate_due_recurring_bills(uuid) from public, anon, authenticated;
