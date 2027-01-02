-- Everybody picks their own items on a bill, also by link without signing in
-- (docs/brief/pick-your-own-items.md). Four new tables and their functions.
-- Nothing that's stored changes, and nothing is removed: the one constraint
-- that's replaced only allows two more kinds of notification. Three functions
-- are replaced: get_group_bills gains `picking` on the bills that are being
-- picked, set_items_aside refuses on those, and a guest who's on one can't be
-- deleted for good (member_has_history).
-- ---------------------------------------------------------------------------
-- bill_pickings: one bill's round of everybody picking their own items. Who
-- has `link` can open it without signing in, until it's settled, turned off
-- (closed_at) or a week old. told_at: when everybody was told that all have
-- picked. changed_at changes with every pick, so open pages hear about it.
--   bill_pickers  its people; link_key belongs to the phone that picks as
--                 somebody by link, and before_link is what they had before
--                 that ({ item: units }). `unsigned` is somebody with an
--                 account whose items were picked that way, unsigned_before
--                 that they already were when this phone began, and
--                 unsigned_told that they've had a notification about it
--   picked_items  its items: 'everyone' (nobody has to pick it), 'open', or
--                 'decided' (item_shares stays as it is)
--   item_picks    who has how many of an open item. item_shares always
--                 follows: see private.spread_item()
-- All of it is read and changed through the functions near the end of this
-- file; only bill_pickings can be read directly, for live updates.
-- ---------------------------------------------------------------------------
create table bill_pickings (
  bill_id uuid primary key references bills(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  link uuid not null default gen_random_uuid() constraint bill_pickings_link_key unique,
  started_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  closed_at timestamptz,
  settled_at timestamptz,
  told_at timestamptz,
  changed_at timestamptz not null default now()
);

create table bill_pickers (
  bill_id uuid not null references bill_pickings(bill_id) on delete cascade,
  member_id uuid not null references group_members(id) on delete cascade,
  started_at timestamptz,
  done_at timestamptz,
  link_key uuid,
  before_link jsonb,
  unsigned boolean not null default false,
  unsigned_before boolean not null default false,
  unsigned_told boolean not null default false,
  primary key (bill_id, member_id)
);

create table picked_items (
  item_id uuid primary key references items(id) on delete cascade,
  bill_id uuid not null references bill_pickings(bill_id) on delete cascade,
  state text not null default 'open' constraint picked_items_state_valid check (state in ('everyone', 'open', 'decided'))
);

create table item_picks (
  item_id uuid not null references picked_items(item_id) on delete cascade,
  member_id uuid not null references group_members(id) on delete cascade,
  units integer not null constraint item_picks_units_positive check (units > 0),
  primary key (item_id, member_id)
);

create index bill_pickings_group_id_idx on bill_pickings (group_id);
create index bill_pickings_started_by_idx on bill_pickings (started_by);
create index bill_pickers_member_id_idx on bill_pickers (member_id);
create index picked_items_bill_id_idx on picked_items (bill_id);
create index item_picks_member_id_idx on item_picks (member_id);

alter table bill_pickings enable row level security;
alter table bill_pickers enable row level security;
alter table picked_items enable row level security;
alter table item_picks enable row level security;

-- Everybody picking their own items: changed by functions only, and the rest of
-- it is only read through them too, since a phone's link_key is in there.
create policy "members can view pickings" on bill_pickings
  for select to authenticated using (private.is_group_member(group_id));

alter table push_outbox drop constraint push_outbox_event_type_valid;
alter table push_outbox add constraint push_outbox_event_type_valid
  check (event_type in ('bill_created', 'payment_recorded', 'recurring_bill_created', 'budget_alert', 'test_push', 'everybody_picked', 'picked_as_you'));

-- ============================================================================
-- Everybody picks their own items (docs/brief/pick-your-own-items.md). First
-- what the functions below share, then the group's own, then the ones that
-- work with only the link. Every change locks the bill, so two phones after
-- the same item take turns, and leaves item_shares complete: what nobody
-- picked is shared by everyone in it until somebody says otherwise.
-- ============================================================================

-- Picked piece by piece: "×6", but not 0.75 kg, nor 500 g.
create function private.is_counted(quantity numeric)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(quantity between 2 and 999 and quantity = trunc(quantity), false);
$$;

-- How many pieces of each open item are still nobody's. An item that isn't
-- counted is one piece.
create function private.picking_left(target_bill_id uuid)
returns table(item_id uuid, units_left integer)
language sql
stable
security definer
set search_path = public
as $$
  select p.item_id,
         case
           when private.is_counted(i.quantity) then greatest(i.quantity::integer - coalesce(sum(k.units), 0)::integer, 0)
           when count(k.member_id) = 0 then 1
           else 0
         end
  from picked_items p
  join items i on i.id = p.item_id
  left join item_picks k on k.item_id = p.item_id
  where p.bill_id = target_bill_id and p.state = 'open'
  group by p.item_id, i.quantity;
$$;

-- Where a bill's picking is: { phase, live, people, done, waiting, left, me }.
-- 'picking' while somebody is waited for, 'checking' while something is left
-- that nobody picked, otherwise 'settled'. Somebody who left the group isn't
-- waited for.
create function private.picking_summary(target_bill_id uuid, my_member_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'phase', case
      when p.settled_at is not null or (l.lines = 0 and (not x.live or w.waiting = 0)) then 'settled'
      when x.live and w.waiting > 0 then 'picking'
      else 'checking'
    end,
    'live', x.live,
    'people', w.people,
    'done', w.done,
    'waiting', w.waiting,
    'left', l.lines,
    'me', (
      select case
        when k.done_at is not null then 'done'
        when exists (
          select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
          where pi.bill_id = target_bill_id and ip.member_id = k.member_id
        ) then 'some'
        else 'none'
      end
      from bill_pickers k where k.bill_id = target_bill_id and k.member_id = my_member_id
    )
  )
  from bill_pickings p
  cross join lateral (
    select p.closed_at is null and p.settled_at is null and now() < p.expires_at as live
  ) x
  cross join lateral (
    select count(*) as people,
           count(*) filter (where k.done_at is not null) as done,
           count(*) filter (where k.done_at is null and gm.active) as waiting
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = p.bill_id
  ) w
  cross join lateral (
    select count(*) as lines from private.picking_left(p.bill_id) where units_left > 0
  ) l
  where p.bill_id = target_bill_id;
$$;

-- Whether a phone with only the link can choose this person: not done, and
-- nobody is picking as them yet. What a member tapped for a guest doesn't
-- count, nor what was picked by an earlier link. Somebody with an account may
-- have tapped it themselves.
create function private.can_claim_picker(k bill_pickers)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select k.done_at is null and gm.active and (
    (k.link_key is null and (gm.user_id is null or k.unsigned))
    or not exists (
      select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
      where pi.bill_id = k.bill_id and ip.member_id = k.member_id
    )
  )
  from group_members gm where gm.id = k.member_id;
$$;

-- The picking as the pages show it. Everything in here is also shown to
-- whoever has the link, signed in or not: nothing about the group, its
-- other bills or anybody's account beyond having one.
create function private.picking_state(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'phase', s.summary->>'phase',
    'live', (s.summary->>'live')::boolean,
    'bill', jsonb_build_object(
      'title', b.title,
      'currency', coalesce(g.currency_code, 'EUR'),
      'total', (select coalesce(sum(i.total_price), 0) from items i where i.bill_id = b.id),
      'payers', (
        select coalesce(jsonb_agg(jsonb_build_object('id', gm.id, 'name', coalesce(pr.display_name, gm.display_name, 'Someone')) order by gm.joined_at, gm.id), '[]'::jsonb)
        from group_members gm
        left join profiles pr on pr.id = gm.user_id
        where case
          when exists (select 1 from bill_payers bp where bp.bill_id = b.id)
            then exists (select 1 from bill_payers bp where bp.bill_id = b.id and bp.member_id = gm.id and bp.amount <> 0)
          else gm.id = b.paid_by
        end
        and gm.group_id = b.group_id
      )
    ),
    'people', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', gm.id,
        'name', coalesce(pr.display_name, gm.display_name, 'Someone'),
        'avatar', coalesce(gm.avatar_icon, pr.default_avatar_icon),
        'account', gm.user_id is not null,
        'active', gm.active,
        'status', case when k.done_at is not null then 'done' when k.started_at is not null then 'picking' else 'none' end,
        'unsigned', k.unsigned,
        'free', private.can_claim_picker(k)
      ) order by gm.joined_at, gm.id), '[]'::jsonb)
      from bill_pickers k
      join group_members gm on gm.id = k.member_id
      left join profiles pr on pr.id = gm.user_id
      where k.bill_id = b.id
    ),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id,
        'name', i.name,
        'price', i.total_price,
        'quantity', i.quantity,
        'state', pi.state,
        'picks', (select coalesce(jsonb_object_agg(ip.member_id, ip.units), '{}'::jsonb) from item_picks ip where ip.item_id = i.id),
        'shares', case when pi.state = 'decided' then
          (select coalesce(jsonb_object_agg(sh.member_id, sh.shares), '{}'::jsonb) from item_shares sh where sh.item_id = i.id)
          else '{}'::jsonb end
      ) order by i.created_at, i.ctid), '[]'::jsonb)
      from picked_items pi
      join items i on i.id = pi.item_id
      where pi.bill_id = b.id
    )
  )
  from bills b
  join groups g on g.id = b.group_id
  cross join lateral (select private.picking_summary(b.id) as summary) s
  where b.id = target_bill_id and s.summary is not null;
$$;

-- Writes what was picked of an item into item_shares. With n people, somebody
-- who has k pieces of an item of which l are left gets k * n + l shares: their
-- own pieces, and a part of the rest like everyone else. Only what's
-- different is written, so nobody's page reloads for nothing.
create function private.spread_item(target_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid;
  the_state text;
  counted boolean;
  people integer;
  taken integer;
  rest integer := 0;
begin
  select p.bill_id, p.state, private.is_counted(i.quantity), (select coalesce(sum(k.units), 0) from item_picks k where k.item_id = i.id)
    into the_bill_id, the_state, counted, taken
    from picked_items p join items i on i.id = p.item_id
    where p.item_id = target_item_id;
  if not found or the_state = 'decided' then
    return;
  end if;
  select count(*) into people from bill_pickers where bill_id = the_bill_id;
  if the_state = 'open' and counted then
    select l.units_left into rest from private.picking_left(the_bill_id) l where l.item_id = target_item_id;
  end if;

  with wanted as (
    select k.member_id, case
      when the_state = 'everyone' or taken = 0 then 1
      when not counted then (ip.units is not null)::integer
      when rest = 0 then coalesce(ip.units, 0)
      else coalesce(ip.units, 0) * people + rest
    end as shares
    from bill_pickers k
    left join item_picks ip on ip.item_id = target_item_id and ip.member_id = k.member_id
    where k.bill_id = the_bill_id
  ),
  gone as (
    delete from item_shares s
      where s.item_id = target_item_id
        and not exists (select 1 from wanted w where w.member_id = s.member_id and w.shares > 0)
  )
  insert into item_shares (item_id, member_id, shares)
    select target_item_id, w.member_id, w.shares from wanted w where w.shares > 0
    on conflict (item_id, member_id) do update set shares = excluded.shares
      where item_shares.shares <> excluded.shares;
end;
$$;

-- After any change: settled for good once nothing is left to do, and when the
-- last one is done (`actor`), a notification for everybody else, once. One
-- that hasn't gone out yet when somebody goes on picking is taken back.
create function private.picking_changed(target_bill_id uuid, actor uuid default auth.uid())
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  now_at jsonb;
  p bill_pickings%rowtype;
begin
  -- Its items go with a bill that's deleted, or a whole group.
  if not exists (select 1 from bills where id = target_bill_id) then
    return;
  end if;
  select * into p from bill_pickings where bill_id = target_bill_id for no key update;
  if not found then
    return;
  end if;
  -- Only now: whoever had it until here may have changed the last thing.
  now_at := private.picking_summary(target_bill_id);
  if now_at->>'phase' = 'picking' then
    delete from push_outbox where event_type = 'everybody_picked' and entity_id = target_bill_id
      and target_user_id is null and processed_at is null and locked_at is null;
    if found then
      p.told_at := null;
    end if;
  elsif p.settled_at is null and p.told_at is null and (now_at->>'live')::boolean then
    insert into push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
      values ('everybody_picked', p.group_id, actor, target_bill_id, now() + interval '15 seconds')
      on conflict do nothing;
    p.told_at := now();
  end if;
  update bill_pickings set
    changed_at = clock_timestamp(),
    told_at = p.told_at,
    settled_at = case when now_at->>'phase' = 'settled' then coalesce(settled_at, now()) else settled_at end
    where bill_id = target_bill_id;
end;
$$;

-- Everybody who changes who had what on a bill takes turns here, until the
-- end of the transaction. Not "for update": that would also hold up
-- everything that only points at the bill. Its items can't be removed
-- meanwhile either: who removes one has it locked before anything here runs,
-- so waiting for that has to come before the rest (keep_picking).
create function private.take_turns(target_bill_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from bills where id = target_bill_id for no key update;
  perform 1 from items where bill_id = target_bill_id order by id for key share;
end;
$$;

-- The same for somebody of the group, with the picking.
create function private.hold_picking(target_bill_id uuid)
returns bill_pickings
language plpgsql
security definer
set search_path = public
as $$
declare
  p bill_pickings%rowtype;
begin
  perform private.take_turns(target_bill_id);
  select * into p from bill_pickings where bill_id = target_bill_id;
  if p.bill_id is null or not private.is_group_member(p.group_id) then
    raise exception 'Nobody is picking on this bill';
  end if;
  return p;
end;
$$;

-- How many pieces of an item somebody has now. More than there are gives them
-- what's left. Anything changed means they aren't done. Says whether it did.
create function private.put_pick(target_bill_id uuid, target_item_id uuid, person_id uuid, units integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  the_quantity numeric;
  others integer;
  before integer;
  wanted integer := greatest(coalesce(units, 0), 0);
begin
  if not exists (select 1 from bill_pickers where bill_id = target_bill_id and member_id = person_id) then
    raise exception 'That person isn''t on this bill';
  end if;
  select i.quantity into the_quantity
    from picked_items p join items i on i.id = p.item_id
    where p.item_id = target_item_id and p.bill_id = target_bill_id and p.state = 'open';
  if not found then
    raise exception 'That item can''t be picked';
  end if;

  select coalesce(sum(k.units) filter (where k.member_id <> person_id), 0), coalesce(sum(k.units) filter (where k.member_id = person_id), 0)
    into others, before
    from item_picks k where k.item_id = target_item_id;
  if private.is_counted(the_quantity) then
    wanted := least(wanted, greatest(the_quantity::integer - others, 0));
  else
    wanted := least(wanted, 1);
  end if;
  if wanted = before then
    return false;
  end if;

  if wanted = 0 then
    delete from item_picks k where k.item_id = target_item_id and k.member_id = person_id;
  else
    insert into item_picks as k (item_id, member_id, units) values (target_item_id, person_id, wanted)
      on conflict (item_id, member_id) do update set units = excluded.units;
  end if;
  update bill_pickers set started_at = coalesce(started_at, now()), done_at = null
    where bill_id = target_bill_id and member_id = person_id;
  perform private.spread_item(target_item_id);
  return true;
end;
$$;

-- No phone picks as this person by link any longer, and nothing of theirs is
-- unsigned. A notification about it that hasn't gone out yet is taken back.
create function private.let_go_of_picker(target_bill_id uuid, person_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from push_outbox o using group_members gm
    where gm.id = person_id and o.target_user_id = gm.user_id
      and o.event_type = 'picked_as_you' and o.entity_id = target_bill_id
      and o.processed_at is null and o.locked_at is null;
  update bill_pickers set link_key = null, before_link = null, unsigned_before = false, unsigned = false,
      unsigned_told = unsigned_told and not found
    where bill_id = target_bill_id and member_id = person_id;
end;
$$;

-- The same once somebody with an account has picked or confirmed for
-- themselves, signed in.
create function private.take_over_picker(target_bill_id uuid, person_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select private.let_go_of_picker(k.bill_id, k.member_id)
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = target_bill_id and k.member_id = person_id
      and gm.user_id = auth.uid() and (k.unsigned or k.link_key is not null);
$$;

-- The same picking, for the group: with its link, while that works.
create function private.picking_for_group(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_state(target_bill_id) || jsonb_build_object(
    'link', case when p.closed_at is null and p.settled_at is null and now() < p.expires_at then p.link end,
    'expires_at', p.expires_at
  )
  from bill_pickings p where p.bill_id = target_bill_id;
$$;

-- null without one. Also null for a bill that isn't the caller's to see.
create function public.get_picking(target_bill_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_for_group(p.bill_id) from bill_pickings p
  where p.bill_id = target_bill_id and private.is_group_member(p.group_id);
$$;

-- Starts it, or starts it again with a new link. Of a bill that isn't settled
-- yet the picks stay. Otherwise they start from who shares each item now: one
-- that only some of them share is theirs already, and one that's split in some
-- other way by hand is left as it is.
create function public.start_picking(target_bill_id uuid, person_ids uuid[], everyone_item_ids uuid[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill bills%rowtype;
  people uuid[];
  goes_on boolean;
  sharing integer; -- how many people were on the bill until now
  line record;
  the_state text;
begin
  perform private.take_turns(target_bill_id);
  select * into the_bill from bills where id = target_bill_id;
  if not found or not private.is_group_member(the_bill.group_id) then
    raise exception 'Bill not found';
  end if;
  if exists (select 1 from groups where id = the_bill.group_id and is_personal) then
    raise exception 'There is nobody to pick with in the Personal space';
  end if;
  if not exists (select 1 from items where bill_id = target_bill_id)
    or exists (select 1 from items where bill_id = target_bill_id and jsonb_array_length(coalesce(set_aside, '[]'::jsonb)) > 0) then
    raise exception 'This bill lists no items to pick';
  end if;
  select array_agg(gm.id) into people from group_members gm
    where gm.group_id = the_bill.group_id and gm.id = any(person_ids)
      and (gm.active or exists (select 1 from bill_pickers k where k.bill_id = target_bill_id and k.member_id = gm.id));
  if coalesce(cardinality(people), 0) < 2 then
    raise exception 'At least two people are needed to pick';
  end if;

  goes_on := coalesce(private.picking_summary(target_bill_id)->>'phase' <> 'settled', false);
  if not goes_on then
    delete from bill_pickings where bill_id = target_bill_id;
    insert into bill_pickings (bill_id, group_id, started_by) values (target_bill_id, the_bill.group_id, auth.uid());
  else
    update bill_pickings set link = gen_random_uuid(), started_by = auth.uid(),
      expires_at = now() + interval '7 days', closed_at = null
      where bill_id = target_bill_id;
    -- No phone can use its key with the new link.
    update bill_pickers set link_key = null, before_link = null, unsigned_before = false where bill_id = target_bill_id;
    delete from item_picks k using picked_items p
      where p.item_id = k.item_id and p.bill_id = target_bill_id and k.member_id <> all(people);
    delete from bill_pickers where bill_id = target_bill_id and member_id <> all(people);
  end if;
  insert into bill_pickers (bill_id, member_id) select target_bill_id, unnest(people) on conflict do nothing;

  select count(distinct s.member_id) into sharing
    from item_shares s join items i on i.id = s.item_id where i.bill_id = target_bill_id;
  for line in
    select i.id, private.is_counted(i.quantity) as counted, i.quantity, p.state,
           coalesce(s.sharers, 0) as sharers, coalesce(s.outside, 0) as outside, s.total, s.even, s.whole
    from items i
    left join picked_items p on p.item_id = i.id
    left join lateral (
      select count(*) as sharers, count(*) filter (where sh.member_id <> all(people)) as outside,
             sum(sh.shares) as total, min(sh.shares) = max(sh.shares) as even, bool_and(sh.shares = trunc(sh.shares)) as whole
      from item_shares sh where sh.item_id = i.id
    ) s on true
    where i.bill_id = target_bill_id
  loop
    if line.id = any(everyone_item_ids) then
      the_state := 'everyone';
    elsif line.state is not null then
      the_state := case when line.state = 'everyone' then 'open' else line.state end;
    -- Shared by everybody: nobody has said yet who had it. Somebody who's
    -- only just been added doesn't change that.
    elsif line.sharers = 0 or line.outside > 0 or (line.even and line.sharers in (cardinality(people), sharing)) then
      the_state := 'open';
    elsif line.counted and line.whole and line.total = line.quantity then
      the_state := 'units';
    elsif not line.counted and line.even then
      the_state := 'ones';
    else
      the_state := 'decided';
    end if;

    insert into picked_items (item_id, bill_id, state)
      values (line.id, target_bill_id, case when the_state in ('units', 'ones') then 'open' else the_state end)
      on conflict (item_id) do update set state = excluded.state;
    if the_state in ('units', 'ones') then
      insert into item_picks (item_id, member_id, units)
        select line.id, sh.member_id, case when the_state = 'units' then sh.shares::integer else 1 end
        from item_shares sh where sh.item_id = line.id;
    elsif the_state <> 'open' then
      delete from item_picks where item_id = line.id;
    end if;
    perform private.spread_item(line.id);
  end loop;
  if not exists (select 1 from picked_items where bill_id = target_bill_id and state = 'open') then
    raise exception 'Leave at least one item to pick';
  end if;

  -- Whoever is waited for now makes it worth telling everybody again.
  update bill_pickings set told_at = null
    where bill_id = target_bill_id and private.picking_summary(target_bill_id)->>'phase' = 'picking';
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Somebody of the group who wasn't on it yet, like a guest just added.
create function public.add_to_picking(target_bill_id uuid, person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p bill_pickings%rowtype := private.hold_picking(target_bill_id);
begin
  if private.picking_summary(target_bill_id)->>'phase' = 'settled' then
    raise exception 'This bill is settled';
  end if;
  insert into bill_pickers (bill_id, member_id)
    select target_bill_id, gm.id from group_members gm
    where gm.id = person_id and gm.group_id = p.group_id and gm.active
    on conflict do nothing;
  if not found then
    return private.picking_for_group(target_bill_id);
  end if;
  perform private.spread_item(pi.item_id) from picked_items pi where pi.bill_id = target_bill_id;
  update bill_pickings set told_at = null where bill_id = target_bill_id;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Turns the link off. What nobody picked is there to be checked.
create function public.stop_picking(target_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  update bill_pickings set closed_at = coalesce(closed_at, now()) where bill_id = target_bill_id;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Anybody in the group can pick for anybody on the bill.
create function public.set_pick(target_bill_id uuid, target_item_id uuid, person_id uuid, units integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  if not (private.picking_summary(target_bill_id)->>'live')::boolean then
    raise exception 'Picking is over on this bill';
  end if;
  perform private.put_pick(target_bill_id, target_item_id, person_id, units);
  perform private.take_over_picker(target_bill_id, person_id);
  -- Not the phone's own, so it stays if that turns out to be somebody else.
  update bill_pickers k set before_link = (k.before_link - target_item_id::text) || (
      select coalesce(jsonb_object_agg(ip.item_id, ip.units), '{}'::jsonb) from item_picks ip
      where ip.item_id = target_item_id and ip.member_id = person_id
    )
    where k.bill_id = target_bill_id and k.member_id = person_id and k.before_link is not null;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Done, or not (any more). Afterwards too, somebody can still say that what
-- was picked for them without signing in is right.
create function public.set_picking_done(target_bill_id uuid, person_id uuid, is_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.hold_picking(target_bill_id);
  if not exists (select 1 from bill_pickers where bill_id = target_bill_id and member_id = person_id) then
    raise exception 'That person isn''t on this bill';
  end if;
  perform private.take_over_picker(target_bill_id, person_id);
  if (private.picking_summary(target_bill_id)->>'live')::boolean then
    update bill_pickers set started_at = coalesce(started_at, now()), done_at = case when is_done then coalesce(done_at, now()) end
      where bill_id = target_bill_id and member_id = person_id;
  elsif not is_done then
    raise exception 'Picking is over on this bill';
  end if;
  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- What nobody picked: it was for everyone (without person_ids), or those
-- people had it. Of a counted item only the pieces that are left. One that
-- somebody else settled meanwhile stays as they said.
create function public.settle_left(target_bill_id uuid, item_ids uuid[], person_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  line record;
  people uuid[];
begin
  perform private.hold_picking(target_bill_id);
  if private.picking_summary(target_bill_id)->>'phase' = 'picking' then
    raise exception 'Somebody is still picking';
  end if;
  if person_ids is not null then
    select array_agg(k.member_id) into people from bill_pickers k
      where k.bill_id = target_bill_id and k.member_id = any(person_ids);
    if coalesce(cardinality(people), 0) = 0 or cardinality(people) < (select count(distinct x) from unnest(person_ids) x) then
      raise exception 'That person isn''t on this bill';
    end if;
  end if;

  for line in
    select l.item_id, l.units_left, private.is_counted(i.quantity) as counted,
           exists (select 1 from item_picks k where k.item_id = l.item_id) as started
    from private.picking_left(target_bill_id) l
    join items i on i.id = l.item_id
    where l.units_left > 0 and l.item_id = any(item_ids)
  loop
    if people is null then
      -- Partly taken, the shares already say so: everyone has a part of the rest.
      update picked_items set state = case when line.started then 'decided' else 'everyone' end where item_id = line.item_id;
      delete from item_picks where item_id = line.item_id;
      perform private.spread_item(line.item_id);
    elsif line.counted then
      update picked_items set state = 'decided' where item_id = line.item_id;
      delete from item_shares where item_id = line.item_id;
      insert into item_shares (item_id, member_id, shares)
        select line.item_id, k.member_id,
               coalesce(ip.units, 0) * cardinality(people) + case when k.member_id = any(people) then line.units_left else 0 end
        from bill_pickers k
        left join item_picks ip on ip.item_id = line.item_id and ip.member_id = k.member_id
        where k.bill_id = target_bill_id and (ip.units is not null or k.member_id = any(people));
      delete from item_picks where item_id = line.item_id;
    else
      insert into item_picks (item_id, member_id, units) select line.item_id, x, 1 from unnest(people) x;
      perform private.spread_item(line.item_id);
    end if;
  end loop;

  perform private.picking_changed(target_bill_id);
  return private.picking_for_group(target_bill_id);
end;
$$;

-- Whether an item by this name was for everyone the last time the group picked
-- one, so it can be ticked again: [{ name, printed_name, everyone }].
create function public.get_usual_for_everyone(target_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'printed_name', l.printed_name, 'everyone', l.everyone) order by l.changed_at desc), '[]'::jsonb)
  from (
    select * from (
      select distinct on (lower(btrim(i.name))) i.name, i.printed_name, pi.state = 'everyone' as everyone, p.changed_at
      from bill_pickings p
      join picked_items pi on pi.bill_id = p.bill_id
      join items i on i.id = pi.item_id
      where p.group_id = target_group_id and private.is_group_member(target_group_id)
      order by lower(btrim(i.name)), p.changed_at desc
    ) latest
    order by changed_at desc
    limit 1000
  ) l;
$$;

-- The group's bills that aren't settled: what somebody owes can still change.
create function public.get_unfinished_bills(target_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title) order by b.created_at desc), '[]'::jsonb)
  from bill_pickings p
  join bills b on b.id = p.bill_id
  where p.group_id = target_group_id and p.settled_at is null and private.is_group_member(target_group_id)
    and private.picking_summary(p.bill_id)->>'phase' <> 'settled';
$$;

-- ---------------------------------------------------------------------------
-- By link, also signed out. Whoever has it sees that one bill, and can only
-- pick as one person nobody is picking as. A link that's unknown, off or too
-- old answers null, all the same.
-- ---------------------------------------------------------------------------

-- The bill a link opens, or null.
create function private.linked_bill(link_token uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select bill_id from bill_pickings where link = link_token and closed_at is null and now() < expires_at;
$$;

-- What a phone with the link sees. `picker_key` says who it picks as. Once
-- it's settled only their own part is left to see.
create function private.picking_by_link(the_bill_id uuid, picker_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  state jsonb := private.picking_state(the_bill_id);
  my_id uuid;
  result jsonb;
begin
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  result := jsonb_build_object('me', my_id, 'member', (
    select jsonb_build_object('group_id', p.group_id, 'bill_id', p.bill_id)
    from bill_pickings p
    where p.bill_id = the_bill_id and auth.uid() is not null and private.is_group_member(p.group_id)
  ));
  if state->>'phase' <> 'settled' then
    return result || jsonb_build_object('picking', state);
  end if;
  result := result || jsonb_build_object('settled', true);
  if my_id is null then
    return result;
  end if;
  return result || jsonb_build_object(
    'title', state->'bill'->'title',
    'currency', state->'bill'->'currency',
    'payers', state->'bill'->'payers',
    'name', (select person->'name' from jsonb_array_elements(state->'people') person where person->>'id' = my_id::text),
    'part', (
      select coalesce(round(sum(i.total_price * s.shares / t.total), 2), 0)
      from items i
      join item_shares s on s.item_id = i.id and s.member_id = my_id
      cross join lateral (select sum(x.shares) as total from item_shares x where x.item_id = i.id) t
      where i.bill_id = the_bill_id
    )
  );
end;
$$;

-- Tells somebody with an account that their items are picked without signing
-- in, once a picking.
create function private.picked_unsigned(the_bill_id uuid, person_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  the_user_id uuid;
  told boolean;
begin
  select gm.user_id, k.unsigned_told into the_user_id, told
    from bill_pickers k join group_members gm on gm.id = k.member_id
    where k.bill_id = the_bill_id and k.member_id = person_id and not k.unsigned
      and gm.user_id is not null and gm.user_id is distinct from auth.uid();
  if not found then
    return;
  end if;
  update bill_pickers set unsigned = true, unsigned_told = true
    where bill_id = the_bill_id and member_id = person_id;
  if not told then
    insert into push_outbox (event_type, group_id, target_user_id, entity_id, deliver_after)
      select 'picked_as_you', p.group_id, the_user_id, the_bill_id, now() + interval '2 minutes'
      from bill_pickings p where p.bill_id = the_bill_id
      on conflict do nothing;
  end if;
end;
$$;

create function public.open_pick_link(link_token uuid, picker_key uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select private.picking_by_link(x.id, picker_key) from private.linked_bill(link_token) x(id) where x.id is not null;
$$;

-- "I'm Franco": the phone gets a key to pick as him from now on. Without a
-- `key` in the answer somebody else already is. What was picked for them before,
-- by a member or with an earlier link, is remembered for leave_pick_link().
create function public.claim_pick_link(link_token uuid, person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  new_key uuid := gen_random_uuid();
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  update bill_pickers k set link_key = new_key, started_at = coalesce(started_at, now()),
      unsigned_before = case when k.before_link is null then k.unsigned else k.unsigned_before end,
      before_link = coalesce(k.before_link, (
        select jsonb_object_agg(ip.item_id, ip.units)
        from item_picks ip join picked_items pi on pi.item_id = ip.item_id
        where pi.bill_id = the_bill_id and ip.member_id = person_id
      ), '{}'::jsonb)
    where k.bill_id = the_bill_id and k.member_id = person_id and private.can_claim_picker(k)
      and private.picking_summary(the_bill_id)->>'phase' <> 'settled';
  if not found then
    return private.picking_by_link(the_bill_id, null);
  end if;
  perform private.picking_changed(the_bill_id);
  return private.picking_by_link(the_bill_id, new_key) || jsonb_build_object('key', new_key);
end;
$$;

-- With a key that isn't valid (any more) the three below change nothing, and
-- the answer has no `me`.
create function public.pick_by_link(link_token uuid, picker_key uuid, target_item_id uuid, units integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    if private.put_pick(the_bill_id, target_item_id, my_id, units) then
      perform private.picked_unsigned(the_bill_id, my_id);
      perform private.picking_changed(the_bill_id);
    end if;
  end if;
  return private.picking_by_link(the_bill_id, picker_key);
end;
$$;

create function public.finish_by_link(link_token uuid, picker_key uuid, is_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id into my_id from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    update bill_pickers set done_at = case when is_done then now() end
      where bill_id = the_bill_id and member_id = my_id and (done_at is not null) <> coalesce(is_done, false);
    if found then
      if is_done then
        perform private.picked_unsigned(the_bill_id, my_id);
      end if;
      -- Somebody with an account was the last one, signed in or not.
      perform private.picking_changed(the_bill_id, coalesce((select user_id from group_members where id = my_id), auth.uid()));
    end if;
  end if;
  return private.picking_by_link(the_bill_id, picker_key);
end;
$$;

-- "Not you?": everything this phone picked as that person goes, and the name
-- is free. What they had before comes back, as far as it's still there, and is
-- still unsigned if it was.
create function public.leave_pick_link(link_token uuid, picker_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  the_bill_id uuid := private.linked_bill(link_token);
  my_id uuid;
  before jsonb;
  still_unsigned boolean;
  has_picks boolean;
  line uuid;
begin
  perform private.take_turns(the_bill_id);
  if private.linked_bill(link_token) is null then
    return null;
  end if;
  select member_id, coalesce(before_link, '{}'::jsonb), unsigned_before into my_id, before, still_unsigned
    from bill_pickers where bill_id = the_bill_id and link_key = picker_key;
  if my_id is not null and private.picking_summary(the_bill_id)->>'phase' <> 'settled' then
    for line in select item_id from picked_items where bill_id = the_bill_id and state = 'open' loop
      perform private.put_pick(the_bill_id, line, my_id, coalesce((before->>line::text)::integer, 0));
    end loop;
    has_picks := exists (
      select 1 from item_picks ip join picked_items pi on pi.item_id = ip.item_id
      where pi.bill_id = the_bill_id and ip.member_id = my_id
    );
    update bill_pickers set done_at = null, started_at = case when has_picks then started_at end
      where bill_id = the_bill_id and member_id = my_id;
    if still_unsigned and has_picks then
      update bill_pickers set link_key = null, before_link = null, unsigned_before = false
        where bill_id = the_bill_id and member_id = my_id;
    else
      perform private.let_go_of_picker(the_bill_id, my_id);
    end if;
    perform private.picking_changed(the_bill_id);
  end if;
  return private.picking_by_link(the_bill_id, null);
end;
$$;

-- An item added while it isn't settled can be picked like the others, and is
-- everybody's at first. A corrected quantity changes what's left, and so does
-- an item that's removed, which can be the last thing to settle. Once the
-- items are one amount instead (set_items_aside) there's nothing to pick.
create function private.keep_picking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  line items%rowtype := case when tg_op = 'DELETE' then old else new end;
begin
  if not exists (select 1 from bill_pickings where bill_id = line.bill_id) then
    return line;
  end if;
  if tg_op = 'DELETE' then
    -- Not the bill: whoever holds that waits for this item (take_turns). Two
    -- who remove the last ones take turns here.
    perform 1 from bill_pickings where bill_id = line.bill_id for no key update;
  else
    perform 1 from bills where id = line.bill_id for no key update;
  end if;
  if tg_when = 'BEFORE' then
    -- What's settled by now stays so.
    if tg_op = 'UPDATE' and private.picking_summary(line.bill_id)->>'phase' = 'settled' then
      perform private.picking_changed(line.bill_id);
    end if;
    return line;
  end if;
  if tg_op = 'INSERT' and jsonb_array_length(coalesce(line.set_aside, '[]'::jsonb)) > 0 then
    delete from bill_pickings where bill_id = line.bill_id;
    return null;
  end if;
  if tg_op = 'INSERT' and private.picking_summary(line.bill_id)->>'phase' <> 'settled' then
    insert into picked_items (item_id, bill_id) values (line.id, line.bill_id) on conflict do nothing;
    perform private.spread_item(line.id);
  -- With the new quantity there may be nothing left, and then this settles it.
  elsif tg_op = 'UPDATE' and exists (select 1 from bill_pickings where bill_id = line.bill_id and settled_at is null) then
    perform private.spread_item(line.id);
  end if;
  perform private.picking_changed(line.bill_id);
  return null;
end;
$$;

-- First of all, before what else an item's triggers hold.
create trigger trg_keep_picking_added_first
  before insert on public.items
  for each row execute function private.keep_picking();

create trigger trg_keep_picking_added
  after insert on public.items
  for each row execute function private.keep_picking();

create trigger trg_keep_picking_quantity_first
  before update of quantity on public.items
  for each row when (old.quantity is distinct from new.quantity)
  execute function private.keep_picking();

create trigger trg_keep_picking_quantity
  after update of quantity on public.items
  for each row when (old.quantity is distinct from new.quantity)
  execute function private.keep_picking();

create trigger trg_keep_picking_removed
  after delete on public.items
  for each row execute function private.keep_picking();

-- Somebody who leaves the group isn't waited for any more, and is again once
-- they're back.
create function private.keep_picking_people()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  line uuid;
begin
  for line in
    select p.bill_id from bill_pickings p join bill_pickers k on k.bill_id = p.bill_id
    where k.member_id = new.id and p.settled_at is null order by p.bill_id
  loop
    perform 1 from bills where id = line for no key update;
    perform private.picking_changed(line);
  end loop;
  return null;
end;
$$;

create trigger trg_keep_picking_people
  after update of active on public.group_members
  for each row when (old.active is distinct from new.active)
  execute function private.keep_picking_people();

-- Only for the functions above: nobody calls these directly.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname in (
      'is_counted', 'picking_left', 'picking_summary', 'can_claim_picker', 'picking_state', 'spread_item',
      'picking_changed', 'hold_picking', 'put_pick', 'take_over_picker', 'picking_for_group', 'linked_bill',
      'picking_by_link', 'picked_unsigned', 'let_go_of_picker', 'take_turns', 'keep_picking', 'keep_picking_people'
    )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.signature);
  end loop;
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
    ),
    -- Only the bills still being picked have this.
    pickings as (
      select p.bill_id, private.picking_summary(p.bill_id, (
        select gm.id from group_members gm where gm.group_id = target_group_id and gm.user_id = auth.uid()
      )) as picking
      from bill_pickings p
      join gb on gb.id = p.bill_id
      where p.settled_at is null
    )
    select coalesce(
      jsonb_agg(
        to_jsonb(gb) || jsonb_build_object(
          'items', coalesce(bi.items, '[]'::jsonb),
          'bill_payers', coalesce(p.bill_payers, '[]'::jsonb)
        ) || case when pk.picking->>'phase' <> 'settled' then jsonb_build_object('picking', pk.picking - 'live') else '{}'::jsonb end
        order by gb.created_at desc, gb.id desc
      ),
      '[]'::jsonb
    )
    from gb
    left join bill_items bi on bi.bill_id = gb.id
    left join payers p on p.bill_id = gb.id
    left join pickings pk on pk.bill_id = gb.id
  );
end;
$$;

create or replace function private.member_has_history(target_member_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return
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
    )
    or exists(
      select 1 from bill_pickers k join bill_pickings p on p.bill_id = k.bill_id
      where k.member_id = target_member_id and p.settled_at is null
        and private.picking_summary(p.bill_id)->>'phase' <> 'settled'
    );
end;
$$;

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
  if public.get_picking(target_bill_id)->>'phase' <> 'settled' then
    raise exception 'People are still picking their items on this bill';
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

-- Signed in, all of it. Signed out, only the five at the end.
revoke execute on function public.get_picking(uuid) from public, anon;
grant execute on function public.get_picking(uuid) to authenticated;
revoke execute on function public.start_picking(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.start_picking(uuid, uuid[], uuid[]) to authenticated;
revoke execute on function public.add_to_picking(uuid, uuid) from public, anon;
grant execute on function public.add_to_picking(uuid, uuid) to authenticated;
revoke execute on function public.stop_picking(uuid) from public, anon;
grant execute on function public.stop_picking(uuid) to authenticated;
revoke execute on function public.set_pick(uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.set_pick(uuid, uuid, uuid, integer) to authenticated;
revoke execute on function public.set_picking_done(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_picking_done(uuid, uuid, boolean) to authenticated;
revoke execute on function public.settle_left(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.settle_left(uuid, uuid[], uuid[]) to authenticated;
revoke execute on function public.get_usual_for_everyone(uuid) from public, anon;
grant execute on function public.get_usual_for_everyone(uuid) to authenticated;
revoke execute on function public.get_unfinished_bills(uuid) from public, anon;
grant execute on function public.get_unfinished_bills(uuid) to authenticated;
revoke execute on function public.open_pick_link(uuid, uuid) from public, anon;
grant execute on function public.open_pick_link(uuid, uuid) to authenticated;
revoke execute on function public.claim_pick_link(uuid, uuid) from public, anon;
grant execute on function public.claim_pick_link(uuid, uuid) to authenticated;
revoke execute on function public.pick_by_link(uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.pick_by_link(uuid, uuid, uuid, integer) to authenticated;
revoke execute on function public.finish_by_link(uuid, uuid, boolean) from public, anon;
grant execute on function public.finish_by_link(uuid, uuid, boolean) to authenticated;
revoke execute on function public.leave_pick_link(uuid, uuid) from public, anon;
grant execute on function public.leave_pick_link(uuid, uuid) to authenticated;

revoke all on table public.bill_pickings from public, anon, authenticated;
grant select on table public.bill_pickings to authenticated;
revoke all on table public.bill_pickers from public, anon, authenticated;
revoke all on table public.picked_items from public, anon, authenticated;
revoke all on table public.item_picks from public, anon, authenticated;

-- The only functions that can be called signed out: what the link of a bill
-- that's being picked needs. Each one checks the link, and the phone's key.
grant execute on function public.open_pick_link(uuid, uuid) to anon;
grant execute on function public.claim_pick_link(uuid, uuid) to anon;
grant execute on function public.pick_by_link(uuid, uuid, uuid, integer) to anon;
grant execute on function public.finish_by_link(uuid, uuid, boolean) to anon;
grant execute on function public.leave_pick_link(uuid, uuid) to anon;

-- Live updates on everyone's phone.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'bill_pickings') then
    alter publication supabase_realtime add table public.bill_pickings;
  end if;
end;
$$;
