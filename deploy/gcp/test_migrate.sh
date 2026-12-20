#!/usr/bin/env bash
# Unit tests for lib/migrations.sh (no gcloud needed). Run: bash deploy/gcp/test_migrate.sh
set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$DIR/lib/migrations.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
eq() { if [[ "$2" == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1"; echo " want: $3"; echo " got:  $2"; fail=1; fi; }

for n in 001_a.sql 022_recipes_v2.sql; do is_valid_migration_name "$n" || { echo "FAIL valid $n"; fail=1; }; done
for n in 1_a.sql 001_A.sql 001_a.sql.bak "001_a b.sql" '001_a;rm.sql' 001-a.sql ../001_a.sql; do
  is_valid_migration_name "$n" && { echo "FAIL should reject $n"; fail=1; }
done
echo "ok   name validation"

mkdir "$T/m"; for n in 001_a 002_b 003_c 022_d; do : >"$T/m/$n.sql"; done
eq "list sorted" "$(list_repo_migrations "$T/m" | tr '\n' ' ')" "001_a.sql 002_b.sql 003_c.sql 022_d.sql "
: >"$T/m/bad name.sql"
list_repo_migrations "$T/m" >/dev/null 2>&1; eq "list rejects bad name" "$?" "1"
rm "$T/m/bad name.sql"

list_repo_migrations "$T/m" >"$T/repo"; : >"$T/none"
eq "baseline 002 on empty" "$(select_migrations "$T/repo" "$T/none" 002 | tr '\n' ',')" \
  "BASELINE 001_a.sql,BASELINE 002_b.sql,PENDING 003_c.sql,PENDING 022_d.sql,"
printf '001_a.sql\n002_b.sql\n003_c.sql\n' >"$T/ap"
eq "only 022 pending" "$(select_migrations "$T/repo" "$T/ap" "")" "PENDING 022_d.sql"
printf '001_a.sql\n002_b.sql\n003_c.sql\n022_d.sql\n' >"$T/ap"
eq "nothing pending" "$(select_migrations "$T/repo" "$T/ap" "")" ""
printf '001_a.sql\n999_gone.sql\n' >"$T/ap"
eq "applied not in repo ignored" "$(select_migrations "$T/repo" "$T/ap" "" | wc -l | tr -d ' ')" "3"
select_migrations "$T/repo" "$T/none" "02" >/dev/null 2>&1; eq "bad baseline rejected" "$?" "1"
eq "baseline already-applied not duplicated" \
  "$(printf '001_a.sql\n' >"$T/ap"; select_migrations "$T/repo" "$T/ap" 002 | head -1)" "BASELINE 002_b.sql"

# resolve_unbaseline
printf '001_a.sql\n002_b.sql\n' >"$T/bl"; printf '003_c.sql\n022_d.sql\n' >"$T/ap"
eq "unbaseline baselined only" "$(resolve_unbaseline "$T/repo" "$T/bl" 001,002 | tr '\n' ',')" "UNBASELINE 001_a.sql,UNBASELINE 002_b.sql,"
eq "unbaseline skips really applied" "$(resolve_unbaseline "$T/repo" "$T/bl" 002,022 | tr '\n' ',')" "UNBASELINE 002_b.sql,SKIP 022_d.sql,"
eq "unbaseline by file name" "$(resolve_unbaseline "$T/repo" "$T/bl" 001_a.sql)" "UNBASELINE 001_a.sql"
eq "unbaseline repo order, no dupes" "$(resolve_unbaseline "$T/repo" "$T/bl" 002,001 | head -1)" "UNBASELINE 001_a.sql"
for bad in "" 24 999 "001;x" "../001_a.sql" 009_none.sql "001,,002"; do
  resolve_unbaseline "$T/repo" "$T/bl" "$bad" >/dev/null 2>&1; eq "unbaseline rejects '$bad'" "$?" "1"
done

printf 'BEGIN;\nSELECT 1;\nCOMMIT;\n' >"$T/tx.sql"; needs_no_transaction "$T/tx.sql"; eq "own BEGIN" "$?" "0"
printf 'CREATE INDEX CONCURRENTLY i ON t(a);\n' >"$T/c.sql"; needs_no_transaction "$T/c.sql"; eq "CONCURRENTLY" "$?" "0"
printf 'CREATE TABLE t(a int);\n' >"$T/p.sql"; needs_no_transaction "$T/p.sql"; eq "plain file wrapped" "$?" "1"
eq "safe_actor" "$(safe_actor "a'b; c")" "a_b__c"
exit $fail
