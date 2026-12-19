-- ============================================================================
-- Stats in Postgres (docs/brief/stats-rpcs.md): two read RPCs that return
-- compact per-day aggregates, so Group Stats and Your Stats make one call
-- each instead of downloading every bill, item and share.
--
--   get_group_stats(target_group_id, time_zone)  -> jsonb | null
--   get_account_stats(time_zone)                 -> jsonb
--
-- Additive only: two new functions, no table/column/policy/index change,
-- nothing dropped. Re-runnable (create or replace).
--
-- Conventions (brief B1):
--   * every money value is an integer number of cents;
--   * a bill's day is (created_at AT TIME ZONE time_zone)::date; every
--     aggregate is per day, days with nothing to report are omitted;
--   * the maths is done in numeric, never float. Portions
--     (total_price * shares / sum of the item's shares) are summed unrounded
--     per bucket, then rounded ONCE to cents with round(x, 2) (half away from
--     zero). Only portion figures ever round; paid amounts and totals are
--     whole cents already. The sum is first rounded to 9 decimals so numeric
--     division noise (1/3 + 1/6 coming out as 0.49999999999999999) can't tip
--     a true half cent the wrong way.
--   * an unknown or null time zone raises SQLSTATE 22023.
--
-- Security: SECURITY DEFINER with search_path pinned and one explicit gate up
-- front (same pattern as get_group_balances / get_group_bills), then plain
-- set-based SQL that doesn't depend on RLS row by row.
--   * get_group_stats returns null unless the caller is an active member.
--   * get_account_stats only ever reads the caller's own member rows and
--     departure snapshots and returns only the caller's own figures.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- get_group_stats
-- ----------------------------------------------------------------------------
create or replace function public.get_group_stats(target_group_id uuid, time_zone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_group_member(target_group_id) then
    return null;
  end if;

  if time_zone is null then
    raise exception 'time_zone is required' using errcode = '22023';
  end if;
  perform now() at time zone time_zone; -- unknown zone: raises 22023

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
                 'created_at', to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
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
  perform now() at time zone time_zone; -- unknown zone: raises 22023

  return (
    -- The caller's live groups (their member row is active).
    with mine as (
      select gm.group_id, gm.id as member_id, g.name, g.is_personal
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
    -- Departed groups: my snapshots for groups I'm no longer active in
    -- (a rejoined group is live again, so it drops out here).
    snaps as (
      select ds.id, ds.group_id, ds.group_name, ds.left_at, ds.balance, ds.balance_settled, ds.daily_totals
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
                 'paid', round(coalesce((sd.v ->> 'paid')::numeric, 0) * 100)::bigint,
                 'consumed', round(coalesce((sd.v ->> 'consumed')::numeric, 0) * 100)::bigint,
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
