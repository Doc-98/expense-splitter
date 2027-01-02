# Cases for supabase/db-checks/run-local.sh (sourced; uses its as_user /
# as_postgres / expect / reject). Ids refer to the rows in seed.sql:
# Alice (A, admin) and Bob (B) are active in Trip (G); Carol (CU) left it;
# Dave (D) is in no group; Erin (E) is only in Other (G2); Gina is a guest
# in Trip. Each case runs in its own rolled-back transaction.
#
# Add cases here with any migration touching RLS, triggers, RPCs or money
# logic, and check they fail on a `base` run without it.
#
# psql prints a selected boolean as t/f, but `'x=' || bool` as true/false.
# To expect an error and still run the check after it, wrap the statement
# in a savepoint (see the first case).

A=00000000-0000-0000-0000-00000000000a; B=00000000-0000-0000-0000-00000000000b
CU=00000000-0000-0000-0000-00000000000c; D=00000000-0000-0000-0000-00000000000d
E=00000000-0000-0000-0000-00000000000e
G=10000000-0000-0000-0000-000000000001; G2=10000000-0000-0000-0000-000000000002
MA=20000000-0000-0000-0000-00000000000a; MB=20000000-0000-0000-0000-00000000000b
MC=20000000-0000-0000-0000-00000000000c; GUEST=20000000-0000-0000-0000-000000000099
ME=20000000-0000-0000-0000-00000000000e

echo "== member active guard"
out=$(as_user $B "savepoint s; update group_members set active = false where id = '$MB';
rollback to savepoint s;" "select 'active=' || active from group_members where id = '$MB';")
expect "member can't deactivate themselves directly" "$out" "goes through remove_group_member"
expect "  ...and stays active" "$out" "active=t"

out=$(as_user $CU "update group_members set active = true where id = '$MC';" "select 'active=' || active from group_members where id = '$MC';")
expect "removed member can't reactivate themselves" "$out" "active=f"

out=$(as_user $A "update group_members set active = false where id = '$MB';" "select 'active=' || active from group_members where id = '$MB';")
expect "admin can't deactivate someone else directly" "$out" "active=t"

out=$(as_user $B "update group_members set active = false where id = '$GUEST';
select 'archived=' || not active from group_members where id = '$GUEST';
update group_members set active = true where id = '$GUEST';
select 'restored=' || active from group_members where id = '$GUEST';" "")
expect "member can archive a guest" "$out" "archived=t"
expect "member can restore a guest" "$out" "restored=t"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $B "update group_members set avatar_icon = 'cat' where id = '$MB';" "select 'icon=' || avatar_icon from group_members where id = '$MB';")
expect "member can still change their own avatar" "$out" "icon=cat"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $B "update group_members set active = true, avatar_icon = 'dog' where id = '$MB';" "select 'icon=' || avatar_icon from group_members where id = '$MB';")
expect "writing an unchanged active=true alongside is allowed" "$out" "icon=dog"

out=$(as_user $B "select public.remove_group_member('$G', '$B', 'Trip', 0, '[]'::jsonb);" \
  "select 'active=' || active from group_members where id = '$MB'; select 'snapshots=' || count(*) from departure_snapshots where user_id = '$B';")
expect "leaving via remove_group_member works" "$out" "active=f"
expect "  ...and writes the departure snapshot" "$out" "snapshots=1"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "select public.remove_group_member('$G', '$A', 'Trip', 0, '[]'::jsonb);" \
  "select 'admin=' || admin_id from groups where id = '$G';")
expect "admin leaving hands the role over" "$out" "admin=$MB"

out=$(as_user $A "select public.remove_group_member('$G', '$B', 'Trip', 0, '[]'::jsonb);" "select 'active=' || active from group_members where id = '$MB';")
expect "admin removing a member works" "$out" "active=f"

out=$(as_user $B "select public.remove_group_member('$G', '$A', 'Trip', 0, '[]'::jsonb);" "select 'active=' || active from group_members where id = '$MA';")
expect "non-admin still can't remove others" "$out" "Only the group admin"

out=$(as_user $CU "select (public.join_group_by_code('TRIPCODE')).name;" "select 'active=' || active from group_members where id = '$MC';")
expect "removed member can rejoin with the invite code" "$out" "active=t"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $D "select (public.claim_guest_profile('30000000-0000-0000-0000-000000000099')).name;" \
  "select 'claimed=' || (user_id = '$D') || ' active=' || active from group_members where id = '$GUEST';")
expect "claiming a guest profile works" "$out" "claimed=true active=true"
reject "  ...without an error" "$out" "ERROR"

people="select 'people=' || coalesce(string_agg(name, ',' order by name), 'none') from public.get_claim_people('30000000-0000-0000-0000-000000000099');"
out=$(as_user $D "$people" "")
expect "a claim link shows who's in the group, without the guest or people who left" "$out" "people=alice,bob\$"
out=$(as_user $D "select 'people=' || count(*) from public.get_claim_people('30000000-0000-0000-0000-0000000000ff');" "")
expect "  ...a made-up link shows nobody" "$out" "people=0"
out=$(as_user $D "select public.claim_guest_profile('30000000-0000-0000-0000-000000000099'); $people" "")
expect "  ...nor does one that's been used" "$out" "people=none"
out=$(as_postgres "$people")
expect "  ...nor without somebody signed in" "$out" "people=none"
out=$(as_postgres "select 'anon=' || has_function_privilege('anon', 'public.get_claim_people(uuid)', 'execute');")
expect "  ...and signed out it can't be called" "$out" "anon=f"

out=$(as_postgres "update group_members set active = false where id = '$MB'; select 'active=' || active from group_members where id = '$MB';")
expect "the table owner (service/maintenance) isn't blocked" "$out" "active=f"

echo "== privileges"
out=$(as_user $B "select private.generate_due_recurring_bills('$G');" "")
expect "signed-in users can't run the all-groups generator" "$out" "permission denied"
out=$(as_user $B "select private.guard_member_active_change();" "")
expect "the trigger function isn't callable" "$out" "permission denied|trigger functions can only be called"

echo "== subscription generator"
SUB="insert into recurring_bills (id, group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date, created_by) values"
due="((now() at time zone 'Europe/Rome')::date - interval '70 days')::date"
mixed="$SUB ('40000000-0000-0000-0000-000000000001', '$G', 'Rent', 90, '$MA', array['$MA','$MB','$MC','$ME']::uuid[], 'monthly', extract(day from $due)::int, $due, '$A');"
out=$(as_postgres "$mixed
select 'created=' || private.generate_due_recurring_bills('$G');
select 'bills=' || count(*) from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000001';
select 'buyers=' || bool_and(default_buyer_ids @> array['$MA','$MB']::uuid[] and cardinality(default_buyer_ids) = 2) from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000001';
select 'shares=' || string_agg(distinct s.member_id::text, ',' order by s.member_id::text) from item_shares s join items i on i.id = s.item_id join bills b on b.id = i.bill_id where b.recurring_bill_id = '40000000-0000-0000-0000-000000000001';
select 'future=' || (next_due_date > (now() at time zone 'Europe/Rome')::date) from recurring_bills where id = '40000000-0000-0000-0000-000000000001';")
expect "creates each missed occurrence" "$out" "created=3"
expect "  ...one bill per occurrence" "$out" "bills=3"
expect "  ...default buyers are only the active members of this group" "$out" "buyers=t"
expect "  ...shares only for active members of this group (not removed Carol, not another group's Erin)" "$out" "shares=$MA,$MB\$"
expect "  ...due date moves past today" "$out" "future=t"

gone="$SUB ('40000000-0000-0000-0000-000000000002', '$G', 'Old gym', 30, '$MA', array['$MC']::uuid[], 'monthly', extract(day from $due)::int, $due, '$A');"
out=$(as_postgres "$gone
select 'created=' || private.generate_due_recurring_bills('$G');
select 'bills=' || count(*) from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000002';
select 'future=' || (next_due_date > (now() at time zone 'Europe/Rome')::date) from recurring_bills where id = '40000000-0000-0000-0000-000000000002';")
expect "nobody left to split with: no bill" "$out" "created=0"
expect "  ...none at all" "$out" "bills=0"
expect "  ...but the due date still moves on" "$out" "future=t"

nul="$SUB ('40000000-0000-0000-0000-000000000003', '$G', 'Nobody', 10, '$MA', null, 'weekly', null, $due, '$A');"
out=$(as_postgres "$nul
select 'created=' || private.generate_due_recurring_bills('$G');
select 'future=' || (next_due_date > (now() at time zone 'Europe/Rome')::date) from recurring_bills where id = '40000000-0000-0000-0000-000000000003';")
expect "no split list at all: no bill, date moves on" "$out" "created=0"
expect "  ...date moves on" "$out" "future=t"

out=$(as_user $B "$mixed select 'created=' || public.process_due_recurring_bills('$G');" "")
expect "a member opening the group generates through process_due_recurring_bills" "$out" "created=3"
out=$(as_user $D "select 'created=' || public.process_due_recurring_bills('$G');" "")
expect "  ...a non-member gets nothing" "$out" "created=0"

echo "== subscription whose payer has left"
left="$SUB ('40000000-0000-0000-0000-000000000005', '$G', 'Netflix', 15, '$MC', array['$MA','$MB']::uuid[], 'monthly', extract(day from $due)::int, $due, '$A');"
state="select 'active=' || active || ' overdue=' || (next_due_date <= (now() at time zone 'Europe/Rome')::date) from recurring_bills where id = '40000000-0000-0000-0000-000000000005';
select 'bills=' || count(*) from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000005';"
out=$(as_postgres "$left
select 'created=' || private.generate_due_recurring_bills('$G');
$state")
expect "payer left: creates nothing" "$out" "created=0"
expect "  ...pauses the subscription, keeping its due date" "$out" "active=false overdue=true"
expect "  ...no bills" "$out" "bills=0"

out=$(as_postgres "$left
select private.generate_due_recurring_bills('$G') \\g /dev/null
update recurring_bills set active = true where id = '40000000-0000-0000-0000-000000000005';
select 'created=' || private.generate_due_recurring_bills('$G');
$state")
expect "resumed with the same payer: pauses again" "$out" "created=0"
expect "  ...still paused" "$out" "active=false"

out=$(as_user $B "$left
select public.process_due_recurring_bills('$G') \\g /dev/null
update recurring_bills set paid_by = '$MB', active = true where id = '40000000-0000-0000-0000-000000000005';
select 'created=' || public.process_due_recurring_bills('$G');" "$state
select 'paidby=' || bool_and(paid_by = '$MB') from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000005';")
expect "new payer + resume (as a member, via the app's RPC): the missed occurrences catch up" "$out" "created=3"
expect "  ...running again, due date past today" "$out" "active=true overdue=false"
expect "  ...paid by the new payer" "$out" "paidby=true"

echo "== indexes"
out=$(as_postgres "select string_agg(indexname, ',' order by indexname) from pg_indexes where indexname in ('bills_recurring_bill_id_idx','recurring_bills_category_id_idx','recurring_bills_paid_by_idx','recurring_bills_next_due_date_idx','group_members_claim_token_idx','groups_one_personal_per_user_idx','groups_admin_id_idx');")
expect "all 7 audit/hardening indexes exist" "$out" "bills_recurring_bill_id_idx,group_members_claim_token_idx,groups_admin_id_idx,groups_one_personal_per_user_idx,recurring_bills_category_id_idx,recurring_bills_next_due_date_idx,recurring_bills_paid_by_idx"

echo "== db hardening batch 1: RLS TO authenticated & anon lock-out"
out=$(as_postgres "select 'unscoped=' || count(*) from pg_policies where schemaname = 'public' and roles <> array['authenticated']::name[];")
expect "every public RLS policy targets authenticated only" "$out" "unscoped=0"

out=$(as_postgres "set local role anon; savepoint s; select count(*) from public.groups; rollback to savepoint s;")
expect "anon cannot read public.groups" "$out" "permission denied"

out=$(as_postgres "set local role anon; savepoint s; select count(*) from public.bills; rollback to savepoint s;")
expect "anon cannot read public.bills" "$out" "permission denied"

echo "== db hardening batch 1: uniqueness & null auth.uid() guards"
out=$(as_user $A "select 'g1=' || (public.get_or_create_personal_group()).id; select 'g2=' || (public.get_or_create_personal_group()).id;" "")
g1=$(grep -oE 'g1=[0-9a-f-]+' <<<"$out" | cut -d= -f2)
g2=$(grep -oE 'g2=[0-9a-f-]+' <<<"$out" | cut -d= -f2)
if [ -n "$g1" ] && [ "$g1" = "$g2" ]; then pass=$((pass+1)); echo "PASS  get_or_create_personal_group is idempotent"; else fail=$((fail+1)); echo "FAIL  get_or_create_personal_group is idempotent"; echo "      got: $out"; fi

out=$(as_postgres "insert into groups (name, created_by, is_personal) values ('Personal', '$A', true);
savepoint s; insert into groups (name, created_by, is_personal) values ('Personal 2', '$A', true); rollback to savepoint s;")
expect "second personal group for same user is rejected by unique index" "$out" "duplicate key value violates unique constraint"

out=$(as_postgres "savepoint s; insert into group_members (group_id, display_name, claim_token) values ('$G', 'Dup Guest', '30000000-0000-0000-0000-000000000099'); rollback to savepoint s;")
expect "duplicate guest claim_token is rejected by unique index" "$out" "duplicate key value violates unique constraint"

out=$(as_postgres "savepoint s; select public.create_group('NoAuth'); rollback to savepoint s;")
expect "create_group rejects null auth.uid()" "$out" "Not authenticated"

out=$(as_postgres "savepoint s; select public.get_or_create_personal_group(); rollback to savepoint s;")
expect "get_or_create_personal_group rejects null auth.uid()" "$out" "Not authenticated"

out=$(as_postgres "savepoint s; select public.join_group_by_code('TRIPCODE'); rollback to savepoint s;")
expect "join_group_by_code rejects null auth.uid()" "$out" "Not authenticated"

out=$(as_postgres "savepoint s; select public.claim_guest_profile('30000000-0000-0000-0000-000000000099'); rollback to savepoint s;")
expect "claim_guest_profile rejects null auth.uid()" "$out" "Not authenticated"

out=$(as_postgres "insert into auth.users (id, email, aud, role, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000ff', 'blankmeta@test.local', 'authenticated', 'authenticated', '{\"display_name\":\"   \"}'::jsonb);
select 'name=' || display_name from public.profiles where id = '00000000-0000-0000-0000-0000000000ff';")
expect "handle_new_user falls back when display_name metadata is blank" "$out" "name=blankmeta"
reject "  ...without an error" "$out" "ERROR"

echo "== db hardening batch 1: CHECK constraints (preserving negative item/payer amounts)"
out=$(as_postgres "savepoint s; insert into payments (group_id, from_member, to_member, amount) values ('$G', '$MA', '$MB', 0); rollback to savepoint s;")
expect "payments rejects amount <= 0" "$out" "payments_amount_positive"

out=$(as_postgres "savepoint s; insert into payments (group_id, from_member, to_member, amount) values ('$G', '$MA', '$MA', 10); rollback to savepoint s;")
expect "payments rejects paying yourself" "$out" "payments_distinct_members"

out=$(as_postgres "with b as (insert into bills (group_id, title, paid_by) values ('$G', 'Lunch', '$MA') returning id),
i as (insert into items (bill_id, name, unit_price, quantity, total_price) select id, 'Pasta', 12, 1, 12 from b returning id)
insert into item_shares (item_id, member_id, shares) select id, '$MA', 0 from i;")
expect "item_shares rejects shares <= 0" "$out" "item_shares_shares_positive"

out=$(as_postgres "savepoint s; insert into recurring_bills (group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date) values ('$G', 'Zero', 0, '$MA', array['$MA']::uuid[], 'monthly', 1, current_date); rollback to savepoint s;")
expect "recurring_bills rejects amount <= 0" "$out" "recurring_bills_amount_positive"

out=$(as_postgres "savepoint s; insert into recurring_bills (group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date) values ('$G', 'BadDay', 10, '$MA', array['$MA']::uuid[], 'monthly', 32, current_date); rollback to savepoint s;")
expect "recurring_bills rejects day_of_month outside 1..31" "$out" "recurring_bills_day_of_month_valid"

out=$(as_postgres "savepoint s; insert into groups (name) values ('   '); rollback to savepoint s;")
expect "groups rejects blank name" "$out" "groups_name_not_blank"

out=$(as_postgres "savepoint s; insert into categories (group_id, name) values ('$G', '   '); rollback to savepoint s;")
expect "categories rejects blank name" "$out" "categories_name_not_blank"

out=$(as_postgres "savepoint s; insert into group_members (group_id, display_name) values ('$G', '   '); rollback to savepoint s;")
expect "group_members rejects blank guest display_name" "$out" "group_members_display_name_not_blank"

out=$(as_postgres "with b as (insert into bills (group_id, title, paid_by) values ('$G', 'Refund receipt', null) returning id),
i as (insert into items (bill_id, name, unit_price, quantity, total_price) select id, 'Discount', -5.50, 1, -5.50 from b returning id),
bp as (insert into bill_payers (bill_id, member_id, amount) select id, '$MA', -5.50 from b returning bill_id)
select 'ok=' || count(*) from i, bp;")
expect "negative item prices and bill_payers amounts remain allowed" "$out" "ok=1"
reject "  ...without an error" "$out" "ERROR"

echo "== db hardening batch 1: FK ON DELETE hygiene"
out=$(as_postgres "insert into bills (id, group_id, title, paid_by, created_by) values ('50000000-0000-0000-0000-000000000001', '$G', 'Audit bill', '$MA', '$D');
insert into payments (id, group_id, from_member, to_member, amount, created_by) values ('50000000-0000-0000-0000-000000000002', '$G', '$MA', '$MB', 5, '$D');
delete from auth.users where id = '$D';
select 'bill_cb=' || coalesce(created_by::text, 'null') from bills where id = '50000000-0000-0000-0000-000000000001';
select 'pay_cb=' || coalesce(created_by::text, 'null') from payments where id = '50000000-0000-0000-0000-000000000002';")
expect "deleting a user who created bills/payments sets created_by to null" "$out" "bill_cb=null"
expect "  ...and on payments too" "$out" "pay_cb=null"
reject "  ...without an error" "$out" "ERROR"

out=$(as_postgres "with b as (insert into bills (group_id, title, paid_by) values ('$G', 'Shared', '$MA') returning id),
i as (insert into items (bill_id, name, unit_price, quantity, total_price) select id, 'Pizza', 20, 1, 20 from b returning id)
insert into item_shares (item_id, member_id, shares) select id, '$GUEST', 1 from i;
savepoint s; delete from group_members where id = '$GUEST'; rollback to savepoint s;")
expect "deleting a member referenced by item_shares is blocked (no silent cascade)" "$out" "item_shares_member_id_fkey"

out=$(as_user $A "insert into bills (id, group_id, title, paid_by) values ('60000000-0000-0000-0000-000000000001', '$G', 'Full bill', null);
insert into items (id, bill_id, name, unit_price, quantity, total_price) values ('60000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000001', 'Item', 10, 1, 10);
insert into item_shares (item_id, member_id, shares) values ('60000000-0000-0000-0000-000000000002', '$MB', 1);
insert into bill_payers (bill_id, member_id, amount) values ('60000000-0000-0000-0000-000000000001', '$MA', 6), ('60000000-0000-0000-0000-000000000001', '$MB', 4);
insert into payments (group_id, from_member, to_member, amount) values ('$G', '$MB', '$MA', 5);
insert into recurring_bills (group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date) values ('$G', 'Sub', 10, '$MA', array['$MA','$MB']::uuid[], 'monthly', 1, current_date);
select public.delete_group('$G');" "select 'groups_left=' || count(*) from groups where id = '$G';")
expect "delete_group still cascades cleanly with NO ACTION on item_shares.member_id and bill_payers.member_id" "$out" "groups_left=0"
reject "  ...without an error" "$out" "ERROR"

echo "== db hardening batch 1: NULL admin_id rejects non-admins across admin RPCs"
out=$(as_postgres "update groups set admin_id = null where id = '$G';
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \\g /dev/null
savepoint s1; select public.delete_group('$G'); rollback to savepoint s1;
savepoint s2; select public.delete_all_group_bills('$G', false); rollback to savepoint s2;
savepoint s3; select public.transfer_admin('$G', '$MB'); rollback to savepoint s3;
savepoint s4; select public.remove_group_member('$G', '$A', 'Trip', 0, '{}'::jsonb); rollback to savepoint s4;
reset role;
update group_members set active = false where id = '$GUEST';
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \\g /dev/null
savepoint s5; select public.delete_guest_permanently('$GUEST'); rollback to savepoint s5;
select public.remove_group_member('$G', '$B', 'Trip', 0, '{}'::jsonb);
reset role;
select 'group_still_here=' || count(*) from groups where id = '$G';
select 'bob_left=' || (not active) from group_members where id = '$MB';")
expect "NULL admin_id blocks delete_group" "$out" "Only the group admin can delete this group"
expect "NULL admin_id blocks delete_all_group_bills" "$out" "Only the group admin can delete every bill in a group"
expect "NULL admin_id blocks transfer_admin" "$out" "Only the current admin can transfer this role"
expect "NULL admin_id blocks remove_group_member on others" "$out" "Only the group admin can remove other members"
expect "NULL admin_id blocks delete_guest_permanently" "$out" "Only the group admin can permanently delete a guest"
expect "  ...group survives and member can still leave themselves" "$out" "group_still_here=1"
expect "  ...self-leave succeeded" "$out" "bob_left=t"


echo "== stats RPCs: behaviour"
# Two bills in Trip (G), A fronts both: 30.00 split A:B 1:1 at 2026-03-01 23:30Z
# (2026-03-02 in Rome, 2026-03-01 in Los Angeles/UTC), and a 10.00 one with
# bill_payers rows (A 6.00 + B 4.00) split between A, B and Gina.
SB1=50000000-0000-0000-0000-000000000001; SB2=50000000-0000-0000-0000-000000000002
SI1=60000000-0000-0000-0000-000000000001; SI2=60000000-0000-0000-0000-000000000002
stats_data="reset role;
insert into bills (id, group_id, title, paid_by, created_at) values
  ('$SB1', '$G', 'Groceries', '$MA', '2026-03-01T23:30:00Z'),
  ('$SB2', '$G', 'Takeaway', null, '2026-03-05T10:00:00Z');
insert into items (id, bill_id, name, total_price) values
  ('$SI1', '$SB1', 'Stuff', 30.00), ('$SI2', '$SB2', 'Food', 10.00);
insert into item_shares (item_id, member_id, shares) values
  ('$SI1', '$MA', 1), ('$SI1', '$MB', 1), ('$SI2', '$MA', 1), ('$SI2', '$MB', 1), ('$SI2', '$GUEST', 1);
insert into bill_payers (bill_id, member_id, amount) values ('$SB2', '$MA', 6.00), ('$SB2', '$MB', 4.00);
set local role authenticated;"

out=$(as_user $D "select 'r=' || coalesce(public.get_group_stats('$G', 'UTC')::text, 'NULL');" "")
expect "get_group_stats: a non-member gets null" "$out" "^r=NULL\$"
out=$(as_user $A "select 'r=' || coalesce(public.get_group_stats('10000000-0000-0000-0000-0000000000ff', 'UTC')::text, 'NULL');" "")
expect "get_group_stats: an unknown group gets null" "$out" "^r=NULL\$"
out=$(as_user $CU "select 'r=' || coalesce(public.get_group_stats('$G', 'UTC')::text, 'NULL');" "")
expect "get_group_stats: a member who left gets null" "$out" "^r=NULL\$"

out=$(as_postgres "set local role anon; select public.get_group_stats('$G', 'UTC');")
expect "get_group_stats: signed out is permission denied" "$out" "permission denied"
out=$(as_postgres "set local role anon; select public.get_account_stats('UTC');")
expect "get_account_stats: signed out is permission denied" "$out" "permission denied"
out=$(as_postgres "set local role authenticated;
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null
do \$\$ begin perform public.get_account_stats('UTC'); exception when others then raise notice 'sqlstate=%', sqlstate; end \$\$;")
expect "get_account_stats: no user id is 42501" "$out" "sqlstate=42501"

tz_state() { # sql expression
  echo "do \$\$ begin perform $1; exception when others then raise notice 'sqlstate=%', sqlstate; end \$\$;"
}
out=$(as_user $A "$(tz_state "public.get_group_stats('$G', 'Mars/Olympus')")" "")
expect "get_group_stats: unknown time zone is 22023" "$out" "sqlstate=22023"
out=$(as_user $A "$(tz_state "public.get_group_stats('$G', null)")" "")
expect "get_group_stats: null time zone is 22023" "$out" "sqlstate=22023"
out=$(as_user $A "$(tz_state "public.get_group_stats('$G', '')")" "")
expect "get_group_stats: empty time zone is 22023" "$out" "sqlstate=22023"
out=$(as_user $A "$(tz_state "public.get_account_stats('Mars/Olympus')")" "")
expect "get_account_stats: unknown time zone is 22023" "$out" "sqlstate=22023"
out=$(as_user $A "$(tz_state "public.get_account_stats(null)")" "")
expect "get_account_stats: null time zone is 22023" "$out" "sqlstate=22023"

out=$(as_user $A "$stats_data
select 'total=' || (d->>'total') || ' bills=' || (d->>'bill_count') || ' day=' || (d->>'day')
from jsonb_array_elements(public.get_group_stats('$G', 'Europe/Rome')->'days') d order by d->>'day';" "")
expect "get_group_stats: days follow the time zone (Rome)" "$out" "total=3000 bills=1 day=2026-03-02"
out=$(as_user $A "$stats_data
select 'day=' || (d->>'day') from jsonb_array_elements(public.get_group_stats('$G', 'America/Los_Angeles')->'days') d order by d->>'day';" "")
expect "get_group_stats: ...and Los Angeles" "$out" "day=2026-03-01"
out=$(as_user $B "$stats_data
select 'members=' || (select string_agg(k || ':' || (m->k->>'paid') || '/' || (m->k->>'consumed'), ',' order by k)
  from (select d->'members' as m from jsonb_array_elements(public.get_group_stats('$G', 'UTC')->'days') d where d->>'day' = '2026-03-05') x,
       lateral jsonb_object_keys(x.m) k);" "")
expect "get_group_stats: any member sees every member's figures (payers rows win, guest included)" "$out" "members=$MA:600/333,$MB:400/333,$GUEST:0/333\$"

out=$(as_user $B "$stats_data
select 'paid=' || (d->>'paid') || ' consumed=' || (d->>'consumed') from jsonb_array_elements(public.get_account_stats('UTC')->'days') d order by d->>'day';
select 'balance=' || (public.get_account_stats('UTC')->'groups'->0->>'balance');
select 'text=' || public.get_account_stats('UTC')::text;" "")
expect "get_account_stats: B sees only their own paid/consumed" "$out" "paid=0 consumed=1500"
expect "  ...and their own paid on the multi-payer bill" "$out" "paid=400 consumed=333"
expect "  ...and their own balance" "$out" "balance=-1433"
reject "  ...nothing of A's: no other member id" "$out" "$MA"
reject "  ...nothing of A's: not the 30.00 bill" "$out" "3000"
out=$(as_user $A "$stats_data
select 'paid=' || (d->>'paid') || ' consumed=' || (d->>'consumed') from jsonb_array_elements(public.get_account_stats('UTC')->'days') d order by d->>'day';
select 'balance=' || (public.get_account_stats('UTC')->'groups'->0->>'balance');" "")
expect "get_account_stats: A sees their own figures" "$out" "paid=3000 consumed=1500"
expect "  ...with the multi-payer credit" "$out" "paid=600 consumed=333"
expect "  ...and their balance matches get_group_balances" "$out" "balance=1767"
out=$(as_user $A "$stats_data
reset role;
insert into categories (id, group_id, name) values ('70000000-0000-0000-0000-0000000000c1', '$G', 'Own food'), ('70000000-0000-0000-0000-0000000000c2', '$G2', 'Not yours');
update items set category_id = '70000000-0000-0000-0000-0000000000c2' where id = '$SI1';
update items set category_id = '70000000-0000-0000-0000-0000000000c1' where id = '$SI2';
set local role authenticated;
select 'text=' || public.get_account_stats('UTC')::text;" "")
expect "get_account_stats: a category of the bill's own group has its name" "$out" "own food"
expect "  ...another group's category counts as uncategorized" "$out" "\"uncategorized\": 1500"
reject "  ...and its name isn't given away" "$out" "not yours"
out=$(as_user $CU "$stats_data
select 'r=' || (public.get_account_stats('UTC')->'groups')::text || (public.get_account_stats('UTC')->'days')::text;" "")
expect "get_account_stats: someone who left sees nothing of that group" "$out" "^r=\[\]\[\]\$"

out=$(as_user $CU "reset role;
insert into departure_snapshots (group_id, user_id, group_name, balance, daily_totals) values
  ('$G', '$CU', 'Trip', 0, '{\"2026-03-01\": {\"paid\": \"not-a-number\", \"consumed\": {}, \"categories\": {\"Food\": 5}}}'::jsonb);
set local role authenticated;
select 'paid=' || (public.get_account_stats('UTC')->'departed'->0->'days'->0->>'paid')
    || ' consumed=' || (public.get_account_stats('UTC')->'departed'->0->'days'->0->>'consumed');" "")
expect "get_account_stats: non-numeric snapshot paid/consumed falls back to 0 instead of 22P02" "$out" "^paid=0 consumed=0\$"

out=$(as_user $A "reset role;
insert into bills (id, group_id, title, paid_by, created_at) values
  ('50000000-0000-0000-0000-0000000000a2', '$G', 'Earlier higher UUID', '$MA', '2026-06-01T10:00:00.200000Z'),
  ('50000000-0000-0000-0000-0000000000a1', '$G', 'Later lower UUID', '$MA', '2026-06-01T10:00:00.800000Z');
insert into items (bill_id, name, total_price) values
  ('50000000-0000-0000-0000-0000000000a2', 'X', 20.00),
  ('50000000-0000-0000-0000-0000000000a1', 'Y', 20.00);
set local role authenticated;
select 'order=' || (select string_agg((b->>'title') || '@' || (b->>'created_at'), '|' )
  from jsonb_array_elements(public.get_group_stats('$G', 'UTC')->'days'->0->'top_bills') b);" "")
expect "get_group_stats: day_top preserves sub-second precision for same-second equal-total bills" "$out" "order=Later lower UUID@2026-06-01T10:00:00\.800000\+00:00\|Earlier higher UUID@2026-06-01T10:00:00\.200000\+00:00"

echo "== stats parity"
if [ "${STATS_FIXTURE:-0}" != 1 ]; then
  echo "SKIP  no supabase/db-checks/fixtures/stats-parity.json yet"
else
  ncases=$(docker exec $C psql -U postgres -X -tAc "select count(*) from dbcheck.cases")
  nmatch=0
  while IFS=$'\t' read -r ord name uid call; do
    [ -n "$ord" ] || continue
    if [ -z "$uid" ] || [ -z "$call" ]; then
      fail=$((fail+1)); echo "FAIL  stats parity: $name"; echo "      case has no resolvable as_user or fn"; continue
    fi
    out=$(as_user "$uid" "create temp table _r as select $call as r;" "
select 'MATCH' where exists (select 1 from dbcheck.golden g join dbcheck.cases c using (name) where c.ord = $ord and g.payload = coalesce((select r from _r), 'null'::jsonb));
select 'NOGOLDEN' where not exists (select 1 from dbcheck.golden g join dbcheck.cases c using (name) where c.ord = $ord);
select 'DIFF ' || coalesce(a.path, b.path) || '  got=' || coalesce(a.v::text, '<absent>') || '  want=' || coalesce(b.v::text, '<absent>')
from dbcheck.flat(coalesce((select r from _r), 'null'::jsonb)) a
full join dbcheck.flat((select g.payload from dbcheck.golden g join dbcheck.cases c using (name) where c.ord = $ord)) b on a.path = b.path
where a.v is distinct from b.v order by 1 limit 12;")
    if grep -qx 'MATCH' <<<"$out"; then
      pass=$((pass+1)); nmatch=$((nmatch+1)); echo "PASS  match=$name"
    else
      fail=$((fail+1)); echo "FAIL  stats parity: $name"; sed 's/^/      /' <<<"$out" | head -14
    fi
  done < <(docker exec $C psql -U postgres -X -tA -F $'\t' -c "select ord, name, as_user, case fn
      when 'get_group_stats' then format('public.get_group_stats(%L::uuid, %L)', args->>'target_group_id', args->>'time_zone')
      when 'get_account_stats' then format('public.get_account_stats(%L)', args->>'time_zone') end
    from dbcheck.cases order by ord")
  echo "   stats parity: $nmatch of $ncases cases match the golden file"
fi

echo "== shared group budgets (Section 4b)"
CAT_G1=70000000-0000-0000-0000-000000000001
CAT_G2=70000000-0000-0000-0000-000000000002
CAT_G1B=70000000-0000-0000-0000-000000000003
GB_ROW_ID=60000000-0000-0000-0000-0000000000b1
gb_seed="reset role;
insert into categories (id, group_id, name, color) values
  ('$CAT_G1', '$G', 'Groceries', '#3B6E8C'),
  ('$CAT_G2', '$G2', 'OtherGroupCat', '#8C5B3B'),
  ('$CAT_G1B', '$G', 'Rent', '#5B8C3B');
set local role authenticated;"
gb_row="reset role;
insert into group_budgets (id, group_id, category_id, amount) values ('$GB_ROW_ID', '$G', '$CAT_G1', 100.00);
set local role authenticated;"
gb_on="reset role; update groups set group_budgets_enabled = true where id = '$G'; set local role authenticated;"
gb_state="select 'rows=' || count(*) from group_budgets where group_id = '$G';
select 'amount=' || coalesce((select amount::text from group_budgets where id = '$GB_ROW_ID'), 'none');"

# Defaults
out=$(as_postgres "select 'seeded=' || bool_or(group_budgets_enabled) from groups;
insert into groups (id, name, invite_code, created_by) values ('10000000-0000-0000-0000-0000000000b9', 'Fresh', 'FRESHBB1', '$A');
select 'inserted=' || group_budgets_enabled from groups where id = '10000000-0000-0000-0000-0000000000b9';")
expect "group_budgets_enabled defaults to false on existing groups" "$out" "seeded=false"
expect "group_budgets_enabled defaults to false on directly inserted groups" "$out" "inserted=false"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "select 'enabled=' || group_budgets_enabled::text from public.create_group('Brand New');" "")
expect "group_budgets_enabled defaults to false on newly created groups" "$out" "^enabled=false\$"

# is_group_admin
out=$(as_user $A "select 'alice=' || public.is_group_admin('$G'); select 'alice_g2=' || public.is_group_admin('$G2');" "")
expect "is_group_admin: active admin is admin of their group" "$out" "alice=true"
expect "  ...but not of a group they're not in" "$out" "alice_g2=false"
out=$(as_user $B "select 'bob=' || public.is_group_admin('$G');" "")
expect "is_group_admin: plain member is false" "$out" "bob=false"
out=$(as_user $A "reset role; update groups set admin_id = null where id = '$G'; set local role authenticated; select 'nulladmin=' || public.is_group_admin('$G');" "")
expect "is_group_admin: NULL admin_id is false" "$out" "nulladmin=false"
out=$(as_user $A "reset role; update group_members set active = false where id = '$MA'; set local role authenticated; select 'inactive=' || public.is_group_admin('$G');" "")
expect "is_group_admin: inactive admin membership is false" "$out" "inactive=false"

# The switch (set_group_budgets_enabled + direct UPDATE)
out=$(as_user $A "savepoint s; update groups set group_budgets_enabled = true where id = '$G'; rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "direct UPDATE of group_budgets_enabled by admin is blocked by column privileges" "$out" "permission denied"
expect "  ...and stays off" "$out" "on=false"

out=$(as_user $B "savepoint s; update groups set group_budgets_enabled = true where id = '$G'; rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "direct UPDATE of group_budgets_enabled by non-admin stays off" "$out" "on=false"

out=$(as_user $A "select 'r=' || public.set_group_budgets_enabled('$G', true)::text;" "select 'col=' || group_budgets_enabled::text from groups where id = '$G';")
expect "set_group_budgets_enabled: admin can turn budgets on" "$out" "^r=true\$"
expect "  ...and persists on groups" "$out" "^col=true\$"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "$gb_on select 'ret=' || public.set_group_budgets_enabled('$G', null);" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: null means off" "$out" "on=false"

out=$(as_user $B "savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: non-admin member is rejected" "$out" "Only the group admin"
expect "  ...and stays off" "$out" "on=false"
out=$(as_user $B "$gb_on savepoint s; select public.set_group_budgets_enabled('$G', false); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: non-admin member can't turn budgets off either" "$out" "on=true"
out=$(as_user $CU "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: departed member is rejected" "$out" "Only the group admin"
out=$(as_user $D "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: non-member is rejected" "$out" "Only the group admin"
out=$(as_user $E "savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: admin of another group is rejected" "$out" "Only the group admin"
expect "  ...and stays off" "$out" "on=false"
out=$(as_postgres "set local role anon; select public.set_group_budgets_enabled('$G', true);")
expect "set_group_budgets_enabled: anon is permission denied" "$out" "permission denied"

out=$(as_user $B "reset role; update groups set admin_id = null where id = '$G'; set local role authenticated; savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: NULL admin_id rejects non-admin" "$out" "Only the group admin"
expect "  ...and stays off" "$out" "on=false"
out=$(as_user $A "reset role; update groups set admin_id = null where id = '$G'; set local role authenticated; savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "set_group_budgets_enabled: NULL admin_id rejects former admin too" "$out" "on=false"

out=$(as_user $A "select id from public.get_or_create_personal_group() \gset pg_
savepoint s; select public.set_group_budgets_enabled(:'pg_id', true); rollback to savepoint s;" "select 'pers=' || bool_or(group_budgets_enabled) from groups where is_personal;")
expect "set_group_budgets_enabled: personal group is rejected" "$out" "Personal spaces use your own budgets"
expect "  ...and stays off" "$out" "pers=false"

# Admin writes & constraints
out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 250.00);
update group_budgets set amount = 300.00 where group_id = '$G' and category_id = '$CAT_G1';
select 'amt=' || amount::text from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: admin can insert, update and select" "$out" "^amt=300.00\$"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 250.00);
delete from group_budgets where group_id = '$G' and category_id = '$CAT_G1';
select 'n=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: admin can delete" "$out" "^n=0\$"

out=$(as_user $A "$gb_seed $gb_row $gb_on
select public.set_group_budgets_enabled('$G', false);" "select 'on=' || group_budgets_enabled from groups where id = '$G'; $gb_state")
expect "turning group budgets off keeps saved amounts" "$out" "on=false"
expect "  ...row kept" "$out" "rows=1"
expect "  ...amount kept" "$out" "amount=100.00"

for amt in 0 -5; do
  out=$(as_user $A "$gb_seed $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', $amt); rollback to savepoint s;" "$gb_state")
  expect "group_budgets CHECK rejects amount $amt" "$out" "violates check constraint"
  expect "  ...nothing stored for $amt" "$out" "rows=0"
done

out=$(as_user $A "$gb_seed $gb_row $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 70); rollback to savepoint s;" "$gb_state")
expect "group_budgets enforces one budget per category per group" "$out" "rows=1"
expect "  ...original amount kept" "$out" "amount=100.00"

out=$(as_user $A "$gb_seed $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G2', 100); rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS rejects category_id from another group on insert" "$out" "row-level security"
expect "  ...nothing stored" "$out" "rows=0"

out=$(as_user $A "$gb_seed $gb_row $gb_on savepoint s; update group_budgets set category_id = '$CAT_G2' where id = '$GB_ROW_ID'; rollback to savepoint s;" "select 'cat=' || category_id from group_budgets where id = '$GB_ROW_ID';")
expect "group_budgets RLS rejects moving a budget onto another group's category" "$out" "cat=$CAT_G1"

out=$(as_user $E "$gb_seed savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G2', '$CAT_G1', 50); rollback to savepoint s;" "select 'g2rows=' || count(*) from group_budgets where group_id = '$G2';")
expect "group_budgets RLS: group admin can't budget a category from a group they don't run" "$out" "g2rows=0"

# Reads
out=$(as_user $B "$gb_seed $gb_row
select 'off_count=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: non-admin sees 0 rows while budgets are disabled" "$out" "^off_count=0\$"

out=$(as_user $A "$gb_seed $gb_row
select 'admin_off=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: admin still sees budgets while disabled" "$out" "^admin_off=1\$"

out=$(as_user $B "$gb_seed $gb_row $gb_on
select 'on_amt=' || amount::text from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: non-admin member sees budgets once enabled" "$out" "^on_amt=100.00\$"

for pair in "$CU:departed" "$D:non-member" "$E:other-group-admin"; do
  who=${pair%%:*}; label=${pair#*:}
  out=$(as_user "$who" "$gb_seed $gb_row $gb_on
select 'seen=' || count(*) from group_budgets;" "")
  expect "group_budgets RLS: $label sees 0 rows even when enabled" "$out" "^seen=0\$"
done

out=$(as_postgres "set local role anon; select * from group_budgets;")
expect "group_budgets: anon is permission denied" "$out" "permission denied"

# Non-admin writes
out=$(as_user $B "$gb_seed $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1B', 150.00); rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: non-admin cannot insert" "$out" "row-level security"
expect "  ...nothing stored" "$out" "rows=0"

out=$(as_user $B "$gb_seed $gb_row $gb_on savepoint s; update group_budgets set amount = 999 where id = '$GB_ROW_ID'; rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: non-admin cannot update" "$out" "amount=100.00"

out=$(as_user $B "$gb_seed $gb_row $gb_on savepoint s; delete from group_budgets where id = '$GB_ROW_ID'; rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: non-admin cannot delete" "$out" "rows=1"

out=$(as_user $B "$gb_seed $gb_row savepoint s; update group_budgets set amount = 999 where id = '$GB_ROW_ID'; delete from group_budgets where id = '$GB_ROW_ID'; rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: non-admin cannot update or delete while disabled" "$out" "rows=1"
expect "  ...amount kept" "$out" "amount=100.00"

out=$(as_user $E "$gb_seed $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 50); rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: another group's admin cannot insert here" "$out" "rows=0"

out=$(as_user $CU "$gb_seed $gb_on savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 50); rollback to savepoint s;" "$gb_state")
expect "group_budgets RLS: departed member cannot insert" "$out" "rows=0"

# Separation from personal budgets & cascades
out=$(as_user $A "$gb_seed
select public.set_group_budgets_enabled('$G', true);
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 80);" \
  "select 'thresholds=' || count(*) from spending_thresholds;")
expect "group_budgets don't write personal spending_thresholds" "$out" "thresholds=0"

out=$(as_postgres "insert into categories (id, group_id, name, color) values ('$CAT_G1', '$G', 'Groceries', '#3B6E8C');
insert into group_budgets (id, group_id, category_id, amount) values ('$GB_ROW_ID', '$G', '$CAT_G1', 100.00);
delete from categories where id = '$CAT_G1';
$gb_state")
expect "deleting the category cascades and removes its group budget" "$out" "rows=0"

out=$(as_postgres "insert into categories (id, group_id, name, color) values ('$CAT_G2', '$G2', 'OtherGroupCat', '#8C5B3B');
insert into group_budgets (group_id, category_id, amount) values ('$G2', '$CAT_G2', 10);
delete from groups where id = '$G2';
select 'g2rows=' || count(*) from group_budgets where group_id = '$G2';")
expect "deleting the group cascades and removes its group budgets" "$out" "g2rows=0"

echo "== db hardening batch 2: private schema isolation"
out=$(as_postgres "select 'leaked=' || count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('is_group_member','handle_new_user','guard_member_active_change','recurring_next_due','generate_due_recurring_bills');")
expect "old internal helpers removed from public schema" "$out" "leaked=0"

out=$(as_postgres "select 'cron=' || command from cron.job where jobname = 'generate-due-subscriptions';")
expect "pg_cron job invokes private.generate_due_recurring_bills()" "$out" "cron=select private\.generate_due_recurring_bills\(\)"

out=$(as_user $B "select private.recurring_next_due(current_date, 'weekly', null);" "")
expect "authenticated cannot call private.recurring_next_due" "$out" "permission denied"

out=$(as_user $B "select private.prevent_group_id_change();" "")
expect "authenticated cannot call private.prevent_group_id_change" "$out" "permission denied"

out=$(as_postgres "set local role anon; savepoint s; select private.is_group_member('$G'); rollback to savepoint s;")
expect "anon cannot access private schema" "$out" "permission denied"

echo "== db hardening batch 2: composite same-group FKs & immutable group_id"
CATG1=70000000-0000-0000-0000-000000000001
CATG2=70000000-0000-0000-0000-000000000002
out=$(as_postgres "insert into categories (id, group_id, name) values ('$CATG1', '$G', 'Food'), ('$CATG2', '$G2', 'OtherFood');
savepoint s1; insert into bills (group_id, title, paid_by) values ('$G', 'CrossPayer', '$ME'); rollback to savepoint s1;
savepoint s2; insert into bills (group_id, title, paid_by, category_id) values ('$G', 'CrossCat', '$MA', '$CATG2'); rollback to savepoint s2;
savepoint s3; insert into payments (group_id, from_member, to_member, amount) values ('$G', '$ME', '$MA', 10); rollback to savepoint s3;
savepoint s4; insert into payments (group_id, from_member, to_member, amount) values ('$G', '$MA', '$ME', 10); rollback to savepoint s4;
savepoint s5; insert into recurring_bills (group_id, title, amount, paid_by, frequency, next_due_date) values ('$G', 'CrossRecPayer', 10, '$ME', 'monthly', current_date); rollback to savepoint s5;
savepoint s6; insert into recurring_bills (group_id, title, amount, paid_by, category_id, frequency, next_due_date) values ('$G', 'CrossRecCat', 10, '$MA', '$CATG2', 'monthly', current_date); rollback to savepoint s6;
savepoint s7; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CATG2', 50); rollback to savepoint s7;")
expect "bills rejects paid_by from another group" "$out" "bills_paid_by_same_group_fkey"
expect "bills rejects category_id from another group" "$out" "bills_category_same_group_fkey"
expect "payments rejects from_member from another group" "$out" "payments_from_member_same_group_fkey"
expect "payments rejects to_member from another group" "$out" "payments_to_member_same_group_fkey"
expect "recurring_bills rejects paid_by from another group" "$out" "recurring_bills_paid_by_same_group_fkey"
expect "recurring_bills rejects category_id from another group" "$out" "recurring_bills_category_same_group_fkey"
expect "group_budgets rejects category_id from another group at FK level" "$out" "group_budgets_category_same_group_fkey"

out=$(as_postgres "insert into categories (id, group_id, name) values ('$CATG1', '$G', 'Food');
insert into bills (id, group_id, title, paid_by, category_id) values ('71000000-0000-0000-0000-000000000001', '$G', 'Dinner', '$MA', '$CATG1');
insert into recurring_bills (id, group_id, title, amount, paid_by, category_id, frequency, next_due_date) values ('72000000-0000-0000-0000-000000000001', '$G', 'Sub', 10, '$MA', '$CATG1', 'monthly', current_date);
delete from categories where id = '$CATG1';
select 'bill=' || group_id || '/' || coalesce(category_id::text, 'null') from bills where id = '71000000-0000-0000-0000-000000000001';
select 'rec=' || group_id || '/' || coalesce(category_id::text, 'null') from recurring_bills where id = '72000000-0000-0000-0000-000000000001';")
expect "deleting category sets bills.category_id to null while keeping group_id" "$out" "bill=$G/null"
expect "deleting category sets recurring_bills.category_id to null while keeping group_id" "$out" "rec=$G/null"
reject "  ...without an error" "$out" "ERROR"

out=$(as_postgres "insert into categories (id, group_id, name) values ('$CATG1', '$G', 'Food');
insert into bills (id, group_id, title, paid_by) values ('71000000-0000-0000-0000-000000000002', '$G', 'Bill', '$MA');
insert into payments (id, group_id, from_member, to_member, amount) values ('73000000-0000-0000-0000-000000000001', '$G', '$MA', '$MB', 5);
insert into recurring_bills (id, group_id, title, amount, paid_by, frequency, next_due_date) values ('72000000-0000-0000-0000-000000000002', '$G', 'Sub', 10, '$MA', 'monthly', current_date);
insert into group_budgets (id, group_id, category_id, amount) values ('77000000-0000-0000-0000-000000000001', '$G', '$CATG1', 100);
savepoint m1; update bills set group_id = '$G2' where id = '71000000-0000-0000-0000-000000000002'; rollback to savepoint m1;
savepoint m2; update payments set group_id = '$G2' where id = '73000000-0000-0000-0000-000000000001'; rollback to savepoint m2;
savepoint m3; update categories set group_id = '$G2' where id = '$CATG1'; rollback to savepoint m3;
savepoint m4; update group_members set group_id = '$G2' where id = '$GUEST'; rollback to savepoint m4;
savepoint m5; update recurring_bills set group_id = '$G2' where id = '72000000-0000-0000-0000-000000000002'; rollback to savepoint m5;
savepoint m6; update group_budgets set group_id = '$G2' where id = '77000000-0000-0000-0000-000000000001'; rollback to savepoint m6;")
count_gid=$(grep -c "Changing group_id is not allowed" <<<"$out" || true)
if [ "$count_gid" -eq 6 ]; then pass=$((pass+1)); echo "PASS  changing group_id is blocked on all 6 tables"; else fail=$((fail+1)); echo "FAIL  changing group_id is blocked on all 6 tables (got $count_gid)"; echo "      $out"; fi

echo "== db hardening batch 2: claim_token RPC & 16-char invite_code"
out=$(as_user $A "savepoint s; update group_members set claim_token = gen_random_uuid() where id = '$GUEST'; rollback to savepoint s;" "")
expect "direct client UPDATE to group_members.claim_token is denied" "$out" "permission denied"

out=$(as_user $A "select 'existing=' || public.get_or_create_guest_claim_token('$GUEST');" "")
expect "get_or_create_guest_claim_token reuses an existing token" "$out" "existing=30000000-0000-0000-0000-000000000099"

out=$(as_user $A "insert into group_members (id, group_id, display_name) values ('20000000-0000-0000-0000-000000000098', '$G', 'NoTokenGuest');
select 't1=' || public.get_or_create_guest_claim_token('20000000-0000-0000-0000-000000000098');
select 't2=' || public.get_or_create_guest_claim_token('20000000-0000-0000-0000-000000000098');" "")
t1=$(grep -oE 't1=[0-9a-f-]+' <<<"$out" | cut -d= -f2)
t2=$(grep -oE 't2=[0-9a-f-]+' <<<"$out" | cut -d= -f2)
if [ -n "$t1" ] && [ "$t1" = "$t2" ]; then pass=$((pass+1)); echo "PASS  get_or_create_guest_claim_token mints once and reuses"; else fail=$((fail+1)); echo "FAIL  get_or_create_guest_claim_token mints once and reuses"; echo "      got: $out"; fi

out=$(as_user $A "savepoint s; select public.get_or_create_guest_claim_token('$MB'); rollback to savepoint s;" "")
expect "get_or_create_guest_claim_token rejects real members" "$out" "Only guests can have claim links"

out=$(as_user $A "update group_members set active = false where id = '$GUEST';
savepoint s; select public.get_or_create_guest_claim_token('$GUEST'); rollback to savepoint s;" "")
expect "get_or_create_guest_claim_token rejects archived guests" "$out" "Restore this guest before creating a claim link"

out=$(as_user $D "savepoint s; select public.get_or_create_guest_claim_token('$GUEST'); rollback to savepoint s;" "")
expect "get_or_create_guest_claim_token rejects non-members" "$out" "Guest not found"

out=$(as_postgres "set local role anon; savepoint s; select public.get_or_create_guest_claim_token('$GUEST'); rollback to savepoint s;")
expect "get_or_create_guest_claim_token rejects anon" "$out" "permission denied"

out=$(as_user $A "select 'len=' || length((public.create_group('Entropy')).invite_code);" "")
expect "new groups get a 16-char invite_code" "$out" "len=16"

echo "== db hardening batch 2: atomic set_bill_payers & delete_recurring_bill RPCs"
BPB=74000000-0000-0000-0000-000000000001
out=$(as_user $A "insert into bills (id, group_id, title, paid_by) values ('$BPB', '$G', 'Split', '$MA');
select public.set_bill_payers('$BPB', null, jsonb_build_array(jsonb_build_object('member_id', '$MA', 'amount', -5.50), jsonb_build_object('member_id', '$MB', 'amount', 0)));" \
  "select 'paid_by=' || coalesce(paid_by::text, 'null') from bills where id = '$BPB';
select 'payers=' || count(*) || ' sum=' || sum(amount) from bill_payers where bill_id = '$BPB';")
expect "set_bill_payers sets multi-payer rows (including negative/zero) and clears paid_by" "$out" "paid_by=null"
expect "  ...with exact rows saved" "$out" "payers=2 sum=-5\.50"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "insert into bills (id, group_id, title, paid_by) values ('$BPB', '$G', 'Atomic', null);
insert into bill_payers (bill_id, member_id, amount) values ('$BPB', '$MA', 12.00);
savepoint s; select public.set_bill_payers('$BPB', null, jsonb_build_array(jsonb_build_object('member_id', '$MA', 'amount', 6), jsonb_build_object('member_id', '$ME', 'amount', 6))); rollback to savepoint s;" \
  "select 'kept=' || count(*) || ' amt=' || sum(amount) from bill_payers where bill_id = '$BPB';")
expect "set_bill_payers rejects cross-group member atomically" "$out" "Every payer must belong to this group"
expect "  ...preserving existing bill_payers untouched" "$out" "kept=1 amt=12\.00"

out=$(as_user $A "insert into bills (id, group_id, title, paid_by) values ('$BPB', '$G', 'Single', null);
insert into bill_payers (bill_id, member_id, amount) values ('$BPB', '$MA', 10), ('$BPB', '$MB', 5);
select public.set_bill_payers('$BPB', '$MB', '[]'::jsonb);" \
  "select 'paid_by=' || paid_by from bills where id = '$BPB';
select 'payers=' || count(*) from bill_payers where bill_id = '$BPB';")
expect "set_bill_payers switches back to single payer" "$out" "paid_by=$MB"
expect "  ...clearing bill_payers" "$out" "payers=0"

out=$(as_user $D "savepoint s; select public.set_bill_payers('$BPB', '$MA', '[]'::jsonb); rollback to savepoint s;" "")
expect "set_bill_payers rejects non-members" "$out" "Bill not found"

out=$(as_postgres "set local role anon; savepoint s; select public.set_bill_payers('$BPB', '$MA', '[]'::jsonb); rollback to savepoint s;")
expect "set_bill_payers rejects anon" "$out" "permission denied"

TPL=75000000-0000-0000-0000-000000000001
out=$(as_user $A "insert into recurring_bills (id, group_id, title, amount, paid_by, frequency, next_due_date) values ('$TPL', '$G', 'KeepBills', 20, '$MA', 'monthly', current_date);
insert into bills (id, group_id, title, paid_by, recurring_bill_id) values ('76000000-0000-0000-0000-000000000001', '$G', 'KeepBills', '$MA', '$TPL');
select 'del=' || public.delete_recurring_bill('$TPL', false);" \
  "select 'tpl=' || count(*) from recurring_bills where id = '$TPL';
select 'bill=' || count(*) || ' link=' || coalesce(min(recurring_bill_id::text), 'null') from bills where id = '76000000-0000-0000-0000-000000000001';")
expect "delete_recurring_bill(false) deletes template and keeps generated bills unlinked" "$out" "del=0"
expect "  ...template gone" "$out" "tpl=0"
expect "  ...generated bill kept with recurring_bill_id=null" "$out" "bill=1 link=null"

out=$(as_user $A "insert into recurring_bills (id, group_id, title, amount, paid_by, frequency, next_due_date) values ('$TPL', '$G', 'WipeBills', 20, '$MA', 'monthly', current_date);
insert into bills (id, group_id, title, paid_by, recurring_bill_id) values
  ('76000000-0000-0000-0000-000000000002', '$G', 'Wipe1', '$MA', '$TPL'),
  ('76000000-0000-0000-0000-000000000003', '$G', 'Wipe2', '$MA', '$TPL');
select 'del=' || public.delete_recurring_bill('$TPL', true);" \
  "select 'tpl=' || count(*) from recurring_bills where id = '$TPL';
select 'bills=' || count(*) from bills where id in ('76000000-0000-0000-0000-000000000002','76000000-0000-0000-0000-000000000003');")
expect "delete_recurring_bill(true) atomically deletes generated bills and template" "$out" "del=2"
expect "  ...template gone" "$out" "tpl=0"
expect "  ...generated bills gone" "$out" "bills=0"

out=$(as_user $D "savepoint s; select public.delete_recurring_bill('$TPL', true); rollback to savepoint s;" "")
expect "delete_recurring_bill rejects non-members" "$out" "Subscription not found"

out=$(as_postgres "set local role anon; savepoint s; select public.delete_recurring_bill('$TPL', false); rollback to savepoint s;")
expect "delete_recurring_bill rejects anon" "$out" "permission denied"

echo "== section 6: per-group currency & admin-only RPC"
out=$(as_postgres "select 'trip=' || currency_code from groups where id = '$G'; select 'other=' || currency_code from groups where id = '$G2';")
expect "existing groups default to EUR" "$out" "trip=EUR"
expect "  ...both of them" "$out" "other=EUR"

for bad in "'eur'" "'EURO'" "'E1R'" "'EU'" "''" "null"; do
  out=$(as_postgres "savepoint s; update groups set currency_code = $bad where id = '$G'; rollback to savepoint s;
select 'code=' || currency_code from groups where id = '$G';")
  expect "groups.currency_code rejects $bad" "$out" "ERROR"
  expect "  ...and keeps EUR" "$out" "code=EUR"
done

out=$(as_postgres "select 'snapdefault=' || coalesce(column_default, 'none') || ' nullable=' || is_nullable from information_schema.columns
  where table_schema = 'public' and table_name = 'departure_snapshots' and column_name = 'currency_code';")
expect "departure_snapshots.currency_code is not null, default EUR" "$out" "snapdefault='EUR'.* nullable=NO"

out=$(as_user $B "savepoint s1; update groups set currency_code = 'USD' where id = '$G'; rollback to savepoint s1;
savepoint s2; select public.set_group_currency('$G', 'USD'); rollback to savepoint s2;" "")
expect "direct UPDATE to groups.currency_code is denied" "$out" "permission denied"
expect "non-admin cannot call set_group_currency" "$out" "Only the group admin can change the group currency"

out=$(as_user $D "savepoint s; select public.set_group_currency('$G', 'USD'); rollback to savepoint s;" "select 'code=' || currency_code from groups where id = '$G';")
expect "non-member cannot call set_group_currency" "$out" "code=EUR"

out=$(as_postgres "update groups set admin_id = null where id = '$G';
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$A', true) \\g /dev/null
savepoint s; select public.set_group_currency('$G', 'USD'); rollback to savepoint s;")
expect "NULL admin_id blocks set_group_currency" "$out" "Only the group admin can change the group currency"

out=$(as_user $A "select 'cur=' || public.set_group_currency('$G', ' jpy ');" \
  "select 'stored=' || currency_code from groups where id = '$G';")
expect "admin can change group currency and it normalizes to uppercase" "$out" "cur=JPY"
expect "  ...stored on groups" "$out" "stored=JPY"

out=$(as_user $A "$(tz_state "public.set_group_currency('$G', 'U5D')")" "")
expect "set_group_currency rejects invalid code with 22023" "$out" "sqlstate=22023"

out=$(as_postgres "set local role anon; savepoint s; select public.set_group_currency('$G', 'USD'); rollback to savepoint s;")
expect "set_group_currency rejects anon" "$out" "permission denied"

out=$(as_user $A "select 'gcur=' || (public.create_group('Tokyo', 'JPY')).currency_code;
select 'defcur=' || (public.create_group('Home')).currency_code;
savepoint s; select public.create_group('Bad', 'yen'); rollback to savepoint s;
select 'p1=' || (public.get_or_create_personal_group_with_currency('USD')).currency_code;
select 'p2=' || (public.get_or_create_personal_group_with_currency('GBP')).currency_code;" \
  "select 'bad_n=' || count(*) from groups where name = 'Bad';")
expect "create_group(name, currency_code) sets requested currency" "$out" "gcur=JPY"
expect "create_group(name) defaults to EUR" "$out" "defcur=EUR"
expect "create_group rejects invalid currency code" "$out" "bad_n=0"
expect "get_or_create_personal_group_with_currency sets initial currency" "$out" "p1=USD"
expect "  ...and keeps existing currency on subsequent calls" "$out" "p2=USD"

echo "== section 6: currency in stats payloads & departure snapshots (no mixed sums)"
BB1=5b000000-0000-0000-0000-000000000001; BB2=5b000000-0000-0000-0000-000000000002
BI1=6b000000-0000-0000-0000-000000000001; BI2=6b000000-0000-0000-0000-000000000002
MA2=20000000-0000-0000-0000-0000000000a2
mixed_cur="reset role;
update groups set currency_code = 'JPY' where id = '$G';
update groups set currency_code = 'USD' where id = '$G2';
insert into group_members (id, group_id, user_id, active) values ('$MA2', '$G2', '$A', true);
insert into bills (id, group_id, title, paid_by, created_at) values
  ('$BB1', '$G', 'Ramen', '$MA', '2026-05-01T10:00:00Z'),
  ('$BB2', '$G2', 'Diner', '$MA2', '2026-05-01T11:00:00Z');
insert into items (id, bill_id, name, total_price) values ('$BI1', '$BB1', 'Ramen', 3000.00), ('$BI2', '$BB2', 'Pie', 20.00);
insert into item_shares (item_id, member_id, shares) values ('$BI1', '$MA', 1), ('$BI1', '$MB', 1), ('$BI2', '$MA2', 1), ('$BI2', '$ME', 1);
set local role authenticated;"

out=$(as_user $A "$mixed_cur
select 'gs=' || (public.get_group_stats('$G', 'UTC')->>'currency_code');
select 'gs2=' || (public.get_group_stats('$G2', 'UTC')->>'currency_code');
select 'gtotal=' || (select sum((d->>'total')::bigint) from jsonb_array_elements(public.get_group_stats('$G', 'UTC')->'days') d);" "")
expect "get_group_stats carries the group's currency (JPY)" "$out" "gs=JPY"
expect "  ...and the other group's (USD)" "$out" "gs2=USD"
expect "  ...and totals only that group's bills" "$out" "gtotal=300000\$"

out=$(as_user $A "$mixed_cur
select 'g:' || (g->>'id') || '=' || coalesce(g->>'currency_code', 'MISSING') from jsonb_array_elements(public.get_account_stats('UTC')->'groups') g order by g->>'id';
select 'day:' || (d->>'group_id') || '=' || (d->>'paid') from jsonb_array_elements(public.get_account_stats('UTC')->'days') d order by d->>'group_id';
select 'bal:' || (g->>'currency_code') || '=' || (g->>'balance') from jsonb_array_elements(public.get_account_stats('UTC')->'groups') g order by 1;" "")
expect "get_account_stats: each live group carries its own currency (JPY)" "$out" "g:$G=JPY"
expect "  ...and USD for the other" "$out" "g:$G2=USD"
reject "  ...no group is missing a currency" "$out" "=MISSING"
expect "  ...per-day rows stay per group: JPY paid alone" "$out" "day:$G=300000\$"
expect "  ...USD paid alone" "$out" "day:$G2=2000\$"
reject "  ...never one mixed sum of both" "$out" "=302000"
expect "  ...balance per group in its own currency (JPY)" "$out" "bal:JPY=150000"
expect "  ...(USD)" "$out" "bal:USD=1000"

out=$(as_user $B "reset role; update groups set currency_code = 'JPY' where id = '$G'; set local role authenticated;
select public.remove_group_member('$G', '$B', 'Trip', 0, '{}'::jsonb) \\g /dev/null
reset role; update groups set currency_code = 'EUR' where id = '$G'; set local role authenticated;
select 'dep=' || coalesce(d->>'currency_code', 'MISSING') from jsonb_array_elements(public.get_account_stats('UTC')->'departed') d;" \
  "select 'snap=' || currency_code from departure_snapshots where user_id = '$B' and group_id = '$G';")
expect "remove_group_member snapshots the group's currency_code" "$out" "snap=JPY"
expect "get_account_stats: departed snapshot keeps its currency even after group changes currency" "$out" "dep=JPY"

echo "== section 6: profiles.time_zone privacy & timezone-aware subscription idempotency"
out=$(as_user $A "select 'tz=' || public.set_profile_time_zone('Pacific/Auckland');
select 'mine=' || coalesce(public.get_my_time_zone(), 'NULL');
select 'keep=' || coalesce(public.set_profile_time_zone('Asia/Tokyo', true), 'NULL');" \
  "select 'stored=' || time_zone from profiles where id = '$A';")
expect "set_profile_time_zone saves valid IANA time zone" "$out" "tz=Pacific/Auckland"
expect "get_my_time_zone reads caller's own time zone" "$out" "mine=Pacific/Auckland"
expect "set_profile_time_zone(only_if_null=true) does not overwrite existing zone" "$out" "keep=Pacific/Auckland"
expect "  ...persisted on profiles" "$out" "stored=Pacific/Auckland"

out=$(as_user $A "select 'first=' || coalesce(public.set_profile_time_zone('Asia/Tokyo', true), 'NULL');" \
  "select 'stored=' || time_zone from profiles where id = '$A';")
expect "set_profile_time_zone(only_if_null=true) sets when currently null" "$out" "first=Asia/Tokyo"
expect "  ...persisted on profiles" "$out" "stored=Asia/Tokyo"

out=$(as_user $B "reset role; update profiles set time_zone = 'Pacific/Auckland' where id = '$A'; set local role authenticated;
savepoint s; select time_zone from profiles where id = '$A'; rollback to savepoint s;
select 'name=' || display_name from profiles where id = '$A';" "")
expect "groupmate cannot select another user's profiles.time_zone" "$out" "permission denied"
expect "  ...groupmate can still read profiles.display_name" "$out" "name=alice"

out=$(as_user $B "savepoint s; update profiles set time_zone = 'Asia/Tokyo' where id = '$A'; rollback to savepoint s;" \
  "select 'tz=' || coalesce(time_zone, 'NULL') from profiles where id = '$A';")
expect "another user cannot change my time zone" "$out" "tz=NULL"

out=$(as_user $A "$(tz_state "public.set_profile_time_zone('Mars/Olympus')")" "")
expect "set_profile_time_zone rejects unknown time zone with 22023" "$out" "sqlstate=22023"

out=$(as_user $A "savepoint s; update profiles set time_zone = 'Mars/Olympus' where id = '$A'; rollback to savepoint s;" "")
expect "direct UPDATE to profiles.time_zone rejects unknown zone via trigger" "$out" "Unknown time zone"

out=$(as_postgres "update profiles set time_zone = 'Asia/Tokyo' where id = '$A'; update profiles set time_zone = null where id = '$A';
select 'tz=' || coalesce(time_zone, 'NULL') from profiles where id = '$A';")
expect "time_zone can be cleared back to null" "$out" "tz=NULL"

# Kiritimati (UTC+14) is always 1-2 calendar days ahead of Pago Pago (UTC-11),
# so "due today in Kiritimati" is always still in the future in Pago Pago.
RB=4b000000-0000-0000-0000-000000000001
kdue="(now() at time zone 'Pacific/Kiritimati')::date"
rdue="(now() at time zone 'Europe/Rome')::date"
sub_ins="insert into recurring_bills (id, group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date, created_by) values"
setz() { echo "update profiles set time_zone = $1 where id = '$A';"; }
mk() { echo "$sub_ins ('$RB', '$G', 'Gym', 30, '$MA', array['$MA','$MB']::uuid[], 'monthly', extract(day from $1)::int, $1, '$A');"; }
cnt="select 'bills=' || count(*) from bills where recurring_bill_id = '$RB';"

out=$(as_postgres "$(setz "'Pacific/Kiritimati'") $(mk "$kdue")
select 'created=' || private.generate_due_recurring_bills('$G');
$cnt
select 'onday=' || bool_and((created_at at time zone 'Pacific/Kiritimati')::date = $kdue) from bills where recurring_bill_id = '$RB';")
expect "subscription due today in creator's zone (Kiritimati): generated" "$out" "created=1"
expect "  ...one bill" "$out" "bills=1"
expect "  ...stamped on the due date in the creator's zone" "$out" "onday=true"

out=$(as_postgres "$(setz "'Pacific/Pago_Pago'") $(mk "$kdue")
select 'created=' || private.generate_due_recurring_bills('$G');
$cnt
select 'kept=' || (next_due_date = $kdue) from recurring_bills where id = '$RB';")
expect "same due date, creator in Pago Pago (still yesterday there): nothing yet" "$out" "created=0"
expect "  ...no bill" "$out" "bills=0"
expect "  ...due date unchanged" "$out" "kept=true"

out=$(as_postgres "$(setz null) $(mk "$rdue")
select 'created=' || private.generate_due_recurring_bills('$G');")
expect "no stored zone falls back to Europe/Rome (due today: generated)" "$out" "created=1"
out=$(as_postgres "$(setz null) $(mk "($rdue + 1)")
select 'created=' || private.generate_due_recurring_bills('$G');")
expect "  ...due tomorrow in Rome: not yet" "$out" "created=0"

out=$(as_postgres "do \$\$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.profiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%time_zone%' loop
    execute format('alter table public.profiles drop constraint %I', c); end loop;
  execute 'alter table public.profiles disable trigger user'; end \$\$;
update profiles set time_zone = 'Mars/Olympus' where id = '$A';
$(mk "$rdue")
select 'created=' || private.generate_due_recurring_bills('$G');")
expect "bad stored zone (bypassing validation) falls back to Europe/Rome without error" "$out" "created=1"
reject "  ...without an error" "$out" "ERROR"

out=$(as_postgres "$(setz "'Pacific/Kiritimati'") $(mk "$kdue")
select 'run1=' || private.generate_due_recurring_bills('$G');
select 'run2=' || private.generate_due_recurring_bills('$G');
$(setz "'Pacific/Pago_Pago'")
select 'west=' || private.generate_due_recurring_bills('$G');
$(setz "'Pacific/Kiritimati'")
select 'east=' || private.generate_due_recurring_bills('$G');
$(setz null)
select 'unset=' || private.generate_due_recurring_bills('$G');
$cnt")
expect "timezone-aware generator: first run creates one occurrence" "$out" "run1=1"
expect "  ...repeat run creates nothing" "$out" "run2=0"
expect "  ...moving west creates nothing" "$out" "west=0"
expect "  ...moving back east creates nothing" "$out" "east=0"
expect "  ...clearing the zone creates nothing" "$out" "unset=0"
expect "  ...exactly one bill" "$out" "bills=1"

odue="((now() at time zone 'Pacific/Kiritimati')::date - interval '70 days')::date"
out=$(as_postgres "$(setz "'Pacific/Kiritimati'") $(mk "$odue")
select 'run1=' || private.generate_due_recurring_bills('$G');
$(setz "'Pacific/Pago_Pago'")
select 'run2=' || private.generate_due_recurring_bills('$G');
$(setz "'Pacific/Kiritimati'")
select 'run3=' || private.generate_due_recurring_bills('$G');
select 'dupes=' || count(*) from (select (created_at at time zone 'Pacific/Kiritimati')::date d from bills where recurring_bill_id = '$RB' group by 1 having count(*) > 1) x;
$cnt")
expect "70 days overdue: catches up every missed month once" "$out" "run1=3"
expect "  ...zone change west adds nothing" "$out" "run2=0"
expect "  ...switching back east adds nothing" "$out" "run3=0"
expect "  ...no two bills on the same day" "$out" "dupes=0"
expect "  ...three bills in all" "$out" "bills=3"

# =============================================================================
# Offline drafts & sync: atomic, idempotent create_bill_draft & create_payment_draft
# =============================================================================
echo "== offline draft RPCs"

DBILL=5a000000-0000-0000-0000-000000000001
DITEM=5a000000-0000-0000-0000-000000000002
DPAY=5a000000-0000-0000-0000-000000000003
DBILL2=5a000000-0000-0000-0000-000000000004
CAT_A=5a000000-0000-0000-0000-000000000007
CAT_BAD=5a000000-0000-0000-0000-000000000099
MEM_BAD=5a000000-0000-0000-0000-000000000098

out=$(as_postgres "set local role anon; select public.create_bill_draft('$DBILL', '$G', 'Anon bill');")
expect "create_bill_draft: anon cannot execute" "$out" "ERROR:"

out=$(as_postgres "set local role anon; select public.create_payment_draft('$DPAY', '$G', '$MA', '$MB', 10);")
expect "create_payment_draft: anon cannot execute" "$out" "ERROR:"

out=$(as_user $D "select public.create_bill_draft('$DBILL', '$G', 'Outsider bill');" "")
expect "create_bill_draft: non-member rejected" "$out" "Not a member of this group"

out=$(as_user $CU "select public.create_bill_draft('$DBILL', '$G', 'Departed member bill');" "")
expect "create_bill_draft: departed member rejected" "$out" "Not a member of this group"

out=$(as_user $D "select public.create_payment_draft('$DPAY', '$G', '$MA', '$MB', 10);" "")
expect "create_payment_draft: non-member rejected" "$out" "Not a member of this group"

out=$(as_postgres "
insert into categories (id, group_id, name) values ('$CAT_A', '$G', 'Snacks');
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$A', true) \g /dev/null
select 'r1=' || public.create_bill_draft('$DBILL', '$G', 'Train snacks', 'Platform 4', '$MA', '$CAT_A', '2026-12-10T11:30:00Z', '$DITEM', 12.50, array['$MA','$MB']::uuid[])::text;
select 'r2=' || public.create_bill_draft('$DBILL', '$G', 'Train snacks', 'Platform 4', '$MA', '$CAT_A', '2026-12-10T11:30:00Z', '$DITEM', 12.50, array['$MA','$MB']::uuid[])::text;
reset role;
select 'bills=' || count(*) from bills where id = '$DBILL';
select 'items=' || count(*) from items where bill_id = '$DBILL';
select 'shares=' || count(*) from item_shares where item_id = '$DITEM';
select 'ts=' || to_char(created_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS') from bills where id = '$DBILL';")
expect "create_bill_draft: creates bill + item + shares atomically" "$out" '"created": true'
expect "  ...retry with same id is idempotent no-op" "$out" '"created": false'
expect "  ...exactly one bill row" "$out" "bills=1"
expect "  ...exactly one item row" "$out" "items=1"
expect "  ...two share rows" "$out" "shares=2"
expect "  ...preserves client created_at timestamp" "$out" "ts=2026-12-10T11:30:00"

out=$(as_user $A "select public.create_bill_draft('$DBILL2', '$G', 'Bad cat', null, '$MA', '$CAT_BAD', null, null, 5.00, array['$MA']::uuid[]);" "")
expect "create_bill_draft: deleted/unknown category rejected with category_missing" "$out" "category_missing"

out=$(as_user $A "select public.create_bill_draft('$DBILL2', '$G', 'Bad payer', null, '$MEM_BAD', null, null, null, 5.00, array['$MA']::uuid[]);" "")
expect "create_bill_draft: unknown payer rejected with member_missing" "$out" "member_missing"

out=$(as_user $A "select public.create_bill_draft('$DBILL2', '$G', 'Bad buyer', null, '$MA', null, null, null, 5.00, array['$MEM_BAD']::uuid[]);" "")
expect "create_bill_draft: unknown buyer rejected with member_missing" "$out" "member_missing"

out=$(as_user $A "select public.create_bill_draft('$DBILL2', '$G', '   ', null, '$MA', null, null, null, null, null);" "")
expect "create_bill_draft: blank title rejected" "$out" "Title is required"

out=$(as_user $A "
select 'p1=' || public.create_payment_draft('$DPAY', '$G', '$MA', '$MB', 25.40, '2026-12-11T09:15:00Z')::text;
select 'p2=' || public.create_payment_draft('$DPAY', '$G', '$MA', '$MB', 25.40, '2026-12-11T09:15:00Z')::text;" "
select 'cnt=' || count(*) from payments where id = '$DPAY';
select 'amt=' || amount from payments where id = '$DPAY';")
expect "create_payment_draft: creates payment" "$out" '"created": true'
expect "  ...retry with same id is idempotent no-op" "$out" '"created": false'
expect "  ...exactly one payment row" "$out" "cnt=1"
expect "  ...exact amount stored" "$out" "amt=25.40"

out=$(as_user $A "select public.create_payment_draft('5a000000-0000-0000-0000-000000000005', '$G', '$MA', '$MA', 10);" "")
expect "create_payment_draft: self-payment rejected" "$out" "Two distinct group members are required"

out=$(as_user $A "select public.create_payment_draft('5a000000-0000-0000-0000-000000000006', '$G', '$MA', '$MB', 0);" "")
expect "create_payment_draft: zero amount rejected" "$out" "Payment amount must be positive"

out=$(as_postgres "
insert into bills (id, group_id, title, paid_by, created_by) values ('$DBILL', '$G', 'Existing', '$MA', '$A');
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$E\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$E', true) \g /dev/null
select public.create_bill_draft('$DBILL', '$G2', 'Cross group spoof');")
expect "create_bill_draft: cross-group id collision rejected" "$out" "Bill id conflict"

out=$(as_postgres "
insert into payments (id, group_id, from_member, to_member, amount, created_by) values ('$DPAY', '$G', '$MA', '$MB', 15, '$A');
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$E\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$E', true) \g /dev/null
select public.create_payment_draft('$DPAY', '$G2', '$ME', '$ME', 15);")
expect "create_payment_draft: cross-group id collision rejected" "$out" "Payment id conflict"

# Detailed SQLSTATE / rounding / cross-group / privilege checks for offline draft RPCs
OD=bb000000-0000-4000-8000-0000000000
ODCAT=${OD}c1; ODCAT2=${OD}c2
ODCATS="insert into categories (id, group_id, name) values ('$ODCAT', '$G', 'Food'), ('$ODCAT2', '$G2', 'Elsewhere');"
V='\set VERBOSITY verbose'
od_as() { printf 'set local role authenticated;\nselect set_config('"'"'request.jwt.claims'"'"', '"'"'{"sub":"%s","role":"authenticated"}'"'"', true), set_config('"'"'request.jwt.claim.sub'"'"', '"'"'%s'"'"', true) \\g /dev/null\n' "$1" "$1"; }
od_bill() { echo "public.create_bill_draft(p_id => '$1', p_group_id => '$G', p_title => ${2}, p_paid_by => ${3}, p_category_id => ${4}, p_item_id => ${5}, p_amount => ${6}, p_buyer_ids => ${7})"; }
od_pay() { echo "public.create_payment_draft('$1', '$G', $2, $3, $4)"; }
ODI1="'${OD}f1'"; ODI2="'${OD}f2'"
OD_BUYERS="array['$MA','$MB','$GUEST']::uuid[]"

out=$(as_postgres "$V
set local role authenticated;
select $(od_bill ${OD}01 "'x'" null null null null null);")
expect "create_bill_draft: missing auth.uid refused with 42501" "$out" "ERROR:  42501"
out=$(as_postgres "$V
set local role authenticated;
select $(od_pay ${OD}02 "'$MA'" "'$MB'" 1);")
expect "create_payment_draft: missing auth.uid refused with 42501" "$out" "ERROR:  42501"

for who in $D $E; do
  out=$(as_user $who "$V
select $(od_bill ${OD}03 "'x'" null null null null null);" "")
  expect "create_bill_draft: non-member $who refused with 42501" "$out" "ERROR:  42501"
  out=$(as_user $who "$V
select $(od_pay ${OD}04 "'$MA'" "'$MB'" 1);" "")
  expect "create_payment_draft: non-member $who refused with 42501" "$out" "ERROR:  42501"
done

out=$(as_postgres "$ODCATS
$(od_as $B)
select 'r=' || public.create_bill_draft('${OD}10', '$G', '  Market  ', 'cash', '$MA', '$ODCAT', '2026-01-31T23:30:00Z', $ODI1, 10.006, array['$MA','$MB','$MB','$GUEST']::uuid[])::text;
reset role;
select 'title=[' || title || '] note=' || note || ' by=' || (created_by = '$B') || ' at=' || (created_at = '2026-01-31T23:30:00Z') || ' payer=' || (paid_by = '$MA') || ' cat=' || (category_id = '$ODCAT') from bills where id = '${OD}10';
select 'item=' || name || '/' || quantity || '/' || total_price || '/' || unit_price || '/nocat=' || (category_id is null) from items where bill_id = '${OD}10';
select 'items=' || count(*) from items where bill_id = '${OD}10';
select 'shares=' || count(*) || '/' || sum(shares) from item_shares s join items i on i.id = s.item_id where i.bill_id = '${OD}10';")
expect "create_bill_draft: trims title, rounds amount, deduplicates buyers" "$out" '"created": true'
expect "  ...stores trimmed title, note, caller, created_at, payer, category" "$out" "title=\[Market\] note=cash by=true at=true payer=true cat=true"
expect "  ...creates one rounded item named after title with null category" "$out" "item=Market/1.00/10.01/10.01/nocat=true"
expect "  ...exactly one item" "$out" "items=1"
expect "  ...distinct buyers with 1 share each" "$out" "shares=3/3.00"

first="select $(od_bill ${OD}11 "'Twice'" "'$MA'" null $ODI1 12 "$OD_BUYERS") \g /dev/null"
out=$(as_user $A "$first
select 'r=' || $(od_bill ${OD}11 "'Changed'" "'$MB'" null $ODI2 99 "$OD_BUYERS")::text;" "
select 'bills=' || count(*) || ' title=' || min(title) from bills where id = '${OD}11';
select 'items=' || count(*) || ' total=' || sum(total_price) from items where bill_id = '${OD}11';
select 'shares=' || count(*) from item_shares s join items i on i.id = s.item_id where i.bill_id = '${OD}11';")
expect "create_bill_draft: retry returns created false without overwriting" "$out" '"created": false'
expect "  ...original bill untouched" "$out" "bills=1 title=Twice"
expect "  ...no duplicate item" "$out" "items=1 total=12.00"
expect "  ...no duplicate shares" "$out" "shares=3"

out=$(as_postgres "$V
insert into bills (id, group_id, title, created_by) values ('${OD}12', '$G', 'Secret', '$A');
$(od_as $E)
select public.create_bill_draft('${OD}12', '$G2', 'Spoof');")
expect "create_bill_draft: same bill id in another group raises 23505" "$out" "ERROR:  23505: Bill id conflict"
reject "  ...and leaks nothing" "$out" "Secret"

out=$(as_user $A "$V
select $(od_bill ${OD}13 "'   '" null null null null null);" "")
expect "create_bill_draft: blank title raises 22023" "$out" "ERROR:  22023"
out=$(as_user $A "$V
select public.create_bill_draft(null, '$G', 'x');" "")
expect "create_bill_draft: null id raises 22023" "$out" "ERROR:  22023"

out=$(as_user $A "$V
select $(od_bill ${OD}14 "'x'" "'$ME'" null null null null);" "")
expect "create_bill_draft: cross-group payer raises 23503" "$out" "ERROR:  23503"
expect "  ...with detail member_missing" "$out" "DETAIL:  member_missing"
out=$(as_postgres "$V
$ODCATS
$(od_as $A)
select $(od_bill ${OD}15 "'x'" null "'$ODCAT2'" null null null);")
expect "create_bill_draft: cross-group category raises 23503" "$out" "ERROR:  23503"
expect "  ...with detail category_missing" "$out" "DETAIL:  category_missing"
out=$(as_user $A "$V
select $(od_bill ${OD}16 "'x'" null null $ODI1 5 "array['$MA','$ME']::uuid[]");" "")
expect "create_bill_draft: cross-group buyer raises 23503" "$out" "ERROR:  23503"
expect "  ...with detail member_missing" "$out" "DETAIL:  member_missing"

out=$(as_user $A "select 'r=' || $(od_bill ${OD}17 "'Later'" null null null null "$OD_BUYERS")::text;" "
select 'bills=' || count(*) from bills where id = '${OD}17';
select 'items=' || count(*) from items where bill_id = '${OD}17';
select 'at=' || (created_at > now() - interval '1 minute') from bills where id = '${OD}17';")
expect "create_bill_draft: null amount creates bill with 0 items" "$out" "bills=1"
expect "  ...zero items" "$out" "items=0"
expect "  ...created_at defaults to now" "$out" "at=true"

out=$(as_user $A "select $(od_bill ${OD}18 "'Discount'" null null $ODI1 -3.456 "$OD_BUYERS") \g /dev/null" "
select 'amt=' || total_price from items where bill_id = '${OD}18';")
expect "create_bill_draft: negative amount allowed and rounded" "$out" "amt=-3.46"

out=$(as_user $A "select 'p1=' || public.create_payment_draft('${OD}20', '$G', '$MA', '$GUEST', 7.005, '2026-02-28T23:00:00Z')::text;
select 'p2=' || public.create_payment_draft('${OD}20', '$G', '$MA', '$GUEST', 99)::text;" "
select 'n=' || count(*) || ' amt=' || min(amount) from payments where id = '${OD}20';
select 'by=' || (created_by = '$A') || ' at=' || (created_at = '2026-02-28T23:00:00Z') from payments where id = '${OD}20';")
expect "create_payment_draft: rounds amount and preserves caller/created_at" "$out" 'p1=.*"created": true'
expect "  ...retry returns created false" "$out" 'p2=.*"created": false'
expect "  ...one rounded payment row" "$out" "n=1 amt=7.01"
expect "  ...caller and created_at kept" "$out" "by=true at=true"

out=$(as_postgres "$V
insert into payments (id, group_id, from_member, to_member, amount, created_by) values ('${OD}21', '$G', '$MA', '$MB', 15, '$A');
$(od_as $E)
select public.create_payment_draft('${OD}21', '$G2', '$ME', '$ME', 15);")
expect "create_payment_draft: same payment id in another group raises 23505" "$out" "ERROR:  23505: Payment id conflict"

for amt in 0 -1; do
  out=$(as_user $A "$V
select $(od_pay ${OD}22 "'$MA'" "'$MB'" $amt);" "")
  expect "create_payment_draft: amount $amt raises 22023" "$out" "ERROR:  22023"
done
out=$(as_user $A "$V
select $(od_pay ${OD}23 "'$MA'" "'$MA'" 5);" "")
expect "create_payment_draft: self-payment raises 22023" "$out" "ERROR:  22023"
out=$(as_user $A "$V
select $(od_pay ${OD}24 "'$MA'" "'$ME'" 5);" "")
expect "create_payment_draft: cross-group member raises 23503" "$out" "ERROR:  23503"
expect "  ...with detail member_missing" "$out" "DETAIL:  member_missing"

ODSIG_B="public.create_bill_draft(uuid,uuid,text,text,uuid,uuid,timestamptz,uuid,numeric,uuid[])"
ODSIG_P="public.create_payment_draft(uuid,uuid,uuid,uuid,numeric,timestamptz)"
for sig in "$ODSIG_B" "$ODSIG_P"; do
  out=$(as_postgres "select 'anon=' || has_function_privilege('anon', '$sig', 'execute') || ' auth=' || has_function_privilege('authenticated', '$sig', 'execute');
select 'public=' || exists(select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = '$sig'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE');
select 'secdef=' || prosecdef || ' path=' || array_to_string(proconfig, ',') from pg_proc where oid = '$sig'::regprocedure;")
  expect "offline draft RPC EXECUTE: authenticated only ($sig)" "$out" "anon=false auth=true"
  expect "  ...not PUBLIC" "$out" "public=false"
  expect "  ...SECURITY DEFINER with search_path=public" "$out" "secdef=true path=search_path=public"
done

echo "== push notifications: subscriptions, preferences, RLS, outbox, budget alerts"
out=$(as_user $A "select public.upsert_push_subscription('https://push.example/sub-a1', 'p256dh-key-a', 'auth-key-a', 'Chrome on Android');" \
  "select 'subs=' || count(*) from push_subscriptions where user_id = '$A';
   select 'privacy=' || content_privacy from notification_preferences where user_id = '$A';")
expect "upsert_push_subscription inserts device and default private prefs" "$out" "subs=1"
expect "  ...default content_privacy is private" "$out" "privacy=private"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "savepoint s; select public.upsert_push_subscription('http://insecure.example/sub', 'k', 'a', 'Browser'); rollback to savepoint s;" "")
expect "upsert_push_subscription rejects non-https endpoint" "$out" "valid https URL"

out=$(as_postgres "
insert into push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
values ('$A', 'https://push.example/shared-browser', 'key-a', 'auth-a', 'Chrome');
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true),
       set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
select 'bob_sees_a=' || count(*) from push_subscriptions where user_id = '$A';
select public.upsert_push_subscription('https://push.example/shared-browser', 'key-b', 'auth-b', 'Chrome');
reset role;
select 'owner=' || user_id from push_subscriptions where endpoint = 'https://push.example/shared-browser';")
expect "user B cannot view user A's push subscriptions" "$out" "bob_sees_a=0"
expect "shared-device endpoint takeover reassigns endpoint to caller" "$out" "owner=$B"

out=$(as_user $D "savepoint s; insert into group_notification_settings (user_id, group_id, muted) values ('$D', '$G', true); rollback to savepoint s;" \
  "select 'rows=' || count(*) from group_notification_settings where user_id = '$D';")
expect "non-member cannot mute a group they do not belong to" "$out" "rows=0"

out=$(as_user $A "insert into group_notification_settings (user_id, group_id, muted) values ('$A', '$G', true);" \
  "select 'muted=' || muted from group_notification_settings where user_id = '$A' and group_id = '$G';")
expect "active member can mute their own group notifications" "$out" "muted=t"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $A "savepoint s1; select count(*) from push_outbox; rollback to savepoint s1;
savepoint s2; select count(*) from budget_alert_sent; rollback to savepoint s2;
savepoint s3; select * from public.claim_push_outbox(5, null, null); rollback to savepoint s3;
savepoint s4; select * from public.evaluate_group_budget_alerts('$G'); rollback to savepoint s4;" "")
expect "authenticated cannot read push_outbox or call service-role worker RPCs" "$out" "permission denied"

out=$(as_user $A "savepoint s; select public.enqueue_test_push(); rollback to savepoint s;" "")
expect "enqueue_test_push rejects user without subscriptions" "$out" "Enable notifications on this device"

out=$(as_user $A "select public.upsert_push_subscription('https://push.example/test-a', 'k', 'a', 'Safari');
select public.enqueue_test_push();
savepoint s; select public.enqueue_test_push(); rollback to savepoint s;" \
  "select 'queued=' || count(*) from push_outbox where event_type = 'test_push' and target_user_id = '$A';")
expect "enqueue_test_push queues test_push once subscribed" "$out" "queued=1"
expect "  ...and rate-limits immediate repeat within 30s" "$out" "wait 30 seconds"

out=$(as_postgres "
insert into bills (id, group_id, title, paid_by, created_by, created_at)
values ('50000000-0000-0000-0000-000000000001', '$G', 'Fresh dinner', '$MA', '$A', now());
insert into bills (id, group_id, title, paid_by, created_by, created_at)
values ('50000000-0000-0000-0000-000000000002', '$G', 'Old import', '$MA', '$A', now() - interval '3 days');
insert into payments (id, group_id, from_member, to_member, amount, created_by, created_at)
values ('50000000-0000-0000-0000-000000000003', '$G', '$MB', '$MA', 12.50, '$B', now());
insert into payments (id, group_id, from_member, to_member, amount, created_by, created_at)
values ('50000000-0000-0000-0000-000000000004', '$G', '$MB', '$MA', 9.00, '$B', now() - interval '3 days');
select 'bills_queued=' || count(*) from push_outbox where event_type = 'bill_created' and group_id = '$G';
select 'payments_queued=' || count(*) from push_outbox where event_type = 'payment_recorded' and group_id = '$G';
select 'dispatched=' || private.dispatch_push_outbox();")
expect "fresh shared bill enqueues bill_created and ignores >24h backdated bill" "$out" "bills_queued=1"
expect "fresh shared payment enqueues payment_recorded and ignores >24h backdated payment" "$out" "payments_queued=1"
expect "dispatch_push_outbox degrades cleanly without Vault/pg_net" "$out" "dispatched=false"
reject "  ...without an error" "$out" "ERROR"

out=$(as_postgres "
update groups set group_budgets_enabled = true where id = '$G';
insert into categories (id, group_id, name, color) values ('60000000-0000-0000-0000-000000000001', '$G', 'Groceries', '#4338ca');
insert into group_budgets (group_id, category_id, amount) values ('$G', '60000000-0000-0000-0000-000000000001', 100.00);
insert into bills (id, group_id, title, paid_by, category_id, created_by, created_at)
values ('60000000-0000-0000-0000-000000000010', '$G', 'Lidl', '$MA', '60000000-0000-0000-0000-000000000001', '$A', now());
insert into items (id, bill_id, name, unit_price, quantity, total_price)
values ('60000000-0000-0000-0000-000000000011', '60000000-0000-0000-0000-000000000010', 'Shop', 120.00, 1, 120.00);
select 'run1=' || count(*) || ',pcts=' || coalesce(string_agg(distinct threshold_pct::text, ',' order by threshold_pct::text), '')
  from public.evaluate_group_budget_alerts('$G');
select 'run2=' || count(*) from public.evaluate_group_budget_alerts('$G');
select 'budget_actor=' || coalesce(actor_user_id::text, 'NULL')
  from public.push_outbox
  where event_type = 'budget_alert' and group_id = '$G' and target_user_id is null and processed_at is null;
set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true),
       set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
insert into items (id, bill_id, name, unit_price, quantity, total_price)
values ('60000000-0000-0000-0000-000000000012', '60000000-0000-0000-0000-000000000010', 'Milk', 5.00, 1, 5.00);
reset role;
select 'budget_actor_after_b=' || coalesce(actor_user_id::text, 'NULL')
  from public.push_outbox
  where event_type = 'budget_alert' and group_id = '$G' and target_user_id is null and processed_at is null;")
expect "budget jump >100% notifies active real members (A, B) with 100% only" "$out" "run1=2,pcts=100"
expect "  ...repeat evaluation in same month deduplicates to 0" "$out" "run2=0"
expect "  ...coalesced budget-check outbox row records actor_user_id (A)" "$out" "budget_actor=$A"
expect "  ...item edit by B updates coalesced budget-check actor_user_id to B" "$out" "budget_actor_after_b=$B"
reject "  ...without an error" "$out" "ERROR"

PUSH_SUB_A="insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ('$A', 'https://push.test/sub-a', 'k', 'a');"
PUSH_ALL_A="$PUSH_SUB_A
insert into notification_preferences (user_id) values ('$A');
insert into group_notification_settings (user_id, group_id, muted) values ('$A', '$G', true);"

out=$(as_user $A "$PUSH_ALL_A
select 'own=' || (select count(*) from push_subscriptions) || '/' || (select count(*) from notification_preferences) || '/' || (select count(*) from group_notification_settings);" "")
expect "owner can create and read own push rows across all 3 tables" "$out" "own=1/1/1"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $B "reset role; $PUSH_ALL_A set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
select 'seen=' || (select count(*) from push_subscriptions) || '/' || (select count(*) from notification_preferences) || '/' || (select count(*) from group_notification_settings);
update push_subscriptions set device_label = 'hacked';
update notification_preferences set content_privacy = 'detailed';
update group_notification_settings set muted = false;
delete from push_subscriptions; delete from notification_preferences; delete from group_notification_settings;" \
"select 'left=' || (select count(*) from push_subscriptions where device_label <> 'hacked') || '/' || (select count(*) from notification_preferences where content_privacy = 'private') || '/' || (select count(*) from group_notification_settings where muted);")
expect "user B sees none of user A's push rows across all 3 tables" "$out" "seen=0/0/0"
expect "user B cannot update or delete user A's push rows" "$out" "left=1/1/1"

for t in push_outbox budget_alert_sent; do
  out=$(as_user $A "select count(*) from $t;" "")
  expect "authenticated cannot select $t" "$out" "permission denied"
  out=$(as_user $A "insert into $t default values;" "")
  expect "authenticated cannot insert into $t" "$out" "permission denied"
done

for args in "'https://push.test/x', ' ', 'a'" "'https://push.test/x', 'k', ''" "'', 'k', 'a'"; do
  out=$(as_user $A "savepoint s; select public.upsert_push_subscription($args, 'L'); rollback to savepoint s;" "select 'n=' || count(*) from push_subscriptions;")
  expect "upsert_push_subscription rejects blank input ($args)" "$out" "ERROR"
  expect "  ...and stores nothing" "$out" "n=0"
done

out=$(as_user $B "reset role; $PUSH_SUB_A set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
select public.upsert_push_subscription('https://push.test/sub-a', 'k2', 'a2', 'Shared laptop') \g /dev/null
select 'bsees=' || count(*) from push_subscriptions;
select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$A', true) \g /dev/null
select 'asees=' || count(*) from push_subscriptions;" \
"select 'owner=' || user_id from push_subscriptions where endpoint = 'https://push.test/sub-a';")
expect "reassigned endpoint is owned by new account" "$out" "owner=$B"
expect "  ...new owner sees it" "$out" "bsees=1"
expect "  ...old owner no longer does" "$out" "asees=0"

PUSH_BILL=60000000-0000-0000-0000-0000000000bb
out=$(as_user $A "insert into bills (id, group_id, title, paid_by, created_by) values ('$PUSH_BILL', '$G', 'Dinner', '$MA', '$A');" \
"select 'pending=' || count(*) || ' delay=' || bool_and(deliver_after between now() + interval '110 seconds' and now() + interval '130 seconds') from push_outbox where event_type = 'bill_created' and entity_id = '$PUSH_BILL' and processed_at is null;")
expect "new shared bill queues one push about 2 minutes out" "$out" "pending=1 delay=true"

out=$(as_user $A "insert into bills (id, group_id, title, paid_by, created_by, created_at) values ('$PUSH_BILL', '$G', 'Old', '$MA', '$A', now() - interval '25 hours');
insert into items (bill_id, name, total_price) values ('$PUSH_BILL', 'x', 5);" \
"select 'rows=' || count(*) || ' ' || coalesce(string_agg(event_type, ','), '') from push_outbox where created_at >= now();")
expect "backdated bill and its items queue nothing" "$out" "rows=0( |$)"

out=$(as_user $A "insert into payments (group_id, from_member, to_member, amount, created_by, created_at) values ('$G', '$MA', '$MB', 12.34, '$A', now() - interval '25 hours');" \
"select 'rows=' || count(*) || ' ' || coalesce(string_agg(event_type, ','), '') from push_outbox where created_at >= now();")
expect "backdated payment queues nothing" "$out" "rows=0( |$)"

out=$(as_user $A "select private.dispatch_push_outbox();" "")
expect "authenticated cannot run private.dispatch_push_outbox" "$out" "permission denied"

echo "== item renames"
RENAME="insert into item_renames (group_id, printed_key, shop, name) values ('$G', 'fr rossa', 'lidl', 'Frutti rossi')"
out=$(as_user $B "$RENAME; insert into item_renames (group_id, printed_key, shop, name) values ('$G', 'fr rossa', 'lidl', 'Fragole')
on conflict (group_id, printed_key, shop) do update set name = excluded.name, updated_at = now();
select 'mine=' || string_agg(name, ',') from item_renames;" "")
expect "member saves a rename, and saving it again replaces it" "$out" "mine=Fragole$"
for who in "$CU removed-member" "$D stranger" "$E other-group"; do
  set -- $who
  out=$(as_user $1 "savepoint s; $RENAME; rollback to savepoint s;" "select 'n=' || count(*) from item_renames;")
  expect "$2 can't save one in this group" "$out" "row-level security"
  out=$(as_user $1 "reset role; $RENAME; set local role authenticated; select 'seen=' || count(*) from item_renames;" "")
  expect "  ...or see its renames" "$out" "seen=0"
done
out=$(as_user $B "$RENAME; delete from item_renames;" "")
expect "nobody deletes one directly" "$out" "permission denied"
out=$(as_postgres "$RENAME; set local role anon; select count(*) from item_renames;")
expect "signed out can't read them" "$out" "permission denied"

echo "== items set aside"
SA_BILL=70000000-0000-0000-0000-0000000000a1; SA_CAT=70000000-0000-0000-0000-0000000000c1; SA_GONE=70000000-0000-0000-0000-0000000000c2
SA_SETUP="insert into categories (id, group_id, name) values ('$SA_CAT', '$G', 'Set-aside cat'), ('$SA_GONE', '$G', 'Set-aside gone');
insert into bills (id, group_id, title, paid_by, created_by) values ('$SA_BILL', '$G', 'Shop', '$MA', '$A');
insert into items (id, bill_id, name, unit_price, quantity, total_price, category_id, printed_name, name_suggested) values
  ('70000000-0000-0000-0000-000000000001', '$SA_BILL', 'Milk', 1.25, 2, 2.50, '$SA_CAT', 'LATTE', true),
  ('70000000-0000-0000-0000-000000000002', '$SA_BILL', 'Wine', 8, 1, 8, '$SA_GONE', null, false),
  ('70000000-0000-0000-0000-000000000003', '$SA_BILL', 'Bag', 0.10, 1, 0.10, null, null, false);
insert into item_shares (item_id, member_id, shares) values
  ('70000000-0000-0000-0000-000000000001', '$MA', 1), ('70000000-0000-0000-0000-000000000001', '$MB', 2),
  ('70000000-0000-0000-0000-000000000002', '$GUEST', 1);"
SA_LIST="select 'items=' || coalesce(string_agg(i.name || ':' || i.unit_price || 'x' || i.quantity || '=' || i.total_price || ':' || coalesce(c.name, '-') || ':' || coalesce(i.printed_name, '-') || ':' || i.name_suggested || ':'
  || coalesce((select string_agg(right(s.member_id::text, 1) || '*' || s.shares, '+' order by s.member_id) from item_shares s where s.item_id = i.id), 'nobody'), ' | ' order by i.created_at, i.ctid), 'none')
  from items i left join categories c on c.id = i.category_id where i.bill_id = '$SA_BILL';"
SA_ASIDE="select public.set_items_aside('$SA_BILL', array['$MA','$GUEST','$ME']::uuid[]);"
SA_BACK="select public.bring_items_back((select id from items where bill_id = '$SA_BILL' limit 1));"

out=$(as_user $B "$SA_SETUP $SA_ASIDE" "$SA_LIST
select 'aside=' || jsonb_array_length(set_aside) from items where bill_id = '$SA_BILL';")
expect "several items become one amount, shared by the group's own people only" "$out" "items=Shop:10.60x1.00=10.60:-:-:false:a\*1.00\+9\*1.00$"
expect "  ...with the items set aside on it" "$out" "aside=3"
out=$(as_user $B "$SA_SETUP $SA_ASIDE select 'total=' || (bool_or(b::text ~ 'set_aside') || ' listed=' || bool_or(b::text ~ '10.6')) from public.get_group_bills('$G') b;" "")
expect "  ...and not in the group's list, which has the amount" "$out" "total=false listed=true"

out=$(as_user $B "$SA_SETUP $SA_ASIDE update items set total_price = 12, unit_price = 12 where bill_id = '$SA_BILL';
delete from categories where id = '$SA_GONE'; $SA_BACK" "$SA_LIST")
expect "they come back as they were, without a category deleted meanwhile" "$out" \
  "items=Milk:1.25x2.00=2.50:Set-aside cat:LATTE:true:a\*1.00\+b\*2.00 \| Wine:8.00x1.00=8.00:-:-:false:9\*1.00 \| Bag:0.10x1.00=0.10:-:-:false:nobody$"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $B "$SA_SETUP $SA_ASIDE $SA_ASIDE $SA_BACK $SA_BACK" "select 'n=' || count(*) from items where bill_id = '$SA_BILL';")
expect "asking twice, either way, changes nothing more" "$out" "n=3$"
out=$(as_user $B "$SA_SETUP $SA_ASIDE insert into items (bill_id, name, total_price) values ('$SA_BILL', 'Later', 1); $SA_ASIDE $SA_BACK
select public.bring_items_back((select id from items where bill_id = '$SA_BILL' and name = 'Shop'));" "select 'n=' || count(*) || ' sum=' || sum(total_price) from items where bill_id = '$SA_BILL';")
expect "an amount set aside itself keeps what it stood in for" "$out" "n=4 sum=11.60$"

for who in "$CU removed-member" "$D stranger" "$E other-group"; do
  set -- $who
  out=$(as_user $1 "reset role; $SA_SETUP set local role authenticated; savepoint s; $SA_ASIDE rollback to savepoint s;" "$SA_LIST")
  expect "$2 can't set a bill's items aside" "$out" "Bill not found"
  expect "  ...so they stay" "$out" "items=Milk.*Wine.*Bag"
  out=$(as_user $1 "reset role; $SA_SETUP $SA_ASIDE create temp table sa as select id from items where bill_id = '$SA_BILL'; grant select on sa to authenticated; set local role authenticated;
select public.bring_items_back((select id from sa));" "$SA_LIST")
  expect "  ...or bring them back" "$out" "items=Shop"
  reject "  ...without an error" "$out" "ERROR"
done
out=$(as_postgres "set local role anon; $SA_ASIDE")
expect "signed out can't call it" "$out" "permission denied"
out=$(as_postgres "set local role anon; select public.bring_items_back('70000000-0000-0000-0000-000000000001');")
expect "  ...nor the way back" "$out" "permission denied"
# A new column of items has to go into bring_items_back() too, or it's lost there.
out=$(as_postgres "select 'missing=' || coalesce(string_agg(column_name, ','), 'none') from information_schema.columns
where table_schema = 'public' and table_name = 'items' and column_name not in ('id', 'bill_id')
  and pg_get_functiondef('public.bring_items_back(uuid)'::regprocedure) !~ ('entry->>?''' || column_name || '''');")
expect "every column of an item comes back" "$out" "missing=none"
out=$(as_postgres "$SA_SETUP savepoint s; update items set set_aside = '{}' where bill_id = '$SA_BILL';")
expect "set_aside only takes a list" "$out" "items_set_aside_is_list"

SA_ONLY_ASIDE="$SA_SETUP select public.set_items_aside('$SA_BILL', array['$MA']::uuid[]); update group_members set active = false where id = '$GUEST';"
out=$(as_user $A "$SA_ONLY_ASIDE savepoint s; select public.delete_guest_permanently('$GUEST'); rollback to savepoint s;" "select 'guest=' || count(*) from group_members where id = '$GUEST';")
expect "a guest on an item set aside can't be deleted for good" "$out" "still on at least one bill"
out=$(as_user $A "$SA_ONLY_ASIDE delete from bills where id = '$SA_BILL'; select public.delete_guest_permanently('$GUEST');" "select 'guest=' || count(*) from group_members where id = '$GUEST';")
expect "  ...until the bill is gone" "$out" "guest=0"

echo "== bringing bills in from another app, and taking them back"
IM=80000000-0000-0000-0000-000000000001; IM2=80000000-0000-0000-0000-000000000002; NEWG=80000000-0000-0000-0000-0000000000f0
IB1=80000000-0000-0000-0000-0000000000b1; IB2=80000000-0000-0000-0000-0000000000b2; IP1=80000000-0000-0000-0000-0000000000d1
IM_GUESTS="[{\"id\":\"$NEWG\",\"name\":\" Franco \"}]"
IM_BILL1="{\"id\":\"$IB1\",\"key\":\"k1\",\"title\":\"Dinner\",\"note\":\"Imported from Splitwise (Dining out)\",\"at\":\"2024-03-02T11:00:00Z\",\"paid_by\":\"$MA\",\"shares\":[{\"member_id\":\"$MA\",\"amount\":10.01},{\"member_id\":\"$NEWG\",\"amount\":20}]}"
IM_BILL2="{\"id\":\"$IB2\",\"key\":\"k2\",\"title\":\"Trip\",\"at\":null,\"paid_by\":null,\"payers\":[{\"member_id\":\"$MA\",\"amount\":6},{\"member_id\":\"$MB\",\"amount\":4}],\"shares\":[{\"member_id\":\"$MC\",\"amount\":10}]}"
IM_PAY="{\"id\":\"$IP1\",\"key\":\"k3\",\"from_member\":\"$NEWG\",\"to_member\":\"$MA\",\"amount\":5.5,\"at\":\"2024-03-03T11:00:00Z\"}"
IM_ADD="select public.add_import('$G', '$IM', '$IM_GUESTS', '[$IM_BILL1,$IM_BILL2]', '[$IM_PAY]');"
IM_STATE="select 'b=' || (select count(*) from bills where id in ('$IB1','$IB2')) || ' p=' || (select count(*) from payments where id = '$IP1') || ' g=' || (select count(*) from group_members where id = '$NEWG') || ' i=' || (select count(*) from imports) || ' e=' || (select count(*) from import_entries);"

out=$(as_user $B "$IM_ADD" "$IM_STATE
select 'bill=' || b.title || ':' || to_char(b.created_at at time zone 'UTC', 'YYYY-MM-DD') || ':' || coalesce(right(b.paid_by::text, 1), '-') || ':' || right(b.created_by::text, 1) || ':' || (select string_agg(i.name || i.total_price || '>' || right(s.member_id::text, 2) || '*' || s.shares, '+' order by i.total_price) from items i join item_shares s on s.item_id = i.id where i.bill_id = b.id) from bills b where b.id in ('$IB1','$IB2') order by b.id;
select 'payers=' || string_agg(right(member_id::text, 1) || amount, '+' order by member_id) from bill_payers where bill_id = '$IB2';
select 'guest=[' || display_name || ']' from group_members where id = '$NEWG';
select 'import=' || bill_count || '/' || payment_count || '/' || cardinality(guest_ids) from imports;
select 'told=' || count(*) from push_outbox where event_type in ('bill_created', 'payment_recorded') and entity_id in ('$IB1','$IB2','$IP1');")
expect "bills, payments and a guest come in together" "$out" "b=2 p=1 g=1 i=1 e=3$"
expect "  ...with their date, payer and everybody's part" "$out" "bill=Dinner:2024-03-02:a:b:Dinner10.01>0a\*1.00\+Dinner20.00>f0\*1.00"
expect "  ...or several payers" "$out" "payers=a6.00\+b4.00"
expect "  ...the guest's name tidied" "$out" "guest=\[Franco\]"
expect "  ...and what came is counted" "$out" "import=2/1/1"
expect "nobody is told about each bill, not even one dated today" "$out" "told=0"
reject "  ...without an error" "$out" "ERROR"

out=$(as_user $B "select public.add_import('$G', '$IM', '$IM_GUESTS', '[${IM_BILL1/\"paid_by\"/\"payers\":null,\"paid_by\"}]', '[]');" "$IM_STATE")
expect "a list of payers may be null" "$out" "b=1 p=0 g=1 i=1 e=1$"
IMC1=80000000-0000-0000-0000-0000000000c1; IMC2=80000000-0000-0000-0000-0000000000c2
out=$(as_postgres "insert into categories (id, group_id, name) values ('$IMC1', '$G', 'Trips'), ('$IMC2', '$G2', 'Elsewhere');
select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
set local role authenticated; select public.add_import('$G', '$IM', '$IM_GUESTS', '[${IM_BILL1/\"paid_by\"/\"category_id\":\"$IMC1\",\"paid_by\"},${IM_BILL2/\"paid_by\"/\"category_id\":\"$IMC2\",\"paid_by\"}]', '[]');
reset role; select 'cats=' || string_agg(coalesce(c.name, '-'), '+' order by b.id) from bills b left join categories c on c.id = b.category_id where b.id in ('$IB1','$IB2');")
expect "a bill comes in with its category, but never another group's" "$out" "cats=Trips\+-$"
reject "  ...without an error" "$out" "ERROR"
out=$(as_user $B "$IM_ADD $IM_ADD" "$IM_STATE")
expect "the same request again adds nothing" "$out" "b=2 p=1 g=1 i=1 e=3$"
reject "  ...without an error" "$out" "ERROR"
out=$(as_user $A "$IM_ADD savepoint s; select public.add_import('$G', '$IM2', '[]', '[${IM_BILL1//$IB1/$IM2}]', '[]'); rollback to savepoint s;" "$IM_STATE")
expect "the same line can't come in twice" "$out" "already here"
out=$(as_user $A "$IM_ADD delete from bills where id = '$IB1'; select public.add_import('$G', '$IM2', '[]', '[$IM_BILL1]', '[]');" "$IM_STATE")
expect "  ...unless its bill was deleted" "$out" "b=2 p=1 g=1 i=2 e=3$"

im_refused() { # name guests bills payments pattern
  out=$(as_user $B "savepoint s; select public.add_import('$G', '$IM', '$2', '$3', '$4'); rollback to savepoint s;" "$IM_STATE")
  expect "$1" "$out" "$5"
  expect "  ...and nothing at all came in" "$out" "b=0 p=0 g=0 i=0 e=0$"
}
im_refused "somebody from another group can't be on a bill" "$IM_GUESTS" "[$IM_BILL1,${IM_BILL2//$MC/$ME}]" "[]" "must belong to this group"
im_refused "  ...pay one" "$IM_GUESTS" "[$IM_BILL1,${IM_BILL2//$MB/$ME}]" "[]" "must belong to this group"
im_refused "  ...pay one alone" "$IM_GUESTS" "[${IM_BILL1/\"paid_by\":\"$MA\"/\"paid_by\":\"$ME\"}]" "[]" "bills_paid_by_same_group_fkey"
im_refused "  ...or be in a payment" "$IM_GUESTS" "[$IM_BILL1]" "[${IM_PAY//$MA/$ME}]" "payments_to_member_same_group_fkey"
im_refused "a bill nobody paid" "$IM_GUESTS" "[${IM_BILL1/\"paid_by\":\"$MA\"/\"paid_by\":null}]" "[]" "paid and shared in full"
im_refused "a bill nobody shares" "[]" "[{\"id\":\"$IB1\",\"key\":\"k1\",\"title\":\"x\",\"paid_by\":\"$MA\",\"shares\":[]}]" "[]" "paid and shared in full"
im_refused "payers who don't cover it" "[]" "[${IM_BILL2/\"amount\":4/\"amount\":3}]" "[]" "paid and shared in full"
im_refused "  ...or one of them with nothing, or less" "[]" "[$(echo "$IM_BILL2" | sed 's/"amount":6}/"amount":12}/; s/"amount":4}/"amount":-2}/')]" "[]" "paid and shared in full"
im_refused "nothing to add" "[]" "[]" "[]" "nothing to add"

for who in "$CU removed-member" "$D stranger" "$E other-group"; do
  set -- $who
  out=$(as_user $1 "savepoint s; $IM_ADD rollback to savepoint s;" "$IM_STATE")
  expect "$2 can't bring anything in" "$out" "Group not found"
  out=$(as_user $B "$IM_ADD select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$1', true) \g /dev/null
select 'sees=' || (select count(*) from imports) + (select count(*) from import_entries); savepoint s; select public.undo_import('$IM'); rollback to savepoint s;" "$IM_STATE")
  expect "  ...see what was" "$out" "sees=0"
  expect "  ...or take it back" "$out" "Import not found"
  expect "  ...so it stays" "$out" "b=2 p=1 g=1 i=1 e=3$"
done
out=$(as_postgres "set local role anon; $IM_ADD")
expect "signed out can't call it" "$out" "permission denied"
out=$(as_postgres "set local role anon; select public.undo_import('$IM');")
expect "  ...nor the way back" "$out" "permission denied"
out=$(as_user $B "$IM_ADD savepoint s; update imports set created_by = '$A'; rollback to savepoint s; delete from import_entries;" "")
expect "nobody can rewrite what an import was" "$out" "permission denied for table imports"
expect "  ...or what it added" "$out" "permission denied for table import_entries"

IM_AS_A="select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$A', true) \g /dev/null
"
out=$(as_user $B "$IM_ADD select 'before=' || count(*) from bills; select public.undo_import('$IM');" "$IM_STATE")
expect "whoever brought it in can take it all back" "$out" "b=0 p=0 g=0 i=0 e=0$"
reject "  ...without an error" "$out" "ERROR"
out=$(as_user $B "$IM_ADD $IM_AS_A select public.undo_import('$IM');" "$IM_STATE")
expect "so can the admin" "$out" "b=0 p=0 g=0 i=0 e=0$"
out=$(as_user $A "$IM_ADD select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$B', true) \g /dev/null
savepoint s; select public.undo_import('$IM'); rollback to savepoint s;" "$IM_STATE")
expect "somebody else in the group can't" "$out" "Only whoever brought these in"
expect "  ...so it stays" "$out" "b=2 p=1 g=1 i=1 e=3$"
out=$(as_user $B "insert into bills (id, group_id, title) values ('$IM2', '$G', 'By hand'); $IM_ADD update bills set title = 'Renamed' where id = '$IB1'; select public.undo_import('$IM');" "$IM_STATE select 'other=' || count(*) from bills where id = '$IM2';")
expect "a bill changed since goes too" "$out" "b=0 p=0"
expect "  ...and one that didn't come with it stays" "$out" "other=1"
out=$(as_user $B "$IM_ADD insert into payments (group_id, from_member, to_member, amount) values ('$G', '$NEWG', '$MB', 1); select public.undo_import('$IM');" "$IM_STATE")
expect "a guest who's on something else by then stays" "$out" "b=0 p=0 g=1 i=0"
reject "  ...without an error" "$out" "ERROR"
out=$(as_user $B "$IM_ADD select public.undo_import('$IM'); $IM_ADD" "$IM_STATE")
expect "what was taken back can come in again" "$out" "b=2 p=1 g=1 i=1 e=3$"
out=$(as_user $A "$IM_ADD select public.delete_group('$G');" "$IM_STATE")
expect "a group with an import can still be deleted" "$out" "b=0 p=0 g=0 i=0 e=0$"
out=$(as_user $A "$IM_ADD select public.delete_all_group_bills('$G', true);" "$IM_STATE")
expect "  ...and so can all its bills" "$out" "b=0 p=0 g=1 i=1 e=0$"

echo "== turning bills that were only money into payments, and back"
TB1=90000000-0000-0000-0000-0000000000b1; TB2=90000000-0000-0000-0000-0000000000b2; TBX=90000000-0000-0000-0000-0000000000b3
TI1=90000000-0000-0000-0000-0000000000a1; TI2=90000000-0000-0000-0000-0000000000a2; TI3=90000000-0000-0000-0000-0000000000a3
TP1=90000000-0000-0000-0000-0000000000d1; TP2=90000000-0000-0000-0000-0000000000d2; TCAT=90000000-0000-0000-0000-0000000000c1
# "Debt": A paid, B owes all of it, on two items. "Loan": B paid, A owes it, dated now, with items set aside.
TB_MAKE="insert into categories (id, group_id, name) values ('$TCAT', '$G', 'Turned');
insert into bills (id, group_id, title, note, paid_by, category_id, default_buyer_ids, created_by, created_at) values
  ('$TB1', '$G', 'Debt', 'for the tent', '$MA', '$TCAT', array['$MB']::uuid[], '$A', '2024-05-01T10:00:00Z');
insert into items (id, bill_id, name, unit_price, quantity, total_price, category_id, created_at, printed_name) values
  ('$TI1', '$TB1', 'First half', 5.05, 2, 10.10, '$TCAT', '2024-05-01T10:00:00Z', 'FRST'), ('$TI2', '$TB1', 'Second half', 0.01, 1, 0.01, null, '2024-05-01T10:00:00Z', null);
insert into item_shares (item_id, member_id, shares) values ('$TI1', '$MB', 2), ('$TI2', '$MB', 1);
insert into bills (id, group_id, title, paid_by, created_by) values ('$TB2', '$G', 'Loan', '$MB', '$B');
insert into items (id, bill_id, name, total_price, set_aside) values ('$TI3', '$TB2', 'Loan', 7, '[{\"name\":\"x\",\"shares\":[{\"member_id\":\"$GUEST\",\"shares\":1}]}]');
insert into item_shares (item_id, member_id) values ('$TI3', '$MA');"
TB_LINK="insert into imports (id, group_id, created_by, bill_count, payment_count) values ('$IM', '$G', '$A', 1, 0); insert into import_entries (group_id, entry_key, import_id, bill_id) values ('$G', 'tk', '$IM', '$TB1');"
TB_ALL="[{\"bill_id\":\"$TB1\",\"payment_id\":\"$TP1\"},{\"bill_id\":\"$TB2\",\"payment_id\":\"$TP2\"}]"
TB_TURN="select public.turn_into_payments('$G', '$TB_ALL');"
TB_BACK="select public.turn_into_bills('$G', array['$TP1','$TP2']::uuid[]);"
TB_STATE="select 'b=' || (select count(*) from bills where id in ('$TB1','$TB2','$TBX')) || ' p=' || (select count(*) from payments where id in ('$TP1','$TP2')) || ' t=' || (select count(*) from turned_bills);"
TB_OWED="select 'owed=' || string_agg(right(member_id::text, 2) || ':' || balance, ' ' order by member_id) from public.get_group_balances('$G');"
TB_SUM="select 'same=' || md5(string_agg(x, '|' order by x)) from (select to_jsonb(b)::text x from bills b where id in ('$TB1','$TB2') union all select to_jsonb(i)::text from items i where bill_id in ('$TB1','$TB2') union all select to_jsonb(s)::text from item_shares s join items i on i.id = s.item_id where i.bill_id in ('$TB1','$TB2')) y;"
as_whom() { echo "select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\"}', true) is null, set_config('request.jwt.claim.sub', '$1', true) is null;"; }
tb() { # sql check: with both bills there, as Bob
  as_user $B "reset role; $TB_MAKE $TB_LINK set local role authenticated; $1" "$2"
}

out=$(tb "$TB_OWED $TB_TURN $TB_OWED" "$TB_STATE
select 'pay=' || right(from_member::text, 1) || '>' || right(to_member::text, 1) || ':' || amount || ':' || right(created_by::text, 1) || ':' || to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') from payments where id = '$TP1';
select 'was=' || (bill->>'title') || ':' || right(turned_by::text, 1) from turned_bills where payment_id = '$TP1';
select 'entry=' || (payment_id = '$TP1' and bill_id is null) from import_entries where entry_key = 'tk';
select 'told=' || count(*) from push_outbox where event_type = 'payment_recorded' and entity_id in ('$TP1','$TP2');")
expect "bills that were money become payments" "$out" "b=0 p=2 t=2"
expect "  ...from who paid to who owed it, with their date and author" "$out" "pay=a>b:10.11:a:2024-05-01"
expect "  ...knowing what they were, and who said so" "$out" "was=Debt:b"
expect "  ...still what the import added" "$out" "entry=true"
expect "  ...and nobody is told" "$out" "told=0"
reject "  ...without an error" "$out" "ERROR"
[ "$(echo "$out" | grep -c '^owed=')" = 2 ] && [ "$(echo "$out" | grep '^owed=' | sort -u | wc -l)" -eq 1 ] && owed=same || owed="different: $out"
expect "  ...everybody owes what they did" "$owed" "^same$"

out=$(tb "$TB_SUM $TB_TURN $TB_BACK $TB_SUM" "$TB_STATE
select 'entry=' || (bill_id = '$TB1' and payment_id is null) from import_entries where entry_key = 'tk';
select 'order=' || string_agg(name, ',' order by created_at, ctid) from items where bill_id = '$TB1';")
expect "and back into bills" "$out" "b=2 p=0 t=0"
expect "  ...still what the import added" "$out" "entry=true"
expect "  ...their items in the same order" "$out" "order=First half,Second half"
reject "  ...without an error" "$out" "ERROR"
[ "$(echo "$out" | grep -c '^same=')" = 2 ] && [ "$(echo "$out" | grep '^same=' | sort -u | wc -l)" -eq 1 ] && same=same || same="different: $out"
expect "  ...with every column as it was" "$same" "^same$"

out=$(tb "$TB_TURN $TB_TURN" "$TB_STATE")
expect "the same request again changes nothing" "$out" "b=0 p=2 t=2"
reject "  ...without an error" "$out" "ERROR"
out=$(tb "$TB_TURN $TB_BACK $TB_BACK" "$TB_STATE")
expect "  ...nor on the way back" "$out" "b=2 p=0 t=0"
reject "  ...without an error" "$out" "ERROR"
out=$(tb "$TB_TURN reset role; delete from categories where id = '$TCAT'; set local role authenticated; $TB_BACK" "$TB_STATE select 'cat=' || coalesce(category_id::text, 'none') from bills where id = '$TB1';")
expect "a category deleted meanwhile is left out" "$out" "b=2 p=0 t=0"
expect "  ..." "$out" "cat=none"

# Those that move a bill between what an import added and what it didn't wait for
# each other: they all take the group's one lock, and it's the same one.
TB_LOCKS="select 'locks=' || count(*) || '/' || count(distinct (classid, objid)) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid();"
out=$(tb "$TB_TURN" "$TB_LOCKS")
expect "turning them is one at a time" "$out" "locks=1/1"
out=$(tb "$TB_BACK" "$TB_LOCKS")
expect "  ...and back" "$out" "locks=1/1"
out=$(tb "$(as_whom $A) select public.undo_import('$IM');" "$TB_LOCKS")
expect "  ...and taking an import back" "$out" "locks=1/1"
out=$(tb "$TB_TURN $TB_BACK $(as_whom $A) select public.undo_import('$IM');" "$TB_LOCKS $TB_STATE")
expect "  ...each waiting for the others" "$out" "locks=1/1"
expect "  ...so what was turned back goes with its import" "$out" "b=1 p=0 t=0"

tb_refused() { # name change
  out=$(tb "reset role; $2 set local role authenticated; savepoint s; $TB_TURN rollback to savepoint s;" "$TB_STATE")
  expect "$1" "$out" "Some of these have changed"
  expect "  ...and nothing at all is turned" "$out" "p=0 t=0"
}
tb_refused "not one somebody else shares" "insert into item_shares (item_id, member_id) values ('$TI1', '$MC');"
tb_refused "not one whose items are different people's" "update item_shares set member_id = '$MC' where item_id = '$TI2';"
tb_refused "not one the payer is on" "update item_shares set member_id = '$MA' where item_id in ('$TI1', '$TI2');"
tb_refused "not one with something nobody shares" "delete from item_shares where item_id = '$TI2';"
tb_refused "not one several people paid" "insert into bill_payers (bill_id, member_id, amount) values ('$TB1', '$MA', 10.11);"
tb_refused "not one nobody paid" "update bills set paid_by = null where id = '$TB1';"
tb_refused "not one with no items" "delete from items where bill_id = '$TB1';"
tb_refused "not one that comes to nothing" "update items set total_price = 0 where bill_id = '$TB1';"
tb_refused "not one that's gone" "delete from bills where id = '$TB1';"
out=$(tb "reset role; insert into bills (id, group_id, title, paid_by) values ('$TBX', '$G2', 'Theirs', '$ME'); set local role authenticated; savepoint s; select public.turn_into_payments('$G', '[{\"bill_id\":\"$TBX\",\"payment_id\":\"$TP1\"}]'); rollback to savepoint s;" "$TB_STATE")
expect "not another group's" "$out" "Some of these have changed"
expect "  ...so it stays" "$out" "b=3 p=0 t=0"

for who in "$CU removed-member" "$D stranger" "$E other-group"; do
  set -- $who
  out=$(tb "$(as_whom $1) savepoint s; $TB_TURN rollback to savepoint s;" "$TB_STATE")
  expect "$2 can't turn a bill" "$out" "Group not found"
  out=$(tb "$TB_TURN $(as_whom $1) select 'sees=' || count(*) from turned_bills; savepoint s; $TB_BACK rollback to savepoint s;" "$TB_STATE")
  expect "  ...see what was turned" "$out" "sees=0"
  expect "  ...or turn it back" "$out" "Group not found"
  expect "  ...so it stays" "$out" "b=0 p=2 t=2"
done
out=$(tb "$TB_TURN $(as_whom $E) select public.turn_into_bills('$G2', array['$TP1']::uuid[]);" "$TB_STATE")
expect "nor through a group of their own" "$out" "b=0 p=2 t=2"
out=$(as_postgres "set local role anon; $TB_TURN")
expect "signed out can't call it" "$out" "permission denied"
out=$(as_postgres "set local role anon; $TB_BACK")
expect "  ...nor the way back" "$out" "permission denied"
out=$(tb "$TB_TURN savepoint s; update turned_bills set bill = '{}'; rollback to savepoint s; insert into turned_bills (payment_id, group_id, bill) values ('$TP1', '$G', '{}');" "")
expect "nobody can rewrite what a payment was" "$out" "permission denied for table turned_bills"
out=$(tb "insert into payments (id, group_id, from_member, to_member, amount) values ('$TBX', '$G', '$MA', '$MB', 3); select public.turn_into_bills('$G', array['$TBX']::uuid[]);" "select 'kept=' || count(*) from payments where id = '$TBX';")
expect "a payment that never was a bill stays one" "$out" "kept=1"
out=$(tb "$TB_TURN $(as_whom $A) savepoint s; update group_members set active = false where id = '$GUEST'; select public.delete_guest_permanently('$GUEST'); rollback to savepoint s;" "")
expect "a guest on what a bill had set aside can't be deleted for good" "$out" "still on at least one bill"
out=$(tb "$TB_TURN $(as_whom $A) select public.undo_import('$IM');" "$TB_STATE")
expect "taking an import back takes what was turned too" "$out" "b=0 p=1 t=1"
out=$(tb "$TB_TURN $(as_whom $A) select public.delete_group('$G');" "$TB_STATE")
expect "a group with turned bills can still be deleted" "$out" "b=0 p=0 t=0"
reject "  ...without an error" "$out" "ERROR"

echo "== everybody picks their own items"
# A bill in Trip for Alice, Bob and the guest Gina: bread, six beers, cheese
# by weight, milk, and a discount. Everybody shares everything at first.
PK=a0000000-0000-0000-0000-000000000001
PBREAD=b0000000-0000-0000-0000-000000000001; PBEER=b0000000-0000-0000-0000-000000000002
PCHEESE=b0000000-0000-0000-0000-000000000003; PMILK=b0000000-0000-0000-0000-000000000004
POFF=b0000000-0000-0000-0000-000000000005
PK_BILL="insert into bills (id, group_id, title, paid_by, created_by) values ('$PK', '$G', 'Market', '$MA', '$A');
insert into items (id, bill_id, name, unit_price, quantity, total_price) values
  ('$PBREAD', '$PK', 'Bread', 3, 1, 3), ('$PBEER', '$PK', 'Beer', 2, 6, 12), ('$PCHEESE', '$PK', 'Cheese', 8, 0.75, 6),
  ('$PMILK', '$PK', 'Milk', 1.5, 2, 3), ('$POFF', '$PK', 'Discount', -1, 1, -1);
insert into item_shares (item_id, member_id) select i.id, m.id from items i, group_members m where i.bill_id = '$PK' and m.id in ('$MA', '$MB', '$GUEST');"
as_who() { echo "reset role; $(as_whom $1) set local role authenticated;"; }
as_anon() { echo "reset role; select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true) \\g /dev/null \\\\
set local role anon;"; }
PK_START="select public.start_picking('$PK', array['$MA','$MB','$GUEST']::uuid[], array['$PMILK','$POFF']::uuid[]) as s \\g /dev/null \\\\
select public.get_picking('$PK')->>'link' as link \\gset \\\\"
# pk <sql> <check as postgres>: with the bill being picked, as Alice; :'link' is its link.
pk() { as_postgres "$PK_BILL $(as_who $A) $PK_START
$1
reset role; $2"; }
# An item's shares as name=shares, and every item that doesn't add up.
pk_sh() { echo "select '$1:' || coalesce(string_agg(case member_id when '$MA' then 'a' when '$MB' then 'b' else 'g' end || trim_scale(shares), ',' order by member_id), 'nobody') from item_shares where item_id = '$2';"; }
PK_PHASE="select 'phase=' || (s->>'phase') || ' live=' || (s->>'live') || ' wait=' || (s->>'waiting') || ' left=' || (s->>'left') from private.picking_summary('$PK') s;"
pick() { echo "select public.set_pick('$PK', '$1', '$2', $3) \\g /dev/null \\\\"; }
done_() { echo "select public.set_picking_done('$PK', '$1', ${2:-true}) \\g /dev/null \\\\"; }
PK_ALL_DONE="$(done_ $MA) $(done_ $MB) $(done_ $GUEST)"
PK_KEY="$(as_anon) select public.claim_pick_link(:'link', '$GUEST')->>'key' as key \\gset \\\\"

out=$(pk "" "$PK_PHASE $(pk_sh beer $PBEER) select 'states=' || string_agg(state, ',' order by item_id) from picked_items where bill_id = '$PK';")
expect "starting waits for everybody" "$out" "phase=picking live=true wait=3 left=3"
expect "  ...and leaves everything shared" "$out" "beer:a1,b1,g1"
expect "  ...with what was ticked for everyone" "$out" "states=open,open,open,everyone,everyone"
reject "  ...without an error" "$out" "ERROR"

out=$(pk "$(pick $PBREAD $MA 1)" "$(pk_sh bread $PBREAD)")
expect "the first tap makes it yours" "$out" "bread:a1$"
out=$(pk "$(pick $PBREAD $MA 1) $(pick $PBREAD $MB 1)" "$(pk_sh bread $PBREAD)")
expect "two people split it" "$out" "bread:a1,b1$"
out=$(pk "$(pick $PBREAD $MA 1) $(pick $PBREAD $MA 0)" "$(pk_sh bread $PBREAD)")
expect "taken out again it's everybody's" "$out" "bread:a1,b1,g1$"
out=$(pk "$(pick $PCHEESE $MB 5)" "$(pk_sh cheese $PCHEESE)")
expect "what goes by weight is one thing" "$out" "cheese:b1$"
out=$(pk "$(pick $PBEER $MA 2)" "$(pk_sh beer $PBEER)")
expect "two of six beers, the rest is everybody's" "$out" "beer:a10,b4,g4$"
out=$(pk "$(pick $PBEER $MA 2) $(pick $PBEER $MB 9) $(pick $PBEER $GUEST 1)" "$(pk_sh beer $PBEER) select 'units=' || sum(units) from item_picks where item_id = '$PBEER';")
expect "never more beers than there are" "$out" "units=6"
expect "  ...so the last one gets nothing" "$out" "beer:a2,b4$"
out=$(pk "$(pick $PBEER $MA -3)" "$(pk_sh beer $PBEER)")
expect "fewer than none is none" "$out" "beer:a1,b1,g1$"
for bad in "$PMILK $MA something-for-everyone" "$PBREAD $MC somebody-not-on-it" "$PBREAD $ME somebody-of-another-group"; do
  set -- $bad
  out=$(pk "savepoint s; $(pick $1 $2 1) rollback to savepoint s;" "select 'picks=' || count(*) from item_picks;")
  expect "can't pick: $3" "$out" "can't be picked|isn't on this bill"
  expect "  ...nothing is written" "$out" "picks=0"
done

out=$(pk "$PK_ALL_DONE" "$PK_PHASE select 'told=' || count(*) from push_outbox where event_type = 'everybody_picked' and entity_id = '$PK';")
expect "everybody done, with things left" "$out" "phase=checking live=true wait=0 left=3"
expect "  ...and told once" "$out" "told=1"
out=$(pk "$PK_ALL_DONE $(pick $PBREAD $MB 1)" "$PK_PHASE")
expect "picking again means not done" "$out" "phase=picking live=true wait=1 left=2"
out=$(pk "$PK_ALL_DONE $(done_ $MB false) $(done_ $MB)" "select 'told=' || count(*) from push_outbox where event_type = 'everybody_picked' and entity_id = '$PK';")
expect "  ...and nobody's told twice" "$out" "told=1"
out=$(pk "savepoint s; select public.settle_left('$PK', array['$PBREAD']::uuid[]); rollback to savepoint s;" "$PK_PHASE")
expect "nothing is settled while somebody picks" "$out" "Somebody is still picking"
out=$(pk "$PK_ALL_DONE select public.settle_left('$PK', array['$PBREAD','$PBEER','$PCHEESE']::uuid[]) \\g /dev/null \\\\" "$PK_PHASE $(pk_sh bread $PBREAD) select 'kept=' || (settled_at is not null) from bill_pickings where bill_id = '$PK';")
expect "all of it was for everyone: settled" "$out" "phase=settled live=false wait=0 left=0"
expect "  ...for good" "$out" "kept=true"
expect "  ...and shared" "$out" "bread:a1,b1,g1$"
out=$(pk "$(pick $PBEER $MA 2) $PK_ALL_DONE select public.settle_left('$PK', array['$PBEER']::uuid[]) \\g /dev/null \\\\" "$PK_PHASE $(pk_sh beer $PBEER)")
expect "the rest of the beers was for everyone" "$out" "left=2"
expect "  ...and whose two were whose stays" "$out" "beer:a10,b4,g4$"
out=$(pk "$(pick $PBEER $MA 2) $PK_ALL_DONE select public.settle_left('$PK', array['$PBEER']::uuid[], array['$MB','$GUEST']::uuid[]) \\g /dev/null \\\\" "$PK_PHASE $(pk_sh beer $PBEER)")
expect "two people had the rest of the beers" "$out" "beer:a4,b4,g4$"
out=$(pk "$PK_ALL_DONE select public.settle_left('$PK', array['$PBREAD']::uuid[], array['$MB']::uuid[]) \\g /dev/null \\\\" "$PK_PHASE $(pk_sh bread $PBREAD)")
expect "somebody had the bread" "$out" "bread:b1$"
out=$(pk "$PK_ALL_DONE savepoint s; select public.settle_left('$PK', array['$PBREAD']::uuid[], array['$MC']::uuid[]); rollback to savepoint s;" "$PK_PHASE")
expect "not somebody who isn't on it" "$out" "isn't on this bill"

out=$(pk "$(pick $PBREAD $MA 1) select public.stop_picking('$PK') \\g /dev/null \\\\
savepoint s; $(pick $PBREAD $MB 1) rollback to savepoint s; $(as_anon) select 'open=' || coalesce(public.open_pick_link(:'link')::text, 'null');" "$PK_PHASE")
expect "turned off: the rest can be checked" "$out" "phase=checking live=false wait=2 left=2|phase=checking live=false wait=3 left=2"
expect "  ...nothing is picked any more" "$out" "Picking is over"
expect "  ...and the link is dead" "$out" "open=null"
out=$(pk "reset role; update bill_pickings set expires_at = now() - interval '1 minute'; $(as_anon) select 'open=' || coalesce(public.open_pick_link(:'link')::text, 'null');" "$PK_PHASE")
expect "a week later the link is dead too" "$out" "open=null"
expect "  ...and the bill is there to check" "$out" "phase=checking live=false"
out=$(pk "$(pick $PBREAD $MA 1) select :'link' as old \\gset \\\\
$PK_START
select 'same=' || (:'old' = :'link'); $(as_anon) select 'old=' || coalesce(public.open_pick_link(:'old')::text, 'null');" "$(pk_sh bread $PBREAD)")
expect "starting again makes a new link" "$out" "same=false"
expect "  ...the old one is dead" "$out" "old=null"
expect "  ...and the picks stay" "$out" "bread:a1$"

out=$(as_postgres "$PK_BILL delete from item_shares where item_id = '$PBREAD' and member_id <> '$MB'; update item_shares set shares = 3 where item_id = '$PBEER' and member_id = '$MA'; delete from item_shares where item_id = '$PBEER' and member_id = '$GUEST'; update item_shares set shares = 3 where item_id = '$PBEER';
update item_shares set shares = 2 where item_id = '$PCHEESE' and member_id = '$MA';
$(as_who $A) $PK_START reset role; $PK_PHASE $(pk_sh bread $PBREAD) $(pk_sh beer $PBEER) $(pk_sh cheese $PCHEESE) select 'units=' || string_agg(units::text, ',' order by units) from item_picks; select 'cheese=' || state from picked_items where item_id = '$PCHEESE';")
expect "what some already had stays theirs" "$out" "bread:b1$"
expect "  ...pieces too" "$out" "units=1,3,3"
expect "  ...and a split by hand isn't touched" "$out" "cheese=decided"
expect "  ...as it was" "$out" "cheese:a2,b1,g1$"
out=$(as_postgres "$PK_BILL delete from item_shares where member_id = '$GUEST'; delete from item_shares where item_id = '$PCHEESE' and member_id = '$MB';
$(as_who $A) $PK_START reset role; $PK_PHASE $(pk_sh bread $PBREAD) $(pk_sh beer $PBEER) $(pk_sh cheese $PCHEESE) select 'picks=' || count(*) from item_picks;")
expect "somebody added at the start finds everything to pick" "$out" "left=2"
expect "  ...and shares it meanwhile" "$out" "bread:a1,b1,g1$"
expect "  ...but not what somebody already had" "$out" "cheese:a1$"
expect "  ...and nothing else counts as picked" "$out" "picks=1$"

out=$(pk "$(pick $PBEER $MA 2) update items set quantity = 3, total_price = 6 where id = '$PBEER';" "$(pk_sh beer $PBEER)")
expect "a corrected quantity changes what's left" "$out" "beer:a7,b1,g1$"
out=$(pk "insert into items (id, bill_id, name, unit_price, quantity, total_price) values ('$TBX', '$PK', 'Eggs', 2, 1, 2); $(pick $TBX $MB 1)" "$(pk_sh eggs $TBX) $PK_PHASE")
expect "something added can be picked too" "$out" "eggs:b1$"
reject "  ...without an error" "$out" "ERROR"
expect "  ...and is everybody's until then" "$(pk "insert into items (id, bill_id, name, unit_price, quantity, total_price) values ('$TBX', '$PK', 'Eggs', 2, 1, 2);" "$(pk_sh eggs $TBX)")" "eggs:a1,b1,g1$"
PK_ASIDE="select public.set_items_aside('$PK', array['$MA','$MB']::uuid[])"
out=$(pk "$(pick $PBREAD $MA 1) savepoint s; $PK_ASIDE; rollback to savepoint s;" "$PK_PHASE select 'picks=' || count(*) from item_picks;")
expect "it can't become one amount meanwhile" "$out" "People are still picking"
expect "  ...so no picks are lost" "$out" "picks=1"
out=$(pk "$PK_ALL_DONE savepoint s; $PK_ASIDE; rollback to savepoint s;" "$PK_PHASE")
expect "  ...nor while something is left to check" "$out" "People are still picking"
out=$(pk "$PK_ALL_DONE select public.settle_left('$PK', array['$PBREAD','$PBEER','$PCHEESE']::uuid[]) \\g /dev/null \\\\ $PK_ASIDE \\g /dev/null \\\\" "select 'pickings=' || count(*) from bill_pickings;")
expect "as one amount there's nothing left to pick" "$out" "pickings=0"
reject "  ...without an error" "$out" "ERROR"

PK_KEPT="select 'kept=' || (settled_at is not null) from bill_pickings where bill_id = '$PK';"
PK_BEERS_LEFT="$(pick $PBREAD $MA 1) $(pick $PCHEESE $MA 1) $(pick $PBEER $MA 2) $PK_ALL_DONE"
out=$(pk "$PK_BEERS_LEFT update items set quantity = 2 where id = '$PBEER'; update items set quantity = 6 where id = '$PBEER';" "$PK_PHASE $PK_KEPT $(pk_sh beer $PBEER)")
expect "settled by a corrected quantity is for good too" "$out" "phase=settled"
expect "  ...and written down" "$out" "kept=true"
expect "  ...so nobody's share changes afterwards" "$out" "beer:a2$"
out=$(pk "$PK_BEERS_LEFT delete from items where id = '$PBEER';" "$PK_PHASE $PK_KEPT")
expect "removing the last thing left settles it" "$out" "phase=settled"
expect "  ...for good" "$out" "kept=true"
out=$(pk "$(pick $PBREAD $MA 1) $(pick $PCHEESE $MA 1) $(pick $PBEER $MA 6) reset role; update bill_pickings set expires_at = now() - interval '1 minute'; update item_shares set shares = 5 where item_id = '$PBEER'; $(as_who $A) update items set quantity = 8 where id = '$PBEER';" "$PK_PHASE $PK_KEPT $(pk_sh beer $PBEER)")
expect "over after a week, a quantity doesn't open it again" "$out" "phase=settled"
expect "  ...or undo a split made since" "$out" "beer:a5$"

PK_TOLD="select 'told=' || count(*) || ' by ' || coalesce(max(actor_user_id::text), 'nobody') from push_outbox where event_type = 'everybody_picked' and entity_id = '$PK';"
out=$(pk "$(done_ $MA) $(done_ $GUEST) reset role; update group_members set active = false where id = '$MB';" "$PK_PHASE $PK_TOLD")
expect "the last one waited for leaves the group" "$out" "phase=checking live=true wait=0"
expect "  ...and everybody hears that all have picked" "$out" "told=1"
out=$(pk "$(done_ $MA) $(done_ $GUEST) reset role; update group_members set active = false where id = '$MB'; update group_members set active = true where id = '$MB';" "$PK_PHASE $PK_TOLD")
expect "  ...until they're back" "$out" "phase=picking live=true wait=1"
expect "  ...and it's taken back" "$out" "told=0"
out=$(pk "$PK_ALL_DONE $(done_ $MB false)" "$PK_TOLD")
expect "somebody goes on before it has gone out: nobody hears it" "$out" "told=0"
out=$(pk "$PK_ALL_DONE reset role; update push_outbox set processed_at = now() where event_type = 'everybody_picked'; $(as_who $A) $(done_ $MB false) $(done_ $MB)" "$PK_TOLD")
expect "  ...afterwards they aren't told again" "$out" "told=1"
out=$(pk "$PK_ALL_DONE reset role; update push_outbox set processed_at = now() where event_type = 'everybody_picked'; $(as_who $A) $PK_START select public.add_to_picking('$PK', '$MB') \\g /dev/null \\\\" "$PK_TOLD")
expect "  ...nor by starting again with everybody done" "$out" "told=1"

out=$(pk "savepoint s; select public.start_picking('$PK', array['$MA','$MB']::uuid[], array['$PBREAD','$PBEER','$PCHEESE','$PMILK','$POFF']::uuid[]); rollback to savepoint s;" "$PK_PHASE")
expect "there has to be something to pick" "$out" "Leave at least one item"
out=$(pk "select public.stop_picking('$PK') \\g /dev/null \\\\ savepoint s; select public.set_picking_done('$PK', '$MC', true); rollback to savepoint s;" "")
expect "nobody is done who isn't on it" "$out" "isn't on this bill"
out=$(pk "reset role; delete from item_shares where member_id = '$GUEST'; update group_members set active = false where id = '$GUEST'; $(as_whom $A) savepoint s; select public.delete_guest_permanently('$GUEST'); rollback to savepoint s;" "")
expect "a guest who's on it can't be deleted for good" "$out" "still on at least one bill"
out=$(pk "$(pick $PBREAD $MA 1) $(pick $PCHEESE $MA 1) $(pick $PBEER $MA 6) reset role; update bill_pickings set expires_at = now() - interval '1 minute'; delete from item_shares where member_id = '$GUEST'; update group_members set active = false where id = '$GUEST'; update bill_pickings set settled_at = null; $(as_whom $A) select public.delete_guest_permanently('$GUEST');" "$PK_PHASE select 'guest=' || count(*) from group_members where id = '$GUEST';")
expect "  ...but can once it's over with nothing left" "$out" "guest=0"
out=$(pk "insert into group_members (id, group_id, display_name) values ('$TBX', '$G', 'New guest'); select public.add_to_picking('$PK', '$TBX') \\g /dev/null \\\\ $(pick $PBEER $MA 2)" "$PK_PHASE select 'beer=' || sum(shares) || '/' || count(*) from item_shares where item_id = '$PBEER'; select 'milk=' || count(*) from item_shares where item_id = '$PMILK';")
expect "a guest added late is waited for" "$out" "wait=4"
expect "  ...and shares what's for everyone" "$out" "milk=4"
expect "  ...and what nobody picked" "$out" "beer=24.00/4"

echo "== picking by link, signed out"
out=$(pk "$(as_anon) select public.open_pick_link(:'link')::text;" "")
expect "the link opens the bill" "$out" '"title": "Market"'
expect "  ...and who can be picked as" "$out" '"name": "Gina \(guest\)"'
for hidden in "Trip the-group's-name" "$G its-id" "$A an-account-id" "test.local an-email" "TRIPCODE the-invite-code" "30000000-0000 a-claim-link" "link_key a-phone's-key" "expires_at when-it-ends"; do
  set -- $hidden
  reject "  ...but not $2" "$out" "$1"
done
out=$(pk "$PK_KEY select public.pick_by_link(:'link', :'key', '$PBREAD', 1) \\g /dev/null \\\\
select 'hides=' || (position(:'key' in public.open_pick_link(:'link')::text) = 0); select 'me=' || (public.open_pick_link(:'link', :'key')->>'me');" "$(pk_sh bread $PBREAD)")
expect "a phone picks as the guest" "$out" "bread:g1$"
expect "  ...its key is never shown to others" "$out" "hides=true"
expect "  ...and it's known again" "$out" "me=$GUEST"
out=$(pk "$PK_KEY select public.pick_by_link(:'link', :'key', '$PBREAD', 1) \\g /dev/null \\\\
select 'again=' || coalesce(public.claim_pick_link(:'link', '$GUEST')->>'key', 'refused');" "$(pk_sh bread $PBREAD)")
expect "a second phone can't pick as the same person" "$out" "again=refused"
out=$(pk "$(pick $PBREAD $GUEST 1) $(as_anon) select 'free=' || (public.claim_pick_link(:'link', '$GUEST')->>'key' is not null);" "")
expect "a guest somebody else tapped something for can still pick" "$out" "free=true"
out=$(pk "$(pick $PBREAD $MB 1) $(as_anon) select 'free=' || (public.claim_pick_link(:'link', '$MB')->>'key' is not null);" "")
expect "somebody with an account who picks can't be picked as" "$out" "free=false"
out=$(pk "$(done_ $GUEST) $(as_anon) select 'free=' || (public.claim_pick_link(:'link', '$GUEST')->>'key' is not null);" "")
expect "nor somebody who's done" "$out" "free=false"
out=$(pk "$(as_anon) select 'free=' || (public.claim_pick_link(:'link', '$ME')->>'key' is not null) || (public.claim_pick_link(:'link', '$MC')->>'key' is not null);" "")
expect "nor somebody who isn't on the bill" "$out" "free=falsefalse"
out=$(pk "$(as_anon) select public.pick_by_link(:'link', gen_random_uuid(), '$PBREAD', 1)->>'me' is null as nobody; select public.pick_by_link(:'link', null, '$PBREAD', 1) \\g /dev/null \\\\
select public.finish_by_link(:'link', null, true) \\g /dev/null \\\\ select public.leave_pick_link(:'link', null) \\g /dev/null \\\\" "$(pk_sh bread $PBREAD) select 'changed=' || count(*) from bill_pickers where started_at is not null or done_at is not null;")
expect "without a key nothing changes" "$out" "bread:a1,b1,g1$"
expect "  ...nobody is done either" "$out" "changed=0"
out=$(pk "$PK_KEY savepoint s; select public.pick_by_link(:'link', :'key', '70000000-0000-0000-0000-00000000000f', 1); rollback to savepoint s; select 'unknown=' || coalesce(public.pick_by_link(gen_random_uuid(), :'key', '$PBREAD', 1)::text, 'null');" "")
expect "not an item of another bill" "$out" "can't be picked"
expect "a link that's made up opens nothing" "$out" "unknown=null"
out=$(pk "$(as_anon) select public.claim_pick_link(:'link', '$MB')->>'key' as key \\gset \\\\
select public.pick_by_link(:'link', :'key', '$PBREAD', 1) \\g /dev/null \\\\ select public.pick_by_link(:'link', :'key', '$PCHEESE', 1) \\g /dev/null \\\\" "select 'unsigned=' || unsigned from bill_pickers where member_id = '$MB'; select 'told=' || count(*) || ' ' || max(target_user_id::text) from push_outbox where event_type = 'picked_as_you';")
expect "picking as somebody with an account says so" "$out" "unsigned=t"
expect "  ...and tells them, once" "$out" "told=1 $B"
out=$(pk "$(as_anon) select public.claim_pick_link(:'link', '$MB')->>'key' as key \\gset \\\\
select public.pick_by_link(:'link', :'key', '$PBREAD', 1) \\g /dev/null \\\\ $(as_who $B) $(pick $PBREAD $MB 0) $(as_anon) select 'me=' || coalesce(public.pick_by_link(:'link', :'key', '$PBREAD', 1)->>'me', 'nobody');" "$(pk_sh bread $PBREAD) select 'unsigned=' || unsigned from bill_pickers where member_id = '$MB';")
expect "  ...they can take it over" "$out" "me=nobody"
expect "  ...for good" "$out" "bread:a1,b1,g1$"
expect "  ...and it's signed" "$out" "unsigned=f"
out=$(pk "$PK_KEY select public.pick_by_link(:'link', :'key', '$PBEER', 3) \\g /dev/null \\\\ select public.finish_by_link(:'link', :'key', true) \\g /dev/null \\\\
select public.leave_pick_link(:'link', :'key') \\g /dev/null \\\\" "$(pk_sh beer $PBEER) select 'left=' || (link_key is null and started_at is null and done_at is null) from bill_pickers where member_id = '$GUEST';")
expect "\"Not you?\" takes their picks out" "$out" "beer:a1,b1,g1$"
expect "  ...and frees the name" "$out" "left=t"
PK_LEAVE="select public.leave_pick_link(:'link', :'key') \\g /dev/null \\\\"
lpick() { echo "select public.pick_by_link(:'link', :'key', '$1', $2) \\g /dev/null \\\\"; }
out=$(pk "$(pick $PBREAD $GUEST 1) $(pick $PBEER $GUEST 2) $PK_KEY $(lpick $PBREAD 0) $(lpick $PBEER 5) $(lpick $PCHEESE 1) $PK_LEAVE" "select 'picks=' || string_agg(units::text, ',' order by item_id) from item_picks; select 'free=' || private.can_claim_picker(k) || ' ' || (started_at is not null) from bill_pickers k where member_id = '$GUEST';")
expect "  ...but what a member tapped for a guest comes back" "$out" "picks=1,2$"
expect "  ...and the guest can still pick" "$out" "free=true true"
out=$(pk "$(pick $PBEER $GUEST 4) $PK_KEY $(lpick $PBEER 0) $(as_who $A) $(pick $PBEER $MA 5) $(as_anon) $PK_LEAVE" "$(pk_sh beer $PBEER)")
expect "  ...as far as it's still there" "$out" "beer:a5,g1$"
out=$(pk "$PK_KEY $(lpick $PBREAD 1) $(as_who $A) $(pick $PCHEESE $GUEST 1) $(as_anon) $PK_LEAVE" "$(pk_sh bread $PBREAD) $(pk_sh cheese $PCHEESE)")
expect "  ...also when it was tapped meanwhile" "$out" "cheese:g1$"
expect "  ...and not what the phone had" "$out" "bread:a1,b1,g1$"

PK_AS_BOB="$(as_anon) select public.claim_pick_link(:'link', '$MB')->>'key' as key \\gset \\\\"
PK_BOB_TOLD="select 'bob=' || count(*) from push_outbox where event_type = 'picked_as_you'; select 'unsigned=' || unsigned from bill_pickers where member_id = '$MB';"
PK_SENT="reset role; update push_outbox set processed_at = now() where event_type = 'picked_as_you'; $(as_anon)"
LFINISH="select public.finish_by_link(:'link', :'key', true) \\g /dev/null \\\\"
out=$(pk "$PK_AS_BOB $(lpick $PBREAD 0)" "$PK_BOB_TOLD")
expect "a tap that changes nothing tells nobody" "$out" "bob=0"
expect "  ...and picks nothing unsigned" "$out" "unsigned=f"
out=$(pk "$PK_AS_BOB $(lpick $PBREAD 1) $PK_LEAVE" "$PK_BOB_TOLD")
expect "\"Not you?\" before it has gone out takes the notification back" "$out" "bob=0"
out=$(pk "$PK_AS_BOB $(lpick $PBREAD 1) $PK_LEAVE $PK_AS_BOB $(lpick $PBREAD 1)" "$PK_BOB_TOLD")
expect "  ...and the next one still tells them" "$out" "bob=1"
out=$(pk "$PK_AS_BOB $LFINISH $PK_SENT $PK_LEAVE $PK_AS_BOB $LFINISH $PK_SENT $PK_LEAVE $PK_AS_BOB $(lpick $PBREAD 1)" "$PK_BOB_TOLD")
expect "going round and round tells them once" "$out" "bob=1"
expect "  ...and still says it's unsigned" "$out" "unsigned=t"
out=$(pk "$PK_AS_BOB $(lpick $PBREAD 1) $(as_who $B) $(done_ $MB)" "$PK_BOB_TOLD")
expect "they say it's right before it has gone out: nothing to tell" "$out" "bob=0"
out=$(pk "$(done_ $MA) $(done_ $GUEST) $PK_AS_BOB $LFINISH" "$PK_TOLD")
expect "the last one by link isn't told that all have picked" "$out" "told=1 by $B"

PK_AGAIN="$(as_who $A) $PK_START $(as_anon)"
out=$(pk "$PK_KEY $(lpick $PBREAD 1) $PK_AGAIN select 'old=' || coalesce(public.pick_by_link(:'link', :'key', '$PCHEESE', 1)->>'me', 'nobody'); select 'again=' || (public.claim_pick_link(:'link', '$GUEST')->>'key' is not null);" "$(pk_sh bread $PBREAD)")
expect "with a new link an old key does nothing" "$out" "old=nobody"
expect "  ...and the guest can go on" "$out" "again=true"
expect "  ...with what they had" "$out" "bread:g1$"
out=$(pk "$PK_AS_BOB $(lpick $PBREAD 1) $PK_AGAIN select 'again=' || (public.claim_pick_link(:'link', '$MB')->>'key' is not null);" "")
expect "  ...and so can whoever was picking unsigned" "$out" "again=true"
PK_BOB_AGAIN="$PK_AS_BOB $(lpick $PBREAD 1) $PK_AGAIN"
PK_BOB_FREE="select 'free=' || private.can_claim_picker(k) || ' ' || (link_key is null) from bill_pickers k where member_id = '$MB';"
out=$(pk "$PK_BOB_AGAIN $(as_who $A) $(pick $PBEER $MB 2) $PK_AS_BOB $(lpick $PBREAD 0) $(lpick $PCHEESE 1) $PK_LEAVE" "select 'picks=' || string_agg(units::text, ',' order by item_id) || ' ' || count(*) from item_picks; $PK_BOB_TOLD $PK_BOB_FREE $(pk_sh bread $PBREAD) $(pk_sh cheese $PCHEESE)")
expect "  ...and \"Not you?\" with the new link gives back what they had" "$out" "picks=1,2 2$"
expect "  ...not what this phone picked" "$out" "cheese:a1,b1,g1$"
expect "  ...still unsigned, and told about it" "$out" "unsigned=t"
expect "  ...once" "$out" "bob=1"
expect "  ...so they can still go on" "$out" "free=true true"
out=$(pk "$PK_BOB_AGAIN $PK_AS_BOB reset role; delete from items where id = '$PBREAD'; $(as_anon) $PK_LEAVE" "$PK_BOB_TOLD $PK_BOB_FREE")
expect "  ...and nothing is unsigned once none of it is left" "$out" "unsigned=f"
out=$(pk "$PK_BOB_AGAIN $PK_AS_BOB $(as_who $B) $(pick $PBREAD $MB 1) $(done_ $MB) $(as_anon) $PK_LEAVE" "$PK_BOB_TOLD $(pk_sh bread $PBREAD)")
expect "  ...or once they've said so themselves" "$out" "unsigned=f"
expect "  ...which the phone can't undo" "$out" "bread:b1$"
PK_END="$PK_KEY select public.pick_by_link(:'link', :'key', '$PBREAD', 1) \\g /dev/null \\\\ select public.finish_by_link(:'link', :'key', true) \\g /dev/null \\\\
$(as_who $A) $(done_ $MA) $(done_ $MB) select public.settle_left('$PK', array['$PBEER','$PCHEESE']::uuid[]) \\g /dev/null \\\\"
out=$(pk "$PK_END $(as_anon) select 'mine=' || public.open_pick_link(:'link', :'key')::text; select 'other=' || public.open_pick_link(:'link')::text;
select 'late=' || (public.pick_by_link(:'link', :'key', '$PBREAD', 0)->>'part'); select 'claim=' || (public.claim_pick_link(:'link', '$MA')->>'key' is not null);" "$(pk_sh bread $PBREAD)")
expect "once settled the phone sees its own part" "$out" 'mine=.*"part": 9.67'
reject "  ...and not the items" "$out" "mine=.*Cheese"
expect "  ...another phone sees nothing of it" "$out" 'other=\{"me": null, "member": null, "settled": true\}'
expect "  ...and nothing can change" "$out" "bread:g1$"
expect "  ...by anyone" "$out" "claim=false"
out=$(pk "$(as_who $B) select 'member=' || (public.open_pick_link(:'link')->'member'->>'bill_id'); $(as_who $E) select 'stranger=' || coalesce(public.open_pick_link(:'link')->>'member', 'null');" "")
expect "somebody of the group is sent to the bill" "$out" "member=$PK"
expect "  ...and somebody else isn't" "$out" "stranger=null"

echo "== who can't touch a picking"
for who in "$CU removed-member" "$D stranger" "$E other-group"; do
  set -- $who
  for call in "start_picking('$PK', array['$MA','$MB']::uuid[])" "add_to_picking('$PK', '$MC')" "stop_picking('$PK')" "set_pick('$PK', '$PBREAD', '$MA', 1)" "set_picking_done('$PK', '$MA', true)" "settle_left('$PK', array['$PBREAD']::uuid[])"; do
    out=$(pk "$(as_who $1) savepoint s; select public.$call; rollback to savepoint s;" "$PK_PHASE")
    expect "$2 can't ${call%%(*}" "$out" "Bill not found|Nobody is picking"
  done
  out=$(pk "$(as_who $1) select 'sees=' || coalesce(public.get_picking('$PK')::text, 'null') || (select count(*) from bill_pickings) || public.get_unfinished_bills('$G') || public.get_usual_for_everyone('$G');" "")
  expect "  ...or see it" "$out" "sees=null0\[\]\[\]"
done
for t in bill_pickings bill_pickers picked_items item_picks; do
  out=$(pk "savepoint s; insert into $t default values; rollback to savepoint s; $(as_anon) savepoint s; select * from $t; rollback to savepoint s;" "")
  expect "$t can't be written directly, or read signed out" "$(grep -c "permission denied for table $t" <<<"$out")" "2"
done
out=$(pk "savepoint s; select link_key from bill_pickers; rollback to savepoint s;" "")
expect "a phone's key can't be read by the group" "$out" "permission denied"
out=$(as_postgres "select 'anon=' || string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');")
expect "signed out, only the link's five functions can be called" "$out" "anon=claim_pick_link,finish_by_link,leave_pick_link,open_pick_link,pick_by_link$"
out=$(as_postgres "select 'private=' || count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and (has_function_privilege('anon', p.oid, 'execute') or (has_function_privilege('authenticated', p.oid, 'execute') and p.proname like any(array['%pick%', 'spread%', 'put%', 'linked%', 'let_go%', 'take_turns', 'is_counted'])));")
expect "  ...and none of the inner ones" "$out" "private=0"

out=$(pk "$(pick $PBREAD $MB 1) $(as_who $B) select 'list=' || ((public.get_group_bills('$G', null, array['$PK']::uuid[]))->0->'picking')::text; select 'unfinished=' || public.get_unfinished_bills('$G')::text;" "")
expect "the group's list says where it is" "$out" 'list=\{"me": "some", "done": 0, "left": 2, "phase": "picking", "people": 3, "waiting": 3\}'
expect "  ...and so do the balances" "$out" "unfinished=.*Market"
out=$(pk "$PK_END select 'list=' || ((public.get_group_bills('$G', null, array['$PK']::uuid[]))->0 ? 'picking'); select 'unfinished=' || public.get_unfinished_bills('$G')::text; select 'usual=' || public.get_usual_for_everyone('$G')::text;" "")
expect "settled, nothing is said about it" "$out" "list=false"
expect "  ...anywhere" "$out" "unfinished=\[\]"
expect "  ...but what was for everyone is known next time" "$out" '"name": "Milk", "everyone": true'
out=$(pk "$(as_who $A) select public.delete_group('$G');" "select 'pickings=' || count(*) from bill_pickings;")
expect "a group with a bill being picked can be deleted" "$out" "pickings=0"
reject "  ...without an error" "$out" "ERROR"
