-- get_account_stats only names a category of the bill's own group. An item can
-- point at any category id, and this function reads past row level security,
-- so another group's category could have shown its name in Your stats. Such an
-- item counts as uncategorized now. Nothing else in the function changes, and
-- no data does. (create or replace keeps its grants.)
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
