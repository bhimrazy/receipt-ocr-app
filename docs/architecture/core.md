# packages/core

The backend workflow, written as [Effect](https://effect.website) services: receipt ingestion and extraction, the
model chain, quota, the usage ledger, billing, runtime settings, workspace resolution and admin writes. The web app runs these
programs; a future worker would run the same ones.

## Contents

- [Effect in two minutes](#effect-in-two-minutes)
- [Services and layers](#services-and-layers)
- [Public API](#public-api)
- [Key modules](#key-modules)
- [Data flow](#data-flow)
- [Design principles and invariants](#design-principles-and-invariants)
- [How to test it](#how-to-test-it)
- [Common changes](#common-changes)

## Effect in two minutes

If you have not used Effect: an `Effect<A, E, R>` is a description of work that succeeds with `A`, fails with a typed
error `E`, and needs services `R` to run. Nothing happens until a runtime runs it.

- **Services** are declared with `Context.Tag` (for example `ReceiptRepo`) and provided by a **Layer**
  (`ReceiptRepo.Live`).
- **Errors** are classes made with `Data.TaggedError`, so a caller can switch on `error._tag`.
- `Effect.gen(function* () { ... })` reads like async code: `yield*` an effect to get its value.

The web app builds one runtime from `AppLayer` ([`lib/runtime.ts`](../../apps/web/lib/runtime.ts)) and runs programs
with `runtime.runPromise` or `runPromiseExit`.

## Services and layers

```mermaid
flowchart TD
  app[AppLayer]
  repo[ReceiptRepo.Live]
  storage[Storage.Live]
  ocr[Ocr.Live]
  settings[Settings.Live<br/>30 s cache]
  db[Db.Live<br/>Drizzle pool]
  billing[Billing.Live<br/>Paddle webhooks, portal]

  app --> repo
  app --> billing
  billing -- needs --> db
  app --> storage
  app --> ocr
  repo -- needs --> db
  ocr -- "reads chain from" --> settings
  settings -- needs --> db
```

| Service                                                                        | Provides                                                                                                                         |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `Db` ([`services.ts`](../../packages/core/src/services.ts))                    | The Drizzle client and `use(query)`, which turns a rejected query into `DbError`                                                 |
| `Storage` ([`services.ts`](../../packages/core/src/services.ts))               | `put`, `get`, `remove`, `signedUrl` over [packages/storage](storage.md). Reads `S3_*` per call                                   |
| `ReceiptRepo` ([`repository.ts`](../../packages/core/src/repository.ts))       | Every receipt query and write, all scoped to a workspace                                                                         |
| `Ocr` ([`ocr.ts`](../../packages/core/src/ocr.ts))                             | `extract(file)` runs the chain; `ready` fails with `NotConfigured` when no model can run                                         |
| `Settings` ([`settings.ts`](../../packages/core/src/settings.ts))              | Plan limits, the OCR chain and whose originals are kept, from `app_settings`, cached 30 s; `save` with audit                     |
| `Billing` ([`billing/service.ts`](../../packages/core/src/billing/service.ts)) | `receiveWebhook` (verify, parse, store, enqueue) and `portalLinks`. Off (`NotConfigured`) unless every `PADDLE_*` setting is set |

`AppLayer` in [`index.ts`](../../packages/core/src/index.ts) wires them: `Settings` and `Db` are provided once and
shared, so there is one pool and one settings cache per process.

## Public API

Everything is exported from `@receipt-ocr/core`. Import-free entry points for client components:
`@receipt-ocr/core/plans` (plan defaults), `@receipt-ocr/core/upload-limits` (size and type limits),
`@receipt-ocr/core/receipt-fields` (receipt date and currency bounds) and `@receipt-ocr/core/review-reasons` (the review
checks). The Bikram Sambat calendar is its own package, [`packages/calendar`](../../packages/calendar).

| Area        | Exports                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pipeline    | `ingestUpload`, `runExtraction`, `settleFailure`, `claimRetry`, `deleteReceipts`, `deleteReceipt`, `purgeReceiptFiles`, `getReceiptWithImage`                                                 |
| Jobs        | `JobQueue`, `enqueueJob`, `tick`, `drainOnce`, `runWorkerLoop`, `cancelJob`, `JOB_REGISTRY`, `receiptExtract`, `backoffMs`, job errors                                                        |
| Billing     | `Billing`, `workspacePlan`, `accountPlan`, `workspaceCreationCheck`, `isEntitled`, `workspaceBilling`, `loadCheckoutConfig`, `applyBillingEvent`, `verifyPaddleSignature`, `parsePaddleEvent` |
| Quota       | `quotaLimits`, `allowanceKeys`, `mailboxKey`, `checkQuota`, `enforceQuota`, `quotaGate`, `decideQuota`, `quotaMessage`                                                                        |
| Usage       | `countUsage`, `lockQuota`, `receiptCalls`, `receiptsReadSince`                                                                                                                                |
| Workspace   | `listMemberships`, `pickMembership`, `ensurePersonalWorkspace`, `countWorkspaceReceipts`, `hitRateLimit`, `parseWorkspaceName`, `personalWorkspaceName`                                       |
| Admin       | `deleteWorkspace`, `prepareUserDeletion`, `setMemberRole`, `removeMember`, `cancelInvitation`, `setUserPlan`, `recordAudit`                                                                   |
| Admin reads | `adminOverview`, `listUsers`, `userDetail`, `listWorkspaces`, `workspaceDetail`, `listAudit`, `findUser`, `findWorkspace`                                                                     |
| Settings    | `Settings`, `providerAvailability`, `planTableSchema`, `ocrRoutingSchema`                                                                                                                     |
| Connections | `checkConnections`, `checkAiProviders`, `checkStorage`, `checkChainProviders`: on-demand status checks for Admin → Settings → Connections (statuses only, rate-limited, audited)              |
| Groups      | `listGroups`, `createGroup`, `updateGroup`, `deleteGroup`, `addReceiptsToGroup`, `removeReceiptsFromGroup`, `groupsOfReceipt`, `canManageGroup`, the schemas and limits in `group-rules.ts`   |
| Errors      | `InvalidInput`, `NotFound`, `Forbidden`, `StepUpRequired`, `Conflict`, `QuotaExceeded`, `NotConfigured`, `DbError`, `StorageError`, `OcrError`                                                |

## Key modules

| File                                                                                           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`pipeline.ts`](../../packages/core/src/pipeline.ts)                                           | The two stages (ingest, extract), retry claim, delete, and building `ocr_calls` rows                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`repository.ts`](../../packages/core/src/repository.ts)                                       | `ReceiptRepo`: scoped reads, insert under quota, complete and fail under the attempt guard, staleness                                                                                                                                                                                                                                                                                                                                                                                                                      |
| [`extraction-fields.ts`](../../packages/core/src/extraction-fields.ts)                         | `storedExtraction`: a reply from any prompt version to the stored row and items (printed dates resolved, bill number dropped when it is the PAN, review reasons, item positions). Pure; the repository and the OCR benchmark share it                                                                                                                                                                                                                                                                                      |
| [`jobs/`](../../packages/core/src/jobs)                                                        | The job queue: store and claim SQL, `tick`, the `receipt.extract` kind ([Background jobs](flows/jobs.md))                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [`ocr.ts`](../../packages/core/src/ocr.ts)                                                     | `runChain`: shared deadline, per-step timeout, which failures fall back                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [`ocr-health.ts`](../../packages/core/src/ocr-health.ts)                                       | Whether the first model in the chain keeps failing, from `ocr_calls`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`billing/`](../../packages/core/src/billing)                                                  | Paddle adapter (signature, event parsing, portal session), provider-neutral event types, entitlement rules, `Billing` service and the apply step ([Billing](flows/billing.md))                                                                                                                                                                                                                                                                                                                                             |
| [`quota.ts`](../../packages/core/src/quota.ts)                                                 | Turning usage counts into a verdict and a user-facing message                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| [`storage-quota.ts`](../../packages/core/src/storage-quota.ts)                                 | The storage cap: the exact per-workspace sum of `receipts.file_bytes`, the verdict and its message. Unlike scans it counts what is kept, so deleting receipts makes room                                                                                                                                                                                                                                                                                                                                                   |
| [`usage.ts`](../../packages/core/src/usage.ts)                                                 | The ledger's counting rules in SQL, the user, workspace and Free allowance advisory locks, rollups for usage pages                                                                                                                                                                                                                                                                                                                                                                                                         |
| [`settings.ts`](../../packages/core/src/settings.ts)                                           | Zod schemas for plan limits and the chain, the cached loader, `save`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`plans.ts`](../../packages/core/src/plans.ts)                                                 | Plan defaults, per workspace (Free 50 a month, 20 a day and a 300 a day pool; Pro 500 a month and 200 a day), `FREE_FAILED_ROUNDS = 5`                                                                                                                                                                                                                                                                                                                                                                                     |
| [`files.ts`](../../packages/core/src/files.ts)                                                 | Magic-byte sniffing and upload validation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [`workspace.ts`](../../packages/core/src/workspace.ts)                                         | Scope resolution, personal workspace creation, a fixed-window rate limiter                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [`admin.ts`](../../packages/core/src/admin.ts), [`audit.ts`](../../packages/core/src/audit.ts) | Admin writes with their audit row in one transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`admin-queries.ts`](../../packages/core/src/admin-queries.ts)                                 | Reads for the admin pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [`groups.ts`](../../packages/core/src/groups.ts)                                               | Receipt groups: CRUD, bulk membership, permission checks, limits under a per-workspace lock                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [`email-change.ts`](../../packages/core/src/email-change.ts)                                   | `forgetEmailProofs`: what an email change ends (emailed links, unused step-up codes, emailed-code step-ups), `isEmailOf`, and `findEmailChange`, the two users an email-change link is about                                                                                                                                                                                                                                                                                                                               |
| [`invitations.ts`](../../packages/core/src/invitations.ts)                                     | `usableInvitations`: which pending invitations could still be sent by their inviter (role and ban), for accepting one and for listing them                                                                                                                                                                                                                                                                                                                                                                                 |
| [`group-rules.ts`](../../packages/core/src/group-rules.ts)                                     | Group palette, limits, Zod schemas and types; no database code, so the browser imports it too                                                                                                                                                                                                                                                                                                                                                                                                                              |
| [`receipt-fields.ts`](../../packages/core/src/receipt-fields.ts)                               | `parseReceiptDate` and `parseCurrency`, matching the `receipts` checks: a real ISO day from 2000 on, a three-letter code, else null. `parseAmountField` and `parseCurrencyField` read a typed value or say what is wrong with it, for the PATCH body and the editor alike; `parseQuantity` does the same for an item quantity, where `0,750` is 0.75 and not 750. The repository refuses a date past the upload day + 1 on edit. Client-safe, so the editor imports the bounds too                                         |
| [`review-reasons.ts`](../../packages/core/src/review-reasons.ts)                               | `reviewReasons()` and `totalsMismatch()`: the one place "needs review" is decided, at completion and on edit. `totalsGap()` is the totals check: the closest sum the total could match, and the gap to it. The receipt page and its edit form show its numbers, so they can't disagree with the flag. `linesCheck()` says whether the lines alone add up to the subtotal or total. `lineNeedsCheck()` marks a line whose quantity × unit price isn't its amount, beyond rounding. The checks card renders the stored codes |
| [`receipt-patch.ts`](../../packages/core/src/receipt-patch.ts)                                 | `parseReceiptPatch`: the PATCH body as a `ReceiptPatch` (zod), with typed amounts (`12,50`, `1.234,56`), the lines and version beside it, and a 400 message for anything it can't read                                                                                                                                                                                                                                                                                                                                     |
| [`item-edits.ts`](../../packages/core/src/item-edits.ts)                                       | `editedItems`: the rows that replace a receipt's lines on a save, and how many were changed, added or removed                                                                                                                                                                                                                                                                                                                                                                                                              |
| [`config.ts`](../../packages/core/src/config.ts)                                               | `DATABASE_URL`, `S3_*`, `OCR_DAILY_CAP` via Effect `Config`. `EnvConfigLive`, part of the app layer, reads the environment live and keeps a blank value apart from an unset one: Effect's default provider does neither                                                                                                                                                                                                                                                                                                    |
| [`errors.ts`](../../packages/core/src/errors.ts)                                               | The typed errors. One with a `cause` extends `TaggedErrorWithCause`, which keeps the cause (query values, receipt text) out of printed errors                                                                                                                                                                                                                                                                                                                                                                              |
| [`analytics/spend.ts`](../../packages/core/src/analytics/spend.ts)                             | Home dashboard: one grouping-sets SQL statement per view, scoped to the workspace and to completed receipts (`receipts_org_created_at_idx`, base CTE materialized). Amounts are per currency and never summed across currencies; range presets with previous period, top 10 plus other for categories and merchants, 12 months, this month against last. `time-buckets.ts` and `dates.ts` are shared with the admin Operations charts                                                                                      |

## Data flow

The receipt lifecycle, as `receipts.status` sees it. A row is inserted straight into `processing`; `uploaded` exists
in the enum but the current code never writes it.

```mermaid
stateDiagram-v2
  [*] --> processing: ingestUpload (round 1)
  processing --> completed: complete() by the current attempt
  processing --> failed: its job is dead or cancelled (settleFailure)
  processing --> failed: no live job after 12 min (read as stale)
  failed --> processing: claimRetry (round 2 or 3)
  completed --> [*]
  failed --> [*]: 3 rounds used
```

"Stale" is computed when reading, not written: a row still `processing` 12 minutes after `updated_at` with no live
job (none, or an orphaned one, see [Background jobs](flows/jobs.md#orphaned-jobs)) is shown as `failed` with a "took
too long" message and can be retried (`STALE_AFTER_MS` in [`jobs/live.ts`](../../packages/core/src/jobs/live.ts)).
While its job is queued or running, a receipt reads as `processing` however long it waits.

The full sequences are in [Upload, extraction and result](flows/upload-and-extraction.md) and [Retry](flows/retry.md).

## Design principles and invariants

**Workspace scoping on every query.** `ReceiptRepo` builds every `where` from `inScope` (id and `organization_id`) or
`filterWhere` (always `organization_id`). Writes by users go through `writable`, which also requires
`user_id = caller` unless the caller's workspace role is `owner` or `admin` (`canManageAnyReceipt` splits on commas
and fails closed; roles are written exactly as `owner`, `admin` or `member` since `assertWorkspaceRole` guards every
write in Better Auth). A receipt whose uploader was
deleted (`user_id` null) can only be changed by an owner or admin. Non-UUID ids return "not found" before reaching
Postgres.

**Two stages, the second by id only.** `ingestUpload` validates, stores, inserts and enqueues the `receipt.extract`
job in the same transaction. `runExtraction` (one attempt) takes only a receipt id, scope and round and loads
everything else from the database and the bucket, so any runner of the [job queue](flows/jobs.md) can call it. It
records each attempt's calls and never marks the receipt failed; the job's final-failure hook does that through
`settleFailure`.

**The attempt guard.** `complete` and `fail` update only where `status = 'processing'` and `attempts` equals the round
that started the work (`currentAttempt`). A run that lost a race (the receipt was retried, deleted, or already
finished) matches no row and writes nothing to `receipts`.

**Quota ledger semantics.** In plain terms: each round is counted against the plan of its workspace, and the count
comes from a log of every attempt that is never edited or deleted. Usage is counted from `ocr_rounds` and `ocr_calls`
([`usage.ts`](../../packages/core/src/usage.ts)). `ocr_rounds.plan` records the plan the round drew from. Every limit, its
default, how it is counted and the check order are in the single
[Plans and limits table](flows/billing.md#plans-and-limits); in short:

| Window                           | Counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A workspace's UTC day and month  | Rounds of the workspace's plan in that workspace, whoever uploaded them, plus the uploader's own rounds of that plan whose workspace was deleted (only those without an `allowance_key`), plus on Free every round with the workspace owner's `allowance_key` (Free 20 a day and 50 a month, Pro 200 and 500): distinct receipts with a successful call, plus rounds still in flight (their job is live, or no calls yet and under 12 minutes old), plus finished failed paid rounds beyond the first 5 per window |
| Free pool, UTC day               | Every `free` round started by anyone, failed ones included (default 300)                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A user's last 60 seconds         | Every round started, failed or not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Global UTC day (`OCR_DAILY_CAP`) | Every round started by anyone, plus every automatic retry attempt that called a model; only counted when the cap is set                                                                                                                                                                                                                                                                                                                                                                                            |

- A round row is written when the upload or retry is accepted, in the same transaction as the quota check, under
  `pg_advisory_xact_lock(7301, hashtext(user_id))` and, on a workspace-scoped plan, the workspace lock
  `pg_advisory_xact_lock(7302, hashtext(organization_id))` taken second, and on Free the owner's allowance lock
  `pg_advisory_xact_lock(7308, hashtext(allowance_key))` third (`lockQuota`). Always in that order, so two uploads
  can't deadlock. Parallel uploads by one user, by members of one workspace, or to one owner's Free workspaces queue
  on those locks, so a burst can't all pass the check. The Free pool and the
  global cap take no lock and can overshoot by the number of uploads in flight.
- Call rows are written when each attempt ends (with `complete` on success, on their own after a failed attempt),
  priced at write time and never recomputed. An attempt that failed before any model ran gets one row with a null
  model and zero cost.
- Automatic retries reuse their round: they add `ocr_calls` rows (`job_attempt` 2 to 4), never `ocr_rounds` rows.
- Deleting a receipt does not delete ledger rows (no foreign key on `receipt_id`). Deleting a workspace or user sets
  their ids to null. Nothing refunds quota.
- The route also runs a read-only check (`enforceQuota`) before storing the file, to refuse early. The check under the
  lock is the one that counts.
- **One Free allowance per owner.** `workspacePlan` also returns the address of the workspace's longest-standing owner.
  [`free-allowance.ts`](../../packages/core/src/free-allowance.ts) reduces it to its mailbox (no `+tag`; for Gmail no
  dots either) and keys it with HMAC-SHA-256 under a subkey of each configured auth secret, current first. A new round
  stores the first key; counting matches all of them, so a rotated secret keeps the count. Rounds without a key (Pro,
  or from before migration `0017`) count by workspace, or by uploader once the workspace is deleted; a keyed one counts
  for its owner only. `UsageCounts.elsewhere` says, for the day and the month, whether part of the count was made in
  another workspace, and the messages then say so. The keys are never logged.
  - Known: after using all 50 Free scans and upgrading, an owner's second workspace starts at its limit until the 1st.
  - Known: a member who is made the only owner of a Free workspace has its new scans counted in their own allowance,
    until they hand it back or leave.
- The plan comes from `workspacePlan` (read from the database on each upload), not from the user.

**Chain and fallback.** `runChain` in [`ocr.ts`](../../packages/core/src/ocr.ts):

- The active chain is the saved chain filtered to steps that are enabled and whose provider has a key.
- All steps share a 50 s deadline (`OCR_DEADLINE_MS`), well under the receipt job's 90 s lease. Each step gets
  `min(step.timeoutMs, time left)`, and no step starts with under 2 s left. On the job attempt after a timeout
  (`extendFirstStep`) the first step gets the whole deadline.
- Inside one step the AI SDK retries once (`STEP_MAX_RETRIES = 1`).
- `timeout`, `rate-limited`, `provider-error`, `not-configured`, `refused`, `unsupported-file` and `invalid-output`
  fall through to the next model (a weaker model's output can break the schema where the next one does not).
  `bad-image` stops the chain: the image is the problem, and another model would cost another call.
- Every attempt, successful or not, is returned with its kind, latency and usage, and becomes an `ocr_calls` row.

**A first model that keeps failing.** The fallback hides it from users, so
[`ocr-health.ts`](../../packages/core/src/ocr-health.ts) reads it from `ocr_calls` for the owner's email
([`ocr.model_check`](flows/jobs.md#other-job-kinds)) and the Operations warning. It counts calls to the chain's current
first model, in first place, since the model last read a scan, the OCR settings were last saved, or 90 days ago,
whichever is latest. It is failing when at least 3 different receipts failed over at least 6 hours. The most common
kind decides the rest:

| Kind                                   | The 6 hours run from the first failure to | Also needs                                                    |
| -------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| `not-configured`                       | now: it stays broken until someone acts   |                                                               |
| `provider-error`, `rate-limited`       | the last failure                          |                                                               |
| `timeout`, `refused`, `invalid-output` | the last failure                          | 2 different users: one person's unusual files can cause these |

- **Low traffic:** nothing is a rate, so three scans in two weeks are enough, and so is one burst with a dead key.
- **No false alarm:** a retried photo is one receipt; an outage or 429 burst under 6 hours is too short; a cooling
  provider isn't called, so it has no rows; `bad-image` and `unsupported-file` blame the file and count neither way.
- **End:** the first scan the model reads, or saving the OCR settings.
- **Not covered:**
  - a first model that still reads some scans ("Failed calls by kind" on the Operations page shows those);
  - no traffic: a key that dies is noticed only once three scans have failed on it;
  - a dead key on a fallback model, which matters only when the first model fails;
  - a key removed from the environment: the chain skips that model, so the next one counts as first;
  - `timeout`, `refused` or `invalid-output` while only one person is scanning.

**Settings fail closed.** A missing `app_settings` row means the code defaults; an unreadable one the last value the
process read, then what is still safe of the row, then the defaults. Never "unlimited". See [Settings cache](flows/settings-cache.md).

**Admin writes are atomic with their audit row.** `transact` runs the change and `insertAudit` in one transaction;
throwing `Conflict`, `NotFound` or `InvalidInput` inside rolls it back. Member changes lock all member rows of the
workspace (`FOR UPDATE`) so the "at least one owner" check can't race another admin.

**Files after rows.** Deletes remove database rows first and stored objects afterwards. Every delete path enqueues
`storage.delete` jobs with the object keys in the transaction that deletes the rows, so the files go if and only if
the rows did; the job retries until the bucket answers. A user's delete (one receipt or many, `ReceiptRepo.removeMany`)
queues one job (a second when [original photos](flows/upload-and-extraction.md#original-photos) take it past 1,000 files). A workspace delete (`deleteWorkspace`: the owner through Better Auth or an admin) and account deletion
(`prepareUserDeletion`, for the workspaces only that user belongs to) first run their checks, then delete the
receipts in transactions of 1,000 (`MAX_BULK_DELETE`), each queueing its files' job, so a full workspace never has to
cascade through every receipt and item in one statement under the 10 s timeout. The checking transaction locks the
organization rows, deletes their pending invitations (so none is accepted mid-batch) and, for an admin, writes a
`<action>_started` audit row with the receipt count, so batches never commit unaudited. The final transaction checks
again, locks the organization rows so no receipt is added meanwhile, queues the files of any receipt that landed
between batches and deletes the workspace. Account deletion deletes the workspaces the first check found solo even if
someone joined during the batches, rather than leave them emptied; a refusal there (a subscription that started
charging, a co-owner who stepped down) leaves the account with its receipts already gone and the started row as the
record. On ingest, the just-stored object is removed whenever the insert can't have
committed: a quota refusal, or any failure before the transaction's last statement finished. A failure while
committing (`DbError.atCommit`) keeps the object unless Postgres answered with a SQLSTATE outside class 08 (a
rollback); a timeout, a lost socket or a pooler's connection error may have committed, so `receipt.ingest_unknown`
logs the receipt id for a sweep. The daily [orphan sweep](flows/jobs.md#orphan-sweep) finds files that any of these
paths left behind (report-only until `STORAGE_ORPHAN_SWEEP_DELETE=true`). Better Auth's `beforeDeleteOrganization`
hook (`apps/web/lib/auth.ts`) runs `deleteWorkspace` itself, so the rows and the jobs commit together; Better Auth's own
delete then finds nothing left.

## Receipt groups

A group is a named collection of receipts in a workspace; a receipt can be in several
([data model](data-model.md#receipt-groups)).

- **Who may do what.** Any member lists groups, creates them and adds or removes receipts (anyone's). Renaming,
  recolouring and deleting is for the group's creator and the workspace's `owner` and `admin` roles
  (`canManageGroup`, which fails closed like `canManageAnyReceipt`). Refusals are `Forbidden` (HTTP 403). A group whose
  creator was deleted can only be managed by owners and admins. Deleting a group never deletes receipts.
- **Scoping in SQL.** Every query filters on `organization_id`. A bulk add inserts with `insert ... select` from
  `receipts` joined to `receipt_groups` on `organization_id`, so ids from another workspace are counted as
  `notFound` and never linked. A group from another workspace is `NotFound`.
- **Limits.** `MAX_GROUPS_PER_WORKSPACE` (100) and `MAX_GROUPS_PER_RECEIPT` (20). Every group write takes a
  per-workspace advisory lock (namespace `7302`), so the counts and the case-insensitive name check can't be raced.
  A bulk add skips receipts already in 20 groups and reports them as `atLimit` instead of failing the call.
- **Input.** Names are trimmed, inner whitespace collapsed, 1 to 60 characters, no control or format characters
  (bidi overrides, zero-width). Colours come from `GROUP_COLORS`. Bulk calls take 1 to 100 UUIDs, deduplicated. Core
  validates with the same Zod schemas the routes use.
- **History and export.** `ReceiptFilters.groups` matches receipts in any of the given groups; `exportRows` adds the
  receipt's group names.
- **Search.** `ReceiptFilters.q` matches part of the merchant, file name, bill number or a group's name, or the exact
  total (`searchAmount`). It lives in `filterWhere`, so the list, "select all that match", export and bulk delete pick the
  same receipts; `exportRows` then leaves out failed and unfinished scans and counts them. No index serves it: it reads the workspace's
  rows, about 32 ms at 20,000 receipts (measured 2026-12-29).
- **Audit.** Group changes are workspace actions, not platform admin actions, so they write no `admin_audit_log` rows.

## How to test it

| What                                      | Command                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Unit tests (`*.test.ts`, mocked services) | `bun run test`                                                                                        |
| Against Postgres and RustFS               | `bun run --filter @receipt-ocr/core test:int` with `DATABASE_URL` and `S3_*` set to a throwaway stack |

Unit tests provide fake layers (for example [`pipeline.test.ts`](../../packages/core/tests/pipeline.test.ts),
[`ocr.test.ts`](../../packages/core/tests/ocr.test.ts) with a test clock). The integration suites
[`receipts.int.test.ts`](../../packages/core/tests/receipts.int.test.ts) and
[`admin.int.test.ts`](../../packages/core/tests/admin.int.test.ts) run real transactions, locks and cascades; CI runs
them in the e2e job.

## Common changes

### Add a receipt query

Add a method to the `ReceiptRepo` tag type and its `Live` implementation. Start the `where` from `inScope`,
`filterWhere` or `eq(receipts.organizationId, scope.organizationId)`. For a user-initiated write, use `writable`.

### Change a quota rule

Change `roundOutcomes` (what each round is: counted, a paid failure) or `usedOf` (how a window adds them up) in
[`usage.ts`](../../packages/core/src/usage.ts), and the decision in `decideQuota`
([`quota.ts`](../../packages/core/src/quota.ts)). Keep counting from the ledger, not `receipts`, and keep each round's
calls read through the LATERAL aggregate, so the plan probes the round's calls and never scans the platform's. Update
[`quota.test.ts`](../../packages/core/tests/quota.test.ts), [`usage.int.test.ts`](../../packages/core/tests/usage.int.test.ts),
the receipts integration test, and the table above.

### Add a failure kind that should fall back

Add it to `OCR_FAILURE_KINDS` in [packages/ai](ai.md), to `OCR_CALL_STATUSES` in packages/db (a migration, because of
the `CHECK` constraint), and to `FALLBACK_KINDS` in [`ocr.ts`](../../packages/core/src/ocr.ts) if another model is
worth trying.

### Add an admin write

See [Admin actions](flows/admin-actions.md#add-an-admin-action).
