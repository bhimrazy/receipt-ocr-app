# Test audit, 2026-12-19

Report only. Nothing was edited, run in bulk or committed. Method: the gstack `test-audit` pre-filter, static reading of tests and the code they cover, and CI history (run 50505515989 on `fix/vite-advisory` for timings; the last 80 CI runs for failures). No full suite, build, Playwright or docker was run locally.

Scope: 335 test files (apps/web 197, packages/core 69, vision 18, ai 14, ocr-local 13, bench 6, ui 5, db 3, others 2 each). The coverage is deep and mostly at the right boundary. The findings below are narrow; the biggest lever is cost (CI time), not correctness.

## 1. Retire or shrink (ranked by value)

1. **`apps/web/tests/lib/migration-0003/0004/0005/0007/0009.int.test.ts`** (about 460 lines, five files). Each creates a scratch database, replays every earlier migration, seeds old rows and checks the backfill. Production already ran these migrations (STATUS: 0014 applied) and pre-launch data is disposable, so they now guard a one-time event that cannot recur. Keep `migration-data-api-grants.int.test.ts` (a standing security contract) and the 0014 block in `migrations.int.test.ts`. Retirement card: detects = a backfill regression in a migration that has already run everywhere; non-test callers = none (they read `packages/db/drizzle/*.sql`); stronger proof = `migrations.int.test.ts` still builds the whole chain on an empty database and checks tables, RLS, constraints and indexes; unlocks = shorter web int job (about 47 s); validation = `bun run test:int`, then CI. Verdict: retire, after the owner confirms no unapplied environment (staging) still needs them.
2. **`migrations.int.test.ts:70`**, the test that lists every migration by name in one long title and asserts the list. It is a copied inventory that must be edited on every new migration and protects nothing the later schema checks do not. Verdict: retire or replace with "files are numbered with no gap".
3. **`packages/ai/tests/extract.openai.test.ts:123` "sends the chain step's effort"** overlaps `extract.effort.test.ts` (`providerOptionsFor`, all providers, fallbacks). Keep one wire-level assertion per provider and drop the duplicate medium/high pair; the 32,768 token case at line 130 is also covered by `maxOutputTokensFor`. Small win, low risk. Verdict: extend (fold into the effort table).
4. **`apps/web/e2e/capture.spec.ts:654`**, the layout-stability test run at 375, 390 and 1280 px (three runs of about 11 s each, 33 s of the serial e2e time). Layout shift at two widths is enough to catch the regression; 390 px adds nothing over 375 px. Verdict: drop the 390 px case (about 11 s).
5. **`pdf-pages.test.ts`** (47 tests, 7.9 s, the slowest unit file): not a deletion, but check whether a shared PDF fixture is rebuilt per test. Verdict: rewrite the fixture setup to `beforeAll`.

Retained false positives (look weak, guard a declared contract): `design-tokens.test.ts`, `notify-usage.test.ts`, `touch-feel.test.ts`, `theme-contrast.test.ts` and `cookies.test.ts` (source-reading policy guards; the cheapest independent guard of a stated rule), `rls.test.ts` (every table calls `.enableRLS()`), `rls.int.test.ts`, the bench `score` tests that read source (golden contract), paddle fixtures. No test is assertion-free; the only matches are `tsconfig.json` and a JSON fixture. The mechanical near-duplicate check found none.

Test-only production code: a scripted search of exports in `packages/core/src`, `packages/ai/src`, `packages/vision/src` and `apps/web/lib` whose only users are tests found none (CI also runs `knip`). Nothing to delete here.

## 2. Slowest (from CI, run 50505515989)

| Suite | Time | Note |
|---|---|---|
| E2E (Playwright) job | about 7 min | the critical path of CI; the next slowest job is 3 min |
| `e2e/upload.spec.ts:33` phone photo shrink | 24.9 s | one test, real image work |
| `e2e/admin.spec.ts` ban and plan-limits | 12.3 s, 11.6 s | #364 touches the admin specs |
| `capture.spec.ts:654` x3 | 11 s each | see 1.4 |
| `packages/db/tests/pg.int.test.ts` | 15 s | real `pg_sleep` and timeout waits (query_timeout, idle-in-transaction); inherent to what it proves, runs in parallel with the others on two Postgres versions |
| `web/tests/lib/auth.int.test.ts` | 10 to 12 s | password hashing |
| `core receipt-extract-timeout.int` | 7 s | waits out a deadline; consider a smaller test deadline |
| `core backups/runner.int`, `step-up.int`, `two-factor.int` | 6 to 7.5 s each | |
| Unit job overall | 50 s (tests 37 s, import 79 s CPU) | import time dominates; tests are fast |

Integration (core 63 s, web 47 s, db 16 s) runs on both Postgres 17 and 18 in parallel, so wall time is the slowest, not the sum. Running int on 18 only for the db and migration files would halve int cost; the rest does not depend on the version.

## 3. Flakes

- Playwright runs `retries: 1` in CI with `fullyParallel`. Retries mask flakes in the log: I found no "flaky" lines in the sampled run, but a retry that passes is silent. Suggest `--reporter=github,json` and a weekly count of retried tests.
- E2E failures in the last 80 CI runs: two, both older Dependabot or feature branches (runs 47742649351, 47627128347). Recent red runs this week were not e2e: `Dependency audit` (several branches, fix is on those PRs) and two deterministic unit failures on `chore/deps-safe-2026-12`: `extract.openai.test.ts` "treats a refusal ... as invalid-output" (the SDK bump changes how a refusal surfaces, `refused` instead of `invalid-output`) and 43 failures in `packages/email/tests/templates.test.ts`. These are real regressions from the dependency bump, not flakes.
- #364 (review, groups, admin-ops) and #366 (group picker) cover the known e2e flakes; not duplicated here.
- Conditional skips: 7 `upgrade.spec.ts` tests skip on the first of the month (`firstOfMonth()`), so CI on that day silently runs fewer upgrade checks. Fix the fixture dates instead of skipping.
- `capture.spec.ts` uses `page.waitForTimeout(400)` (`settle`) between layout reads: a timing guess, and a flake risk on a slow runner. Prefer waiting on a layout condition.

## 4. Gaps (ranked by value)

Already well covered, no action: totals (`totalsMismatch`, `lineNeedsCheck` in `review-reasons.test.ts`), quantity and amount storage (`storableQuantity`, `storableAmount`, `MAX_ITEM_QUANTITY` in `receipt-fields.test.ts`), currency parsing (`parseCurrency`), OCR chain stop guards (`ocr.test.ts`: bad-image stops, deadline handling, cooling), workspace isolation for receipts (`receipts.int.test.ts:441`) and groups (`groups.int.test.ts:201`).

1. **Currency default is untested end to end.** `parseCurrency` returns null and the display falls back to USD in several places (`lib/format.ts` `money`, the admin user page `r.currency ?? "USD"`, `components/admin/ops/format.ts`, the editor placeholder), while `receipt-result` shows no currency at all. Three different behaviours for the same null. Add one test per surface and decide on one rule (also check the spend analytics grouping of null currency in `analytics/spend.int.test.ts`).
2. **Routes with no route-level test:** `api/receipts/[id]/retry`, `api/plan`, `api/consent`, `api/receipts/[id]/groups`. Retry is covered at the core service level (workspace isolation test), but the route's auth, workspace and error mapping are not. Add thin tests next to `selection-routes.test.ts`.
3. **Fractional quantity.** `storableQuantity(0.25)` is 1 by design and `lineNeedsCheck` has a `printedQuantity` path; confirm a test pins the pair end to end (a weighed 0.75 kg line must not be marked for review nor stored as 0). Add one pipeline-level case.
4. **A repository-level workspace scoping check for every query that takes `workspaceId`.** Receipts and groups are covered; analytics, usage, exports and support do not state a cross-workspace case. A table-driven int test that calls each list function with a foreign workspace id and expects empty is cheap.
5. **Provider refusal handling is tested only for OpenAI.** Anthropic (`stop_reason: refusal`), Google (safety block) and Groq should have the same "refusal becomes invalid-output so the chain moves on" case; this is the exact path the failing dependency bump broke.
6. **Cooldown skip (`withoutCooling`) is tested only through the job tests** (`jobs.test.ts`); add a direct table test in `ocr.test.ts` for the boundary (cooling ends exactly at `now`).

## 5. Ranked actions

Deletions, by value: (1) five one-shot migration backfill tests, (2) the migration-name inventory test, (3) the 390 px layout run, (4) the openai effort duplicate.

Additions, by value: (1) refusal case for the three other providers, (2) currency fallback rule, (3) route tests for retry, plan and consent, (4) cross-workspace table test for analytics, usage, export, support, (5) fractional quantity end to end.

Follow-ups: restrict the Postgres 18 job to db and migration files; drop `firstOfMonth()` skips; report retried Playwright tests.

Validation: not run (report only, no test runner started). LOC if 1.1 and 1.2 are applied: about 480 test lines removed, 0 production lines.
