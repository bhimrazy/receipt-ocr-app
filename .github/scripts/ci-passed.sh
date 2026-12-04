#!/usr/bin/env bash
# Exits 0 when a CI run for a push of this commit succeeded. Otherwise prints why to stderr and exits
# non-zero, so callers fail closed. Usage: ci-passed.sh <sha>. Needs GH_TOKEN with actions: read, and
# GITHUB_REPOSITORY.
set -euo pipefail
sha=${1:?commit}
# No `status` filter: GitHub serves status-filtered run lists from a search index that can miss a
# run for many minutes after it finishes, so the conclusion is checked here instead.
if ! passed=$(gh api -X GET "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs" \
  -f head_sha="$sha" -f event=push -f per_page=100 \
  --jq '[.workflow_runs[] | select(.conclusion == "success")] | length'); then
  echo "Can't check CI for ${sha:0:12}." >&2
  exit 1
fi
if [ "$passed" -eq 0 ]; then
  echo "CI hasn't passed on ${sha:0:12} (a push to main)." >&2
  exit 1
fi
