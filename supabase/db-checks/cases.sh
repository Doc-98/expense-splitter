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
out=$(as_postgres "select string_agg(indexname, ',' order by indexname) from pg_indexes where indexname in ('bills_recurring_bill_id_idx','recurring_bills_category_id_idx','recurring_bills_paid_by_idx','recurring_bills_next_due_date_idx','group_members_claim_token_idx');")
expect "all 5 indexes exist" "$out" "bills_recurring_bill_id_idx,group_members_claim_token_idx,recurring_bills_category_id_idx,recurring_bills_next_due_date_idx,recurring_bills_paid_by_idx"

