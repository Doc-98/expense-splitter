-- ============================================================================
-- Database Hardening Batch 2 — Structural Integrity, Private Schema & Atomic RPCs
-- See docs/brief/db-hardening-batch-2.md (approved on #77).
--
-- B4: Move internal-only helpers into non-exposed `private` schema and drop
--     their `public` copies after rebinding triggers, RLS policies, RPCs, and
--     pg_cron.
-- B1: Upgrade single-column cross-table FKs on bills/payments/recurring_bills
--     to same-group composite FKs and forbid mutating group_id.
-- B2: Server-minted guest claim tokens via get_or_create_guest_claim_token(),
--     narrow group_members UPDATE column grant, widen new groups.invite_code
--     to 16 hex chars (64 bits).
-- B3: Atomic set_bill_payers() and delete_recurring_bill() RPCs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- B4. Non-exposed `private` schema for internal SECURITY DEFINER / trigger helpers
-- ----------------------------------------------------------------------------
create schema if not exists private;

-- PostgREST never exposes `private`. `authenticated` needs USAGE solely so RLS
-- policies evaluating under `authenticated` can call private.is_group_member();
-- every other function in `private` has EXECUTE revoked from authenticated.
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

create or replace function private.is_group_member(target_group_id uuid)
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

create or replace function private.handle_new_user()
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

create or replace function private.guard_member_active_change()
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

create or replace function private.prevent_group_id_change()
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

create or replace function private.recurring_next_due(d date, frequency text, target_day integer)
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

create or replace function private.generate_due_recurring_bills(target_group_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Europe/Rome')::date;
  t record;
  due date;
  new_bill_id uuid;
  new_item_id uuid;
  occurrences integer;
  split_ids uuid[];
  created integer := 0;
begin
  for t in
    select * from public.recurring_bills
    where active
      and next_due_date <= today
      and (target_group_id is null or group_id = target_group_id)
    order by id
    for update skip locked
  loop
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
    while due is not null and due <= today and occurrences < 1000 loop
      if cardinality(split_ids) > 0 then
        insert into public.bills (group_id, title, note, paid_by, category_id, default_buyer_ids,
                           recurring_bill_id, created_by, created_at)
        values (t.group_id, t.title, t.note, t.paid_by, t.category_id, split_ids,
                t.id, t.created_by, due::timestamp at time zone 'Europe/Rome')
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

-- Rebind triggers to private.*
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure private.handle_new_user();

drop trigger if exists guard_member_active_change on public.group_members;
create trigger guard_member_active_change
  before update of active on public.group_members
  for each row execute function private.guard_member_active_change();

-- Rebind all 17 RLS policies to private.is_group_member()
alter policy "members can rename their group" on public.groups
  using (private.is_group_member(id))
  with check (private.is_group_member(id));

alter policy "members can view group rosters" on public.group_members
  using (user_id = (select auth.uid()) or private.is_group_member(group_id));

alter policy "members can add guests to their group" on public.group_members
  with check (user_id is null and display_name is not null and private.is_group_member(group_id));

alter policy "members can update guests and their own membership" on public.group_members
  using (private.is_group_member(group_id) and (user_id is null or user_id = (select auth.uid())))
  with check ((user_id is null and private.is_group_member(group_id)) or user_id = (select auth.uid()));

alter policy "members can manage categories" on public.categories
  using (private.is_group_member(group_id));

alter policy "members can manage recurring bills" on public.recurring_bills
  using (private.is_group_member(group_id));

alter policy "members can manage bank import drafts" on public.bank_import_drafts
  using (private.is_group_member(group_id));

alter policy "members can view bills" on public.bills
  using (private.is_group_member(bills.group_id));

alter policy "members can create bills" on public.bills
  with check (private.is_group_member(bills.group_id));

alter policy "members can update bills" on public.bills
  using (private.is_group_member(bills.group_id));

alter policy "members can delete bills" on public.bills
  using (private.is_group_member(bills.group_id));

alter policy "members can manage items" on public.items
  using (private.is_group_member((select b.group_id from public.bills b where b.id = items.bill_id)));

alter policy "members can manage item shares" on public.item_shares
  using (private.is_group_member((select b.group_id from public.items i join public.bills b on b.id = i.bill_id where i.id = item_shares.item_id)));

alter policy "members can manage bill payers" on public.bill_payers
  using (private.is_group_member((select b.group_id from public.bills b where b.id = bill_payers.bill_id)));

alter policy "members can view payments" on public.payments
  using (private.is_group_member(group_id));

alter policy "members can record payments" on public.payments
  with check (private.is_group_member(group_id));

alter policy "members can delete payments" on public.payments
  using (private.is_group_member(group_id));

alter policy "members can view enabled group budgets" on public.group_budgets
  using (
    public.is_group_admin(group_id)
    or (
      private.is_group_member(group_id)
      and exists (
        select 1 from public.groups g
        where g.id = group_budgets.group_id
          and g.group_budgets_enabled = true
      )
    )
  );

-- Rebind PL/pgSQL RPCs that called public.is_group_member / public.generate_due_recurring_bills
create or replace function public.get_group_balances(target_group_id uuid)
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

create or replace function public.get_group_bills(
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
    )
    select coalesce(
      jsonb_agg(
        to_jsonb(gb) || jsonb_build_object(
          'items', coalesce(bi.items, '[]'::jsonb),
          'bill_payers', coalesce(p.bill_payers, '[]'::jsonb)
        )
        order by gb.created_at desc, gb.id desc
      ),
      '[]'::jsonb
    )
    from gb
    left join bill_items bi on bi.bill_id = gb.id
    left join payers p on p.bill_id = gb.id
  );
end;
$$;

create or replace function public.get_group_stats(target_group_id uuid, time_zone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not private.is_group_member(target_group_id) then
    return null;
  end if;

  if time_zone is null then
    raise exception 'time_zone is required' using errcode = '22023';
  end if;
  perform now() at time zone time_zone;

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

create or replace function public.process_due_recurring_bills(target_group_id uuid)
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

-- Point pg_cron job to private.generate_due_recurring_bills()
select cron.schedule(
  'generate-due-subscriptions',
  '5 * * * *',
  $$select private.generate_due_recurring_bills()$$
);

-- Drop the old public.* copies (approved on #77)
drop function if exists public.generate_due_recurring_bills(uuid);
drop function if exists public.recurring_next_due(date, text, integer);
drop function if exists public.guard_member_active_change();
drop function if exists public.handle_new_user();
drop function if exists public.is_group_member(uuid);

-- ----------------------------------------------------------------------------
-- B1. Same-group composite FKs & immutable group_id
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'group_members_group_id_id_key'
  ) then
    alter table public.group_members
      add constraint group_members_group_id_id_key unique (group_id, id);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'categories_group_id_id_key'
  ) then
    alter table public.categories
      add constraint categories_group_id_id_key unique (group_id, id);
  end if;
end;
$$;

-- Upgrade single-column FKs to same-group composite FKs (approved on #77).
-- Idempotent so the migration can be re-run safely.
alter table public.bills
  drop constraint if exists bills_paid_by_fkey,
  drop constraint if exists bills_category_id_fkey;

alter table public.payments
  drop constraint if exists payments_from_member_fkey,
  drop constraint if exists payments_to_member_fkey;

alter table public.recurring_bills
  drop constraint if exists recurring_bills_paid_by_fkey,
  drop constraint if exists recurring_bills_category_id_fkey;

alter table public.group_budgets
  drop constraint if exists group_budgets_category_id_fkey;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bills_paid_by_same_group_fkey') then
    alter table public.bills
      add constraint bills_paid_by_same_group_fkey
        foreign key (group_id, paid_by) references public.group_members (group_id, id) on delete no action;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'bills_category_same_group_fkey') then
    alter table public.bills
      add constraint bills_category_same_group_fkey
        foreign key (group_id, category_id) references public.categories (group_id, id) on delete set null (category_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'payments_from_member_same_group_fkey') then
    alter table public.payments
      add constraint payments_from_member_same_group_fkey
        foreign key (group_id, from_member) references public.group_members (group_id, id) on delete no action;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'payments_to_member_same_group_fkey') then
    alter table public.payments
      add constraint payments_to_member_same_group_fkey
        foreign key (group_id, to_member) references public.group_members (group_id, id) on delete no action;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'recurring_bills_paid_by_same_group_fkey') then
    alter table public.recurring_bills
      add constraint recurring_bills_paid_by_same_group_fkey
        foreign key (group_id, paid_by) references public.group_members (group_id, id) on delete no action;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'recurring_bills_category_same_group_fkey') then
    alter table public.recurring_bills
      add constraint recurring_bills_category_same_group_fkey
        foreign key (group_id, category_id) references public.categories (group_id, id) on delete set null (category_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'group_budgets_category_same_group_fkey') then
    alter table public.group_budgets
      add constraint group_budgets_category_same_group_fkey
        foreign key (group_id, category_id) references public.categories (group_id, id) on delete cascade;
  end if;
end;
$$;

-- Forbid moving rows across groups by mutating group_id
drop trigger if exists prevent_bills_group_id_change on public.bills;
create trigger prevent_bills_group_id_change
  before update of group_id on public.bills
  for each row execute function private.prevent_group_id_change();

drop trigger if exists prevent_payments_group_id_change on public.payments;
create trigger prevent_payments_group_id_change
  before update of group_id on public.payments
  for each row execute function private.prevent_group_id_change();

drop trigger if exists prevent_categories_group_id_change on public.categories;
create trigger prevent_categories_group_id_change
  before update of group_id on public.categories
  for each row execute function private.prevent_group_id_change();

drop trigger if exists prevent_group_members_group_id_change on public.group_members;
create trigger prevent_group_members_group_id_change
  before update of group_id on public.group_members
  for each row execute function private.prevent_group_id_change();

drop trigger if exists prevent_recurring_bills_group_id_change on public.recurring_bills;
create trigger prevent_recurring_bills_group_id_change
  before update of group_id on public.recurring_bills
  for each row execute function private.prevent_group_id_change();

drop trigger if exists prevent_group_budgets_group_id_change on public.group_budgets;
create trigger prevent_group_budgets_group_id_change
  before update of group_id on public.group_budgets
  for each row execute function private.prevent_group_id_change();

-- ----------------------------------------------------------------------------
-- B2. Server-minted guest claim_token & higher-entropy invite_code for new groups
-- ----------------------------------------------------------------------------
create or replace function public.get_or_create_guest_claim_token(target_member_id uuid)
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

-- Remove claim_token from direct client UPDATE grants; it is now server-managed.
revoke update on public.group_members from anon, authenticated;
grant update (display_name, active, avatar_icon) on public.group_members to authenticated;

-- Widen default invite_code entropy from 32 bits (8 hex) to 64 bits (16 hex)
-- for newly created groups; existing 8-char codes remain valid.
alter table public.groups
  alter column invite_code set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);

-- ----------------------------------------------------------------------------
-- B3. Atomic RPCs for multi-step writes (bill payers & recurring deletion)
-- ----------------------------------------------------------------------------
create or replace function public.set_bill_payers(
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

create or replace function public.delete_recurring_bill(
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
