-- Roadmap Section 4b — Shared Group Budgets.
-- Adds an opt-in admin-controlled toggle on groups (off by default) and a
-- group_budgets table tracked against the group's total spending, separate
-- from personal spending_thresholds. Strictly additive and idempotent.

alter table public.groups
  add column if not exists group_budgets_enabled boolean not null default false;

create table if not exists public.group_budgets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (group_id, category_id)
);

create index if not exists group_budgets_group_id_idx on public.group_budgets (group_id);
create index if not exists group_budgets_category_id_idx on public.group_budgets (category_id);

alter table public.group_budgets enable row level security;

revoke all on table public.group_budgets from anon;
grant select, insert, update, delete on table public.group_budgets to authenticated;

-- Helper: returns true iff auth.uid() is the active admin of target_group_id.
-- Inherently NULL-safe: when groups.admin_id is NULL the join matches 0 rows.
create or replace function public.is_group_admin(target_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.groups g
      join public.group_members gm on gm.id = g.admin_id
      where g.id = target_group_id
        and gm.group_id = target_group_id
        and gm.user_id = auth.uid()
        and gm.active = true
    );
$$;

revoke execute on function public.is_group_admin(uuid) from public, anon;
grant execute on function public.is_group_admin(uuid) to authenticated;

-- Admin-gated toggle for groups.group_budgets_enabled. Direct UPDATE on groups
-- stays limited to (name), so non-admins cannot flip this flag directly.
create or replace function public.set_group_budgets_enabled(
  target_group_id uuid,
  enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_participant_id uuid;
  current_admin_id uuid;
  target_is_personal boolean;
  next_enabled boolean := coalesce(enabled, false);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select id into caller_participant_id
  from public.group_members
  where group_id = target_group_id
    and user_id = auth.uid()
    and active = true;

  select admin_id, is_personal into current_admin_id, target_is_personal
  from public.groups
  where id = target_group_id;

  if caller_participant_id is null or caller_participant_id is distinct from current_admin_id then
    raise exception 'Only the group admin can change group budgets';
  end if;

  if target_is_personal then
    raise exception 'Personal spaces use your own budgets in Settings';
  end if;

  update public.groups
  set group_budgets_enabled = next_enabled
  where id = target_group_id;

  return next_enabled;
end;
$$;

revoke execute on function public.set_group_budgets_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_group_budgets_enabled(uuid, boolean) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_budgets'
      and policyname = 'members can view enabled group budgets'
  ) then
    create policy "members can view enabled group budgets" on public.group_budgets
      for select to authenticated using (
        public.is_group_admin(group_id)
        or (
          public.is_group_member(group_id)
          and exists (
            select 1 from public.groups g
            where g.id = group_budgets.group_id
              and g.group_budgets_enabled = true
          )
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_budgets'
      and policyname = 'admins can add group budgets'
  ) then
    create policy "admins can add group budgets" on public.group_budgets
      for insert to authenticated with check (
        public.is_group_admin(group_id)
        and exists (
          select 1 from public.categories c
          where c.id = category_id
            and c.group_id = group_budgets.group_id
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_budgets'
      and policyname = 'admins can update group budgets'
  ) then
    create policy "admins can update group budgets" on public.group_budgets
      for update to authenticated
      using (public.is_group_admin(group_id))
      with check (
        public.is_group_admin(group_id)
        and exists (
          select 1 from public.categories c
          where c.id = category_id
            and c.group_id = group_budgets.group_id
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_budgets'
      and policyname = 'admins can delete group budgets'
  ) then
    create policy "admins can delete group budgets" on public.group_budgets
      for delete to authenticated using (public.is_group_admin(group_id));
  end if;
end;
$$;
