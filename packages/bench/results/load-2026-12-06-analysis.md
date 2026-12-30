# Why the 2026-12-06 load numbers dropped

Follow-up to `load-2026-12-06.md`, which ran on a GitHub-hosted runner and looked far worse than `load-2026-11-06.md`: reads held 20/s instead of 200/s, the spike returned 320 5xx, and `capacity-uploads-2` failed its checks. All runs below used `load.yml` on the same runner type (ubuntu-26.04, 4 CPUs, 15.6 GiB), with scenarios `smoke load spike capacity`.

## Findings

1. **`capacity-uploads-2` was a seed bug, not a performance problem.** `packages/bench/load/seed.sql` stores a `plans` row without `receiptsPerMonth` or `poolPerDay`. Since the monthly cap was added, the row fails `policySchema` (`receiptsPerDay` 100000 is over the default monthly cap of 50), so every plan read fell back to the code defaults (Free: 20/day, 50/month, shared pool 300/day). Every upload in that step got a 429 (`upload_rate_limited` 102 of 102, `receipt.upload` statuses `429:102`), which the "upload accepted" check counts as a failure. Evidence: `settings.invalid_row` events in the first run, none after the seed fix, and `capacity-uploads-2` through `-24` all passing afterwards. Fixed in this PR (`seed.sql` now sets both fields).
2. **The reads drop is the runner, not the code.** The repository code from 2026-11-08 (before #311, #312, #316 and the job-queue changes), run on the same runner, holds the same ceilings as today's `main`:

   | run                           | reads held to | uploads held to | spike                            |
   | ----------------------------- | ------------- | --------------- | -------------------------------- |
   | 2026-11-06 (local 8-CPU host) | 200/s         | 12/s            | pass                             |
   | 2026-11-08 code, runner       | 40/s          | 24/s            | FAIL (21.9 % errors)             |
   | `main`, runner, run 1         | 40/s          | 24/s            | FAIL (20.9 %)                    |
   | `main`, runner, run 2         | 40/s          | 24/s            | FAIL (24.6 %)                    |
   | `main` minus #348, run 1      | 40/s          | 12/s            | FAIL (24.2 %)                    |
   | `main` minus #348, run 2      | 40/s          | 24/s            | FAIL (24.1 %)                    |

   The app is capped at 1 vCPU in both environments (`APP_CPUS=1`), and k6 shares the host in both. The difference is the host: the 2026-11-06 run had 8 CPUs and 3.6 GiB, this one has 4 CPUs of shared cloud hardware. At every failing step the app sat at about 100 % of its one vCPU (p90 above 101 %) while k6 averaged 1 to 9 % of a CPU and host load stayed between 1 and 2.6 on 4 CPUs, so the runner was not starved by k6 or Postgres. The app's own CPU cap is the limit, and a runner core does about a fifth of the work of the earlier host's core. I did not measure the per-core speed difference directly; it is the explanation that fits the equal results of the 2026-11-08 code and today's code on the same runner.
3. **The poll change (#348) is not measurable in this harness.** `main` and `main` minus #348 give the same ceilings. Server-side `receipt.poll` in the `load` run: p50/p95 of 5/19, 5/22 ms with the change, against 12/39, 6/20 ms without it; `capacity-reads-40`: 3/18, 3/120 against 5/61, 5/24. The runs overlap, so the effect, if any, is under the noise. The upload ceiling differed by one step between identical runs (12 vs 24 uploads/s), which gives the noise floor of this runner.
4. **The spike 5xx are DB pool exhaustion.** The spike is 5 times the load rate (about 100 reads/s and 10 uploads/s), which is over this runner's 40 reads/s ceiling, so requests queue behind a pool of 5 connections (`DATABASE_POOL_MAX=5`) on a saturated app. App events in the spike, by error:
   - `connect_timeout` (the pool's 10 s connection wait), with or without a `DbError` wrapper: the larger group of failed `receipt.upload`, `receipt.poll`, `receipt.export`, `page.render` and `job.attempt` events (for example 50 plus 82 of the 184 failed uploads in one run, against 40 with the minified class);
   - a minified `Error` with no code (class `uJ` or `jX`), with request durations of 25 s or more: the other 5xx, consistent with the 15 s query timeout plus queueing (I could not name the class because the production build minifies it);
   - 27 to 35 `QuotaExceeded/pool` 429s: the plan read itself hit `connect_timeout` (`plans.read_failed` 232), so the quota used the code defaults (Free shared pool of 300 a day). Fail-closed, but it turns a DB timeout into a 429 for the user.
   - There were no rate-limit responses misread as errors. The 429s are counted separately (`upload_rate_limited`) and are not in the 5xx count.
   - `job.attempt` shows `lost:5-26` and `retry:9-21`: the same timeouts on the queue's own connections. The queue drain is a victim, not a cause.
   The spike also failed on the 2026-11-08 code on this runner, so it is overload on a smaller host, not a regression.

## What changed in this PR

- `seed.sql`: the plan row is valid again (`receiptsPerMonth`, `poolPerDay: null`).
- `report.mjs` tallies `error.type/kind/class/code` per event (new section "App errors"), and `load.yml` uploads `app.log`, so a failed run can be classified without rerunning it.

## Proposals, not done

- The spike should scale with the measured capacity (or be set per environment) so it tests a burst the server can absorb, not a fixed 5 times the base rate. On a runner this spike always fails.
- Pool size: the timeouts show the pool of 5 is the first thing to run out under overload; any change needs its own measured run on a hosted database.
- A load run that matters for capacity planning should run on the hardware production uses, or be calibrated once against it. Runner numbers are for comparing code with code on the same runner, as above.
- Decide whether a failed plan read should fail closed with a 429 or fall back to the last known row (`plans.read_failed`).
