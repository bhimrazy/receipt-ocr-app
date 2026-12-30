# Database backups

A GitHub Actions workflow makes an encrypted copy of the database every day, checks that it restores, and stores it in
a separate bucket. Admins control and watch it from **Admin → Settings → Database backups**. No copy is made until the
owner sets it up ([production environment, section 11](../../production-environment.md#11-database-backups)) and turns
scheduled backups on: before the set-up every run fails, so a missing backup is never green. The schedule is skipped in
forks. Decisions and sources: [plan](../../archive/plans/2026-12-06-database-backups.md).

| Part                                                          | Where                                                                                                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Workflow (daily at 21:15 UTC, and on dispatch)                | [`.github/workflows/db-backup.yml`](../../../.github/workflows/db-backup.yml)                                            |
| Runner: snapshot, dump, encrypt, upload, restore check        | [`packages/core/src/backups/runner.ts`](../../../packages/core/src/backups/runner.ts), `cli.ts`                          |
| `pg_dump`, `pg_restore`, scratch Postgres (Docker)            | [`postgres-tools.ts`](../../../packages/core/src/backups/postgres-tools.ts)                                              |
| Schedule, tiers, retention, delete rule, health               | [`policy.ts`](../../../packages/core/src/backups/policy.ts)                                                              |
| Run records (`backup_runs`), setting (`app_settings.backups`) | [`runs.ts`](../../../packages/core/src/backups/runs.ts), [`settings.ts`](../../../packages/core/src/backups/settings.ts) |
| Admin operations (list, Back up now, download, delete)        | [`admin.ts`](../../../packages/core/src/backups/admin.ts), `bucket.ts`, `dispatch.ts`                                    |
| Overdue alert                                                 | `backup.check` job, [`jobs/kinds/backup-check.ts`](../../../packages/core/src/jobs/kinds/backup-check.ts)                |
| Runner's database role                                        | [`scripts/db-backup-role.sql`](../../../scripts/db-backup-role.sql)                                                      |

## A run

```mermaid
sequenceDiagram
  autonumber
  participant Admin as Admin panel
  participant App as Next.js app
  participant GH as GitHub Actions
  participant R as Runner (Bun, in CI)
  participant PG as Postgres
  participant B as Backup bucket
  Note over GH: 21:15 UTC daily, or Back up now
  Admin->>App: Back up now (step-up)
  App->>PG: insert backup_runs (requested) + audit row
  App->>GH: workflow_dispatch(backup_run_id)
  GH->>R: bun run backup:run
  R->>PG: claim the run, or (schedule) read app_settings.backups and insert one
  R->>PG: begin repeatable read; pg_export_snapshot(); count every table
  R->>PG: pg_dump --snapshot (custom format, zstd), in Docker
  R->>R: age-encrypt to the owner's keys and a one-off drill key
  R->>B: put <tier>/<day>/receipt-ocr-<time>-<id>.dump.age
  R->>B: get it back, compare SHA-256
  R->>R: decrypt with the drill key, pg_restore into a scratch Postgres, compare row counts
  R->>B: put the manifest (written only after the restore check passed)
  R->>PG: backup_runs succeeded (sizes, checksums, expiry, lock)
```

Any step that fails marks the run failed with its stage and a short code (`dump`, `pg_dump_failed`;
`upload`, `s3_access_denied`). A scheduled run with backups off stops before step 4 and writes nothing. A run
already in flight blocks another (`backup_runs_one_live_idx`).

## Data and keys

- **What is in a copy:** schemas `public` and `drizzle`. The data of `session`, `verification`, `rate_limit`,
  `app_rate_limits` and `step_up_codes` is left out (their tables are kept), so a restore signs everyone out.
  Receipt files are in object storage and are not copied.
- **Who can read it:** only the owner's offline age key. The app and the runner hold public keys; the drill key lives
  only in the runner's memory for one run.
- **Who can write and delete:** the runner and the app each have a token scoped to the backup bucket. R2 bucket lock
  rules block deletes and overwrites per prefix for the tier's whole retention (1 day for manual copies), whatever
  the token. Lifecycle rules delete expired copies; the app never prunes.
- **The runner's database role** (`backup_runner`) can read the two schemas, except the five data-excluded tables
  (MAINTAIN, not SELECT: `pg_dump` can lock them and dump their definitions), and write only `backup_runs`. It has
  BYPASSRLS, because every table has row-level security with no policies; without it the run fails at once
  (`role_without_bypassrls`). No foreign key may point from a backed-up table into a data-excluded one, or the
  restore fails; a test checks it (`step_up_events.session_id` lost its FK for this).
- **Connections:** a remote database is always verified (`verify-full`, against `BACKUP_DATABASE_SSL_CA` or the
  public CAs). `pg_dump` waits at most 60 s for a lock and each Docker step has a time limit. Tool errors print only
  their first lines to the public log, without hosts, users or quoted values; the full text stays in the run's work directory, which is removed.

## Retention

| Tier      | Taken                          | Kept    | Bucket lock |
| --------- | ------------------------------ | ------- | ----------- |
| `monthly` | Scheduled run on the 1st (UTC) | 90 days | 90 days     |
| `weekly`  | Scheduled run on a Sunday      | 28 days | 28 days     |
| `daily`   | Other scheduled runs           | 7 days  | 7 days      |
| `manual`  | Back up now                    | 7 days  | 1 day       |

Delete in the panel is offered only for a manual copy past its lock that isn't the newest good copy.

## Watching it

```mermaid
flowchart LR
  drain["/api/jobs/drain"] -- "queues tomorrow's" --> check["backup.check<br/>23:45 UTC"]
  check -- "runs in flight over 60 min" --> failed["backup_runs: failed, timed_out"]
  check -- "on, and newest good copy over 30 h old" --> overdue["backup.overdue (error)<br/>→ Axiom monitor email"]
  runs[(backup_runs)] --> page["Database backups page"]
  runs --> ops["Operations banner"]
  runs --> summary["Settings summary"]
  gh["red workflow run"] --> email["GitHub email"]
```

Overdue is the age of the newest good copy (`BACKUP_MAX_AGE_HOURS`, 30), not "a copy since today's slot": GitHub
starts scheduled runs hours late, so a run that is late but still in the daily cycle doesn't alert, and a missed day
does at the next check. A copy the check finds at most ~26 h old is normal on a day whose run hasn't finished yet.

The runner logs one `backup.run` wide event per run (sizes, table count, stage timings), never row counts, hosts or
keys: Actions logs of this repository are public.
