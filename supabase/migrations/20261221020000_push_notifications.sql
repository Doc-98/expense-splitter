-- Push notifications (Web Push for PWA)
-- Adds user-owned push subscriptions, account notification preferences,
-- per-group mute settings, internal push outbox & budget alert dedupe tables,
-- RPCs, triggers, and pg_cron dispatcher. Strictly additive and idempotent.

-- ---------------------------------------------------------------------------
-- 1. User-facing tables (RLS enabled, owner-only, anon revoked)
-- ---------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique
    constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://.+'),
  p256dh text not null
    constraint push_subscriptions_p256dh_not_blank check (char_length(btrim(p256dh)) > 0),
  auth text not null
    constraint push_subscriptions_auth_not_blank check (char_length(btrim(auth)) > 0),
  device_label text not null default 'Browser'
    constraint push_subscriptions_label_not_blank check (char_length(btrim(device_label)) > 0),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error_at timestamptz
);

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bills_enabled boolean not null default true,
  payments_enabled boolean not null default true,
  subscriptions_enabled boolean not null default true,
  budget_alerts_enabled boolean not null default true,
  content_privacy text not null default 'private'
    constraint notification_preferences_privacy_valid check (content_privacy in ('private', 'detailed')),
  quiet_hours_enabled boolean not null default false,
  quiet_hours_start time not null default time '22:00',
  quiet_hours_end time not null default time '08:00',
  updated_at timestamptz not null default now()
);

create table if not exists public.group_notification_settings (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  muted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, group_id)
);

create index if not exists group_notification_settings_group_id_idx
  on public.group_notification_settings (group_id);

-- ---------------------------------------------------------------------------
-- 2. Internal server tables (RLS enabled with ZERO permissive policies +
--    REVOKE ALL from public/anon/authenticated so Data API cannot touch them)
-- ---------------------------------------------------------------------------
create table if not exists public.push_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null
    constraint push_outbox_event_type_valid
      check (event_type in ('bill_created', 'payment_recorded', 'recurring_bill_created', 'budget_alert', 'test_push')),
  group_id uuid references public.groups(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete cascade,
  entity_id uuid not null,
  payload_meta jsonb not null default '{}'::jsonb,
  deliver_after timestamptz not null default now(),
  attempts integer not null default 0 constraint push_outbox_attempts_non_negative check (attempts >= 0),
  last_error text,
  locked_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists push_outbox_pending_dedupe_idx
  on public.push_outbox (
    event_type,
    entity_id,
    coalesce(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where processed_at is null;

create index if not exists push_outbox_due_idx
  on public.push_outbox (deliver_after)
  where processed_at is null;

create table if not exists public.budget_alert_sent (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null constraint budget_alert_sent_scope_valid check (scope in ('personal', 'group')),
  scope_id uuid references public.groups(id) on delete cascade,
  category_key text not null constraint budget_alert_sent_category_not_blank check (char_length(btrim(category_key)) > 0),
  month_key text not null constraint budget_alert_sent_month_valid check (month_key ~ '^\d{4}-\d{2}$'),
  threshold_pct integer not null constraint budget_alert_sent_threshold_valid check (threshold_pct in (80, 100)),
  sent_at timestamptz not null default now()
);

create unique index if not exists budget_alert_sent_unique_idx
  on public.budget_alert_sent (
    user_id,
    scope,
    coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid),
    category_key,
    month_key,
    threshold_pct
  );

-- ---------------------------------------------------------------------------
-- 3. Row Level Security & table privileges
-- ---------------------------------------------------------------------------
alter table public.push_subscriptions enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.group_notification_settings enable row level security;
alter table public.push_outbox enable row level security;
alter table public.budget_alert_sent enable row level security;

revoke all on table public.push_subscriptions from anon;
revoke all on table public.notification_preferences from anon;
revoke all on table public.group_notification_settings from anon;
revoke all on table public.push_outbox from public, anon, authenticated;
revoke all on table public.budget_alert_sent from public, anon, authenticated;

do $$
begin
  -- push_subscriptions
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'push_subscriptions'
      and policyname = 'users can view their own push subscriptions'
  ) then
    create policy "users can view their own push subscriptions" on public.push_subscriptions
      for select to authenticated using (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'push_subscriptions'
      and policyname = 'users can add their own push subscriptions'
  ) then
    create policy "users can add their own push subscriptions" on public.push_subscriptions
      for insert to authenticated with check (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'push_subscriptions'
      and policyname = 'users can update their own push subscriptions'
  ) then
    create policy "users can update their own push subscriptions" on public.push_subscriptions
      for update to authenticated
      using (user_id = (select auth.uid()))
      with check (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'push_subscriptions'
      and policyname = 'users can delete their own push subscriptions'
  ) then
    create policy "users can delete their own push subscriptions" on public.push_subscriptions
      for delete to authenticated using (user_id = (select auth.uid()));
  end if;

  -- notification_preferences
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notification_preferences'
      and policyname = 'users can view their own notification preferences'
  ) then
    create policy "users can view their own notification preferences" on public.notification_preferences
      for select to authenticated using (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notification_preferences'
      and policyname = 'users can add their own notification preferences'
  ) then
    create policy "users can add their own notification preferences" on public.notification_preferences
      for insert to authenticated with check (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notification_preferences'
      and policyname = 'users can update their own notification preferences'
  ) then
    create policy "users can update their own notification preferences" on public.notification_preferences
      for update to authenticated
      using (user_id = (select auth.uid()))
      with check (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notification_preferences'
      and policyname = 'users can delete their own notification preferences'
  ) then
    create policy "users can delete their own notification preferences" on public.notification_preferences
      for delete to authenticated using (user_id = (select auth.uid()));
  end if;

  -- group_notification_settings
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_notification_settings'
      and policyname = 'users can view their own group notification settings'
  ) then
    create policy "users can view their own group notification settings" on public.group_notification_settings
      for select to authenticated using (user_id = (select auth.uid()));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_notification_settings'
      and policyname = 'users can add their own group notification settings'
  ) then
    create policy "users can add their own group notification settings" on public.group_notification_settings
      for insert to authenticated with check (
        user_id = (select auth.uid())
        and private.is_group_member(group_id)
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_notification_settings'
      and policyname = 'users can update their own group notification settings'
  ) then
    create policy "users can update their own group notification settings" on public.group_notification_settings
      for update to authenticated
      using (user_id = (select auth.uid()) and private.is_group_member(group_id))
      with check (user_id = (select auth.uid()) and private.is_group_member(group_id));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_notification_settings'
      and policyname = 'users can delete their own group notification settings'
  ) then
    create policy "users can delete their own group notification settings" on public.group_notification_settings
      for delete to authenticated using (user_id = (select auth.uid()));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. User-callable RPCs (authenticated only)
-- ---------------------------------------------------------------------------

-- Upserts the caller's Web Push subscription on this device. Reassigns an
-- existing endpoint to the caller if another account previously used the same
-- browser without a clean online sign-out, preventing cross-account push leaks.
create or replace function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_device_label text default 'Browser'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  clean_endpoint text := btrim(coalesce(p_endpoint, ''));
  clean_p256dh text := btrim(coalesce(p_p256dh, ''));
  clean_auth text := btrim(coalesce(p_auth, ''));
  clean_label text := coalesce(nullif(btrim(coalesce(p_device_label, '')), ''), 'Browser');
  sub_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;
  if clean_endpoint !~ '^https://.+' then
    raise exception 'Push endpoint must be a valid https URL' using errcode = '22023';
  end if;
  if char_length(clean_p256dh) = 0 or char_length(clean_auth) = 0 then
    raise exception 'Push encryption keys are required' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label, last_error_at)
  values (caller_id, clean_endpoint, clean_p256dh, clean_auth, left(clean_label, 120), null)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        last_error_at = null
  returning id into sub_id;

  insert into public.notification_preferences (user_id)
  values (caller_id)
  on conflict (user_id) do nothing;

  return sub_id;
end;
$$;

revoke execute on function public.upsert_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.upsert_push_subscription(text, text, text, text) to authenticated;

-- Enqueues a rate-limited test push for the signed-in user (at most once per
-- 30 seconds). Requires at least one active push subscription on the account.
create or replace function public.enqueue_test_push()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  outbox_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (select 1 from public.push_subscriptions where user_id = caller_id) then
    raise exception 'Enable notifications on this device before sending a test';
  end if;

  if exists (
    select 1 from public.push_outbox
    where event_type = 'test_push'
      and target_user_id = caller_id
      and created_at > now() - interval '30 seconds'
  ) then
    raise exception 'Please wait 30 seconds before sending another test notification';
  end if;

  insert into public.push_outbox (event_type, actor_user_id, target_user_id, entity_id, deliver_after)
  values ('test_push', caller_id, caller_id, gen_random_uuid(), now())
  returning id into outbox_id;

  return outbox_id;
end;
$$;

revoke execute on function public.enqueue_test_push() from public, anon;
grant execute on function public.enqueue_test_push() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Service-role worker RPCs (NEVER callable by anon or authenticated)
--
-- These live in `public` rather than `private` solely because Supabase's
-- PostgREST Data API only exposes RPCs in `public` (and the `send-push` Edge
-- Function invokes them via `supabase.rpc(...)` using the service-role key).
-- Access is locked down both by REVOKE/GRANT (service_role only) and by an
-- explicit in-function `current_user` / JWT role guard.
-- ---------------------------------------------------------------------------
create or replace function public.claim_push_outbox(
  p_limit integer default 50,
  p_only_id uuid default null,
  p_only_user_id uuid default null
)
returns setof public.push_outbox
language plpgsql
security definer
set search_path = public
as $$
declare
  capped_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;

  return query
  with due as (
    select po.id
    from public.push_outbox po
    where po.processed_at is null
      and po.deliver_after <= now()
      and (po.locked_at is null or po.locked_at < now() - interval '5 minutes')
      and (p_only_id is null or po.id = p_only_id)
      and (p_only_user_id is null or (po.event_type = 'test_push' and po.target_user_id = p_only_user_id))
    order by po.deliver_after asc, po.created_at asc
    limit capped_limit
    for update skip locked
  )
  update public.push_outbox po
  set locked_at = now()
  from due
  where po.id = due.id
  returning po.*;
end;
$$;

revoke execute on function public.claim_push_outbox(integer, uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_push_outbox(integer, uuid, uuid) to service_role;

-- Evaluates current-month group_budgets (when enabled) and personal
-- spending_thresholds for active members of p_group_id, atomically records
-- newly crossed 80% / 100% alerts in public.budget_alert_sent (100% supersedes
-- 80% if both cross in one burst), and returns only newly-triggered alerts.
create or replace function public.evaluate_group_budget_alerts(p_group_id uuid)
returns table (
  scope text,
  group_id uuid,
  group_name text,
  currency_code text,
  target_user_id uuid,
  category_key text,
  category_name text,
  spent_amount numeric,
  limit_amount numeric,
  threshold_pct integer,
  actual_pct integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  group_tz text := 'Europe/Rome';
  group_month text;
  gb_row record;
  m_row record;
  st_row record;
  member_tz text;
  member_month text;
  actual integer;
  trigger_pct integer;
  inserted_id uuid;
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;

  if p_group_id is null then
    return;
  end if;

  select grp.id, grp.name, grp.is_personal, grp.group_budgets_enabled,
         coalesce(grp.currency_code, 'EUR') as currency_code,
         grp.admin_id
    into g
  from public.groups grp
  where grp.id = p_group_id;

  if not found then
    return;
  end if;

  -- Shared group budgets (tracked against total group spending in group currency).
  if g.group_budgets_enabled and not g.is_personal then
    select case
      when p.time_zone is not null and exists (select 1 from pg_timezone_names tz where tz.name = p.time_zone)
        then p.time_zone
      else 'Europe/Rome'
    end into group_tz
    from public.group_members gm
    join public.profiles p on p.id = gm.user_id
    where gm.id = g.admin_id;

    group_tz := coalesce(group_tz, 'Europe/Rome');
    group_month := to_char((now() at time zone group_tz)::date, 'YYYY-MM');

    for gb_row in
      select
        gb.category_id,
        c.name as cat_name,
        gb.amount as cap_amount,
        coalesce((
          select round(sum(i.total_price)::numeric, 2)
          from public.bills b
          join public.items i on i.bill_id = b.id
          where b.group_id = g.id
            and to_char((b.created_at at time zone group_tz)::date, 'YYYY-MM') = group_month
            and coalesce(i.category_id, b.category_id) = gb.category_id
        ), 0) as spent
      from public.group_budgets gb
      join public.categories c on c.id = gb.category_id
      where gb.group_id = g.id
    loop
      if gb_row.cap_amount <= 0 or gb_row.spent <= 0 then
        continue;
      end if;
      actual := floor((gb_row.spent * 100.0) / gb_row.cap_amount)::integer;
      if actual < 80 then
        continue;
      end if;
      trigger_pct := case when actual >= 100 then 100 else 80 end;

      for m_row in
        select distinct gm.user_id
        from public.group_members gm
        where gm.group_id = g.id and gm.active and gm.user_id is not null
      loop
        if trigger_pct = 100 then
          -- Mark 80% as already covered so a jump from <80% to >=100% sends one alert.
          insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
          values (m_row.user_id, 'group', g.id, gb_row.category_id::text, group_month, 80)
          on conflict do nothing;
        end if;

        inserted_id := null;
        insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
        values (m_row.user_id, 'group', g.id, gb_row.category_id::text, group_month, trigger_pct)
        on conflict do nothing
        returning id into inserted_id;

        if inserted_id is not null then
          scope := 'group';
          group_id := g.id;
          group_name := g.name;
          currency_code := g.currency_code;
          target_user_id := m_row.user_id;
          category_key := gb_row.category_id::text;
          category_name := gb_row.cat_name;
          spent_amount := gb_row.spent;
          limit_amount := gb_row.cap_amount;
          threshold_pct := trigger_pct;
          actual_pct := actual;
          return next;
        end if;
      end loop;
    end loop;
  end if;

  -- Personal spending_thresholds for active real members of this group,
  -- scoped strictly to groups in the same currency_code (never mixing currencies).
  for m_row in
    select distinct gm.user_id, p.time_zone
    from public.group_members gm
    left join public.profiles p on p.id = gm.user_id
    where gm.group_id = g.id
      and gm.active
      and gm.user_id is not null
      and exists (select 1 from public.spending_thresholds st where st.user_id = gm.user_id)
  loop
    member_tz := case
      when m_row.time_zone is not null and exists (select 1 from pg_timezone_names tz where tz.name = m_row.time_zone)
        then m_row.time_zone
      else 'Europe/Rome'
    end;
    member_month := to_char((now() at time zone member_tz)::date, 'YYYY-MM');

    for st_row in
      select
        st.category_name as cat_name,
        lower(btrim(st.category_name)) as cat_key,
        st.amount as cap_amount,
        coalesce((
          with my_memberships as (
            select gm2.id as member_id, gm2.group_id
            from public.group_members gm2
            join public.groups g2 on g2.id = gm2.group_id
            where gm2.user_id = m_row.user_id
              and gm2.active
              and coalesce(g2.currency_code, 'EUR') = g.currency_code
          ),
          item_totals as (
            select
              i.id as item_id,
              i.total_price,
              coalesce(ic.name, bc.name) as eff_cat_name,
              (select sum(s2.shares) from public.item_shares s2 where s2.item_id = i.id) as total_shares,
              s.shares as my_shares
            from my_memberships mm
            join public.bills b on b.group_id = mm.group_id
            join public.items i on i.bill_id = b.id
            join public.item_shares s on s.item_id = i.id and s.member_id = mm.member_id
            left join public.categories ic on ic.id = i.category_id
            left join public.categories bc on bc.id = b.category_id
            where to_char((b.created_at at time zone member_tz)::date, 'YYYY-MM') = member_month
          )
          select round(sum(
            case when total_shares > 0 then (total_price * my_shares) / total_shares else 0 end
          )::numeric, 2)
          from item_totals
          where eff_cat_name is not null
            and lower(btrim(eff_cat_name)) = lower(btrim(st.category_name))
        ), 0) as spent
      from public.spending_thresholds st
      where st.user_id = m_row.user_id
    loop
      if st_row.cap_amount <= 0 or st_row.spent <= 0 then
        continue;
      end if;
      actual := floor((st_row.spent * 100.0) / st_row.cap_amount)::integer;
      if actual < 80 then
        continue;
      end if;
      trigger_pct := case when actual >= 100 then 100 else 80 end;

      if trigger_pct = 100 then
        insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
        values (m_row.user_id, 'personal', null, st_row.cat_key, member_month, 80)
        on conflict do nothing;
      end if;

      inserted_id := null;
      insert into public.budget_alert_sent (user_id, scope, scope_id, category_key, month_key, threshold_pct)
      values (m_row.user_id, 'personal', null, st_row.cat_key, member_month, trigger_pct)
      on conflict do nothing
      returning id into inserted_id;

      if inserted_id is not null then
        scope := 'personal';
        group_id := g.id;
        group_name := g.name;
        currency_code := g.currency_code;
        target_user_id := m_row.user_id;
        category_key := st_row.cat_key;
        category_name := st_row.cat_name;
        spent_amount := st_row.spent;
        limit_amount := st_row.cap_amount;
        threshold_pct := trigger_pct;
        actual_pct := actual;
        return next;
      end if;
    end loop;
  end loop;
end;
$$;

revoke execute on function public.evaluate_group_budget_alerts(uuid) from public, anon, authenticated;
grant execute on function public.evaluate_group_budget_alerts(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Private triggers & pg_cron dispatcher
-- ---------------------------------------------------------------------------
create or replace function private.enqueue_budget_check_for_group(
  p_group_id uuid,
  p_actor_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  has_budgets boolean;
begin
  if p_group_id is null then
    return;
  end if;

  select (
    exists (
      select 1 from public.groups g
      join public.group_budgets gb on gb.group_id = g.id
      where g.id = p_group_id and g.group_budgets_enabled and not g.is_personal
    )
    or exists (
      select 1 from public.group_members gm
      join public.spending_thresholds st on st.user_id = gm.user_id
      where gm.group_id = p_group_id and gm.active and gm.user_id is not null
    )
  ) into has_budgets;

  if not has_budgets then
    return;
  end if;

  insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
  values ('budget_alert', p_group_id, p_actor_user_id, p_group_id, now() + interval '2 minutes')
  on conflict (event_type, entity_id, coalesce(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid))
    where processed_at is null
  do update set
    actor_user_id = coalesce(excluded.actor_user_id, public.push_outbox.actor_user_id),
    deliver_after = least(
      public.push_outbox.created_at + interval '10 minutes',
      now() + interval '2 minutes'
    );
end;
$$;

revoke execute on function private.enqueue_budget_check_for_group(uuid, uuid) from public, anon, authenticated;

create or replace function private.enqueue_bill_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g_is_personal boolean;
  actor_id uuid;
begin
  select is_personal into g_is_personal from public.groups where id = new.group_id;
  if not found then
    return new;
  end if;

  if new.recurring_bill_id is not null then
    insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
    values ('recurring_bill_created', new.group_id, new.created_by, new.id, now())
    on conflict do nothing;

    perform private.enqueue_budget_check_for_group(new.group_id, null);
    return new;
  end if;

  -- Skip backdated/bulk-imported bills older than 24 hours.
  if new.created_at < now() - interval '24 hours' then
    return new;
  end if;

  actor_id := coalesce(auth.uid(), new.created_by);

  if not g_is_personal then
    insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
    values ('bill_created', new.group_id, actor_id, new.id, now() + interval '2 minutes')
    on conflict do nothing;
  end if;

  perform private.enqueue_budget_check_for_group(new.group_id, actor_id);
  return new;
end;
$$;

revoke execute on function private.enqueue_bill_push() from public, anon, authenticated;

create or replace function private.bump_bill_push_debounce()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_bill_id uuid := coalesce(new.bill_id, old.bill_id);
  b_group_id uuid;
  b_created_at timestamptz;
  b_created_by uuid;
  b_recurring_bill_id uuid;
  actor_id uuid;
begin
  if target_bill_id is null then
    return coalesce(new, old);
  end if;

  update public.push_outbox
  set deliver_after = least(created_at + interval '10 minutes', now() + interval '2 minutes')
  where event_type = 'bill_created'
    and entity_id = target_bill_id
    and target_user_id is null
    and processed_at is null
    and created_at > now() - interval '10 minutes';

  select group_id, created_at, created_by, recurring_bill_id
    into b_group_id, b_created_at, b_created_by, b_recurring_bill_id
  from public.bills where id = target_bill_id;

  if found and b_created_at >= now() - interval '24 hours' then
    actor_id := coalesce(auth.uid(), case when b_recurring_bill_id is null then b_created_by else null end);
    perform private.enqueue_budget_check_for_group(b_group_id, actor_id);
  end if;

  return coalesce(new, old);
end;
$$;

revoke execute on function private.bump_bill_push_debounce() from public, anon, authenticated;

create or replace function private.enqueue_payment_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g_is_personal boolean;
begin
  select is_personal into g_is_personal from public.groups where id = new.group_id;
  if not found or g_is_personal then
    return new;
  end if;

  if new.created_at < now() - interval '24 hours' then
    return new;
  end if;

  insert into public.push_outbox (event_type, group_id, actor_user_id, entity_id, deliver_after)
  values ('payment_recorded', new.group_id, new.created_by, new.id, now() + interval '15 seconds')
  on conflict do nothing;

  return new;
end;
$$;

revoke execute on function private.enqueue_payment_push() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_enqueue_bill_push' and tgrelid = 'public.bills'::regclass
  ) then
    create trigger trg_enqueue_bill_push
      after insert on public.bills
      for each row execute function private.enqueue_bill_push();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_bump_bill_push_debounce' and tgrelid = 'public.items'::regclass
  ) then
    create trigger trg_bump_bill_push_debounce
      after insert or update or delete on public.items
      for each row execute function private.bump_bill_push_debounce();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_enqueue_payment_push' and tgrelid = 'public.payments'::regclass
  ) then
    create trigger trg_enqueue_payment_push
      after insert on public.payments
      for each row execute function private.enqueue_payment_push();
  end if;
end;
$$;

-- Invoked every 2 minutes by pg_cron. Zero Edge Function calls when the outbox
-- has nothing due; returns false cleanly when pg_net or Vault secrets aren't
-- configured (self-hosters, local Postgres checks).
create or replace function private.dispatch_push_outbox()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  base_url text;
  worker_secret text;
begin
  -- Keep the outbox table lean on free tier.
  delete from public.push_outbox
  where processed_at is not null
    and processed_at < now() - interval '7 days';

  if not exists (
    select 1 from public.push_outbox
    where processed_at is null
      and deliver_after <= now()
      and (locked_at is null or locked_at < now() - interval '5 minutes')
  ) then
    return false;
  end if;

  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    return false;
  end if;

  if to_regclass('vault.decrypted_secrets') is null then
    return false;
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into base_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into worker_secret using 'push_worker_secret';

  if base_url is null or btrim(base_url) = '' or worker_secret is null or btrim(worker_secret) = '' then
    return false;
  end if;

  execute
    'select net.http_post(url := $1, headers := $2, body := $3)'
  using
    rtrim(btrim(base_url), '/') || '/functions/v1/send-push',
    jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-worker-secret', btrim(worker_secret)
    ),
    jsonb_build_object('trigger', 'pg_cron');

  return true;
end;
$$;

revoke execute on function private.dispatch_push_outbox() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'dispatch-push-outbox';

    perform cron.schedule(
      'dispatch-push-outbox',
      '*/2 * * * *',
      $cron$select private.dispatch_push_outbox()$cron$
    );
  end if;
end;
$$;
