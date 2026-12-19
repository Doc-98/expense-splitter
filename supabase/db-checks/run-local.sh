#!/usr/bin/env bash
# Behaviour checks for the database on a throwaway local Postgres, using the
# same image as production. Needs Docker only (no Supabase CLI). Nothing here
# touches the live project. See README "Testing a migration locally".
#
#   bash supabase/db-checks/run-local.sh                  # fresh install of supabase/schema.sql
#   bash supabase/db-checks/run-local.sh upgrade [ref]    # schema.sql as of <ref> (default origin/master),
#                                                     # then every migration this checkout adds on top
#   bash supabase/db-checks/run-local.sh base [ref]       # schema.sql as of <ref> only: a control run,
#                                                     # where the new migration's cases should fail
#
# Exits non-zero if any case fails. The container is removed afterwards.
set -u
export MSYS_NO_PATHCONV=1 # Git Bash would otherwise rewrite paths handed to docker exec

MODE=${1:-fresh}
BASE=${2:-origin/master}
IMAGE=supabase/postgres:17.6.1.155 # keep in step with the production project's Postgres
C=spesa-dbtest
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
# Not `git -C "$ROOT"`: with MSYS_NO_PATHCONV set, Git for Windows can't read a /c/... path.
at_base() { (cd "$ROOT" && git "$@"); }

load() { docker exec -i $C psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@" >/dev/null; }
wait_ready() {
  for _ in $(seq 1 60); do
    docker exec $C psql -U postgres -X -tAc 'select 1' >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "Postgres didn't come up" >&2
  exit 1
}

docker rm -f $C >/dev/null 2>&1
trap 'docker rm -f $C >/dev/null 2>&1' EXIT
docker run -d --name $C -e POSTGRES_PASSWORD=postgres $IMAGE >/dev/null || exit 1
# The image restarts Postgres once after its own init scripts: wait, settle, wait again.
wait_ready; sleep 8; wait_ready

case $MODE in
  fresh)
    echo "== loading supabase/schema.sql"
    load < "$ROOT/supabase/schema.sql" || exit 1
    ;;
  upgrade | base)
    echo "== loading supabase/schema.sql as of $BASE"
    at_base show "$BASE:supabase/schema.sql" | load || exit 1
    if [ "$MODE" = upgrade ]; then
      for f in "$ROOT"/supabase/migrations/*.sql; do
        name=$(basename "$f")
        at_base cat-file -e "$BASE:supabase/migrations/$name" 2>/dev/null && continue
        echo "== applying $name"
        load -1 < "$f" || exit 1
      done
    fi
    ;;
  *)
    echo "usage: $0 [fresh | upgrade [ref] | base [ref]]" >&2
    exit 2
    ;;
esac
load < "$HERE/seed.sql" || exit 1

# Stats parity fixture + golden (see docs/brief/stats-rpcs.md "Parity tests"):
# loaded only when present; cases.sh skips its parity section otherwise.
FIXTURE=${STATS_FIXTURE_FILE:-$HERE/fixtures/stats-parity.json}
GOLDEN=${STATS_GOLDEN_FILE:-$HERE/fixtures/stats-parity.expected.json}
STATS_FIXTURE=0
if [ -f "$FIXTURE" ]; then
  echo "== loading stats parity fixture"
  {
    printf 'create temp table _fx(j jsonb);\ninsert into _fx values ($fx$'
    cat "$FIXTURE"
    printf '$fx$::jsonb);\ncreate temp table _gold(j jsonb);\ninsert into _gold values ($fx$'
    if [ -f "$GOLDEN" ]; then cat "$GOLDEN"; else printf '{}'; fi
    printf '$fx$::jsonb);\n'
    cat "$HERE/load-fixture.sql"
  } | load || exit 1
  STATS_FIXTURE=1
  [ -f "$GOLDEN" ] || echo "   (no stats-parity.expected.json yet: cases will report missing golden)"
fi

pass=0
fail=0

# Runs SQL as a signed-in user (role authenticated, with a JWT sub), then a
# check as postgres, in one transaction that is rolled back.
# The bare image's auth.uid() reads request.jwt.claim.sub, so both are set.
as_user() { # user sql check
  docker exec -i $C psql -U postgres -X -q -tA -v ON_ERROR_STOP=0 <<SQL 2>&1
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$1","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '$1', true) \g /dev/null
$2
reset role;
$3
rollback;
SQL
}
as_postgres() { # sql
  docker exec -i $C psql -U postgres -X -q -tA -v ON_ERROR_STOP=0 <<SQL 2>&1
begin;
$1
rollback;
SQL
}
expect() { # name output pattern
  if grep -qE -- "$3" <<<"$2"; then pass=$((pass+1)); echo "PASS  $1"
  else fail=$((fail+1)); echo "FAIL  $1"; echo "      expected /$3/, got: $(tr '\n' ' ' <<<"$2")"; fi
}
reject() { # name output pattern-that-must-not-appear
  if grep -qE -- "$3" <<<"$2"; then fail=$((fail+1)); echo "FAIL  $1"; echo "      got: $(tr '\n' ' ' <<<"$2")"
  else pass=$((pass+1)); echo "PASS  $1"; fi
}

# shellcheck source=cases.sh
. "$HERE/cases.sh"

echo
echo "passed $pass, failed $fail"
[ $fail -eq 0 ]
