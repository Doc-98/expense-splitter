-- Follow-up to PR #83 (Section 4a — Stats RPCs):
-- Keep sub-second precision on day_top.created_at in get_group_stats() so
-- client-side compareBiggest() preserves the exact order Postgres chose when
-- two equal-total bills fall within the same second (e.g. bulk imports).
-- Whole-second timestamps keep their exact '+00:00' format for backwards
-- compatibility. Strictly additive (no DROP statements).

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
