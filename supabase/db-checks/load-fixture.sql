-- Loads the stats parity fixture (fixtures/stats-parity.json) and its golden
-- output into a throwaway database. Run by run-local.sh after seed.sql, in the
-- same psql session as two temp tables it prepares:
--   _fx(j jsonb)    the fixture
--   _gold(j jsonb)  the golden file ({ "<case name>": payload }) or '{}'
--
-- Only the columns present in a row's JSON keys are inserted, so everything
-- else keeps its column default (jsonb_populate_recordset would put NULL in
-- every absent column and trip NOT NULL / defaults such as created_at).
-- groups.admin_id points at group_members, which doesn't exist yet when
-- groups are inserted, so it's applied in a second pass.
-- The cases and golden payloads land in schema dbcheck (read by cases.sh).

create schema dbcheck;
create table dbcheck.golden (name text primary key, payload jsonb);
create table dbcheck.cases (ord int primary key, name text unique not null, fn text not null, as_user uuid, args jsonb not null);

do $$
declare
  fx jsonb := (select j from _fx);
  tbl text;
  real_tbl text;
  r jsonb;
  cols text;
begin
  foreach tbl in array array['users', 'groups', 'group_members', 'categories', 'bills',
                             'items', 'item_shares', 'bill_payers', 'payments', 'departure_snapshots']
  loop
    real_tbl := case tbl when 'users' then 'auth.users' else 'public.' || tbl end;
    for r in select value from jsonb_array_elements(coalesce(fx -> tbl, '[]'::jsonb)) loop
      if tbl = 'groups' then r := r - 'admin_id'; end if;
      select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(r) k;
      execute format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)',
                     real_tbl, cols, cols, real_tbl) using r;
    end loop;
  end loop;

  for r in select value from jsonb_array_elements(coalesce(fx -> 'groups', '[]'::jsonb)) loop
    if r ->> 'admin_id' is not null then
      update public.groups set admin_id = (r ->> 'admin_id')::uuid where id = (r ->> 'id')::uuid;
    end if;
  end loop;

  -- as_user: a user id, or (fallback) an email from the fixture's users.
  insert into dbcheck.cases (ord, name, fn, as_user, args)
  select t.ord, t.c ->> 'name', t.c ->> 'fn',
         coalesce(case when t.c ->> 'as_user' ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
                       then (t.c ->> 'as_user')::uuid end,
                  (select u.id from auth.users u where u.email = t.c ->> 'as_user')),
         coalesce(t.c -> 'args', '{}'::jsonb)
  from jsonb_array_elements(coalesce(fx -> 'cases', '[]'::jsonb)) with ordinality as t(c, ord);

  insert into dbcheck.golden (name, payload)
  select key, value from jsonb_each((select j from _gold));
end;
$$;

-- Flattens a jsonb value to (path, leaf) rows, for printing readable diffs.
create function dbcheck.flat(j jsonb, p text default '$')
returns table(path text, v jsonb)
language plpgsql
immutable
as $$
declare
  e record;
begin
  if j is null or jsonb_typeof(j) not in ('object', 'array') or j = '{}'::jsonb or j = '[]'::jsonb then
    path := p; v := j;
    return next;
  elsif jsonb_typeof(j) = 'object' then
    for e in select * from jsonb_each(j) loop
      return query select * from dbcheck.flat(e.value, p || '.' || e.key);
    end loop;
  else
    for e in select a.x, a.n from jsonb_array_elements(j) with ordinality a(x, n) loop
      return query select * from dbcheck.flat(e.x, p || '[' || e.n || ']');
    end loop;
  end if;
end;
$$;
