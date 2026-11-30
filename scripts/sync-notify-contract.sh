#!/usr/bin/env bash
#
# Copy the notify wire contract into the one consumer that still needs a copy.
#
# The contract used to live in its own repo (apps/hankha-notify-contract) and was copied
# into four consumers. That repo is gone. The producer — this repo — now owns the wire
# format, and only ONE consumer is still a separate process that speaks it:
#
#   hankha-whatsapp-send   PVC-backed WhatsApp Web session, replicas: 1, Recreate.
#                          It cannot share this image, so it still needs a copied file.
#
# The other two former consumers no longer take a copy:
#   hankha-email-send      absorbed into this repo; the email worker imports the contract
#                          directly, so there is nothing to drift.
#   hankha-notify-console  used three symbols and never sealed anything; it now keeps its
#                          own small queue-name constants instead of a 500-line copy.
#
# Run this after ANY change to src/infra/notify/contract/notify.contract.ts, then commit
# the result in BOTH repos. A stale copy does not mis-parse silently — `parseEnvelope`
# checks `v` on the wire and rejects the message loudly — but it does mean dropped mail.
#
#   ./scripts/sync-notify-contract.sh          # write the copy
#   ./scripts/sync-notify-contract.sh --check  # exit 1 if it has drifted (CI)

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$HERE/src/infra/notify/contract/notify.contract.ts"
APPS="$(cd "$HERE/.." && pwd)"

DEST="hankha-whatsapp-send/src/contracts"

HEADER='// GENERATED FILE — DO NOT EDIT.
//
// Copied from apps/hankha-backend/src/infra/notify/contract/notify.contract.ts by that
// repo'"'"'s scripts/sync-notify-contract.sh. Edit the source there and re-run the script;
// edits made here are silently overwritten on the next sync, and a consumer whose copy has
// drifted will reject live messages with a contract-version error.
'

CHECK_ONLY=0
[[ "${1:-}" == "--check" ]] && CHECK_ONLY=1

if [[ ! -f "$SOURCE" ]]; then
  echo "Contract source missing: $SOURCE" >&2
  exit 1
fi

dir="$APPS/$DEST"
parent="$(dirname "$dir")"

if [[ ! -d "$parent" ]]; then
  # Not an error: CI for this repo checks out only this repo. Nothing to compare against.
  echo "  skip  $DEST (not checked out)"
  exit 0
fi

target="$dir/notify.contract.ts"
rendered="$(printf '%s\n%s' "$HEADER" "$(cat "$SOURCE")")"

if [[ $CHECK_ONLY -eq 1 ]]; then
  if [[ ! -f "$target" ]] || ! diff -q <(printf '%s' "$rendered") "$target" >/dev/null 2>&1; then
    echo "  DRIFT $DEST"
    echo
    echo "The whatsapp-send contract copy has drifted from this repo's source." >&2
    echo "Run ./scripts/sync-notify-contract.sh and commit the result in both repos." >&2
    exit 1
  fi
  echo "  ok    $DEST"
else
  mkdir -p "$dir"
  printf '%s' "$rendered" > "$target"
  echo "  wrote $DEST/notify.contract.ts"
fi
