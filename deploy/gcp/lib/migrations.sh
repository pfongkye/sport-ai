#!/usr/bin/env bash
# Pure helpers for migrate.sh (no network, no gcloud). Sourced by migrate.sh and
# by test_migrate.sh. Do not execute directly.

MIGRATION_NAME_RE='^[0-9]{3}_[a-z0-9_]+\.sql$'

# is_valid_migration_name <basename>
is_valid_migration_name() { [[ "$1" =~ $MIGRATION_NAME_RE ]]; }

# list_repo_migrations <dir>
# Prints the sorted basenames of valid migration files, one per line.
# Fails on any *.sql file whose name does not match MIGRATION_NAME_RE.
list_repo_migrations() {
  local dir="$1" f name
  local -a names=()
  for f in "$dir"/*.sql; do
    [[ -e "$f" ]] || continue
    name="$(basename "$f")"
    if ! is_valid_migration_name "$name"; then
      echo "ERROR: invalid migration file name: $name (expected $MIGRATION_NAME_RE)" >&2
      return 1
    fi
    names+=("$name")
  done
  if ((${#names[@]} > 0)); then printf '%s\n' "${names[@]}" | LC_ALL=C sort; fi
}

# select_migrations <repo_list_file> <applied_list_file> <baseline_through|"">
# Reads two files of basenames (one per line). Prints lines:
#   BASELINE <name>   in repo, not applied, numeric prefix <= baseline_through
#   PENDING  <name>   in repo, not applied, not baselined
# Order follows the repo list (sorted). Applied names missing from the repo are ignored.
select_migrations() {
  local repo="$1" applied="$2" baseline="${3:-}" name num
  if [[ -n "$baseline" && ! "$baseline" =~ ^[0-9]{3}$ ]]; then
    echo "ERROR: baseline_through must be 3 digits (e.g. 021), got an invalid value" >&2
    return 1
  fi
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    if grep -qxF -- "$name" "$applied"; then continue; fi
    num="${name%%_*}"
    if [[ -n "$baseline" && "$((10#$num))" -le "$((10#$baseline))" ]]; then
      echo "BASELINE $name"
    else
      echo "PENDING $name"
    fi
  done <"$repo"
}

# needs_no_transaction <file>
# True when the file cannot be wrapped in BEGIN/COMMIT (own transaction control,
# CREATE INDEX CONCURRENTLY, ALTER TYPE ... ADD VALUE).
needs_no_transaction() {
  grep -qiE '^[[:space:]]*(begin|commit|start[[:space:]]+transaction)[[:space:]]*;|concurrently|add[[:space:]]+value' "$1"
}

# safe_actor <string> : keep [A-Za-z0-9_.-], replace the rest, max 64 chars.
safe_actor() {
  local s="${1:-unknown}"
  s="${s//[^A-Za-z0-9_.-]/_}"
  printf '%s' "${s:0:64}"
}

# resolve_unbaseline <repo_list_file> <baselined_list_file> <csv>
# <csv> is comma-separated 3-digit numbers (024) or full file names. Prints, in repo order:
#   UNBASELINE <name>  recorded as a baseline (applied_by 'baseline:*'), so it may be removed
#   SKIP <name>        in the list but NOT a baseline row (really applied, or not recorded)
# Fails on malformed items or items that match no repo file. Never selects a file
# that is not in <baselined_list_file>, so really applied rows can never be removed.
resolve_unbaseline() {
  local repo="$1" baselined="$2" csv="$3" item name found
  local -a items=() want=()
  [[ -n "$csv" ]] || { echo "ERROR: --unbaseline needs a list (e.g. 024,025)" >&2; return 1; }
  IFS=',' read -r -a items <<<"$csv"
  for item in "${items[@]}"; do
    if [[ "$item" =~ ^[0-9]{3}$ ]]; then
      found=""
      while IFS= read -r name; do
        [[ "${name%%_*}" == "$item" ]] && { want+=("$name"); found=1; }
      done <"$repo"
      [[ -n "$found" ]] || { echo "ERROR: no migration file numbered $item" >&2; return 1; }
    elif is_valid_migration_name "$item" && grep -qxF -- "$item" "$repo"; then
      want+=("$item")
    else
      echo "ERROR: invalid --unbaseline item (use 3 digits like 024 or an existing file name)" >&2
      return 1
    fi
  done
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    local w hit=""
    for w in "${want[@]}"; do [[ "$w" == "$name" ]] && hit=1; done
    [[ -n "$hit" ]] || continue
    if grep -qxF -- "$name" "$baselined"; then echo "UNBASELINE $name"; else echo "SKIP $name"; fi
  done <"$repo"
}
