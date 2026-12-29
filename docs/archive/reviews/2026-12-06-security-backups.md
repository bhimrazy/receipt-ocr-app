# Security review: 2026-12-06 (database backups, #349)

Changes requested. Builds on the 2026-11-17 security review. Reviewed branch `feat/database-backups` at `fbe85d1`.

Scope:
- the runner (`packages/core/src/backups/*`);
- the `db-backup.yml` workflow;
- the admin actions and pages under `/admin/settings/backups`;
- migration 0015 and the role script;
- the `backup.check` job;
- the storage helpers;
- the new dependency `age-encryption`.

No finding can be exploited today, because backups are off until the owner sets them up.

## Blocking

**B1. The restore check fails whenever a step-up event points at a live session, and so does any real restore.**
- Where:
  - `runner.ts:49-55` excludes the data of `public.session`.
  - `packages/db/src/index.ts:845` gives `step_up_events.session_id` a foreign key to `session(id)`, and that table's data is kept.
  - `postgres-tools.ts:192-204` restores with `--single-transaction --exit-on-error`, and `docs/runbook.md:336-339` uses the same flags.
- Why it happens: every step-up writes a `step_up_events` row with the session id. Back up now itself needs a step-up. So every production run fails at the drill, and no copy is ever good.
- Reproduced (Postgres 18.7, the runner's own flags):
  `ERROR: insert or update on table "step_up_events" violates foreign key constraint "step_up_events_session_id_session_id_fk"`
- Fix, either of:
  - drop the foreign key;
  - restore section by section: pre-data, data, null the column, then post-data.
- Test: add a `step_up_events` row that references the seeded session in `runner.int.test.ts`.

## Medium

**M1. Tool stderr goes straight into the public CI log.**
- Where: `postgres-tools.ts:50-55` runs with `stdio: inherit`.
- Why it matters: Postgres `DETAIL` and `CONTEXT` lines carry row values. The B1 failure prints a real session id; other failures could print emails or receipt data.
- Fix: pipe stderr and redact it, keeping only a code, or write it to a file in `workDir` that is removed with it.

**M2. The `backup_runner` role can read live bearer secrets that the dump leaves out.**
- Where: `db-backup-role.sql:17` grants SELECT on all of `public`.
- Why it matters: with BYPASSRLS, anyone holding `BACKUP_DATABASE_URL` can read `session.token`, `verification` and `step_up_codes`, and so take over a session.
- Tested alternatives:
  - Revoking SELECT alone breaks `pg_dump`, because its LOCK needs a privilege.
  - `GRANT MAINTAIN` on the five excluded tables (PG 17+) lets `pg_dump` succeed while `select token from session` is denied.
- The runner must then skip row counts for the excluded tables.
- Trade-off: MAINTAIN allows VACUUM FULL, CLUSTER and LOCK on those five tables, which is a denial-of-service lever.

**M3. The runbook's monthly key check publishes the decrypted database on the LAN, with password `x`.**
- Where: `runbook.md:351-352`.
- Fix: bind to `127.0.0.1` with a random password, or publish no port and use `docker exec`.

## Low

- **L1. `BACKUP_GITHUB_TOKEN` (Actions: write) can do more than dispatch this workflow.** It can dispatch other workflows (`db-migrate` to staging, `production`, `load`), cancel or re-run runs, delete logs, and disable workflows. A fine-grained token can't be scoped any narrower. Document the blast radius, and consider a GitHub App token.
- **L2. A requested run can get stuck and block Back up now.** In `cli.ts:53-61`, the early `fail()` exits leave the row requested. `requestBackupNow` should call `failStaleRuns` first, and the CLI should mark the run failed before it exits.
- **L3. Delete removes the object before it writes its audit row** (`admin.ts:225-244`). Write the audit row first, and a `_failed` row on error.
- **L4. Source TLS is verified only when `BACKUP_DATABASE_SSL_CA` is set.** Without it, libpq uses `sslmode=prefer`. Fail closed for non-local hosts, or use `verify-full` against the system CAs.
- **L5. `runner_url` is rendered without a check** (`cli.ts:75`, `backup-controls.tsx:254`). Validate that it starts with `https://github.com/` when rendering.
- **L6. Nothing outside the database anchors a copy's integrity.** Print the encrypted SHA-256 on the CI success line.
- **L7. The mask step doesn't cover the bare project ref.** It masks the whole username, so also mask the part after the dot.
- **L8. Plaintext dumps sit in the work directory** during a manual run. Ctrl-C skips the cleanup. Add signal handlers, or document the cleanup.
- **L9. The public log shows the database size over time.** Information only.
- **L10. Back up now has no rate limit** beyond step-up and one run in flight. Add a cooldown of a few minutes.

## Verified secure

- **Authorisation:**
  - `requireAdmin` and a server-side `requireStepUp` run on every action, pinned by `actions.test.ts`.
  - Inputs are checked with zod.
  - There is no IDOR.
  - Audit rows are written in the same transaction.
- **Signed URL:**
  - It is issued only for a good backup.
  - The key comes from the database.
  - It expires after 300 s.
  - The response is an attachment with `no-store`.
  - The URL is never rendered or logged.
- **Delete:** the server refuses scheduled tiers, copies younger than 24 h, and the newest good copy. R2 bucket locks back this up.
- **Workflow:**
  - `permissions: {}`, with only `contents: read` on the job.
  - Actions are pinned by SHA, with `persist-credentials: false`.
  - There is no `pull_request_target`, and inputs reach the run only through env, with a UUID check.
  - The environment allows main only.
  - Images are pinned by digest.
- **Role:** writes are limited to `backup_runs`, with a connection limit of 3. The one-run-in-flight index works.
- **Encryption:** recipients are validated, and the drill identity stays in memory only. The checksums are re-verified, and OAuth tokens are stored encrypted.
- **Excluded data:** the right set. Hashes, encrypted 2FA secrets, IPs and receipts are kept by design, and this is documented.
- **Telemetry:** the schema group is present, errors go through `errorFields`, and failure codes are CHECK-constrained.
- **`age-encryption` 0.3.1:**
  - Published by filosottile with provenance and no install scripts.
  - Its transitive dependencies are `@noble` and `@scure` packages from paulmillr, also with provenance.
  - All are past the cooldown, with no advisories.
- **Schedule:** a missing or unparseable setting means off.
