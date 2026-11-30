#!/usr/bin/env bash
# Repairs `_prisma_migrations.checksum` after an ALREADY-APPLIED migration.sql is edited in
# place — usually to add explanatory comments. Prisma verifies each file byte-for-byte
# against the stored SHA-256, so the next `prisma migrate dev` refuses to run and offers
# only to RESET the database, which drops every row in it:
#
#   The migration `20260910122303_receipt_templates` was modified after it was applied.
#   We need to reset the "public" schema at "localhost:5432"
#
# Don't accept that. The database is fine; only the bookkeeping is stale. This script
# rewrites the checksum to match the file now on disk — no schema, no data touched.
#
# Blessing an edit is only correct when the SQL still produces the schema the database
# already has (true for a comment-only edit, false if a statement was changed). This
# script PROVES that before writing anything: it replays the applied migrations into a
# throwaway shadow database and diffs the result against the live one, and refuses if they
# differ. Pending migrations (on disk, not yet applied) are excluded from that replay, so
# having one in flight doesn't produce a false alarm.
#
# Usage:
#   bash scripts/resolve-migration-checksums.sh            # dry run, prints what drifted
#   bash scripts/resolve-migration-checksums.sh --apply    # writes the new checksums
#
# Sibling: scripts/resolve-migration-baseline.sh repairs the OTHER failure mode — a
# migration renamed on disk (history squashed), where the DB's row has no folder at all.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi
export DATABASE_URL="${DATABASE_URL:?DATABASE_URL must be set (see .env)}"

# psql doesn't understand Prisma's `?schema=` query param — strip it. This repo is always
# `public`, so the connection's default schema is the right one.
PSQL_URL="${DATABASE_URL%%\?*}"
PG_ROOT="${PSQL_URL%/*}"

# Keeps the shadow DB's "does not exist, skipping" NOTICE out of the output.
export PGOPTIONS='--client-min-messages=warning'

APPLY=false
if [[ "${1:-}" == "--apply" ]]; then
  APPLY=true
fi

MIGRATIONS_DIR="prisma/migrations"
SHADOW_DB="nafri_migrate_checksum_shadow"

if [[ -z "$(psql "$PSQL_URL" -Atc "SELECT to_regclass('_prisma_migrations');")" ]]; then
  echo "No _prisma_migrations table in this database — nothing to repair." >&2
  exit 1
fi

# ── Find the drift ───────────────────────────────────────────────────────────
drifted_names=()
drifted_checksums=()
orphans=()

while IFS='|' read -r name stored; do
  [[ -z "$name" ]] && continue
  file="$MIGRATIONS_DIR/$name/migration.sql"
  if [[ ! -f "$file" ]]; then
    orphans+=("$name")
    continue
  fi
  actual=$(shasum -a 256 "$file" | cut -d' ' -f1)
  if [[ "$actual" != "$stored" ]]; then
    drifted_names+=("$name")
    drifted_checksums+=("$actual")
  fi
done < <(psql "$PSQL_URL" -At -F '|' -c \
  "SELECT migration_name, checksum FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at;")

if [[ ${#orphans[@]} -gt 0 ]]; then
  echo "These applied migrations have no folder on disk:" >&2
  printf '  %s\n' "${orphans[@]}" >&2
  echo "That's a rename/squash, not a checksum edit — use scripts/resolve-migration-baseline.sh." >&2
  exit 1
fi

if [[ ${#drifted_names[@]} -eq 0 ]]; then
  echo "Already reconciled: every applied migration's checksum matches its file on disk."
  exit 0
fi

echo "Applied migrations whose migration.sql changed after it was applied:"
for i in "${!drifted_names[@]}"; do
  echo "  ${drifted_names[$i]} -> ${drifted_checksums[$i]}"
done
echo

# ── Prove the edit didn't change what the SQL builds ──────────────────────────
# `migrate diff --from-migrations` needs a shadow database and, unlike v6, Prisma 7 has no
# CLI flag for one — prisma.config.ts reads SHADOW_DATABASE_URL, so supply it here.
echo "Verifying the applied migrations still reproduce this database's schema..."
cleanup() {
  rm -rf "${TMP_MIGRATIONS:-}"
  psql "$PG_ROOT/postgres" -q -c "DROP DATABASE IF EXISTS \"$SHADOW_DB\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Replay ONLY what the database has actually applied: a pending migration on disk would
# otherwise show up as a difference and make this refuse for the wrong reason.
TMP_MIGRATIONS=$(mktemp -d)
cp "$MIGRATIONS_DIR/migration_lock.toml" "$TMP_MIGRATIONS/"
while IFS= read -r name; do
  [[ -z "$name" ]] && continue
  cp -R "$MIGRATIONS_DIR/$name" "$TMP_MIGRATIONS/"
done < <(psql "$PSQL_URL" -Atc \
  "SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL;")

psql "$PG_ROOT/postgres" -q -c "DROP DATABASE IF EXISTS \"$SHADOW_DB\";"
psql "$PG_ROOT/postgres" -q -c "CREATE DATABASE \"$SHADOW_DB\";"

diff_rc=0
SHADOW_DATABASE_URL="$PG_ROOT/$SHADOW_DB" \
  npx prisma migrate diff --from-migrations "$TMP_MIGRATIONS" --to-config-datasource --exit-code || diff_rc=$?

if [[ "$diff_rc" -ne 0 ]]; then
  echo >&2
  echo "REFUSING: replaying the applied migrations does NOT reproduce this database's schema." >&2
  echo "The edit changed real SQL, or the database drifted some other way. Blessing the" >&2
  echo "checksum here would bury that. Resolve the difference above by hand first." >&2
  exit 1
fi
echo "Verified: the edit was comment/whitespace-only in effect."
echo

if [[ "$APPLY" != "true" ]]; then
  echo "Dry run — no changes made. Re-run with --apply to update _prisma_migrations."
  exit 0
fi

# ── Write the corrected bookkeeping ──────────────────────────────────────────
{
  echo "BEGIN;"
  for i in "${!drifted_names[@]}"; do
    echo "UPDATE _prisma_migrations SET checksum = '${drifted_checksums[$i]}' WHERE migration_name = '${drifted_names[$i]}';"
  done
  echo "COMMIT;"
} | psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q

echo "Applied. Verifying with 'prisma migrate status'..."
npx prisma migrate status
