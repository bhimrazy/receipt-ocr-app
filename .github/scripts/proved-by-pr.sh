#!/usr/bin/env bash
# Decides whether a push to main needs CI's slow jobs. Prints "<PR number> <run URL>" and exits 0 only
# when the merged PR's CI already ran every job on exactly this tree. Otherwise it prints why to stderr
# and exits non-zero, and CI runs everything: an API error or a missing answer is never a proof.
#
# Usage: proved-by-pr.sh <the commit main was on before the push>, in a checkout of the pushed commit
# with its first parent. Needs GH_TOKEN (actions: read, pull-requests: read) and GITHUB_REPOSITORY.
set -euo pipefail
before=${1:?commit before the push}
repo=${GITHUB_REPOSITORY:?}
no() {
  echo "$1" >&2
  exit 1
}

sha=$(git rev-parse HEAD)
tree=$(git rev-parse 'HEAD^{tree}')
parent=$(git rev-parse --verify --quiet 'HEAD^1') || no "The pushed commit has no parent here."
[ "$parent" = "$before" ] || no "The push was not exactly one commit on top of main."
# main saves the Next cache once per lockfile, in the jobs a proof would skip. An error counts as changed.
git diff --quiet "$parent" "$sha" -- bun.lock || no "bun.lock changed, so main has to save its caches."

# The list of a commit's PRs can lag a few seconds behind the merge.
for attempt in 1 2 3 4 5; do
  [ "$attempt" = 1 ] || sleep "${PROOF_RETRY_SECONDS:-5}"
  pulls=$(gh api "repos/$repo/commits/$sha/pulls?per_page=100") || pulls='[]'
  merged=$(jq -c --arg sha "$sha" --arg repo "$repo" '[.[] | select(.merged_at != null
    and .merge_commit_sha == $sha and .base.ref == "main" and .base.repo.full_name == $repo)]' <<< "$pulls") ||
    no "Can't read the PRs of ${sha:0:12}."
  [ "$merged" = '[]' ] || break
done
[ "$(jq length <<< "$merged")" = 1 ] || no "Found $(jq length <<< "$merged") merged PRs for ${sha:0:12}, not one."
pr=$(jq -er '.[0].number' <<< "$merged") || no "The merged PR has no number."
head=$(jq -er '.[0].head.sha' <<< "$merged") || no "PR #$pr has no head commit."

git fetch --quiet --no-tags --depth=1 origin "$head" || no "Can't fetch PR #$pr's head ${head:0:12}."
[ "$(git rev-parse "$head^{tree}")" = "$tree" ] || no "main's files differ from PR #$pr's head (merged while behind main)."

runs=$(gh api -X GET "repos/$repo/actions/workflows/ci.yml/runs" \
  -f head_sha="$head" -f event=pull_request -f per_page=100) || no "Can't list CI runs of PR #$pr."
# The newest run speaks for the head: an older success before a failure doesn't.
run=$(jq -c 'select(.total_count == (.workflow_runs | length)) | .workflow_runs | max_by(.run_number)' <<< "$runs") ||
  no "Can't read the CI runs of PR #$pr."
jq -e --arg head "$head" --arg repo "$repo" '
  .event == "pull_request" and .path == ".github/workflows/ci.yml" and .head_sha == $head
  and .repository.full_name == $repo and .head_repository.full_name == $repo
  and .status == "completed" and .conclusion == "success"' <<< "$run" > /dev/null ||
  no "PR #$pr's newest CI run on ${head:0:12} did not succeed, or isn't this repository's."
id=$(jq -er .id <<< "$run") || no "PR #$pr's CI run has no id."
url=$(jq -er .html_url <<< "$run") || no "PR #$pr's CI run has no URL."

jobs=$(gh api "repos/$repo/actions/runs/$id/jobs?filter=latest&per_page=100") || no "Can't list the jobs of $url."
jq -e '.total_count > 0 and .total_count == (.jobs | length)' <<< "$jobs" > /dev/null ||
  no "Got an incomplete job list for $url."
# The workflow audit runs only when .github/ changed, and main always runs it.
jq -e 'all(.jobs[]; .conclusion == "success"
    or (.conclusion == "skipped" and .name == "Workflow audit (zizmor)"))' <<< "$jobs" > /dev/null ||
  no "Not every job ran and passed in $url."
# A PR's jobs test its merge with main at that moment, which can differ from its head. `CI OK` records
# the tree they tested in a step's name.
jq -e --arg step "Tested tree $tree" '[.jobs[] | select(.name == "CI OK") | .steps[]
    | select(.name == $step and .conclusion == "success")] | length == 1' <<< "$jobs" > /dev/null ||
  no "$url did not test exactly this tree."

echo "$pr $url"
