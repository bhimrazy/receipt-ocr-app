# Settings cache

Three settings can be changed at runtime from **Admin → Settings**, without a deploy:

| Key         | Holds                                                                                                                                                | Code default                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `plans`     | Per plan: workspaces a user may own, members, storage, receipts per month, per UTC day and per minute, images per upload batch (`batchMax`, 1 to 20) | `DEFAULT_PLANS` in [`plans.ts`](../../../packages/core/src/plans.ts): Free 50 receipts a month and 20 a day, Pro 500 and 200 |
| `ocr`       | The model chain: up to 5 steps, each with a model, on/off and a timeout                                                                              | Claude Haiku 5.5, Gemini 3.5 Flash-Lite, Qwen 3.8 27B on Groq (or only `fixture` when `OCR_PROVIDER=fixture`), 30 s each     |
| `originals` | Whose [original photos](upload-and-extraction.md#original-photos) are kept: `off`, `admins` (workspaces an administrator owns) or `everyone`         | `off`                                                                                                                        |

They are JSON rows in `app_settings`, read and written by the `Settings` service in
[`settings.ts`](../../../packages/core/src/settings.ts).

## Reading

```mermaid
flowchart TD
  caller["Ocr.extract, workspacePlan,<br/>admin pages"] --> cache{"Cached in this process<br/>less than 30 s ago?"}
  cache -- yes --> value[Snapshot]
  cache -- no --> load[SELECT * FROM app_settings]
  load -- "row valid (Zod)" --> value
  load -- "row missing" --> defaults[Code defaults]
  load -- "row invalid" --> bad["Log settings.invalid_row (error),<br/>use what the table below says"]
  load -- "database error" --> err["Log settings.load_failed,<br/>last values read, else defaults"]
  defaults --> value
  bad --> value
  err --> value
```

- The cache is `Effect.cachedInvalidateWithTTL(load, "30 seconds")`, one per server process (it lives in the
  `ManagedRuntime`). On Vercel each warm function instance has its own.
- A failed load is cached like a successful one, so during a database outage the last values this process read (the
  defaults, if it has read none) are served for up to 30 s before the next attempt.
- `originals` is the exception: whenever its row can't be read, for either reason, no originals are kept.
- Defaults are never "unlimited". An unknown plan id gets the default plan's limits (`policyFor`).
- The web app's `getPlanTable()` ([`lib/plan-limits.ts`](../../../apps/web/lib/plan-limits.ts)) wraps the read in a
  3 s timeout and also falls back to the defaults.

### A saved row that can't be read

A release that adds a field without a default, a model taken off the list or a hand-edited row can leave a row that no
longer parses. Each load from the database then logs `settings.invalid_row` at error level: `kind` is the key,
`settings.source` what is used instead, `settings.invalid_paths` the fields that failed, never a value. That is at most
once per key and process every 30 s (a save reloads sooner), and Sentry gets one event per process every 6 hours.
**Admin, Settings** also says so above the form, which can then be saved unchanged to replace the row. What is used,
first that applies:

| Key         | In use                                                                                     | Why                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `plans`     | The last limits this process read, else the defaults                                       | The last read ones are the admin's. The defaults are finite; saved and default numbers aren't mixed, as limits depend on each other |
| `ocr`       | The last chain this process read, else the saved steps that still parse, else the defaults | A step stands alone, so the readable ones are still the admin's choice. A default model the row turns off stays off                 |
| `originals` | Off                                                                                        | Photos are kept only on a readable yes                                                                                              |

A process started by the release that broke the row has read nothing before, so it gets the second choice. Give every
new field of a stored schema a default; `settings.test.ts` parses rows as saved today.

## Saving

```mermaid
sequenceDiagram
  autonumber
  participant A as Admin
  participant SA as saveOcrAction / savePlansAction / saveOriginalsAction
  participant S as Settings.save
  participant DB as Postgres

  A->>SA: new value
  SA->>S: save(key, value, actor)
  S->>S: Zod validate (for ocr: a step on, keys present)
  S->>DB: BEGIN, SELECT value FOR UPDATE
  S->>DB: UPSERT app_settings
  S->>DB: INSERT admin_audit_log settings.{key} { from, to }
  S->>DB: COMMIT
  S->>S: invalidate this process's cache
  SA->>SA: revalidatePath for admin, app and pages that print limits
  SA-->>A: ok
```

Validation rules:

- Plans: counts are whole numbers from 1 to a cap; the per-minute limit can't exceed the daily one.
- Original photos: one of the three audiences.
- OCR chain: 1 to 5 steps, each model on the allowlist (`OCR_MODELS`) and listed once, timeouts 5 to 50 s, at least
  one step enabled, and no enabled step whose provider has no API key on the server.

## How long a change takes to apply

| Where                                                                                                     | When the new value is used                              |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| The process that saved it                                                                                 | Immediately (its cache is invalidated)                  |
| Other processes or function instances                                                                     | Within 30 s, on their next read after the cache expires |
| Cached pages that print plan limits (`/pricing`, `/sign-in`, `/sign-up`, password pages, invitation page) | After `revalidatePlanCopy()` regenerates them           |

A workspace's plan (Free or Pro) is not cached either: `workspacePlan`
([`service.ts`](../../../packages/core/src/billing/service.ts)) reads the workspace's subscription and its
owner's `user.plan` from the database on every upload and retry, so a webhook or an admin's plan change applies on the
next request. See [Billing](billing.md).
