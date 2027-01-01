#!/usr/bin/env bash
# Prints the full SHA of the commit production runs: the short `commit` the live site reports at
# PRODUCTION_HEALTH_URL, resolved in this checkout (needs full history). Exits non-zero if it can't be
# read or resolved. Not taken from the workflow runs: a run started by CI carries main's newest commit,
# which can be newer than the one it deployed.
set -euo pipefail
if short=$(curl -fsS --max-time 10 "$PRODUCTION_HEALTH_URL" |
  jq -er '.commit | select(type == "string" and test("^[0-9a-f]{7,40}$"))') &&
  full=$(git rev-parse --verify --quiet "$short^{commit}"); then
  echo "$full"
  exit 0
fi
echo "Couldn't read or resolve the live commit from $PRODUCTION_HEALTH_URL." >&2
exit 1
