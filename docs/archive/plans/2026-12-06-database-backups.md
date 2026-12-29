# Database backups with admin controls (2026-12-06)

Owner request: a backup setting in the admin panel to turn backups on and off and to manage them, built on the best
evidence for how often to back up and how to keep the copies. Closes CTO review 2026-12-05 P1-1 and database review
D1/H1 once it is set up and one drill has passed. The owner reviews this plan later and may change it.

Starting point: the closed `ops/db-backups` branch (#131) had a working shell version (pg_dump, age, R2, restore drill
in a throwaway Postgres). This plan keeps its proven parts (exported snapshot, same-major `pg_dump`, encryption to an
offline key, a restore drill on every run) and adds what it lacked: a control plane in the app, run history, alerts
and retention by tier.

## Decisions at a glance

| Question            | Decision                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the dump runs | A scheduled GitHub Actions workflow runs a Bun runner from `packages/core`, which drives `pg_dump` and `pg_restore` from the pinned Postgres image |
| How often           | Daily at 21:15 UTC (03:00 in Kathmandu), plus "Back up now"                                                                                        |
| Format              | `pg_dump --format=custom --compress=zstd`, schemas `public` and `drizzle`, no session or token data                                                |
| Encryption          | age (X25519) to the owner's offline key; the app and the runner can't decrypt                                                                      |
| Integrity           | SHA-256 of the dump and of the encrypted file, checked after a re-download; age authenticates the ciphertext                                       |
| Storage             | A separate R2 bucket with its own scoped tokens, bucket lock rules and lifecycle rules                                                             |
| Retention           | Daily copies 7 days, Sunday copies 4 weeks, 1st-of-month copies 90 days, manual copies 7 days                                                      |
| Restore             | A runbook step. Every backup is restore-drilled automatically; the owner-key drill is monthly. No restore button                                   |
| Admin panel         | Settings, Database backups: on/off, schedule and retention, Back up now, list, download, delete (manual copies only), drill status, alerts         |
| Default             | Off. Nothing runs until the owner sets up the bucket, the role and the secrets, and turns it on                                                    |

## Where the dump runs

| Option                                    | Verdict  | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Actions workflow running `pg_dump` | Chosen   | The real tool, full fidelity (schema, constraints, sequences). A pinned Postgres image gives a `pg_dump` of the server's exact major, which the docs require for a dump that is sure to load ("not guaranteed that pg_dump's output can be loaded into a server of an older major version", [pg_dump][pgdump]). Public repositories run standard runners free, and Docker is on the runner for the restore drill. Secrets live in a `db-backup` environment limited to `main`.           |
| Job kind in `packages/core/src/jobs`      | Rejected | It would run on Vercel, which can't ship `pg_dump` in a function, and a function stops at 300 s on Hobby and 800 s on Pro ([Vercel limits][vercel]). A JavaScript exporter would re-implement `pg_dump` (schema, sequences, ordering) where a bug means a backup that doesn't restore. A consistent snapshot also needs one transaction held open for the whole upload, which the database rules forbid on the app's pool (no network calls inside a transaction).                       |
| Supabase daily backups and PITR           | Not now  | Free projects get none; Supabase recommends Free projects "regularly export their data". Pro keeps 7 daily physical backups, which are not downloadable once PITR is on; PITR costs about $100 a month for 7 days. A restore takes the project offline and replaces it ([Supabase backups][supabase]). It is also the same provider and account as the database, so it doesn't cover losing the account. Worth adding on Pro as a second layer; it doesn't replace an off-provider copy. |
| Worker container                          | Later    | No worker host exists yet (STATUS: `runWorkerLoop` is next). When it does, the same runner can run there on a timer with no code change.                                                                                                                                                                                                                                                                                                                                                 |

The runner is TypeScript in `packages/core/src/backups/` (Effect services, shared with the admin panel), not the old
shell script: the stages, tiers and status writes are unit-tested, and the run history uses the same schema as the
app. It needs `bun install --frozen-lockfile` in the backup job, the same packages the app already runs with
production credentials.

GitHub limits to plan around ([events][gh-events]): a scheduled run can be delayed under load (hence 21:15, off the
hour), and in a public repository "scheduled workflows are automatically disabled when no repository activity has
occurred in 60 days". The missed-backup alert below catches both.

## Format, encryption and integrity

- **Dump:** `pg_dump --format=custom --compress=zstd --schema=public --schema=drizzle`, taken from a snapshot the
  runner exports (`pg_export_snapshot`, `--snapshot`) after counting every table's rows in that snapshot. Supabase's
  own schemas (`auth`, `storage`, ...) are left out: the app uses none of them.
- **Left out on purpose** (`--exclude-table-data`): `session`, `verification`, `rate_limit`, `app_rate_limits` and
  `step_up_codes`. They are short-lived bearer secrets or counters; a restore signs everyone out, which is right after
  an incident. Their table definitions are kept.
- **Encryption:** [age][age] with X25519 recipients, using `age-encryption` (typage, the reference TypeScript
  implementation by age's author). Recipients are the owner's public key or keys (`BACKUP_ENCRYPTION_PUBLIC_KEYS`)
  plus a one-off drill key that the runner makes for each run and keeps only in memory. The private key stays offline
  with the owner (password manager plus a paper copy). The app, the runner and the bucket can't decrypt a backup. The
  `age` CLI decrypts the files, so a restore needs no project code. An AES-GCM envelope was rejected: it is a format
  we would own, and it needs a KMS to hold the key; age is a small, reviewed standard.
- **Integrity:** SHA-256 of the plain dump and of the encrypted file go into `backup_runs` and the manifest. The runner
  downloads the object again and compares before the drill. age's payload is authenticated (ChaCha20-Poly1305), so a
  changed file fails to decrypt.

## Storage

- **A separate bucket** (`receipt-ocr-backups` on R2), never the receipts bucket, with two tokens: one for the runner
  (GitHub) and one for the app (Vercel), each **Object Read & Write scoped to that bucket only**. R2 has no put-only
  permission ([R2 tokens][r2-tokens]), so deletion is stopped by **bucket lock rules** instead: they block deletes and
  overwrites by prefix for a set age, apply to every credential, and override lifecycle rules ([R2 bucket
  locks][r2-locks]). A locked delete fails with `409 ObjectLockedByBucketPolicy`. On AWS S3 the same is Object Lock
  plus an IAM policy without `s3:DeleteObject` for the runner. RustFS (local and CI) has neither, so the app checks the
  same rule itself.
- **Names:** `<tier>/<YYYY-MM-DD>/receipt-ocr-<YYYYMMDDTHHMMSSZ>-<run id prefix>.dump.age` with a
  `.manifest.json` beside it (sizes, checksums, per-table counts, Postgres version, migration count, drill result).
  The manifest is written last, so a manifest means the drill passed. The bucket stays readable without the database:
  after a total loss, the manifests are the index.
- **Cost** ([R2 pricing][r2-pricing]): storage $0.015 per GB-month after 10 GB free; about 16 copies are kept at a
  time. At a 100 MB compressed dump that is 1.6 GB, inside the free tier (shared with receipts). At 1 GB per dump it
  is 16 GB, about $0.09 a month above the free 10 GB. Operations are a few dozen a day; egress is free.

## Schedule and retention

One run a day, one object per run, filed under the tier that keeps it longest (grandfather-father-son):

| Tier      | When                            | Kept (lifecycle rule) | Bucket lock | Delete from the panel                                             |
| --------- | ------------------------------- | --------------------- | ----------- | ----------------------------------------------------------------- |
| `monthly` | Scheduled run on the 1st (UTC)  | 90 days (3 copies)    | 90 days     | No: expires on its own                                            |
| `weekly`  | Scheduled run on a Sunday (UTC) | 28 days (4 copies)    | 28 days     | No                                                                |
| `daily`   | Every other scheduled run       | 7 days                | 7 days      | No                                                                |
| `manual`  | Back up now                     | 7 days                | 1 day       | Yes, 24 hours after it finishes, and never the newest good backup |

Pruning is done by R2 lifecycle rules, one per prefix, never by the app: an app bug or a stolen app token can't thin
the history, and the locks make that true for every credential. Objects go within 24 hours of expiry ([R2
lifecycles][r2-life]). The panel shows each copy's expiry from the same table. Why not hourly: the data changes
slowly before launch, a run costs a few minutes of a free runner, and the Pro plan's PITR is the answer if a
24-hour recovery point becomes too long.

## Restore

- **Automatic drill on every run.** After uploading, the runner downloads the object, checks its checksum, decrypts it
  with the run's drill key, restores it into a throwaway Postgres of the same major (`--single-transaction
--exit-on-error`, foreign keys checked), and fails unless every table's row count equals the source snapshot's and
  the migration table matches. The result is stored per run and shown in the panel.
- **Monthly owner-key drill** (runbook): download one backup from the panel, decrypt it with the offline key, restore
  it into a scratch database, compare with the manifest. It proves the offline key still works, which the automatic
  drill can't.
- **No restore button.** The default holds: restore is a runbook step. The app has no way to decrypt a backup (by
  design: a compromised app can't read them), and a production restore replaces everything written since the backup,
  needs a maintenance window and the re-application of deletions made since then. None of that should be one click.
  The panel's "Back up now" already includes a drill into a scratch database, and download gives the owner the file.

## What the admin panel controls

Platform admins only (`requireAdmin`). Every action goes through the admin action wrapper, so each needs a fresh
step-up and writes an audit row (`backups.schedule`, `backups.run_requested`, `backups.download`, `backups.delete`,
target type `backup`).

- **Scheduled backups on or off.** `app_settings` key `backups`, value `{ "scheduleEnabled": boolean }`; a missing
  row means off. The runner reads it at the start of a scheduled run and stops (green, no row) when off.
- **Schedule and retention**, read-only: the cron and tiers are constants in `packages/core/src/backups/policy.ts`; a
  test checks the workflow's cron against them. Changing them is a pull request.
- **Back up now.** Inserts a `requested` run and dispatches the workflow with its id through the GitHub API
  ([dispatch][gh-dispatch]; a fine-grained token with Actions: write on this repository only,
  [permissions][gh-perms]). A unique index allows one run in flight.
- **Backups list**: time, tier, status, size, duration, drill result, checksum (short, copyable), expiry.
- **Download**: a 5-minute signed URL for the encrypted file, as an attachment.
- **Delete**: manual copies only, after their 1-day lock, and never the newest good backup. The row is kept, marked
  deleted, for the audit trail.
- **Alerts**: a banner when backups are on and no good copy finished after the last due slot (21:15 UTC plus 2 hours of grace), or the last run failed; the
  newest drill result.

## Privacy and security

- **What a backup holds:** every class in [data protection](../../architecture/security/data-protection.md) except
  sessions and one-time tokens: accounts, receipts' extracted data and object keys (not the images), sealed two-factor
  secrets. It is stored apart from the auth secret, as that page requires.
- **Key location:** private key offline with the owner; public keys in a GitHub variable. Losing the private key
  makes every backup useless, so the runbook keeps two copies and the monthly drill proves one.
- **Who can download:** platform admins with a fresh step-up, audited, through a short-lived URL. The file is
  ciphertext.
- **Erasure and backups:** a deleted receipt or account leaves the app at once and leaves backups as they expire, at
  most 90 days later. Until then the data is "beyond use" in the ICO's sense: not used for anything, and replaced on a
  fixed schedule ([ICO right to erasure][ico]). If a backup is ever restored, the runbook re-applies deletions made
  after it. The privacy page gains one line, shown only where backups are configured.

## Observability

- **`backup.run`**: one wide event per runner run (stage timings, sizes, tier, outcome, failed stage). The runner logs
  to the Actions log of a public repository, so it logs sizes and counts of tables, never row counts, hosts or keys.
- **`backup.check`**: a daily job (23:45 UTC, after the 21:15 run) marks runs stuck in `requested` or `running` for
  over 60 minutes as failed (`timed_out`), and logs `backup.overdue` at error level when backups are on and no good
  copy has finished since today's 21:15 UTC slot (a late run counts). An Axiom monitor on that event emails the owner. A red workflow run also emails.
- **New telemetry fields** (field audit in the PR): a `backup` group of `run_id` (uuid), `trigger`, `tier`,
  `outcome`, `stage` (tokens), `dump_bytes`, `encrypted_bytes`, `tables` (ints) and `hours_since_success` (number).
  None can carry personal data.

## Names

| Thing                                       | Name                                                                                                                                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table                                       | `backup_runs`                                                                                                                                                                                                                    |
| Setting                                     | `app_settings` key `backups`, field `scheduleEnabled`                                                                                                                                                                            |
| Database role (runner)                      | `backup_runner` (SELECT on the two schemas but MAINTAIN only on the five data-excluded tables, INSERT/UPDATE on `backup_runs`, BYPASSRLS)                                                                                        |
| Runner env (GitHub environment `db-backup`) | `BACKUP_DATABASE_URL` (secret), `BACKUP_DATABASE_SSL_CA` and `BACKUP_ENCRYPTION_PUBLIC_KEYS` (variables), `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` |
| App env (Vercel)                            | The same five `BACKUP_S3_*` (the app's own token), `BACKUP_GITHUB_TOKEN`, `BACKUP_GITHUB_REPOSITORY`                                                                                                                             |
| Workflow                                    | `.github/workflows/db-backup.yml`, input `backup_run_id`                                                                                                                                                                         |
| Job kind                                    | `backup.check`                                                                                                                                                                                                                   |
| Code                                        | `packages/core/src/backups/`: `policy.ts`, `settings.ts`, `runs.ts`, `bucket.ts`, `dispatch.ts`, `admin.ts`, `runner.ts`                                                                                                         |

`BACKUP_S3_*` mirrors the app's `S3_*` names, so the two buckets read alike.

## Build order

1. Migration `0014_backup_runs`: the `backup_runs` table, and the `step_up_events.session_id` foreign key dropped (session data is left out of backups, so a restore would fail on it; the column stays as an audit value). #307 regenerates its own migration after this one.
2. Core: policy, settings, runs, bucket, dispatch, admin operations, runner, `backup.check` job; unit tests.
3. Runner CLI and `.github/workflows/db-backup.yml`; `scripts/db-backup-role.sql`.
4. Integration test against the compose (CI: service) Postgres and RustFS: run the real runner, list, download
   through a signed URL, decrypt, restore into a scratch database, compare row counts.
5. Admin UI after the design critique; e2e for its states.
6. Docs: architecture flow page, runbook, production environment, STATUS.

## Later

- TODO (2026-12-06, design critique decision 3): flag a run whose size or total row count falls by more than half
  against the last good copy, as a warning on the row and in the page's status. The restore check compares a copy
  with its own source, so a copy of a database emptied by mistake still passes it today.
- Supabase Pro daily backups or PITR as a second layer, when the plan changes.

## Owner set-up (after the migration go)

1. Create the bucket, its lifecycle and lock rules, and two scoped tokens.
2. Make an age key pair offline; put the public key in the `db-backup` environment.
3. Create the `backup_runner` role from `scripts/db-backup-role.sql`.
4. Set the runner secrets in GitHub and the app variables in Vercel; redeploy.
5. Back up now from the panel; check the drill passed; turn scheduled backups on.
6. Add the Axiom monitor for `backup.overdue`.

[pgdump]: https://www.postgresql.org/docs/17/app-pgdump.html
[vercel]: https://vercel.com/docs/functions/limitations
[supabase]: https://supabase.com/docs/guides/platform/backups
[gh-events]: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
[gh-dispatch]: https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
[gh-perms]: https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
[age]: https://age-encryption.org/v1
[r2-tokens]: https://developers.cloudflare.com/r2/api/tokens/
[r2-locks]: https://developers.cloudflare.com/r2/buckets/bucket-locks/
[r2-life]: https://developers.cloudflare.com/r2/buckets/object-lifecycles/
[r2-pricing]: https://developers.cloudflare.com/r2/pricing/
[ico]: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-erasure/
