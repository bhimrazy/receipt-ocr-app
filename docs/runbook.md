# Runbook

What to do when something breaks in production. Setup and releases are in [deployment.md](deployment.md).

Production runs on Vercel (app), Supabase (Postgres), Cloudflare R2 (receipt files), Google Gemini (OCR) and Resend
(email). The Docker image runs the same app elsewhere; where steps differ, both are given.

## First five minutes

1. Check health:

   ```bash
   curl -s https://<domain>/api/health        # liveness: {"ok":true,"commit":"abc1234"}
   curl -s https://<domain>/api/health/ready  # readiness: database, storage and queue
   ```

   `/api/health/ready` answers 503 when a check fails, with `checks.database`, `checks.storage` and
   `checks.queue` set to `ok`, `down` or `not_configured`. `queue` is `down` when the drain has stopped
   ([below](#queue-drain-stopped)), or with `database` when that is down. Each check has a 2 second timeout. Results are
   cached for 5 seconds per instance.
   Storage counts as up when the bucket answers a HEAD for `health/probe` with 200 or 404; on AWS S3 the token needs
   `s3:ListBucket` for a missing key to return 404.

2. Check the commit. `commit` in the health response is the short SHA of the running build (from
   `VERCEL_GIT_COMMIT_SHA`, or `GIT_COMMIT_SHA` on Docker). Compare it with the last merge to `main`. If the problem
   started with that deploy, roll back first and investigate after (see [Rollback](#rollback)).

3. Read the logs. Every unit of work writes one JSON line ([wide events](architecture/flows/observability.md)): each
   API request, each `/app` and `/admin` page render, each job attempt and each queue tick. Every line has
   `timestamp`, `level`, `event`, `outcome` and the deployment fields (`version` is the commit); requests add
   `request_id`, `route`, `status_code` and `duration_ms`, failures add `error` (`type`, `kind`, `class`, `code`, never a
   message).
   - Vercel: Project, Logs. Filter by `level:error` or by event name. Runtime logs are kept 1 hour on Hobby.
   - Docker: `docker logs <container> --since 30m | grep '"level":"error"'`.
   - With `LOG_SAMPLE_RATE` below 1, fast successful polls, page renders and idle ticks are sampled (they carry
     `sample_rate`). Errors, slow units (`LOG_SLOW_MS`) and anything that called a model are always kept.

   **Find one request.** API responses carry the request id in the `x-request-id` header. Search for it:
   `grep '"request_id":"<id>"'`. The request's own event and every `job.attempt` it started share that id.
   Caveat: the id is per request, not per user action. A page render's id (`/app`, `/admin`) is set by `proxy.ts` and is
   not returned to the browser, so a render is found by `route`, `user_id` and time instead. A client-sent
   `x-request-id` is never trusted: API routes and error reports outside `/app` and `/admin` make their own.

   **Find a receipt's history.** Search for `"receipt_id":"<id>"`: the upload or retry request, each `job.attempt`
   (`attempt`, `round`, `queue.outcome`, `error.kind`, `ocr.model`) and the polls. `"job_id":"<id>"` narrows it to one
   job.

   Events worth searching for:

   | Event                                 | Means                                                                                                      |
   | ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
   | `receipt.upload`, `receipt.retry`     | One upload or retry; `error.type` and `error.kind` say why it failed                                       |
   | `job.attempt`                         | One job attempt (was `job.run`); `queue.outcome` is `succeeded`, `retry`, `dead`…                          |
   | `job.tick`                            | One queue drain: what it claimed and reaped; `notices` lists `jobs.*_failed`                               |
   | `page.render` with `level:error`      | A server render failed; `error.digest` matches the error page the user saw                                 |
   | `request.error`                       | Next.js caught an unhandled render, route or action error                                                  |
   | `route.failure`                       | A server action's core call failed with a 5xx or a defect                                                  |
   | `health.not_ready`                    | A readiness check failed (logged once per fresh check); `checks` says which                                |
   | `db.timeouts_missing`                 | The app's database role has no server-side timeout; `checks` says which ([fix][role-settings])             |
   | `email.send_failed`                   | Resend rejected or could not be reached; `error.kind` is Resend's error name                               |
   | `auth.email_rate_limited`             | An address hit its hourly cap for one `kind`: 3, or for reset and verification 3 per IP and 10 in all      |
   | `auth.sign_in_locked`                 | An address reached 10 failed sign-ins in 15 minutes; 429 until the window ends or the password is reset    |
   | `auth.factor_proofs_forget_failed`    | A factor was removed but the user's other sessions still count as verified ([fix][credential-cleanup])     |
   | `auth.emailed_links_forget_failed`    | An email changed but links to the old address still work, up to 1 hour ([fix][credential-cleanup])         |
   | `auth.trusted_devices_forget_failed`  | Trusted devices skip the two-step code, and a sign-in waiting for one stands ([fix][credential-cleanup])   |
   | `auth.other_sessions_end_failed`      | "Sign out other devices" failed; the person was told and can try again                                     |
   | `user.delete_requested`               | A deletion link was emailed; `user.deleted` follows only if the link was used                              |
   | `auth.step_up_required`               | A delete or email change was refused until the user signs in again (`action`)                              |
   | `auth.notice_sent`, `delivered:false` | A "password changed" notice did not go out; the change itself went through                                 |
   | `csp.violation`                       | The report-only CSP would have blocked something                                                           |
   | `settings.invalid_row`                | A saved plan-limits or OCR-models row can't be read (`kind`); check the values on Admin, Settings and save |
   | `receipts.stalled_lookup_failed`      | A list's poll couldn't look for a stalled receipt; it still answered, and the next drain reads the receipt |
   | `http.client_ip_unresolved`           | Rate limits can't see client IPs; check `TRUSTED_*` settings                                               |
   | an event with `dropped_fields`        | Code tried to log a field the schema doesn't allow; fix the call site                                      |

   Every error-level event also opens a Sentry issue named after it, and after the action or check that failed (at most
   one event per issue, per server process, every 6 hours; count them in the logs).

   [role-settings]: production-environment.md#database-role-settings
   [credential-cleanup]: #a-clean-up-after-a-credential-change-failed

## Incidents

### Site down

1. `curl -sI https://<domain>/`. A Vercel error page or DNS failure means the platform, not the app: check
   <https://www.vercel-status.com> and the domain's DNS.
2. If `/api/health` fails too, check the latest deployment in Vercel. A failed build leaves the previous one live; a
   bad one that went live needs a [rollback](#rollback).
3. On Hobby, exceeding an included limit pauses the feature for up to 30 days. Check Vercel, Usage.

### OCR provider down (Gemini errors or 429s)

Symptoms: uploads end as failed, `job.attempt` events with `error.type: "OcrError"` and `error.kind` such as
`rate-limited`, `timeout` or `provider-error`.

Quick check: in **Admin, Settings, Connections** press **Check now**. It says whether the key is accepted and the models are visible, or the key is rejected, rate-limited or unreachable. It does not check billing or credit, so a key that shows Working can still fail for lack of credit; check the provider's usage page.

If scans still work but the owner got "The first OCR model keeps failing", or **Admin, Operations** shows that warning,
the first model is down and the next one is reading. Fix what the notice names (for `not-configured`: the key, the credit
balance, model access), then scan a receipt: the warning clears when the first model reads it.

1. Check <https://aistudio.google.com/status> and the Gemini project's quota page.
2. In **Admin, Settings**, change the OCR model chain to a model that is answering, or put a lighter model first.
   This takes effect on the next upload without a deploy.
3. For a billing problem (key suspended, spend cap reached), fix it in Google Cloud Billing. A free-tier key must
   not be used in production.
4. Failed receipts are kept and can be retried by users once the provider is back. The first 5 failed reads a day
   per user don't count against their quota.

### Database down or paused

Symptoms: `/api/health/ready` returns `"database":"down"`, pages fail, `DbError` in logs.

1. Open the Supabase project. A Free project is paused after a week without activity: restore it from the
   dashboard. Check <https://status.supabase.com>.
2. Check the pooler: too many connections shows up as connection errors. The app opens at most 10 per instance
   (`DATABASE_POOL_MAX`).
3. If the password was changed, update `DATABASE_URL` in Vercel and redeploy.
4. If data is damaged, restore from backup (see [Rollback](#rollback)).

### Sections stuck or "couldn't load" cards on Home

Symptoms: a Home section shows "… couldn't load" with Try again, or `/admin` shows its error page. In the logs, a
`DbError` with `error.code = query_timeout` means no reply came within `DATABASE_QUERY_TIMEOUT_MS` (15 s);
`connect_timeout` means no free connection within 10 s (the instance is overloaded or the pooler is refusing
clients); `connection_lost` / `connection_closed` mean the connection ended under a query (a restart, the server's
idle-in-transaction timeout); `db.pool_error` is an idle connection the server dropped. These hold inside
transactions too. One is a blip; a stream of them means the
pooler or database is unhealthy (check the provider's Postgres and pooler logs for the same minute). See the
[2026-11-09 incident](archive/reviews/2026-11-09-home-stuck-incident.md).

`DbError` with `error.code = 57014` is the server's 10 s `statement_timeout` and `25P03` its 15 s
`idle_in_transaction_session_timeout`, both role settings on `postgres`. How to check or undo them:
[db.md](architecture/db.md#design-principles-and-invariants).

### Storage down

Symptoms: `"storage":"down"`, uploads fail with `StorageError`, receipt images don't load.

Quick check: **Admin, Settings, Connections, Check now** writes, reads and deletes a small object under `_health/` and tells you which step failed.

1. Check <https://www.cloudflarestatus.com> (R2) or the provider's status page.
2. Check the bucket and token in the Cloudflare dashboard: the token may have expired or lost access to the bucket.
3. Receipt data stays readable without storage; only uploads and images are affected. Nothing to do in the app until
   the store is back.

### Email down

Symptoms: `email.send_failed` in logs; in production, sign-up, password reset and invitations return an error
because an undelivered email fails the request.

Quick check: **Admin, Settings, Connections, Send test email** sends one message to your own address (3 per hour) and says sent, not configured or failed.

1. Check <https://resend-status.com> and the Resend dashboard (domain verification, API key, daily limit). Resend
   Free allows 100 emails a day.
2. If the key was revoked, create a new one and update `RESEND_API_KEY`.
3. Many `auth.email_rate_limited` events for one address are someone requesting emails for it repeatedly; the cap
   already stops delivery.

### Quota abuse or a cost spike

Symptoms: OCR spend rising, one user or workspace uploading far more than usual.

1. Find the source in **Admin, Overview**, or query the usage ledger:

   ```sql
   select user_id, organization_id, count(*) as calls, sum(cost_micro_usd::bigint) / 1e6 as usd
   from ocr_calls
   where created_at > now() - interval '1 day'
   group by 1, 2 order by usd desc nulls last limit 20;
   ```

2. Ban the account in **Admin, Users**. Banning revokes its sessions.
3. Set or lower `OCR_DAILY_CAP` and redeploy. It counts OCR rounds per UTC day across all users: each upload or
   retry is one round, and each provider attempt within a round counts too. Lower plan limits in
   **Admin, Settings** for a quicker change.
4. Set a Gemini project spend cap and a Google Cloud budget alert if they aren't already.

### Jobs stuck or dead

Symptoms: receipts stay "processing", or the **Dead, last 24 hours** tile on **Admin, Operations** is above zero.

1. Open **Admin, Jobs** (filter by state, kind or user). The detail page shows each attempt and its error kind.
2. Dead because of a provider outage that has passed: **Re-run**. It reads the receipt again in its original round, so
   the user is not charged, but it still counts against `OCR_DAILY_CAP` and is audited (`job.rerun`).
3. Not wanted any more: **Cancel** a queued job. To stop new work while you fix something, **Pause** the queue or one
   kind from Operations; **Resume** when done. A provider cooldown clears itself, or clear it by hand.
4. Every action appears in **Admin, Audit log** (`job.*`). A user who has retried since is refused: the retry already
   re-read it.

Past about 1M `jobs` rows, build new `jobs` indexes by hand with `CREATE INDEX CONCURRENTLY` and keep a no-op migration
so the journal stays in step.

### Queue drain stopped

Symptoms: `/api/health/ready` answers 503 with `"queue":"down"`: a job has been due for more than 17 minutes and nothing
drained the queue in that time. The drain is called every 5 minutes, so at least three calls in a row did not get
through. Retries, queued emails, billing events and the backup check are all waiting. A paused queue, a backlog and
jobs in backoff don't cause this.

1. Run the two queries under **Check it works** in
   [production environment, step 8b](production-environment.md#8b-supabase-every-5-minutes): did cron fire, and what
   did the app answer?
2. `401`: the Vault secret and `CRON_SECRET` differ, or `CRON_SECRET` is unset. Set both to one value and redeploy.
   No runs: the job or an extension is missing; run step 8b again. 5xx or timeouts: look for `jobs.drain` in the logs.
3. The check turns `ok` at the first call that gets through.

### Migration failed

A **Database Migration** run is red. Production still runs the previous code: the deploy for a release with
migrations only happens by hand, after both migrations succeed. If staging failed, production's schema wasn't
touched; if production failed, staging already has the migration.

1. Open the failed run and find the failing step.
   - **Require main** (preflight) failed: the run wasn't started from `main`. Start it again from `main`.
   - **Require CI on this commit** (preflight) failed: CI hasn't passed on this `main` commit, or is still running.
     Wait for it, or fix it. If CI failed only on a known flake (the migrations and integration jobs passed), re-run
     the failed CI jobs first. If that can't wait, start **Database Migration** again with **skip_ci_check** ticked;
     the run says in its summary that it skipped the check and who started it.
   - **Require staging on this commit** (preflight, `production-db` only) failed: the newest successful `staging-db`
     run has different migrations from this commit, or none was found. Run **Database Migration** for `staging-db` on
     the current `main`, check staging, then run `production-db` again.
   - **Check the secret is set** failed: the environment or its `DIRECT_URL` secret is missing or malformed
     (Settings → Environments; see deployment.md, Migrations). The message never includes the URL.
   - **Apply migrations** failed: the last lines say which files were pending and the Postgres error
     (`db:migrate: failed, nothing applied. code=... statement=... message=...`), without the URL or row values.
     - `55P03` (lock timeout): a table the migration alters was locked by app traffic for longer than the file's
       `lock_timeout`. Nothing was applied; run it again, at a quiet time if it repeats.
     - `28P01`, `ECONNREFUSED`, `ENOTFOUND` or a TLS code: it couldn't connect. Check the database is up and not
       paused, the session pooler (port 5432) is reachable, and the password in `DIRECT_URL` is current.
     - `42704` or `42P07` (missing or existing object): the database differs from what the migration expects; compare
       it with a fresh one before editing anything.
2. Check what was applied. `db:migrate` applies all pending files in **one transaction**, so a failed run
   rolls back the whole run: that database is exactly as it was before. In the Supabase SQL editor:

   ```sql
   SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 5;
   ```

3. Fix the cause:
   - **Connection or timeout** (database paused, pooler down, password rotated): fix it, then go to step 4.
   - **The migration itself is wrong** (a constraint existing rows break, a lock timeout): open a PR that fixes it
     and merge it. If staging already applied the file (only production failed), don't edit it, because staging
     would never re-run it: add a new migration that works on both instead.
   - **Data damaged:** restore the backup taken before the migration (deployment.md, Every release, step 3).
   - **"not applied: 000N_name"**: that file's journal `when` is older than a migration the database already ran, so
     the migrator skipped it (any newer ones did apply). Open a PR that deletes the file, its snapshot and its journal
     entry and runs `bun run db:generate` again, which gives it a new `when`; copy hand-written SQL across.
4. Retry: Actions → **Database Migration** → Run workflow on `main`, `staging-db` first, then `production-db`
   (approve it). Then run **Vercel Production Deployment** by hand on `main`.

Start one run per database at a time. GitHub keeps one pending run per concurrency group, so a second run started
while the first waits for approval cancels the waiting one; re-run it if that happens.

Don't run `db:migrate` from a laptop against production unless Actions is down.

### Deploy skipped after a merge

The **Vercel Production Deployment** run is green but `deploy-production` was skipped, and the summary says why:

- **"This release adds migrations"**: expected. Follow deployment.md, Every release, steps 6 to 8.
- **"Can't tell which commit production runs"**: `/api/health` didn't answer, or its commit isn't in `main`'s
  history. Run **Database Migration** for `staging-db`, then `production-db` (a no-op when up to date), then run the
  workflow by hand on `main`.
- **"is not newer than production"**: a CI re-run on an older commit, or a late event. Nothing to do; the automatic
  deploy only moves production forward. To go back on purpose, see [Rollback](#rollback).
- **"Nothing that ships changed"**: docs, tests, CI or Docker only. The next real change deploys them too.

### Production did not move

`deploy-production` is red at **Check production serves this commit**: the deploy succeeded, but `/api/health` still
reports the old commit after about three minutes. Usually production was rolled back in Vercel, which stops new deploys from
taking the production domain. Promote the new deployment (below), and check `/api/health` reports it.

### Production is not ready

`deploy-production` is red at **Check production is ready**: the new commit is live, but `/api/health/ready` didn't
report the database and storage as working for about two minutes. The message names the failing check. Any other part
that is down, such as the queue, only adds a warning to the run's summary.

1. A variable changed in Vercel since the last deploy takes effect with this one, so check that first
   (`DATABASE_URL`, `S3_*`). Fix it and run **Vercel Production Deployment** by hand.
2. If users are affected meanwhile, [roll back](#rollback): an older deployment keeps the variables it was built with.
3. With no variable changed, it is the provider: see [Database down or paused](#database-down-or-paused) or
   [Storage down](#storage-down).

### Manual deploy refused

A manual **Vercel Production Deployment** run is red at `gate`, with "Production deploy refused" in the summary:

- **"CI hasn't passed"**: wait for CI on that `main` commit, or fix it. Manual deploys and migrations only ship
  commits CI passed.
- **"main has migrations production hasn't run"** or **"Can't find a successful production-db migration"**: run
  **Database Migration** for `staging-db`, then `production-db` on the current `main`, then deploy again.
- **"Can't check CI"** or **"Can't compare"**: the GitHub API or the history lookup failed; nothing deployed. Re-run.

`deploy-production` itself can also refuse, at **Refuse to roll production back**, on any run including re-runs:

- **"is not newer than production"**: the run would deploy an older commit than the live one, for example a re-run
  of an old run. Start a new run from `main` instead. The workflow never rolls back: to do it on purpose, promote an
  older deployment in Vercel ([Rollback](#rollback)).
- **"Can't tell whether … is newer"** or **"Can't tell which commit production runs"**: the history or `/api/health`
  lookup failed; nothing deployed. Re-run, or start the workflow by hand from `main`, which deploys even when
  `/api/health` is down.

### Leaked secret

1. Rotate it now, using the [table below](#secret-rotation). Rotate first, investigate after.
2. Redeploy so every instance picks up the new value.
3. Check what the secret could reach: Supabase logs for unknown clients, R2 and Gemini usage, Resend sends, GitHub
   Actions runs and Vercel deployments.
4. If the leak was in git, removing the commit doesn't help: the value must be rotated. Note it in the
   incident notes.

### Compromised user account

1. **Admin, Users**, open the user: revoke their sessions, ban if needed.
2. Check **Admin, Audit log** for admin actions in the same period.
3. Tell the user to reset their password once the account is safe.

### A clean-up after a credential change failed

Symptoms: `auth.factor_proofs_forget_failed`, `auth.emailed_links_forget_failed` or
`auth.trusted_devices_forget_failed`, with the `user_id`. The change itself went through; only the clean-up after it
didn't, usually because the database was briefly unavailable. It isn't retried.

1. **Admin, Users**, the user, **Sign out everywhere**. Their sessions go, with what those had proved and any unused
   emailed code, their trusted devices are asked for a two-step code at the next password sign-in, and a sign-in
   waiting for its code ends.
2. For `auth.emailed_links_forget_failed`, also delete the links sent to the old address, or leave them to expire
   within the hour. Stored links don't say which address they went to, so this removes all of the user's pending links,
   ones sent to the new address included, and any two-step sign-in in progress. They can ask for a new link or sign in
   again:

   ```sql
   delete from verification where value = '<user_id>' and identifier not like 'trust-device:%';
   ```

3. For `auth.trusted_devices_forget_failed`, if the button isn't there because they aren't signed in anywhere, delete
   their trusted devices and waiting sign-ins instead:

   ```sql
   delete from verification where value = '<user_id>'
     and (identifier like 'trust-device:%' or identifier like 'two-step:%');
   ```

### Original photos: look one up, or delete them now

The full photos behind cropped receipts, kept while **Admin, Settings, Original photos** is on
([how it works](architecture/flows/upload-and-extraction.md#original-photos)). They are customer content: open one only
to look into a crop someone asked about, or for the bench.

**Look one up.** The app has no page for them. With the receipt's id (from its address, or from
`"event":"receipt.original"` in the logs), in the SQL editor:

```sql
select object_key, width, height, corners, rotation, filter, crop_source, seen, created_at
from receipt_originals where receipt_id = '<receipt id>';
```

Then open that key in the bucket (R2, the bucket, search `originals/<receipt id>`). No row means none was kept, or it
has been deleted.

**Delete them now** (an incident, or before a rollback). This is permanent, and on production it needs the owner's go.

1. Set **Admin, Settings, Original photos** to **Off** and wait 2 minutes: every server has the new value after 30
   seconds, and photos on their way in finish. Skip this to delete only some.
2. Delete the rows and queue their files, in one statement. For one receipt or one period, add a `where` to the
   `delete` (`where receipt_id = '<receipt id>'`, `where created_at >= '<date>'`):

   ```sql
   with gone as (
     delete from receipt_originals returning object_key
   ), numbered as (
     select object_key, (row_number() over () - 1) / 1000 as part from gone
   )
   insert into jobs (kind, payload, priority, max_attempts)
   select 'storage.delete', jsonb_build_object('keys', jsonb_agg(object_key)), 9, 8
   from numbered group by part;
   ```

3. The next queue drain deletes the files. Check that **Admin, Jobs** shows the `storage.delete` jobs as succeeded.
4. To delete everything, also empty `originals/` in the bucket: a file whose upload was cut off has no row.

### Disable the service worker

Use this when the service worker itself is the problem: pages stuck on the offline page, a broken share target, or
anything that looks cached when it should not be.

1. Replace the worker with the kill switch and deploy:

   ```bash
   cp apps/web/public/sw-killswitch.js apps/web/public/sw.js
   ```

   Browsers check `/sw.js` on their next visit (it is served with `Cache-Control: no-cache`). The kill switch
   installs at once, deletes every `receiptocr-*` cache (the offline page and any shared files), unregisters itself
   and reloads open tabs, which then load straight from the network.

2. Leave it deployed for a few weeks. Devices that have not visited since still run the old worker until they do.
   The app keeps registering `/sw.js` under `/app`, so each visit installs the kill switch and it removes itself
   again; that costs one small request and does no harm.

**Deleting `sw.js` is not enough.** When the script returns 404 the browser keeps the installed worker running; it
only replaces a worker with a new script that loads.

Optionally, for a faster clean-up on browsers that support it, send `Clear-Site-Data: "storage"` for one release, for
example from the `headers()` list in `apps/web/next.config.ts` on `/app/:path*`. It removes service workers and Cache
Storage, and also local storage (the install prompt's dismissal), but not cookies, so nobody is signed out. Safari
support is partial, so use it with the kill switch, not instead of it.

**Warning:** `Clear-Site-Data` runs on every response that carries it, so a visitor loses their local storage and
caches on each page load while it is deployed, and a share waiting in Cache Storage is deleted. Send it for one
release only, then remove it.

To turn the worker back on, restore `public/sw.js` from git, bump `VERSION` in it and deploy.

### Turn off the camera outline model

Use this when the on-device model that finds the receipt in the camera misbehaves: outlines in the wrong place, or
phones that heat up, stall or crash with the camera open. Uploads are not affected. A device whose browser crashes while
the model loads turns it off for itself for a day, or for 30 days after a second crash (`crop.fallback: crashed`); use the switch when that is not enough.

1. In Vercel, set `NEXT_PUBLIC_CORNER_MODEL=off` for Production.
2. Redeploy. The value is baked in at build time, so it does nothing until then.

The camera then uses the older edge finder alone and downloads nothing for the model. New uploads show it as
`crop.fallback: off`. Tabs and installed apps that are already open keep the model until they reload. To turn it back on,
remove the variable and redeploy.

## Backups

A daily encrypted copy of the database goes to its own bucket and is restored into a scratch Postgres every time (the
restore check, or drill). Set-up: [production environment, section 11](production-environment.md#11-database-backups).
How it works: [backups](architecture/flows/backups.md). Admin → Settings → Database backups shows every run.

There is no restore button. A restore replaces everything written since the copy, so it is always this runbook, by a
person, with the offline key.

### Backup failed or overdue

The page, the Operations banner, the `backup.overdue` alert or a red **Database Backup** run says so.

1. Open the run's GitHub log from the page (**View run**). The last line names the stage and code, e.g.
   `failed at upload (s3_access_denied)`. Tool errors print only their first lines; the full text (which can quote
   row values) never reaches the public log. To see it, run the runner locally (below). "Backups are not set up"
   means the `db-backup` environment has no `BACKUP_DATABASE_URL`: do
   [section 11](production-environment.md#11-database-backups).
2. By code: `db_28p01`, the role's password changed (rerun the role script, update `BACKUP_DATABASE_URL`);
   `role_without_bypassrls` or `db_42501`, the role lost BYPASSRLS or a grant (rerun the role script);
   `pg_dump_timeout`, the dump waited more than 60 s for a lock (a migration?) or ran 20 minutes; `s3_*` at `upload`
   or `verify`, the bucket token or bucket (R2 dashboard); `drill`, the copy didn't restore: keep the previous
   copies, and treat it as a bug. `timed_out` (no result after 60 minutes) or `interrupted`, the job was cancelled
   or died; `backup.check` and the next Back up now close such a run, so nothing needs cleaning up. A scheduled run
   that is red with "another backup is in flight" made no copy: back up now once the other run has ended.
3. Overdue means the newest good copy is over 30 hours old (GitHub often starts the daily run hours late, which
   doesn't count). With no failed run: GitHub disables scheduled workflows in a public repository after 60 days without
   activity. **Actions → Database Backup → Enable workflow.**
4. **Back up now** from the page once fixed, and check it passes.

To run it by hand (a full error log, or GitHub is down): with Docker and Bun, export the `db-backup` environment's
values and `BACKUP_TRIGGER=manual`, then `bun run --cwd packages/core backup:run`.

### Restore

Use the newest copy taken before the damage. Copies are on the page (Kept copies), and in the bucket under
`<tier>/<day>/`; each has a `.manifest.json` with its row counts, even if the database is gone.

The steps are in this order so that no job runs on a database that is missing rows, and nothing can read the new one
before it is closed. Run the SQL as `postgres`.

1. **Stop the jobs.** Pause the queue on **Admin, Jobs** (Docker: stop the container) and wait until none is running.
   The daily orphan sweep looks for files no row points at, and on a damaged database those are files you need. If the
   admin pages are down but the database answers, run the pause in step 7 on it. Uploads made from here on are lost.
2. **Keep the orphan sweep from deleting.** Remove `STORAGE_ORPHAN_SWEEP_DELETE` from the production environment (or
   check it isn't there). The restored database has no rows for files uploaded after the copy, so with it `true` the
   first sweep deletes them all. It applies from the redeploy in step 10; the pauses cover the time until then.
   Check: Vercel, Settings, Environment Variables doesn't list it for Production.
3. **Save what changed since the copy**, if the damaged database is still readable. A restore undoes all of it:
   - Deletions: compare `select id from "user"` and `select id from receipts` with the manifest's time, or search the
     logs for `user.delete`, `workspace.delete` and receipt deletions after it.
   - Bans, role changes and other admin changes: **Admin, Audit log**, the `user.*` actions.
   - Password changes: `user.password_changed` in the logs. The old password, perhaps a leaked one, works again.
4. **Get the copy.** Download it (the page's **Download**, or the bucket), check `shasum -a 256` against the page's
   SHA-256, then decrypt: `age -d -i receipt-ocr-backup.key -o restore.dump <file>.dump.age`. If the public key
   starts with `age1pq1`, this needs age 1.3 or later (`age --version`).
5. **Create the new database and close it while it is empty** (Supabase: a new project or a branch; never restore over
   the live one). Supabase only: switch the Data API off and enforce SSL ([deployment.md, step 1](deployment.md#1-database)),
   then take away what its API roles get on every new table. The app's own migration for this, `0010_data_api_grants`,
   won't do it: the copy's history says it already ran.

   ```bash
   psql "<new url>" -v ON_ERROR_STOP=1 --single-transaction -f apps/web/drizzle/0010_data_api_grants.sql
   ```

   Check, no rows:

   ```sql
   select defaclobjtype, defaclacl from pg_default_acl
   where defaclrole = 'postgres'::regrole and defaclnamespace = 'public'::regnamespace
     and defaclacl::text ~ '(anon|authenticated|service_role)=';
   ```

6. **Restore** as `postgres`, with the same major's tools: `pg_restore --dbname=<new url> --no-owner --no-privileges
--single-transaction --exit-on-error restore.dump` (if it stops at `schema "public" already exists`, restore with a
   list that leaves that line out: `pg_restore -l restore.dump | grep -v 'SCHEMA - public' > list` and add
   `--use-list=list`). Compare row counts with the manifest's `tables`.
7. **Pause the restored queue** before anything connects. It holds the jobs that were waiting when the copy was made:
   emails, file deletions, billing changes.

   ```sql
   insert into job_controls (scope, paused, reason) values ('queue', true, 'restore')
   on conflict (scope) do update set paused = true, until = null, reason = excluded.reason, updated_at = now();
   ```

   Check: `select paused, until from job_controls where scope = 'queue';` gives `true` and no date.

8. **Check it is closed, and set the role timeouts.** No rows here (Supabase only; `service_role` bypasses row-level
   security, so a grant alone exposes a table). If there are any, run the file from step 5 again:

   ```sql
   select r.rolname, c.relname
   from pg_class c cross join pg_roles r
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S')
     and r.rolname in ('anon', 'authenticated', 'service_role')
     and case c.relkind
       when 'S' then has_sequence_privilege(r.oid, c.oid, 'usage, select, update')
       else has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate, references, trigger')
     end;
   ```

   Then run the two `ALTER ROLE` lines from [db.md](architecture/db.md#design-principles-and-invariants). In a new
   session, this gives `10s` and `15s`:

   ```sql
   select current_setting('statement_timeout'), current_setting('idle_in_transaction_session_timeout');
   ```

9. **Redo what step 3 found**: the deletions, bans and role changes. After step 10 a deleted or banned user could sign in
   again. Ask the users who changed their password to reset it.
10. **Switch the app.** Point `DATABASE_URL` and `DIRECT_URL` at the new database. If nobody has the value of
    `CRON_SECRET`, set a new one now. Redeploy. Everyone signs in again: sessions are not in backups. Uploads wait as
    processing until step 13.

    Check: `/api/health/ready` answers 200 (a paused queue is `ok`), and the logs have no `db.timeouts_missing`.

11. **Move the drain** (Supabase only). If the old project still runs, stop its schedule:
    `select cron.unschedule('drain-jobs');`. A copy doesn't hold the new one: run all of
    [production environment, step 8b](production-environment.md#8b-supabase-every-5-minutes) on the new project, with
    `CRON_SECRET`'s value in Vault. The queue is still paused, so the calls run nothing yet. Check:

    ```sql
    select extname from pg_extension where extname in ('pg_cron', 'pg_net');            -- 2 rows
    select name from vault.secrets where name = 'cron_secret';                          -- 1 row
    select schedule, active from cron.job where jobname = 'drain-jobs';                 -- */5 * * * *, true
    select created, status_code from net._http_response order by created desc limit 3;  -- 200 or 202, within 5 minutes
    ```

12. **Move the backups.** Rerun `scripts/db-backup-role.sql` on the new database, and update `BACKUP_DATABASE_URL` if
    its host changed. The run that made the copy shows as failed ("No result after 60 minutes"), which is expected.
    Check: **Back up now** passes.
13. **Resume the queue.** Check step 2 once more. On **Admin, Jobs**, cancel what should not run a second time (an email
    already sent), then **Resume**. In Paddle, replay the notifications sent since the copy from the destination's logs.
    Check: `/api/health/ready` still answers 200 after 20 minutes, and the next `storage.orphan_sweep` attempt in the
    logs has `flags.orphan_delete` `false`.
14. **Decide about the files uploaded after the copy.** The sweep reports them as `orphaned`. Set
    `STORAGE_ORPHAN_SWEEP_DELETE` back only once they can go.
15. **Clean up.** Delete `restore.dump`. Keep the old project until you are sure, then delete it: it holds the same
    data. Write down what happened, and how long it took, in `docs/reviews/`.

#### Restore rehearsal

The automatic drill proves a copy restores, not that the app runs on it. Rehearse once before relying on backups, and
again after a change to the steps above: follow them with a copy of staging (test data), a scratch project and a preview
of one branch, with these differences.

- [ ] Note the start time.
- [ ] Give the preview **its own empty bucket** and a token for that bucket only. Two databases must never share one:
      each sees the other's files as orphans ([orphan sweep](architecture/flows/jobs.md#orphan-sweep)). Leave
      `STORAGE_ORPHAN_SWEEP_DELETE` and `RESEND_API_KEY` unset. Set all of it for that branch only.
- [ ] Skip steps 1 and 3, and 11's unschedule: staging keeps running.
- [ ] After step 7, empty the queue, so no old job reaches a real service:
      `delete from jobs where state in ('queued', 'running');`
- [ ] In step 11 use the preview's URL, **not production's**, and its own `CRON_SECRET`. Keep the preview protected:
      create a **Protection Bypass for Automation** secret in Vercel, put it in Vault too, and send it from the schedule
      as the `x-vercel-protection-bypass` header.
- [ ] Skip steps 12 and 14, and the Paddle replay in 13.
- [ ] Sign in and open a receipt (its photo is missing: the bucket is new). Upload one, see it read and open its photo.
- [ ] After 10 minutes, `net._http_response` shows only 200 or 202, and **Admin, Operations** a recent drain.
- [ ] Note the end time. Record the total here as the time a restore takes: _not rehearsed yet_.
- [ ] Delete the scratch project, its bucket and token, the preview's settings, the bypass secret and `restore.dump`.

### Monthly owner-key check

The automatic check uses a one-off key, so it can't prove the offline key still opens the copies. Once a month:

1. Download the newest copy from the page and decrypt it with the offline key (Restore, step 4).
2. Start a scratch Postgres that listens only on this machine, with a throwaway password:
   `pw=$(openssl rand -hex 16); docker run -d --name backup-check -e POSTGRES_PASSWORD="$pw" -p 127.0.0.1:55432:5432
postgres:17-alpine`.
3. Restore into it (Restore, step 6, against `postgres://postgres:$pw@127.0.0.1:55432/postgres`) and compare counts
   with the manifest's `tables`; the left-out tables (`session` and the others) are empty.
4. `docker rm -f backup-check`, and delete the decrypted file.

## Rollback

- **Code on Vercel:** Deployments, pick the last good production deployment, **Promote to Production**. Then revert
  the bad commit on `main` with `git revert` so the next deploy doesn't bring it back.
- **After a Vercel rollback, promote the fix.** A rollback turns off Vercel's automatic assignment of the production
  domain, so the fix-forward deploy builds but doesn't go live (the workflow fails at **Check production serves this
  commit**). Promote it with `vercel promote <deployment-url>`, or **Manage** on the project's production deployment
  tile in Vercel; either turns automatic assignment back on for later deploys.
- **Code on Docker:** run the previous image tag.
- **Database:** migrations only go forward, and old code runs against the newer schema, so a code rollback normally
  needs nothing else. If a migration damaged data, restore the backup taken before the release (deployment.md,
  Every release, step 3), or the newest daily copy before it, as in [Restore](#restore).
- **Rolling back past the `$scrypt$` password hashes** (`apps/web/lib/password.ts`) locks out password sign-in for
  every user who has signed in with a password since that release (500 instead of 401; social sign-in still works, and a password
  reset fixes one user). Prefer a fix forward; if you must roll back, expect those users to need a reset.
- **Rolling back past original photos** (migration `0016`), if any were kept (`select count(*) from receipt_originals`).
  The old code doesn't know the table, so deleting a receipt that has a row fails, and so does deleting its workspace or
  account. In this order:
  1. Set **Admin, Settings, Original photos** to **Off** and wait 2 minutes.
  2. Delete the rows and queue their files
     ([statement](#original-photos-look-one-up-or-delete-them-now)), and check the count is 0.
  3. Roll the code back. The old code runs the queued file deletions too. Leave the empty table in place.

  If the rollback can't wait, do step 3 first and then step 2: only those deletions fail in between, and nothing is
  lost. The old code never adds a row.

## Secret rotation

Names only; values live in Vercel (Production environment), the container environment, or GitHub Actions secrets.
After any rotation, redeploy and run the smoke test from [deployment.md](deployment.md#7-check-it-works). Rotate all of
them once a year, and at once when someone with access leaves.

| Secret                                                                                                                   | Where it lives                                                                                    | How to rotate                                                                                                                                                    | What breaks                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_SECRETS`                                                                              | Vercel / container                                                                                | Versioned: see [Rotating the auth secret](deployment.md#rotating-the-auth-secret)                                                                                | Nothing if versioned; changing the current version signs everyone out                          |
| `DATABASE_URL`, `DIRECT_URL`                                                                                             | Vercel / container; `DIRECT_URL` also in the `staging-db` and `production-db` GitHub environments | Supabase, Database settings, reset the database password; update both URLs, in Vercel and the GitHub environment                                                 | Every instance until redeployed with the new URL                                               |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                                                                               | Vercel / container                                                                                | Cloudflare R2, Manage API tokens: create a new token for the bucket, deploy it, then delete the old one                                                          | Uploads and images until redeployed; signed image URLs already issued expire within 10 minutes |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`                                                                 | Vercel (`backup-app` token); `db-backup` GitHub environment (`backup-runner` token)               | Cloudflare R2, Manage API tokens: a new token for the backup bucket, update where it lives, then delete the old one                                              | Download and delete on the page, or the next backup run, until updated                         |
| `BACKUP_DATABASE_URL`                                                                                                    | `db-backup` GitHub environment                                                                    | Rerun `scripts/db-backup-role.sql` with a new password and update the URL                                                                                        | The next backup run until updated                                                              |
| `BACKUP_GITHUB_TOKEN`                                                                                                    | Vercel                                                                                            | GitHub, Fine-grained tokens: regenerate (Actions: read and write, this repository only), deploy                                                                  | Back up now until redeployed; scheduled runs keep working                                      |
| `GOOGLE_GENERATIVE_AI_API_KEY`                                                                                           | Vercel / container                                                                                | Google AI Studio or Cloud Console, API keys: create a key in the paid project, deploy, delete the old key                                                        | OCR until redeployed                                                                           |
| `ANTHROPIC_API_KEY`                                                                                                      | Vercel / container                                                                                | Anthropic Console, API keys: create a key in the same workspace (keep its spend limit), deploy, delete the old key                                               | Claude steps in the OCR chain until redeployed                                                 |
| `RESEND_API_KEY`                                                                                                         | Vercel / container                                                                                | Resend, API Keys: create a sending key, deploy, revoke the old one                                                                                               | Account emails until redeployed                                                                |
| `GOOGLE_CLIENT_SECRET`                                                                                                   | Vercel / container                                                                                | Google Cloud Console, Credentials, the OAuth client: add a secret, deploy, disable the old one                                                                   | Google sign-ins in progress during the switch                                                  |
| `GITHUB_CLIENT_SECRET`                                                                                                   | Vercel / container                                                                                | GitHub, Developer settings, OAuth Apps: generate a new secret, deploy, delete the old one                                                                        | GitHub sign-ins in progress during the switch                                                  |
| `VERCEL_TOKEN`                                                                                                           | GitHub environments `vercel-preview` and `vercel-production`                                      | Vercel, Account settings, Tokens: create a token, update both environment secrets, delete the old token                                                          | Deploys from Actions until updated                                                             |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                                                                                     | GitHub environments `vercel-preview` and `vercel-production`                                      | Identifiers, not credentials; change only when the project moves                                                                                                 | Nothing                                                                                        |
| `SENTRY_AUTH_TOKEN`                                                                                                      | GitHub environment `vercel-production`                                                            | Sentry, Organization Tokens: create a token, update the environment secret, revoke the old one ([secrets.md](secrets.md#operator-tokens-how-to-create-each-one)) | Source-map uploads until updated; deploys go on                                                |
| `TURNSTILE_SECRET_KEY` (site key `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is inlined at build time: changing it needs a rebuild) | Vercel / container                                                                                | Cloudflare, Turnstile, the widget: rotate the secret key, deploy; rebuild if the site key changed                                                                | Protected forms until redeployed                                                               |

Not secrets, but worth checking after a leak: `ADMIN_EMAILS` (who becomes admin on sign-up) and `SUPPORT_EMAIL`.
