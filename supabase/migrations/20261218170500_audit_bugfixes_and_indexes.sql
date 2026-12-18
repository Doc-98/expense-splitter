-- ============================================================================
-- Audit fixes: three gaps found reviewing the schema. Additive only —
-- nothing is dropped; the two functions are replaced in place.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. A real account's membership only goes active/inactive through the
-- functions built for it. The update policy on group_members lets you edit
-- your own row (for your avatar), and the column grant includes `active`
-- (for archiving guests), so a member could set their own active = false
-- directly — leaving without remove_group_member()'s departure snapshot or
-- admin hand-over, and a group whose admin did that kept pointing at an
-- inactive admin. This trigger stops the API roles changing `active` on a
-- row that belongs to an account. Guests (user_id is null) are untouched,
-- so archiving and restoring them works as before. remove_group_member(),
-- join_group_by_code() and claim_guest_profile() are SECURITY DEFINER, so
-- inside them current_user is the function owner, not 'authenticated',
-- and they pass.
-- ----------------------------------------------------------------------------
create or replace function public.guard_member_active_change()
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

revoke execute on function public.guard_member_active_change() from public, anon, authenticated;

create or replace trigger guard_member_active_change
  before update of active on group_members
  for each row execute function public.guard_member_active_change();

-- ----------------------------------------------------------------------------
-- 2. Subscriptions only split between people still in the group. A
-- template keeps the member ids it was saved with; once one of them left,
-- each new occurrence still gave them a share, and once all of them had
-- left it created an item with no shares at all — crediting the payer with
-- money nobody owed. Now each occurrence is split between the template's
-- members who are still active, and when none are, no bill is created
-- (the due date still moves on, so the template doesn't pile up a backlog
-- that would all land at once if someone rejoined). And a subscription
-- whose payer has left is paused rather than generated: each new bill
-- would otherwise credit someone whose balance was frozen when they left.
-- ----------------------------------------------------------------------------
create or replace function public.generate_due_recurring_bills(target_group_id uuid default null)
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
    select * from recurring_bills
    where active
      and next_due_date <= today
      and (target_group_id is null or group_id = target_group_id)
    order by id
    for update skip locked
  loop
    -- A payer who has left the group would keep being credited for bills
    -- after their balance was frozen on leaving, so the subscription is
    -- paused instead (the same switch as Group Settings' Pause). Resuming
    -- it without choosing a new payer just pauses it again here.
    if t.paid_by is not null and not exists (
      select 1 from group_members gm
      where gm.id = t.paid_by and gm.group_id = t.group_id and gm.active
    ) then
      update recurring_bills set active = false where id = t.id;
      continue;
    end if;

    select coalesce(array_agg(distinct gm.id), '{}'::uuid[]) into split_ids
      from group_members gm
      where gm.group_id = t.group_id
        and gm.active
        and gm.id = any(coalesce(t.split_member_ids, '{}'::uuid[]));

    due := t.next_due_date;
    occurrences := 0;
    -- The cap only guards against corrupted data looping forever.
    while due is not null and due <= today and occurrences < 1000 loop
      if cardinality(split_ids) > 0 then
        insert into bills (group_id, title, note, paid_by, category_id, default_buyer_ids,
                           recurring_bill_id, created_by, created_at)
        values (t.group_id, t.title, t.note, t.paid_by, t.category_id, split_ids,
                t.id, t.created_by, due::timestamp at time zone 'Europe/Rome')
        returning id into new_bill_id;

        insert into items (bill_id, name, unit_price, quantity, total_price, category_id)
        values (new_bill_id, t.title, t.amount, 1, t.amount, t.category_id)
        returning id into new_item_id;

        insert into item_shares (item_id, member_id, shares)
        select new_item_id, member_id, 1
        from unnest(split_ids) as member_id;

        created := created + 1;
      end if;

      due := public.recurring_next_due(due, t.frequency, t.day_of_month);
      occurrences := occurrences + 1;
    end loop;

    update recurring_bills set next_due_date = due where id = t.id;
  end loop;

  return created;
end;
$$;

-- Same privileges as before: only the hourly job (and
-- process_due_recurring_bills, which checks membership) runs it.
revoke execute on function public.generate_due_recurring_bills(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Indexes for lookups that were scanning whole tables: a subscription's
-- occurrences (countRecurringBillOccurrences, deleting a subscription with
-- its bills), the hourly job's "what's due" scan, deleting a category or a
-- member a subscription points at, and opening a guest's claim link.
-- ----------------------------------------------------------------------------
create index if not exists bills_recurring_bill_id_idx on bills (recurring_bill_id) where recurring_bill_id is not null;
create index if not exists recurring_bills_category_id_idx on recurring_bills (category_id) where category_id is not null;
create index if not exists recurring_bills_paid_by_idx on recurring_bills (paid_by);
create index if not exists recurring_bills_next_due_date_idx on recurring_bills (next_due_date) where active;
create index if not exists group_members_claim_token_idx on group_members (claim_token) where claim_token is not null;
