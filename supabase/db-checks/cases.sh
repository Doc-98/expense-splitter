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

out=$(as_postgres "update group_members set active = false where id = '$MB'; select 'active=' || active from group_members where id = '$MB';")
expect "the table owner (service/maintenance) isn't blocked" "$out" "active=f"

echo "== privileges"
out=$(as_user $B "select public.generate_due_recurring_bills('$G');" "")
expect "signed-in users can't run the all-groups generator" "$out" "permission denied"
out=$(as_user $B "select public.guard_member_active_change();" "")
expect "the trigger function isn't callable" "$out" "permission denied|trigger functions can only be called"

echo "== subscription generator"
SUB="insert into recurring_bills (id, group_id, title, amount, paid_by, split_member_ids, frequency, day_of_month, next_due_date, created_by) values"
due="((now() at time zone 'Europe/Rome')::date - interval '70 days')::date"
mixed="$SUB ('40000000-0000-0000-0000-000000000001', '$G', 'Rent', 90, '$MA', array['$MA','$MB','$MC','$ME']::uuid[], 'monthly', extract(day from $due)::int, $due, '$A');"
out=$(as_postgres "$mixed
select 'created=' || public.generate_due_recurring_bills('$G');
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
select 'created=' || public.generate_due_recurring_bills('$G');
select 'bills=' || count(*) from bills where recurring_bill_id = '40000000-0000-0000-0000-000000000002';
select 'future=' || (next_due_date > (now() at time zone 'Europe/Rome')::date) from recurring_bills where id = '40000000-0000-0000-0000-000000000002';")
expect "nobody left to split with: no bill" "$out" "created=0"
expect "  ...none at all" "$out" "bills=0"
expect "  ...but the due date still moves on" "$out" "future=t"

nul="$SUB ('40000000-0000-0000-0000-000000000003', '$G', 'Nobody', 10, '$MA', null, 'weekly', null, $due, '$A');"
out=$(as_postgres "$nul
select 'created=' || public.generate_due_recurring_bills('$G');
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
select 'created=' || public.generate_due_recurring_bills('$G');
$state")
expect "payer left: creates nothing" "$out" "created=0"
expect "  ...pauses the subscription, keeping its due date" "$out" "active=false overdue=true"
expect "  ...no bills" "$out" "bills=0"

out=$(as_postgres "$left
select public.generate_due_recurring_bills('$G') \\g /dev/null
update recurring_bills set active = true where id = '40000000-0000-0000-0000-000000000005';
select 'created=' || public.generate_due_recurring_bills('$G');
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
gb_seed="reset role;
insert into categories (id, group_id, name, color) values
  ('$CAT_G1', '$G', 'Groceries', '#3B6E8C'),
  ('$CAT_G2', '$G2', 'OtherGroupCat', '#8C5B3B');
set local role authenticated;"

out=$(as_user $A "select 'enabled=' || group_budgets_enabled::text from groups where id = '$G';" "")
expect "group_budgets_enabled defaults to false on existing groups" "$out" "^enabled=false\$"

out=$(as_user $A "select 'enabled=' || group_budgets_enabled::text from public.create_group('Brand New');" "")
expect "group_budgets_enabled defaults to false on newly created groups" "$out" "^enabled=false\$"

out=$(as_user $A "update groups set group_budgets_enabled = true where id = '$G';" "")
expect "direct UPDATE of group_budgets_enabled is blocked by column privileges" "$out" "permission denied"

out=$(as_user $A "select 'r=' || public.set_group_budgets_enabled('$G', true)::text;" "select 'col=' || group_budgets_enabled::text from groups where id = '$G';")
expect "set_group_budgets_enabled: admin can turn budgets on" "$out" "^r=true\$"
expect "  ...and persists on groups" "$out" "^col=true\$"

out=$(as_user $B "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: non-admin member is rejected" "$out" "Only the group admin"
out=$(as_user $CU "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: departed member is rejected" "$out" "Only the group admin"
out=$(as_user $D "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: non-member is rejected" "$out" "Only the group admin"
out=$(as_user $E "select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: admin of another group is rejected" "$out" "Only the group admin"
out=$(as_postgres "set local role anon; select public.set_group_budgets_enabled('$G', true);")
expect "set_group_budgets_enabled: anon is permission denied" "$out" "permission denied"

out=$(as_user $B "reset role; update groups set admin_id = null where id = '$G'; set local role authenticated; select public.set_group_budgets_enabled('$G', true);" "")
expect "set_group_budgets_enabled: NULL admin_id rejects non-admin" "$out" "Only the group admin"

out=$(as_user $A "do \$\$ declare pg uuid; begin select id into pg from public.get_or_create_personal_group(); perform public.set_group_budgets_enabled(pg, true); end \$\$;" "")
expect "set_group_budgets_enabled: personal group is rejected" "$out" "Personal spaces use your own budgets"

out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 250.00);
update group_budgets set amount = 300.00 where group_id = '$G' and category_id = '$CAT_G1';
select 'amt=' || amount::text from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: admin can insert, update and select" "$out" "^amt=300.00\$"

out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 250.00);
delete from group_budgets where group_id = '$G' and category_id = '$CAT_G1';
select 'n=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: admin can delete" "$out" "^n=0\$"

out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 0);" "")
expect "group_budgets CHECK rejects non-positive amount" "$out" "violates check constraint"

out=$(as_user $A "$gb_seed
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G2', 100);" "")
expect "group_budgets RLS rejects category_id from another group" "$out" "row-level security"

out=$(as_user $B "$gb_seed
reset role; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
select 'off_count=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: non-admin sees 0 rows while budgets are disabled" "$out" "^off_count=0\$"

out=$(as_user $B "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
select 'on_amt=' || amount::text from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: non-admin member sees budgets once enabled" "$out" "^on_amt=200.00\$"

out=$(as_user $B "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; set local role authenticated;
insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 150.00);" "")
expect "group_budgets RLS: non-admin cannot insert" "$out" "row-level security"

out=$(as_user $B "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
update group_budgets set amount = 999 where group_id = '$G';" "select 'after=' || amount::text from group_budgets where group_id = '$G';")
expect "group_budgets RLS: non-admin cannot update" "$out" "^after=200.00\$"

out=$(as_user $B "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
delete from group_budgets where group_id = '$G';" "select 'left=' || count(*) from group_budgets where group_id = '$G';")
expect "group_budgets RLS: non-admin cannot delete" "$out" "^left=1\$"

out=$(as_user $D "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
select 'nonmem=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: non-member sees 0 rows even when enabled" "$out" "^nonmem=0\$"

out=$(as_user $CU "$gb_seed
reset role; update groups set group_budgets_enabled = true where id = '$G'; insert into group_budgets (group_id, category_id, amount) values ('$G', '$CAT_G1', 200.00); set local role authenticated;
select 'leftmem=' || count(*) from group_budgets where group_id = '$G';" "")
expect "group_budgets RLS: departed member sees 0 rows even when enabled" "$out" "^leftmem=0\$"

out=$(as_postgres "set local role anon; select * from group_budgets;")
expect "group_budgets: anon is permission denied" "$out" "permission denied"

# =============================================================================
# BLACK-BOX cases for Section 4b (shared group budgets), written by Claude from
# docs/brief/shared-group-budgets.md + decisions #77 only, without reading the
# implementation or the cases above. Fold into the section above before merge.
# =============================================================================
bb_as_user() { # user setup-as-postgres sql-as-user check-as-postgres
  docker exec -i $C psql -U postgres -X -q -tA -v ON_ERROR_STOP=0 <<SQL 2>&1
begin;
$2
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '$1', true) \g /dev/null
$3
reset role;
$4
rollback;
SQL
}
BBC1=50000000-0000-0000-0000-0000000000b1 # category in Trip (G)
BBC2=50000000-0000-0000-0000-0000000000b2 # category in Other (G2)
BBC3=50000000-0000-0000-0000-0000000000b3 # second category in Trip (G)
BBGB=60000000-0000-0000-0000-0000000000b1 # existing budget row in Trip
BB_CATS="insert into categories (id, group_id, name) values ('$BBC1', '$G', 'Groceries'), ('$BBC2', '$G2', 'Fuel'), ('$BBC3', '$G', 'Rent');"
BB_ROW="insert into group_budgets (id, group_id, category_id, amount) values ('$BBGB', '$G', '$BBC1', 100);"
BB_ON="update groups set group_budgets_enabled = true where id = '$G';"
BB_COUNT="select 'rows=' || count(*) from group_budgets where group_id = '$G'; select 'amount=' || coalesce((select amount::text from group_budgets where id = '$BBGB'), 'none');"

echo "== [black-box 4b] defaults"
out=$(as_postgres "select 'seeded=' || bool_or(group_budgets_enabled) from groups;
insert into groups (id, name, invite_code, created_by) values ('10000000-0000-0000-0000-0000000000b9', 'Fresh', 'FRESHBB1', '$A');
select 'new=' || group_budgets_enabled from groups where id = '10000000-0000-0000-0000-0000000000b9';")
expect "[bb] existing groups start with group budgets off" "$out" "seeded=false"
expect "[bb] a new group starts with group budgets off" "$out" "new=false"
reject "[bb]   ...without an error" "$out" "ERROR"

echo "== [black-box 4b] is_group_admin"
out=$(bb_as_user $A "" "select 'alice=' || public.is_group_admin('$G'); select 'alice_g2=' || public.is_group_admin('$G2');" "")
expect "[bb] the active admin is admin of their group" "$out" "alice=true"
expect "[bb]   ...but not of a group they're not in" "$out" "alice_g2=false"
out=$(bb_as_user $B "" "select 'bob=' || public.is_group_admin('$G');" "")
expect "[bb] a plain member isn't admin" "$out" "bob=false"
out=$(bb_as_user $A "update groups set admin_id = null where id = '$G';" "select 'nulladmin=' || public.is_group_admin('$G');" "")
expect "[bb] nobody is admin when admin_id is null" "$out" "nulladmin=false"
out=$(bb_as_user $A "update group_members set active = false where id = '$MA';" "select 'inactive=' || public.is_group_admin('$G');" "")
expect "[bb] an admin whose membership is inactive isn't admin" "$out" "inactive=false"

echo "== [black-box 4b] the switch"
out=$(bb_as_user $B "" "savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] a non-admin member can't turn group budgets on via the RPC" "$out" "ERROR"
expect "[bb]   ...and they stay off" "$out" "on=false"
out=$(bb_as_user $B "" "savepoint s; update groups set group_budgets_enabled = true where id = '$G'; rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] a non-admin member can't turn group budgets on with a direct update" "$out" "on=false"
out=$(bb_as_user $A "" "savepoint s; update groups set group_budgets_enabled = true where id = '$G'; rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] even the admin can't flip it with a direct table update" "$out" "on=false"
out=$(bb_as_user $B "$BB_ON" "savepoint s; select public.set_group_budgets_enabled('$G', false); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] a non-admin member can't turn group budgets off either" "$out" "on=true"
out=$(bb_as_user $E "" "savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] another group's admin can't turn them on here" "$out" "on=false"
out=$(bb_as_user $A "" "select 'ret=' || public.set_group_budgets_enabled('$G', true);" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] the admin turns group budgets on" "$out" "ret=true"
expect "[bb]   ...and it's stored" "$out" "on=true"
reject "[bb]   ...without an error" "$out" "ERROR"
out=$(bb_as_user $A "$BB_ON" "select 'ret=' || public.set_group_budgets_enabled('$G', null);" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] enabled = null means off" "$out" "on=false"
out=$(bb_as_user $A "update groups set admin_id = null where id = '$G';" "savepoint s; select public.set_group_budgets_enabled('$G', true); rollback to savepoint s;" "select 'on=' || group_budgets_enabled from groups where id = '$G';")
expect "[bb] with admin_id null nobody can turn them on" "$out" "on=false"
PERS=10000000-0000-0000-0000-0000000000b8
out=$(bb_as_user $D "insert into groups (id, name, invite_code, created_by, is_personal) values ('$PERS', 'Me', 'PERSBB01', '$D', true);
insert into group_members (id, group_id, user_id, active) values ('20000000-0000-0000-0000-0000000000b8', '$PERS', '$D', true);
update groups set admin_id = '20000000-0000-0000-0000-0000000000b8' where id = '$PERS';" \
  "savepoint s; select public.set_group_budgets_enabled('$PERS', true); rollback to savepoint s;" "select 'pers=' || group_budgets_enabled from groups where id = '$PERS';")
expect "[bb] a personal space can't turn group budgets on" "$out" "ERROR"
expect "[bb]   ...and stays off" "$out" "pers=false"
out=$(docker exec -i $C psql -U postgres -X -q -tA <<SQL 2>&1
begin; set local role anon;
select public.set_group_budgets_enabled('$G', true);
rollback;
SQL
)
expect "[bb] anon can't call the RPC" "$out" "permission denied"

echo "== [black-box 4b] non-admin can't write budgets"
out=$(bb_as_user $B "$BB_CATS $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC3', 50); rollback to savepoint s;" "$BB_COUNT")
expect "[bb] a non-admin member can't insert a budget" "$out" "row-level security|permission denied"
expect "[bb]   ...nothing was stored" "$out" "rows=0"
out=$(bb_as_user $B "$BB_CATS $BB_ROW $BB_ON" "savepoint s; update group_budgets set amount = 999 where id = '$BBGB'; rollback to savepoint s;" "$BB_COUNT")
expect "[bb] a non-admin member can't update a budget" "$out" "amount=100.00"
out=$(bb_as_user $B "$BB_CATS $BB_ROW $BB_ON" "savepoint s; delete from group_budgets where id = '$BBGB'; rollback to savepoint s;" "$BB_COUNT")
expect "[bb] a non-admin member can't delete a budget" "$out" "rows=1"
out=$(bb_as_user $B "$BB_CATS $BB_ROW" "savepoint s; update group_budgets set amount = 999 where id = '$BBGB'; delete from group_budgets where id = '$BBGB'; rollback to savepoint s;" "$BB_COUNT")
expect "[bb]   ...nor update/delete while the switch is off" "$out" "rows=1"
expect "[bb]   ...nor update/delete while the switch is off (amount kept)" "$out" "amount=100.00"
out=$(bb_as_user $E "$BB_CATS $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', 50); rollback to savepoint s;" "$BB_COUNT")
expect "[bb] another group's admin can't insert a budget here" "$out" "rows=0"
out=$(bb_as_user $CU "$BB_CATS $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', 50); rollback to savepoint s;" "$BB_COUNT")
expect "[bb] a departed member can't insert a budget" "$out" "rows=0"

echo "== [black-box 4b] who can read budgets"
out=$(bb_as_user $B "$BB_CATS $BB_ROW $BB_ON" "select 'seen=' || count(*) from group_budgets where group_id = '$G';" "")
expect "[bb] a non-admin member reads the budgets when they're on" "$out" "seen=1"
out=$(bb_as_user $B "$BB_CATS $BB_ROW" "select 'seen=' || count(*) from group_budgets where group_id = '$G';" "")
expect "[bb] a non-admin member sees none while they're off" "$out" "seen=0"
out=$(bb_as_user $A "$BB_CATS $BB_ROW" "select 'seen=' || count(*) from group_budgets where group_id = '$G';" "")
expect "[bb] the admin still sees them while they're off" "$out" "seen=1"
for who in CU D E; do
  out=$(bb_as_user ${!who} "$BB_CATS $BB_ROW $BB_ON" "select 'seen=' || count(*) from group_budgets;" "")
  expect "[bb] $who (departed / non-member / other group) sees none even when on" "$out" "seen=0"
done
out=$(docker exec -i $C psql -U postgres -X -q -tA <<SQL 2>&1
begin; $BB_CATS $BB_ROW $BB_ON set local role anon;
select 'seen=' || count(*) from group_budgets;
rollback;
SQL
)
expect "[bb] anon can't read group budgets" "$out" "permission denied"

echo "== [black-box 4b] the admin writes budgets"
out=$(bb_as_user $A "$BB_CATS $BB_ON" "insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', 120.5);
update group_budgets set amount = 130 where group_id = '$G' and category_id = '$BBC1';" \
  "select 'amt=' || amount from group_budgets where group_id = '$G' and category_id = '$BBC1';")
expect "[bb] the admin can insert and update a budget" "$out" "amt=130.00"
reject "[bb]   ...without an error" "$out" "ERROR"
out=$(bb_as_user $A "$BB_CATS $BB_ROW" "delete from group_budgets where id = '$BBGB';" "$BB_COUNT")
expect "[bb] the admin can delete a budget" "$out" "rows=0"
out=$(bb_as_user $A "$BB_CATS $BB_ROW" "update groups set name = name where id = '$G'; select public.set_group_budgets_enabled('$G', false);" "$BB_COUNT")
expect "[bb] turning budgets off keeps the saved amounts" "$out" "rows=1"
expect "[bb] turning budgets off keeps the saved amounts (amount kept)" "$out" "amount=100.00"
out=$(bb_as_user $A "$BB_CATS $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC2', 50); rollback to savepoint s;" "$BB_COUNT")
expect "[bb] the admin can't attach another group's category" "$out" "rows=0"
out=$(bb_as_user $A "$BB_CATS $BB_ROW $BB_ON" "savepoint s; update group_budgets set category_id = '$BBC2' where id = '$BBGB'; rollback to savepoint s;" "select 'cat=' || category_id from group_budgets where id = '$BBGB';")
expect "[bb]   ...nor move a budget onto one" "$out" "cat=$BBC1"
out=$(bb_as_user $E "$BB_CATS" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G2', '$BBC1', 50); rollback to savepoint s;" "select 'g2rows=' || count(*) from group_budgets where group_id = '$G2';")
expect "[bb] a group admin can't budget a category from a group they don't run" "$out" "g2rows=0"
for amt in 0 -5; do
  out=$(bb_as_user $A "$BB_CATS $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', $amt); rollback to savepoint s;" "$BB_COUNT")
  expect "[bb] amount $amt is rejected" "$out" "rows=0"
done
out=$(bb_as_user $A "$BB_CATS $BB_ROW $BB_ON" "savepoint s; insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', 70); rollback to savepoint s;" "$BB_COUNT")
expect "[bb] one budget per category per group" "$out" "rows=1"
expect "[bb] one budget per category per group (amount kept)" "$out" "amount=100.00"

echo "== [black-box 4b] separate from personal budgets, cascades"
out=$(bb_as_user $A "$BB_CATS" "select public.set_group_budgets_enabled('$G', true); insert into group_budgets (group_id, category_id, amount) values ('$G', '$BBC1', 80);" \
  "select 'thresholds=' || count(*) from spending_thresholds;")
expect "[bb] group budgets don't write personal spending_thresholds" "$out" "thresholds=0"
out=$(as_postgres "$BB_CATS $BB_ROW delete from categories where id = '$BBC1'; $BB_COUNT")
expect "[bb] deleting the category removes its group budget" "$out" "rows=0"
out=$(as_postgres "$BB_CATS insert into group_budgets (group_id, category_id, amount) values ('$G2', '$BBC2', 10); delete from groups where id = '$G2'; select 'g2rows=' || count(*) from group_budgets where group_id = '$G2';")
expect "[bb] deleting the group removes its group budgets" "$out" "g2rows=0"
