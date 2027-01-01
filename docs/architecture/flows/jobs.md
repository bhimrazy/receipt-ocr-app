# Background jobs

How a receipt gets read after it is accepted: a durable `receipt.extract` job in Postgres, claimed by whatever runs
the queue, retried with backoff, and only then allowed to fail the receipt. The code is in
[`packages/core/src/jobs`](../../../packages/core/src/jobs); the decision and the alternatives are in the
[jobs plan](../../archive/plans/2026-11-06-jobs-queue.md).

## Contents

- [Two state machines](#two-state-machines)
- [Who runs the queue](#who-runs-the-queue)
- [Claim, lease and fencing](#claim-lease-and-fencing)
- [Retries, dead jobs and cooldowns](#retries-dead-jobs-and-cooldowns)
- [Quota and cost](#quota-and-cost)
- [Orphaned jobs](#orphaned-jobs)
- [Other job kinds](#other-job-kinds)
- [Tables](#tables)

## Two state machines

The receipt row stays what the user sees (`processing`, `completed`, `failed`). The job row is how the work runs.

```mermaid
stateDiagram-v2
  [*] --> queued: enqueued with the receipt and its round
  queued --> running: claim (attempts + 1, lease 90 s)
  running --> succeeded: receipt completed (or nothing left to do)
  running --> queued: retryable failure, run_at = now + backoff
  running --> queued: every provider cooling, attempt not spent
  running --> dead: not retryable, or the 4th attempt failed
  running --> queued: lease expired, reaped (dead on the last attempt)
  queued --> cancelled: cancel, or a user retry supersedes it
  running --> cancelled: cancel (the handler is interrupted)
  dead --> [*]: receipt settled as failed
  cancelled --> [*]
```

`queued` includes "waiting to retry": `run_at` is then in the future. Only the job's final-failure hook marks the
receipt `failed`, so a failed first attempt leaves the receipt `processing` while the job retries.

## Who runs the queue

`tick(budget)` in [`runner.ts`](../../../packages/core/src/jobs/runner.ts) reaps expired leases, then claims and runs
jobs until nothing is runnable or the budget says stop. Every runner calls it; nothing else changes between them.

| Runner (today)                                       | When                                                                                             | Budget and waits                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `runJobNow` in `POST /api/receipts` instant mode     | First attempt of the upload                                                                      | In the request, this job only, no waiting                                                     |
| `drainJobs` in `after()` of uploads and retries      | After the response                                                                               | Until 290 s after the route started; sleeps through backoff only for its own job, 90 s max    |
| `kickJob` in `after()` of `GET /api/receipts/:id`    | The receipt page's poll finds its job due, claimable and not running                             | That one job only, no waiting; returns at once if it can't claim it                           |
| `kickJob` in `after()` of `GET /api/receipts/status` | Home's or History's poll finds a receipt job of the workspace 30 s overdue (`stalledReceiptJob`) | The longest-waiting one only, one a poll; as above                                            |
| `drainOnce` in `GET/POST /api/jobs/drain`            | Supabase `pg_cron` every 5 minutes, Vercel Cron daily                                            | 290 s budget, claims in the first 230 s, 3 at once, at most 100 jobs; never waits for backoff |
| `runWorkerLoop` (future `apps/worker`)               | Continuously                                                                                     | `drainOnce` back to back, `idleMs` sleep when idle, stops on abort after the pass in progress |

Upload and retry drains also run anyone else's due jobs. A poll kick runs only a job of the workspace being polled, but
outside the drain's 3 slots: each user whose receipts are being polled can have up to their per-user cap (2) of jobs
running at once, so many people watching a backlog add that much queue concurrency.

Every unfiltered tick (one that may claim any job of its kinds, such as a drain) records the time per kind it serves
in `job_controls` (scope `tick:<kind>`, at most every 30 s per process per kind), which the orphan rule below reads.
Ticks filtered to a few ids (`runJobNow`, the poll kick) record nothing: they don't drain anyone else's jobs.

The drain route and the worker loop are the two runners that need no request: both call `drainOnce`
([`drain.ts`](../../../packages/core/src/jobs/drain.ts)), a bounded `tick` with a job cap (`maxJobs`) and no
waiting for retries, free of any HTTP type. The route checks `CRON_SECRET` first (`401` when wrong or unset); it is
the only thing standing between the internet and every workspace's queue. A job cut off by a deploy or a timeout is
reaped when its lease runs out and re-run by the next drain, so recovery needs no open page. The `pg_cron` and Vault
setup is in [production environment, step 8](../../production-environment.md#8-queue-drain-cron).

**The drain's time.** The route has `maxDuration = 300`, the most Vercel gives a Hobby function (Pro allows 800 s).
Claiming stops 60 s before the budget ends, because a claimed receipt can take the whole 50 s OCR deadline plus its
reads and writes. Both limits count from the moment the route began, so queueing the daily jobs and a slow reap shorten
the claim window instead of moving the last claim later. `pg_net` gives up after 60 s, so a pass still running at 45 s
is answered `202 {"running":true}` and finishes in `after()`; what it did is on its `job.tick` event, under the
request's id. `tests/lib/jobs.test.ts` in the web app ties the route durations, budget, cut-off, lease and OCR deadline
together.

**Overlapping drains.** A pass normally ends before the next call, but the daily Vercel Cron, a late call or an upload's
own drain can run beside it. That is safe:

- `SKIP LOCKED` and the lease give each job to one runner, and heartbeats keep the lease while it works.
- The per-user cap counts running jobs in the database, so it holds across runners. It is a fairness limit, not a lock:
  claims made at the same instant can pass it by the number of slots claiming.
- A slot uses one pooled connection, or two while its heartbeat runs, never one during the model call. Two passes of
  three slots in one process fit in the pool of 10.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant R as POST /api/receipts
  participant DB as Postgres
  participant A as after()

  B->>R: upload
  R->>DB: one transaction: quota locks, quota, receipt, ocr_rounds, jobs row
  R->>DB: instant: claim this job, run attempt 1
  alt completed or dead
    R-->>B: 200 completed / failed
  else retrying
    R-->>B: 202 processing
    R->>A: drainJobs, waits for this job's backoff
    A->>DB: claim, run attempt 2, 3, 4
  end
  loop polling (receipt page)
    B->>R: GET /api/receipts/{id}
    R->>A: job due, claimable, nobody running it: run that job
  end
```

## Claim, lease and fencing

- **Claim** is one statement: lock up to `4n` runnable candidates with `FOR UPDATE SKIP LOCKED`, rank them per user
  with `row_number()`, keep those under the per-user running cap (2), take `n` in priority then `run_at` order, and
  mark them `running` with `attempts + 1` and a lease. Paused kinds and a paused queue (`job_controls`) are skipped.
  Concurrent claimers never wait on each other or claim the same row.
- **Priority** of a `receipt.extract` job, lower first, set by `extractPriority`:

  | Level | Job                       |
  | ----- | ------------------------- |
  | 0     | Pro single upload, retry  |
  | 1     | Free single upload, retry |
  | 4     | Pro batch                 |
  | 5     | Free batch                |

  It comes from the plan the scan was charged to. Automatic retries and admin re-runs keep it, as do queued jobs
  when a plan changes; a user's retry reads the plan again. It orders the queue, it doesn't make a read faster.
  A Free batch waits while any higher level is due.

- **Heartbeat** renews the lease every third of it. It touches no indexed column, so it is a HOT update. If it
  matches no row (reaped, cancelled), the handler is interrupted; its `AbortSignal` stops the model call.
- **Fencing.** Every write after the claim matches `id`, `locked_by`, `attempts` and `state = 'running'`. A worker
  whose lease expired, even one that claimed the same job again under the same id, changes nothing. The receipt write
  keeps its own guard (`status = 'processing' and attempts = round`), so a job for an older round can't overwrite a
  newer one.
- **Reaper**, at the start of every tick: running jobs past their lease go back to `queued`, or to `dead` on their
  last attempt (then the receipt is settled, with one `timeout` row for the attempt that never reported). The worker of
  a job that dies this way is gone, so the reaping tick writes its dead `job.attempt` event (`lease-expired`), under
  that tick's request id and trigger.
- Everything is plain statements and transactions: no LISTEN, no session advisory locks, no prepared statements. It
  works through Supabase's transaction pooler.

## Retries, dead jobs and cooldowns

| Failure                                                                                                                                                                                                                                                                                   | Next                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `timeout`, `rate-limited`, `provider-error`, storage (other than a missing file), DB (other than below)                                                                                                                                                                                   | Retry after backoff, up to 4 attempts                                                                           |
| `invalid-output`, `bad-image`, `not-configured`, `refused`, `unsupported-file`, unreadable stored file, a stored file missing from the bucket (`stored-file-missing`: the SDK's typed `NoSuchKey`), bad payload, a DB data or constraint error (SQLSTATE class 22 or 23, `db-data-error`) | Dead now (`refused` and `unsupported-file` already tried every model; each has its own receipt message)         |
| A chain where any step hit `timeout`, `rate-limited` or `provider-error`, whatever the last step's kind (e.g. a 429, then HEIC skipped)                                                                                                                                                   | Retry after backoff, as that transient kind (`timeout` first, when any step timed out)                          |
| A `timeout` on the attempt right after a `timeout` (`last_error_kind = 'timeout'` at the claim)                                                                                                                                                                                           | Dead now (`timeout-repeated`), with the receipt message for a read that took too long                           |
| Steps left out for a cooling provider and the rest failed for good (`refused`, `unsupported-file`, ...)                                                                                                                                                                                   | Retry, as `providers-cooling`, once the first left-out provider is back (spends an attempt, so the cap ends it) |
| Every provider in the chain cooling down                                                                                                                                                                                                                                                  | Back to `queued` at the cooldown end, attempt not spent                                                         |

- Backoff: `min(10 min, 10 s x 2^(attempt-1))`, jittered to 50 to 100%. A provider's Retry-After (a header, or
  Gemini's `RetryInfo.retryDelay` in the 429 body) is a floor, and so is the cooldown the failure starts (30 s for a
  429 with no hint), so a retry never runs while its own provider is still left out (capped at 10 min). Delays are computed with the database's `now()`, so app and database clock skew doesn't matter.
- A 429 writes a cooldown for the whole provider (`job_controls` scope `provider:<id>`, Retry-After or 30 s, at most
  10 min). Every job reads cooldowns before calling the model and skips cooling providers, so one 429 slows every job
  for that provider, not only the one that hit it.
- Each attempt's calls go to `ocr_calls` with its `job_attempt`, whether it succeeded or not.
- A timeout is not retried at the same budget. The attempt after one gives the chain's first model the whole 50 s
  deadline (`extendFirstStep`; the wide event has `ocr.extended_budget`). A long receipt that times out there too
  would time out, and be billed, on every later attempt, so the round ends (`timeout-repeated`): at most two
  attempts and three model calls instead of four attempts and eight. The user can still retry the receipt, which
  starts a new round at the normal budget.

## Quota and cost

- The quota is reserved once per round, when the job is enqueued, under the user's advisory lock. Automatic retries
  reuse the round and never touch `ocr_rounds`.
- While a round's own job is live it counts as in flight, whatever calls it has made, so a failed first attempt
  can't make room under the daily limit. Once the job is settled, the usual rules apply (a read counts once; failed
  rounds beyond the first five a day count).
- `OCR_DAILY_CAP` counts rounds plus every retry attempt that called a model, because the cap bounds spend and one
  round can make four attempts. The cap is checked when a round is admitted; rounds already running may finish
  their retries past it.

## Orphaned jobs

A job can be left with nobody running it: a backoff or cooldown longer than the request's budget, or a function
killed at its time limit. The next drain runs it, at most 5 minutes later, plus what is left of a killed function's
90 s lease. Two things cover the rest:

1. The receipt page polls `GET /api/receipts/:id` (for up to 6 minutes of visible polling, past the worst-case
   retry chain of about 4 minutes; "Check again" polls once more). A poll that finds the job queued and due, or
   running past its lease, runs that job in `after()`, unless a pause or the owner's running cap would stop the
   claim anyway. Home and History poll `GET /api/receipts/status` while a receipt is being read; that poll runs the
   workspace's longest-waiting receipt job in the same way, once it is 30 s overdue or its lease has run out. A job
   nobody polls for waits for the next drain.
2. A job stops counting as live (`liveReceiptJob` in [`live.ts`](../../../packages/core/src/jobs/live.ts), one SQL
   fragment for the stale rule, the quota rule and receipt lookups) only when it is really orphaned:
   - queued, past its `run_at` by more than 12 minutes (`STALE_AFTER_MS`), **and** no unfiltered tick serving its kind has run anywhere for
     12 minutes, so nothing is draining that kind at all (a kind no handler serves ages out this way too); or
   - running with its lease expired more than 12 minutes ago.

   A job that is only waiting its turn (a backlog, its owner at the running cap, a pause) stays live, because ticks
   keep running, so its receipt reads as processing and its round keeps holding quota. An orphaned job's receipt
   reads as failed, its round frees the quota, and the user's retry cancels the old job.

`/api/health/ready` applies a similar rule to the whole queue, later (17 minutes) and ignoring paused work, so an uptime
check hears about a stopped drain ([observability](observability.md#readiness)).

## Other job kinds

`email.welcome` ([`kinds/welcome-email.ts`](../../../packages/core/src/jobs/kinds/welcome-email.ts)) sends a new user's
welcome email. The payload is the user id only. At send time the job reads the user's address and plan
(`accountPlan(...).policy.receiptsPerDay`, so the copy follows the plan table) and calls the `WelcomeMailer` service, which
the web app provides (`lib/welcome-mailer.ts`; core has no mail dependency). Once-only: the idempotency key
`welcome:<userId>` stops two live jobs, and `enqueueWelcomeEmail` also checks for any earlier welcome job of that user,
so a finished or dead one is never repeated. An undelivered send is retried (up to 5 attempts, 30 s backoff doubling);
with no mailer configured the job succeeds without sending. It logs `email.welcome_sent` (user id, plan, `delivered`;
never the address or content).

`email.newsletter-opt-in` ([`kinds/newsletter-opt-in.ts`](../../../packages/core/src/jobs/kinds/newsletter-opt-in.ts))
sends the [product-updates](../email.md#product-updates-signup) confirmation mail to someone who ticked the box at
sign-up. `requestProductUpdates` (`lib/newsletter.ts`) queues it with `enqueueNewsletterOptIn`, keyed
`newsletter-opt-in:<userId>`; the next drain runs it through the `NewsletterGateway` service.

- **Payload:** the user id, plus the time the mail was first made. The address is read when the job runs, so a changed
  address gets the mail (its owner still has to confirm) and a deleted account gets none.
- **Retried** (up to 5 attempts, 30 s backoff doubling): a failed opt-out lookup, a failed or timed-out send, a database
  error. **Final without a mail:** the address opted out, is over its hourly cap or can't be mailed, the newsletter was
  switched off since, or no provider is configured. The job succeeds and `newsletter.sign_up_opt_in` logs which.
- **One mail per job:** the link's expiry is in the mail, and Resend matches a repeated key only with the same content.
  So the job saves the time just before its first send, and retries in the next 24 hours (Resend's memory of a key)
  rebuild the same mail under the same key, `job:<id>:<that time>`. The link's 48 hours count from that time. A conflict
  goes dead, as for the welcome.
- **Hourly cap:** only the first attempt counts, since all attempts make one mail.

`billing.apply_event` ([`kinds/billing-apply.ts`](../../../packages/core/src/jobs/kinds/billing-apply.ts)) applies one
stored Paddle webhook (`billing_events` row) to `billing_subscriptions`. The payload is the event row id only. It is
enqueued in the same transaction that stores the event, with the idempotency key `billing:event:<id>`, and started with
`after()` right after the webhook response. Up to 8 attempts (30 s lease, backoff 5 s doubling to 30 min). A database
error retries; the outcome (`applied`, `stale`, `ignored`, `unmatched`) is logged. See [Billing](billing.md).

`billing.customer_email` ([`kinds/billing-customer-email.ts`](../../../packages/core/src/jobs/kinds/billing-customer-email.ts))
gives a user's Paddle customers the account's current email. Queued after every email change, when its buyer opens the
portal, and by a checkout that reuses a customer. The payload is the user id only: the verified email is read when the job runs, so late and repeated
runs are right, and there is no idempotency key, which would drop a change made while an earlier job runs. Done without
a call when billing is off or the user has no customer. Up to 8 attempts (60 s lease, backoff 30 s doubling to 1 h): a
database or Paddle error retries, and so does `provider-conflict`, another customer holding the address, which may be
about to move too. A refused key (`provider-auth`) or request (`provider-refused`) is dead at once. See
[one Paddle customer per account](billing.md#one-paddle-customer-per-account).

`billing.refund_wait_check` ([`kinds/billing-refund-check.ts`](../../../packages/core/src/jobs/kinds/billing-refund-check.ts))
is enqueued by `billing.apply_event` when it keeps a full refund waiting for its transaction, keyed
`billing:refund-wait:<adjustment id>` (one check per refund, however many events report it) and due three days later (`REFUND_WAIT_ALERT_MS`, past Paddle's two-day redelivery
window). If the refund is still `unmatched` it logs `billing.refund_unresolved` at warn level, once; otherwise nothing.
Priority 9, read-only.

`storage.delete` ([`kinds/storage-delete.ts`](../../../packages/core/src/jobs/kinds/storage-delete.ts)) deletes the
stored files of deleted receipts. It is enqueued in the transaction that deletes the rows, with the object keys as the
payload (at most 1,000) and the workspace id, but no user, so it never takes one of the user's running slots:
`ReceiptRepo.removeMany` queues one for a user's delete, and `deleteWorkspace` and `prepareUserDeletion` (workspace and
account deletion) one per 1,000 keys of each deleted workspace. Priority 9, behind receipt reads. Both receipt delete
routes start it in `after()`; otherwise the next drain runs it. A key already gone counts as deleted, so a retry is safe. Up to 8 attempts (backoff
30 s doubling to 1 h); storage not configured is dead at once. It is not a `receipt.%` kind, so the per-receipt live-job
index and the stale rule ignore it.

`email.contact-reply` ([`kinds/contact-reply.ts`](../../../packages/core/src/jobs/kinds/contact-reply.ts)) sends the
"we got your message" reply to a contact-form sender. `/api/contact` queues it only after Turnstile passes and the
message is stored, and only within `allowContactReply` in `lib/email-limits.ts`: 1 reply per address and 3 per IP a
day (hashed keys in `app_rate_limits`; a limiter failure skips the reply). The payload is the typed address, a first name
already cleaned by `greetingName` and the topic id, never the message. It is sent through `ContactReplyMailer`
(`lib/contact-reply-mailer.ts`), 3 attempts. The kind sets `scrubPayload`, so the payload becomes `{}` whenever the job
ends: `settle` on success or death, `reap` when a lease expires on the last attempt, and both cancel paths (a retry
or a reap back to queued keeps it). An admin re-run of a scrubbed job is refused.

`email.support-notify` ([`kinds/support-notify.ts`](../../../packages/core/src/jobs/kinds/support-notify.ts)) mails a notice (kind, sender name, short id and a link to `/admin/support`, never the text) of a
stored support message to `SUPPORT_EMAIL`, reply-to the sender. `submitSupportMessage` enqueues it in the transaction
that inserts the `support_messages` row, so every stored message is notified. The payload is the row id only; the job
reads the row at send time and succeeds without sending if the row is gone (the account was deleted). It is sent
through `SupportNotifyMailer` (`lib/support-notify-mailer.ts`), 10 attempts with backoff from 1 minute doubling to 1
hour (about four hours of a provider outage). In production a missing `SUPPORT_EMAIL` counts as a failed send, so the
job ends dead and shows in the jobs admin.

`ocr.model_check` ([`kinds/ocr-model-check.ts`](../../../packages/core/src/jobs/kinds/ocr-model-check.ts)) runs daily
at 03:00 UTC, scheduled a day ahead by `drainQueue` like the purge. When the
[first OCR model keeps failing](../core.md#design-principles-and-invariants) it logs `ocr.first_model_failing` (warn) and queues
`email.ocr-alert` ([`kinds/ocr-alert.ts`](../../../packages/core/src/jobs/kinds/ocr-alert.ts)), which mails
`SUPPORT_EMAIL` through `SupportNotifyMailer`. The payload is the model id, failure kind, number of scans and start time:
no user or receipt data.

- **Once per incident:** nothing is queued while a notice for that model, created since the current run of failures
  began, exists in any state but `dead`. Succeeded jobs are deleted after 30 days, so an incident that lasts longer is
  announced again then.
- **Retries** (10 attempts over about four hours) send the same payload under the same provider key, `job:<id>`, so the
  owner gets one mail. A notice that ends dead is replaced at the next daily check.

```mermaid
flowchart LR
  drain[drainQueue] -->|"queues tomorrow's"| check[ocr.model_check]
  calls[(ocr_calls)] --> rule{First model<br/>keeps failing?}
  saved[(app_settings)] --> rule
  check --> rule
  rule -->|yes, not announced yet| alert[email.ocr-alert] --> owner[SUPPORT_EMAIL]
  page[Operations page] --> rule
  rule -->|yes| banner[Warning banner]
```

`maintenance.purge` ([`kinds/maintenance-purge.ts`](../../../packages/core/src/jobs/kinds/maintenance-purge.ts))
deletes data past its retention period, each table in turn:

| Table                     | Deleted                                                                                                                                          | Function                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `receipt_originals`       | 90 days after `created_at`; its file goes to a `storage.delete` job in the same transaction, and the receipt stays                               | `purgeOriginals` (`originals.ts`)             |
| `support_messages`        | 12 months after `closed_at`, or, while a message isn't closed, 12 months after the later of `created_at` and `updated_at` (a reopen restarts it) | `purgeSupportMessages` (`support.ts`)         |
| `step_up_codes`           | 1 day after `expires_at` (a code lives 10 minutes; the send limit counts the last 10 minutes)                                                    | `purgeStepUpCodes` (`step-up/store.ts`)       |
| `jobs`, succeeded         | 30 days after `finished_at`: the Operations page's longest range                                                                                 | `purgeFinishedJobs` (`jobs/retention.ts`)     |
| `jobs`, dead or cancelled | 90 days after `finished_at`: what an admin investigates or re-runs                                                                               | `purgeFinishedJobs`                           |
| `session`                 | 1 day after `expires_at` (its `step_up_codes` cascade)                                                                                           | `purgeExpiredSessions` (`retention.ts`)       |
| `step_up_events`          | 90 days after `created_at`; the lockout reads 15 minutes and the replay check the current TOTP step                                              | `purgeStepUpEvents` (`retention.ts`)          |
| `invitation`              | 30 days after `expires_at`, any status (queries only read `pending` ones)                                                                        | `purgeInvitations` (`retention.ts`)           |
| `verification`            | 1 day after `expires_at` (Better Auth deletes a row only when it reads it, so unopened links and lapsed trusted devices stayed)                  | `purgeVerifications` (`retention.ts`)         |
| `admin_audit_log`         | 2 years after `created_at`                                                                                                                       | `purgeAdminAuditLog` (`retention.ts`)         |
| `app_rate_limits`         | 2 days after `window_start` (the longest window is a day)                                                                                        | `purgeRateLimits` (`workspace.ts`)            |
| `account`, tokens only    | Nulls Google and GitHub tokens on any row that has one (written by an older release during a deploy, or a path the account hooks miss)           | `clearProviderTokens` (`account-security.ts`) |
| `ocr_rounds`, key only    | Nulls `allowance_key` 32 days after `created_at`; quota reads at most the current UTC month. The row stays                                       | `clearAllowanceKeys` (`retention.ts`)         |

Originals go first, so a backlog in another table can't use up the run's 30 s before them.

Each delete repeats its predicate on the locked rows, so a row changed meanwhile (a reopened message, a job an admin
re-ran) is kept. Deleting a finished job frees no idempotency key: keys only dedupe against live jobs, and an email's
provider key starts with `job:<id>`, a random id never reused. The one reader of finished jobs is `enqueueWelcomeEmail`
(welcome a user once ever), so `email.welcome` jobs stay while their user exists; account deletion nulls `user_id` and
they go with the rest. The run's event has `counts` per table. A table whose purge fails (a batch past the statement
timeout) doesn't stop the others: the run goes on, names the failed ones in `failed_tables`, and then fails so the
retry runs them again. Two tables failing in a row (the database is likely down) end the run there, and no batch
starts after 30 s, so a run ends inside the 60 s a drain leaves its last job and the 120 s lease; tables not reached are missing
from `counts`. Some purge columns have no index yet, so those deletes scan; the failure handling above covers a slow one.

It runs once a day. The app has no scheduler of its own, so `drainQueue` (the drain route) first inserts the next day's
run, due 00:00 UTC by the database clock and keyed `maintenance.purge:<that day>`; the key dedupes against the queued
job, so every later drain's insert is a no-op, and keying by the next day stops a second run on the day one finished.
Deletes go 500 rows per statement, at most 20 statements per table a run (10,000 rows); the rest waits for the next
day. Then it queues the day's [orphan sweep](#orphan-sweep): on the attempt that succeeds, or on the last attempt
if none does, so failing attempts don't queue a sweep each. Priority 9, 5 attempts, payload `{}`.

Cancelling a queued `maintenance.purge` doesn't stick: the key is free again, so the next drain queues it again. To stop
it, pause the kind in `/admin/jobs`. After a rollback to a release without the kind, a due `maintenance.purge` job is
never claimed (the old registry doesn't run it) and waits, queued, until the roll-forward.

### Orphan sweep

`storage.orphan_sweep` ([`kinds/storage-orphan-sweep.ts`](../../../packages/core/src/jobs/kinds/storage-orphan-sweep.ts))
finds stored receipt files and [original photos](upload-and-extraction.md#original-photos) that no row points at: an upload whose insert failed or may have committed
(`receipt.ingest_unknown`), or a `storage.delete` job that died.
Each `maintenance.purge` run queues the day's first part for each prefix, `users/` and `originals/`, as its last step,
keyed `storage.orphan_sweep:<day>:<prefix>:0`.

```mermaid
flowchart LR
  purge["maintenance.purge<br/>(daily)"] -->|queues part 0| part["storage.orphan_sweep<br/>part n"]
  part -->|"ListObjectsV2 users/ or originals/,<br/>10 pages of 1,000 keys"| bucket[(Bucket)]
  part -->|"select key from receipts or receipt_originals<br/>where id in (ids from the keys)"| db[(Postgres)]
  part -->|more to list| next["part n+1<br/>startAfter = last key"]
  part -->|"STORAGE_ORPHAN_SWEEP_DELETE=true"| del["storage.delete<br/>(1,000 keys a job)"]
```

- **What counts.** Only keys `receiptObjectKey` (`users/<user>/receipts/<uuid>.<ext>`) and `originalObjectKey`
  (`originals/<uuid>-<nonce>.jpg`) make, whose `LastModified` is
  more than 24 hours ago, so an upload in flight (file stored, row not yet committed) is never touched. A key carries
  its receipt's id and only that row ever points at it, so a primary-key lookup per page decides. Any other key under
  the prefix is counted as `unrecognised` and never deleted.
- **Report-only by default.** The run's event has `counts` (`listed`, `recent`, `referenced`, `unrecognised`,
  `orphaned`, `delete_jobs`, `part`), `flags` (`orphan_delete`, `more`, `capped`) and up to 20 orphaned keys in
  `storage_keys`. With `STORAGE_ORPHAN_SWEEP_DELETE=true` the orphans go to `storage.delete` jobs (no workspace), which
  retry on their own; any other value keeps it report-only.
- **Bounded.** A part lists 10 pages of 1,000 keys, then queues the next part with `startAfter` set to its last key (a
  key, not a continuation token, so a later job can resume). At most 20 parts a day for each prefix (200,000 files); a sweep that
  reaches the cap sets `capped` and starts over the next day.
- **One bucket per database.** A file whose row lives in another database looks orphaned, so staging and production
  must never share a bucket. The managed bucket only: BYOK buckets aren't listed.
- Priority 9, 5 attempts, lease 120 s. Storage not configured is dead at once (`storage-off`); a listing or database
  failure retries.

### Review-reasons recheck

`receipt.recheck` ([`kinds/receipt-recheck.ts`](../../../packages/core/src/jobs/kinds/receipt-recheck.ts))
recomputes every completed receipt's `review_reasons` with no model call (`recheckBatch` in `recheck.ts`; see the
[data model](../data-model.md#receipts-and-the-usage-ledger)). It has no `receipt_id`, so the one-live-job-per-receipt index and the stale
rule don't see it. `drainQueue` queues it once per `RECHECK_VERSION`: an insert keyed `receipt.recheck:<version>` that
is skipped when any job ever had that key (retention keeps each version's first job), checked once per process, so in
practice on the first drain after a deploy. A run does at most 10 batches of 200 and queues the rest as `receipt.recheck:<version>:<last id>`; a retry
starts again from its own cursor, which changes nothing already written. Priority 9, 5 attempts. To run it again for
the same version, re-run its job from `/admin/jobs`.

### File-size backfill

`receipt.file_size_backfill`
([`kinds/receipt-file-size-backfill.ts`](../../../packages/core/src/jobs/kinds/receipt-file-size-backfill.ts)) fills
`receipts.file_bytes` for receipts stored before uploads recorded it, so the [storage cap](billing.md) counts them.
Like the recheck it has no `receipt_id`. On each process's first drain, `drainQueue` queues it keyed
`receipt.file_size_backfill` when a receipt with a stored file has no size and no backfill job is queued or running. So
each deploy picks up rows an older release wrote during the rollout, and a run that died is started again.

- A batch takes up to 100 receipts by id, across every workspace, with a stored file and `file_bytes is null`. It
  HEADs their objects through `Storage.size` (8 at a time, outside any transaction, nothing downloaded), each on its
  own, then one `UPDATE` writes the sizes read `where file_bytes is null`, so an upload's own size is never
  overwritten and a rerun changes nothing.
- An object that can't be read (a 403, a 5xx) is counted in `counts.failed` and left out of the rest of the run, so
  it never holds back the rows after it; the next process's first drain tries it again. A run that read rows but sized
  none fails as retryable.
- A missing object (404) gets `file_bytes = 0` and is counted in the run's `counts.missing`. Every row a batch reads
  gets a value, so the next batch moves on without a cursor.
- A run does at most 5 batches, then checks again for any unsized receipt it didn't fail on (including one written
  during the run) and,
  if there is one, queues a follow-up under the other of its two keys (`receipt.file_size_backfill` and
  `receipt.file_size_backfill:next`): its own key is still live while it runs, and a retry after that enqueue finds
  the follow-up already queued. Priority 9, 5 attempts, lease 120 s. Storage not configured is dead at once
  (`storage-off`); a storage or database failure retries. Its finished jobs follow the usual 30 and 90 days: nothing
  reads them.

## Tables

`jobs` and `job_controls` come from migration
[`0000_baseline.sql`](../../../apps/web/drizzle/0000_baseline.sql); see the [data model](../data-model.md#background-jobs).
