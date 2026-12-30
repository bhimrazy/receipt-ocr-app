#!/usr/bin/env bash
# The `CI OK` job: exits 0 when every job succeeded, or was skipped for a reason named here.
#   - On a PR, `changes` said it touches nothing the job checks.
#   - On a push to main, `changes` found the PR run that already tested this tree (proved-by-pr.sh).
# Reads NEEDS (toJSON(needs)) and GITHUB_EVENT_NAME; writes the job summary, and `complete=true` when
# nothing but the workflow audit was skipped.
set -euo pipefail
summary=${GITHUB_STEP_SUMMARY:-/dev/null}
jq -r 'to_entries[] | "\(.value.result)\t\(.key)"' <<< "$NEEDS"

heavy='["checks", "docker", "integration", "e2e", "e2e-turnstile"]'
if ! jq -e --arg event "$GITHUB_EVENT_NAME" --argjson heavy "$heavy" '
  .changes.outputs as $run
  | { zizmor: $run.workflows, checks: $run.code, docker: $run.code,
      integration: $run.app, e2e: $run.app, "e2e-turnstile": $run.app } as $needed
  | (($run.proof // "") != "") as $proved
  | ($heavy - keys == [])
    and ($event == "push" or ($proved | not))
    and all(to_entries[]; .key as $job | .value.result as $result
      | $result == "success"
        or ($result == "skipped" and $event == "pull_request" and $needed[$job] == "false")
        or ($result == "skipped" and $proved and any($heavy[]; . == $job)))
' <<< "$NEEDS" > /dev/null; then
  echo "::error::A job failed, was cancelled, or was skipped without a reason."
  exit 1
fi

proof=$(jq -r '.changes.outputs.proof // ""' <<< "$NEEDS")
if [ -n "$proof" ]; then
  echo "Relied on ${proof#* }, PR #${proof%% *}'s run of every job on this exact tree, for: $(jq -r 'join(", ")' <<< "$heavy")." |
    tee -a "$summary"
elif [ "$GITHUB_EVENT_NAME" = push ]; then
  echo "Every job ran here. $(jq -r '.changes.outputs.unproved // ""' <<< "$NEEDS")" | tee -a "$summary"
fi
if jq -e 'all(to_entries[]; .value.result == "success" or .key == "zizmor")' <<< "$NEEDS" > /dev/null; then
  echo "complete=true" >> "${GITHUB_OUTPUT:-/dev/null}"
fi
