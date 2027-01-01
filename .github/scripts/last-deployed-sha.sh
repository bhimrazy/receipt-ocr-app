#!/usr/bin/env bash
# Prints the full SHA production runs, as reported by PRODUCTION_HEALTH_URL. Needs full git history;
# exits non-zero when it can't tell.
# Workflow runs can't tell: one started by CI carries main's newest commit, not the one it deployed.
set -euo pipefail
if short=$(curl -fsS --max-time 10 "$PRODUCTION_HEALTH_URL" |
  jq -er '.commit | select(type == "string" and test("^[0-9a-f]{7,40}$"))') &&
  full=$(git rev-parse --verify --quiet "$short^{commit}"); then
  echo "$full"
  exit 0
fi
echo "Couldn't read or resolve the live commit from $PRODUCTION_HEALTH_URL." >&2
exit 1
