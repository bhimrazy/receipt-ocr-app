# Full code audit, summary (2026-12-03)

Six read-only reviews of `main` at `1a52364`, each by reading code; no server, build or live database was used, so
runtime claims are marked as such in each review. Toast and feedback messages are audited separately
(`fix/feedback-messages`).

| Review                                    | P0  | P1  | P2  | P3  |
| ----------------------------------------- | --- | --- | --- | --- |
| [Architecture and correctness](2026-12-03-cto.md) | 0   | 0   | 4   | 8   |
| [Database](../../reviews/2026-12-03-database.md)        | 0   | 2   | 6   | 11  |
| [Frontend](../../reviews/2026-12-03-frontend.md)        | 0   | 2   | 6   | 12  |
| [AI and OCR](../../reviews/2026-12-03-ai-ocr.md)        | 0   | 3   | 6   | 10  |
| [CI, tests and infra](../../reviews/2026-12-03-ci-infra.md) | 0   | 3   | 9   | 14  |
| Security                                  | 0   | 0   | 5   | 9   |

The security review's details are withheld from this public repository until its fixes merge; two of its P2s are
being fixed now.

## P1 findings

- **Deploy gate can roll production back** when an older `main` CI run is re-run; nothing checks the commit is newer
  than the live one (ci-infra P1-1).
- **`docker/Dockerfile.prod` does not build** since `packages/vision` was added, and it never copies
  `apps/web/public`; `bun run docker:up` and self-hosting are broken (ci-infra P1-2, P1-3).
- **Session deletes scan `step_up_events`**: its `session_id` foreign key has no index, and one timed-out purge table
  stops the rest of the retention purge (database P1).
- **The quota statement scans platform-wide `ocr_calls`**, twice per upload and on every `/app` render (database P1,
  open since 2026-11-09).
- **Auth and settings forms hang on a network error**: 19 forms set pending without `finally` (frontend P1-1).
- **Leaving the upload screen mid-batch drops queued files** without a warning (frontend P1-2).
- **Long receipts time out and are retried with the same time limit**, and timed-out calls are costed at zero
  (ai-ocr P1-1).
- **The benchmark scores only successful calls** and the prompt quotes its own fixtures; there is no held-out set
  (ai-ocr P1-2).
- **Provider privacy promises depend on unchecked setup** (paid Gemini project, Groq zero retention) (ai-ocr P1-3).

## Repeat findings

Raised by more than one review, or still open from earlier rounds:

- Money columns are still `numeric(12,2)`: three-decimal currencies are rounded and large amounts become null
  (cto P3-1, database P2, ai-ocr P2-3; [currencies plan](../../plans/2026-11-06-currencies-fx.md) PR 1b).
- `main` has no branch protection or ruleset (security, ci-infra).
- The `#293` purge indexes, plus missing foreign-key indexes (database P2).

## Fix tracks

Grouped so that no two tracks edit the same files. Tracks with a migration wait for the owner's go before rollout.

1. **Security** (in progress): admin second-factor gate on admin API routes, atomic step-up failure counting, CSV
   formula guard, display-name limits.
2. **Deploy and CI gates**: ancestor check before deploy, migrations require CI on the commit, manual-deploy CI
   check, Dependabot `minimumReleaseAge` in seconds, CI service images in step with compose (#299, #301).
3. **Docker image**: copy `packages/vision` and `apps/web/public`, Bun 1.4.5 in step with `packageManager` (#300),
   a CI job that builds the image.
4. **Indexes and purge** (migration `0014`): #293 columns, `step_up_events.session_id`, missing foreign-key
   indexes; per-table failure handling in the purge job.
5. **Quota statement**: one-scan rewrite of the usage count.
6. **Frontend reliability**: forms recover from network errors, upload queue warns before leaving, error pages
   refetch, camera input opens the camera.
7. **Receipt correctness**: duplicate race lock, stale threshold above the cron period, idempotent uploads, upload
   workspace guard, edits during processing.
8. **OCR limits and cost**: no same-limit retry on timeout, item cap, estimated cost for timed-out calls, schema
   bounds sent to every provider, nullable line prices, per-currency totals tolerance.
9. **Large deletes**: batch receipts before deleting a workspace or account.
10. **Money precision** (migration, table rewrite): `numeric(19,4)`, after the owner's go.

## Owner decisions

- Branch protection or a ruleset on `main` requiring CI.
- A separate Vercel token or project for previews (the preview token can deploy production).
- When to switch CSP from report-only to enforced.
- A required per-provider setting that confirms paid tier or zero retention before a provider key is used.
- A held-out benchmark set that the prompt is never tuned on.
- Go for migrations `0014` (indexes) and the `numeric(19,4)` rewrite.
