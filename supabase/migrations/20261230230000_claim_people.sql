-- Who's in the group a claim link is for: a name and an avatar each, no ids,
-- for the claim page to show the guest's place among them before anything is
-- taken over. Holding the link is what lets somebody see it, as with
-- get_claim_preview. Leaves out the guest, and people who have left.
create or replace function public.get_claim_people(token uuid)
returns table(name text, avatar_icon text)
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(p.display_name, gm.display_name),
         coalesce(gm.avatar_icon, p.default_avatar_icon)
  from group_members guest
  join group_members gm on gm.group_id = guest.group_id and gm.id <> guest.id and gm.active
  left join profiles p on p.id = gm.user_id
  where auth.uid() is not null
    and guest.claim_token = token
    and guest.user_id is null
  order by gm.joined_at, gm.id;
$$;

revoke execute on function public.get_claim_people(uuid) from public, anon;
grant execute on function public.get_claim_people(uuid) to authenticated;
