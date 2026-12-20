#!/usr/bin/env bash
# Apply pending supabase/migrations/*.sql to the Supabase Postgres on the VM.
#
# Runs from GitHub Actions (.github/workflows/migrate.yml) or by hand from Cloud
# Shell / a workstation with gcloud. Each file is streamed over
# `gcloud compute ssh --tunnel-through-iap` into
#   sudo docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1
# Applied files are recorded in public.schema_migrations
# (filename, checksum, applied_at, applied_by).
#
# Usage: deploy/gcp/migrate.sh [--dry-run] [--baseline-through NNN] [--dir DIR]
#        deploy/gcp/migrate.sh --check
#        deploy/gcp/migrate.sh [--dry-run] --unbaseline 024,025
#   --dry-run              List BASELINE/PENDING files. Changes nothing, prints no data.
#   --baseline-through NNN Record files <= NNN as already applied WITHOUT running them.
#                          Required when schema_migrations is missing or empty.
#   --check                Read-only. For baselined files with a probe (lib/check_baselined.sql),
#                          report whether their objects exist. Prints file names and OK/MISSING only.
#   --unbaseline LIST      Delete the schema_migrations row of files recorded as a baseline
#                          (applied_by 'baseline:*'), so the next normal run applies them. LIST is
#                          comma-separated numbers or file names. Really applied rows are never touched.
# Env: GCP_PROJECT (required); GCP_ZONE (europe-west1-b); VM_NAME (sportai-supabase);
#      DB_CONTAINER (sportai-db); MIGRATE_ACTOR (recorded as applied_by).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/migrations.sh
source "$SCRIPT_DIR/lib/migrations.sh"

DRY_RUN=0
BASELINE=""
CHECK=0
UNBASELINE=""
MIG_DIR="$SCRIPT_DIR/../../supabase/migrations"
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --baseline-through) BASELINE="${2:-}"; shift ;;
    --check) CHECK=1 ;;
    --unbaseline) UNBASELINE="${2:-}"; shift ;;
    --dir) MIG_DIR="${2:-}"; shift ;;
    -h | --help) sed -n 2,25p "$0"; exit 0 ;;
    *) echo "ERROR: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if [[ -n "$UNBASELINE" || $CHECK -eq 1 ]] && [[ -n "$BASELINE" ]]; then
  echo "ERROR: --baseline-through cannot be combined with --check or --unbaseline" >&2; exit 2
fi
if [[ -n "$UNBASELINE" && $CHECK -eq 1 ]]; then
  echo "ERROR: use --check and --unbaseline in separate runs" >&2; exit 2
fi
if [[ -n "$UNBASELINE" && ! "$UNBASELINE" =~ ^[A-Za-z0-9_.,]+$ ]]; then
  echo "ERROR: invalid --unbaseline list" >&2; exit 2
fi

: "${GCP_PROJECT:?GCP_PROJECT is not set}"
GCP_ZONE="${GCP_ZONE:-europe-west1-b}"
VM_NAME="${VM_NAME:-sportai-supabase}"
DB_CONTAINER="${DB_CONTAINER:-sportai-db}"
ACTOR="$(safe_actor "${MIGRATE_ACTOR:-${USER:-unknown}}")"
for v in GCP_PROJECT GCP_ZONE VM_NAME DB_CONTAINER; do
  [[ "${!v}" =~ ^[a-z0-9][a-z0-9_.-]*$ ]] || { echo "ERROR: invalid $v" >&2; exit 2; }
done

# Stream stdin to psql on the VM. Extra args are psql flags (fixed strings only).
remote_psql() {
  gcloud compute ssh "$VM_NAME" --project "$GCP_PROJECT" --zone "$GCP_ZONE" \
    --tunnel-through-iap --quiet \
    --command "sudo docker exec -i $DB_CONTAINER psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 $*"
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# On a machine with no gcloud SSH key (every fresh CI runner), `gcloud compute ssh`
# runs ssh-keygen and prints its output on STDOUT, which would be read as psql output.
# Create the key up front, silently.
SSH_KEY="$HOME/.ssh/google_compute_engine"
if [[ ! -f "$SSH_KEY" ]]; then
  mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
  ssh-keygen -q -t rsa -b 3072 -N '' -f "$SSH_KEY" </dev/null >/dev/null
fi

# The VM has a daily stop/start schedule (resource policy sportai-daily-schedule).
# When it is off, IAP fails with an opaque "failed to connect to backend", so check first.
# Needs compute.instances.get (roles/compute.viewer on the deploy service account).
vm_status="$(gcloud compute instances describe "$VM_NAME" --project "$GCP_PROJECT" --zone "$GCP_ZONE" \
  --format='value(status)')" || { echo "ERROR: could not read the status of VM $VM_NAME" >&2; exit 1; }
if [[ "$vm_status" != "RUNNING" ]]; then
  echo "ERROR: VM $VM_NAME is ${vm_status:-in an unknown state}, not RUNNING. It may be stopped by its daily" >&2
  echo "       schedule. Start it (gcloud compute instances start $VM_NAME --zone $GCP_ZONE) or retry later." >&2
  exit 1
fi

list_repo_migrations "$MIG_DIR" >"$TMP/repo.txt"
[[ -s "$TMP/repo.txt" ]] || { echo "ERROR: no migrations found in $MIG_DIR" >&2; exit 1; }

# Names of files recorded as a baseline (never executed). Empty when the table is missing.
read_baselined() {
  local ex
  ex="$(printf "SELECT to_regclass('public.schema_migrations') IS NOT NULL;\n" | remote_psql -q -t -A | tr -d '[:space:]')"
  : >"$TMP/baselined.txt"
  if [[ "$ex" == "t" ]]; then
    printf "SELECT filename FROM public.schema_migrations WHERE applied_by LIKE 'baseline:%%' ORDER BY filename;\n" |
      remote_psql -q -t -A >"$TMP/baselined.txt"
  elif [[ "$ex" != "f" ]]; then
    echo "ERROR: unexpected response while checking schema_migrations" >&2; exit 1
  fi
  for n in $(grep -v '^$' "$TMP/baselined.txt" || true); do
    is_valid_migration_name "$n" || { echo "ERROR: invalid name recorded in schema_migrations" >&2; exit 1; }
  done
}

if ((CHECK)); then
  read_baselined
  remote_psql -q -t -A <"$SCRIPT_DIR/lib/check_baselined.sql" >"$TMP/probe.txt"
  echo "Baselined files with a probe (names and status only):"
  found=0
  while IFS='|' read -r f ok; do
    [[ -n "$f" ]] || continue
    is_valid_migration_name "$f" || { echo "ERROR: unexpected probe output" >&2; exit 1; }
    grep -qxF -- "$f" "$TMP/baselined.txt" || { echo "$f: not baselined (recorded as really applied, or not recorded)"; continue; }
    found=1
    if [[ "$ok" == "t" ]]; then echo "$f: baselined, objects OK"
    else echo "$f: baselined, objects MISSING -> run: migrate.sh --unbaseline ${f%%_*}"; fi
  done <"$TMP/probe.txt"
  ((found)) || echo "(none)"
  exit 0
fi

if [[ -n "$UNBASELINE" ]]; then
  read_baselined
  resolve_unbaseline "$TMP/repo.txt" "$TMP/baselined.txt" "$UNBASELINE" >"$TMP/unb.txt"
  echo "Unbaseline plan (project=$GCP_PROJECT dry_run=$DRY_RUN):"
  cat "$TMP/unb.txt"
  if ((DRY_RUN)); then echo "Dry run: no changes made."; exit 0; fi
  names="$(awk '$1=="UNBASELINE"{printf "%s'\''%s'\''", sep, $2; sep=","}' "$TMP/unb.txt")"
  [[ -n "$names" ]] || { echo "Nothing to un-baseline."; exit 0; }
  printf "BEGIN;\nDELETE FROM public.schema_migrations WHERE applied_by LIKE 'baseline:%%' AND filename IN (%s);\nCOMMIT;\n" "$names" |
    remote_psql -q
  while read -r a n; do [[ "$a" == "UNBASELINE" ]] && echo "unbaselined $n"; done <"$TMP/unb.txt"
  echo "Done. Run the migrations normally (dry run first) to apply them."
  exit 0
fi

# Read applied state (names only; read-only).
exists="$(printf "SELECT to_regclass('public.schema_migrations') IS NOT NULL;\n" | remote_psql -q -t -A | tr -d '[:space:]')"
: >"$TMP/applied.txt"
if [[ "$exists" == "t" ]]; then
  printf 'SELECT filename FROM public.schema_migrations ORDER BY filename;\n' |
    remote_psql -q -t -A >"$TMP/applied.txt"
elif [[ "$exists" != "f" ]]; then
  echo "ERROR: unexpected response while checking schema_migrations (expected t or f, got: ${exists:0:120})" >&2; exit 1
fi
for n in $(grep -v '^$' "$TMP/applied.txt" || true); do
  is_valid_migration_name "$n" || { echo "ERROR: invalid name recorded in schema_migrations" >&2; exit 1; }
done

if [[ ! -s "$TMP/applied.txt" && -z "$BASELINE" ]]; then
  echo "ERROR: schema_migrations is missing or empty. Pass --baseline-through NNN (last file" >&2
  echo "       you already applied by hand, e.g. 021) so existing files are not re-run." >&2
  exit 1
fi

select_migrations "$TMP/repo.txt" "$TMP/applied.txt" "$BASELINE" >"$TMP/plan.txt"
echo "Plan (project=$GCP_PROJECT vm=$VM_NAME zone=$GCP_ZONE dry_run=$DRY_RUN):"
if [[ -s "$TMP/plan.txt" ]]; then cat "$TMP/plan.txt"; else echo "(nothing to do)"; fi

if ((DRY_RUN)); then echo "Dry run: no changes made."; exit 0; fi
[[ -s "$TMP/plan.txt" ]] || exit 0

# One-time table creation. RLS on with no policies keeps it out of PostgREST.
remote_psql -q <<'SQL'
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename   text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  applied_by text NOT NULL
);
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
SQL

record_sql() { # name checksum actor; all three validated
  printf "INSERT INTO public.schema_migrations (filename, checksum, applied_by) VALUES ('%s', '%s', '%s');\n" "$1" "$2" "$3"
}

while read -r action name; do
  is_valid_migration_name "$name" || { echo "ERROR: invalid migration name" >&2; exit 1; }
  file="$MIG_DIR/$name"
  sum="$(sha256sum "$file" | cut -d' ' -f1)"
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR: bad checksum" >&2; exit 1; }
  if [[ "$action" == "BASELINE" ]]; then
    record_sql "$name" "$sum" "baseline:$ACTOR" | remote_psql -q
    echo "baselined $name"
    continue
  fi
  echo "applying $name"
  if needs_no_transaction "$file"; then
    echo "  (no wrapping transaction: file uses its own transaction control or CONCURRENTLY)"
    { cat "$file"; printf '\n'; record_sql "$name" "$sum" "$ACTOR"; } | remote_psql -q
  else
    { printf 'BEGIN;\nSELECT pg_advisory_xact_lock(727001);\n'; cat "$file"; printf '\n'
      record_sql "$name" "$sum" "$ACTOR"; printf 'COMMIT;\n'; } | remote_psql -q
  fi
  echo "applied $name"
done <"$TMP/plan.txt"
echo "Done."
