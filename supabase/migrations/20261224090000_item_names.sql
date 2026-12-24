-- Readable names for scanned items. Strictly additive and idempotent.

-- items.printed_name: the receipt's own text for a scanned item, kept however
-- it's renamed. name_suggested: `name` is an AI's suggestion nobody has kept or
-- refused yet.
alter table public.items add column if not exists printed_name text;
alter table public.items add column if not exists name_suggested boolean not null default false;

-- item_renames: what a group calls an item that's printed some way, from names
-- somebody typed or kept. printed_key is the printed text as itemNames.js
-- compares it; shop is the bill's name, '' without one.
create table if not exists public.item_renames (
  group_id uuid not null references public.groups(id) on delete cascade,
  printed_key text not null check (printed_key <> ''),
  shop text not null default '',
  name text not null check (char_length(btrim(name)) > 0),
  updated_at timestamptz not null default now(),
  primary key (group_id, printed_key, shop)
);

create index if not exists item_renames_group_id_updated_at_idx
  on public.item_renames (group_id, updated_at desc);

alter table public.item_renames enable row level security;
revoke all on table public.item_renames from public, anon, authenticated;
grant select, insert, update on table public.item_renames to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'item_renames' and policyname = 'members can manage item renames'
  ) then
    create policy "members can manage item renames" on public.item_renames
      for all to authenticated
      using (private.is_group_member(group_id))
      with check (private.is_group_member(group_id));
  end if;
end;
$$;
