#!/usr/bin/env bash
# Repairs `_prisma_migrations` after prisma/migrations/ is re-squashed (the baseline
# folder renamed/regenerated), which leaves any DB that already applied the OLD baseline
# name unable to run `prisma migrate dev` — it fails with P3006/P3018 or `migrate status`
# reports "the last common migration is: null". Hit twice within a week (2026-09-01,
# 2026-09-07) on `hankha-dev`.
#
# This does NOT touch schema or data — it only repoints the bookkeeping row so its
# `migration_name`/`checksum` match the current on-disk file. That is only correct when
# the live DB's actual schema already matches what the on-disk migrations produce (true
# for a squash, which regenerates SQL that reproduces the current schema.prisma). This
# script does not verify that condition — a squash is exactly the case where it holds by
# construction, but if you're unsure, replay `prisma/migrations` onto a throwaway DB
# first and compare, per the runbook in memory `prisma-migrations-squashed-dbs-stale.md`.
#
# Usage:
#   DATABASE_URL=... bash scripts/resolve-migration-baseline.sh            # dry run
#   DATABASE_URL=... bash scripts/resolve-migration-baseline.sh --apply    # applies the fix
#
# Only handles a clean 1:1 rename (DB has exactly one migration_name missing from disk,
# disk has exactly one folder missing from the DB). Anything messier is refused —
# resolve it by hand instead of guessing.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

: "${DATABASE_URL:?DATABASE_URL must be set (see .env)}"

# psql doesn't understand Prisma's `?schema=` query param — strip it, plain `psql` calls
# below just use the connection's default schema (this repo is always `public`).
PSQL_URL="${DATABASE_URL%%\?*}"

APPLY=false
if [[ "${1:-}" == "--apply" ]]; then
  APPLY=true
fi

MIGRATIONS_DIR="prisma/migrations"

on_disk=$(find "$MIGRATIONS_DIR" -maxdepth 1 -mindepth 1 -type d -exec basename {} \; | sort)
# `comm` requires both inputs in the same sort order — the query's ORDER BY started_at
# is chronological, so re-sort alphabetically to match `on_disk` (used only for the
# set comparison below; original order doesn't matter here).
in_db=$(psql "$PSQL_URL" -Atc "SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL;" | sort)

missing_on_disk=$(comm -23 <(echo "$in_db") <(echo "$on_disk") | grep -c . || true)
missing_in_db=$(comm -13 <(echo "$in_db") <(echo "$on_disk") | grep -c . || true)

if [[ "$missing_on_disk" -eq 0 && "$missing_in_db" -eq 0 ]]; then
  echo "Already reconciled: every applied migration in the DB matches a folder on disk."
  exit 0
fi

if [[ "$missing_on_disk" -ne 1 || "$missing_in_db" -ne 1 ]]; then
  echo "Mismatch isn't a clean 1:1 rename — refusing to guess. Run 'npx prisma migrate status' and resolve by hand." >&2
  echo "DB migrations with no matching folder:" >&2
  comm -23 <(echo "$in_db") <(echo "$on_disk") >&2
  echo "Disk folders not yet recorded in the DB:" >&2
  comm -13 <(echo "$in_db") <(echo "$on_disk") >&2
  exit 1
fi

old_name=$(comm -23 <(echo "$in_db") <(echo "$on_disk"))
new_name=$(comm -13 <(echo "$in_db") <(echo "$on_disk"))
new_file="$MIGRATIONS_DIR/$new_name/migration.sql"

if [[ ! -f "$new_file" ]]; then
  echo "Expected $new_file to exist — aborting." >&2
  exit 1
fi

new_checksum=$(shasum -a 256 "$new_file" | cut -d' ' -f1)

echo "Detected rename: '$old_name' -> '$new_name'"
echo "New checksum: $new_checksum"

if [[ "$APPLY" != "true" ]]; then
  echo
  echo "Dry run — no changes made. Re-run with --apply to update _prisma_migrations."
  exit 0
fi

psql "$PSQL_URL" -c "UPDATE _prisma_migrations SET migration_name = '$new_name', checksum = '$new_checksum' WHERE migration_name = '$old_name';"

echo "Applied. Verifying with 'prisma migrate status'..."
npx prisma migrate status
