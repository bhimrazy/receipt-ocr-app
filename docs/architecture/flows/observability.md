# Observability: wide events

Every unit of work writes **one** JSON line, a wide event, when it finishes: an API request, a server render of an
`/app` or `/admin` page, a job attempt and a queue tick. Code adds facts to the current event instead of writing lines
of its own. The schema, the redaction allowlist, tail sampling and the logger all live in
[`packages/core/src/telemetry`](../../../packages/core/src/telemetry), so core, the web app and a future worker write the
same events. The decision behind this (OTLP as the only transport, Axiom as the default destination) is in the
[observability plan](../../archive/plans/2026-11-06-observability.md#decided-owner-2026-11-06).

## Where events come from

```mermaid
flowchart LR
  subgraph web[apps/web]
    route["withRequestEvent<br/>(every route handler)"]
    page["logPageRender<br/>(every /app and /admin page)"]
    onerr["onRequestError<br/>(instrumentation.ts)"]
    other["logger.info / logger.error<br/>(standalone notices)"]
  end
  subgraph core[packages/core]
    runner["job runner<br/>job.attempt, job.tick"]
    deep["pipeline, settings, admin<br/>annotateEvent, Effect.log*"]
  end
  email["packages/email<br/>log sink"]
  fmt["formatEvent<br/>sample, then allowlist"]
  out[("stdout / stderr<br/>JSON lines")]
  otlp[("OTLP/HTTP endpoint<br/>Axiom by default")]
  sentry[("Sentry<br/>one issue per event name")]

  route -- "runRoute: withWideEvent" --> deep
  runner -- "withWideEvent" --> deep
  deep -- "fields, notices" --> route
  deep -- "fields, notices" --> runner
  onerr -- "error by request id" --> page
  route --> fmt
  page --> fmt
  runner --> fmt
  other --> fmt
  email --> fmt
  fmt --> out
  fmt -. "only when OTEL_EXPORTER_OTLP_ENDPOINT is set<br/>batched, flushed in after()" .-> otlp
  fmt -. "error level and dead jobs,<br/>only when SENTRY_DSN is set" .-> sentry
```

| Event                              | Unit          | Written by                                                                | Sampled when routine                      |
| ---------------------------------- | ------------- | ------------------------------------------------------------------------- | ----------------------------------------- |
| `receipt.upload`, `receipt.retry`… | `request`     | [`withRequestEvent`](../../../apps/web/lib/http.ts), one per API request  | polls, health, session reads, group reads |
| `page.render`                      | `page`        | [`logPageRender`](../../../apps/web/lib/page-event.ts), in `after()`      | every successful render                   |
| `job.attempt`                      | `job_attempt` | [`runner.ts`](../../../packages/core/src/jobs/runner.ts), claim to settle | never                                     |
| `job.tick`                         | `job_tick`    | `runner.ts`, one per drain                                                | idle ticks                                |
| `request.error`                    | `log`         | `onRequestError`; a failed render is also folded into its `page.render`   | never                                     |
| `email.*`, `health.not_ready`, …   | `log`         | standalone notices outside any unit                                       | never                                     |

`job.attempt` replaced `job.run`. It carries the queue wait (`queue.wait_ms`, by the database clock), the outcome,
the OCR model, calls, tokens and cost, and per-step `timings_ms` (`storage.get`, `ai.extract`, `db.complete`). The
request that triggered the run passes its `request_id` and `trigger` (`upload`, `retry`, `poll`, `drain`), so one id
finds a request and every job attempt it caused. Healthy `health.live` and `health.ready` answers aren't written at
all (`skipEvent`): an uptime pinger would otherwise be the largest line in the logs; a failing check always is.

## The schema is the allowlist

[`schema.ts`](../../../packages/core/src/telemetry/schema.ts) lists every key and the kind of value it may hold.
[`sanitize`](../../../packages/core/src/telemetry/redact.ts) runs inside `formatEvent`, before any sink:

- Unknown keys are dropped at any depth; their paths (never their values) go in `dropped_fields`.
- `uuid` values (`receipt_id`, `group_id`, `job_id`, `request_id`) must be UUIDs; `id` values (Better Auth user and
  workspace ids, worker ids) must look like ids (no `@`, no spaces); `token` values like our own codes; `route` values
  lose any query string or hash. Only the schema's own keys count, so `constructor`, `toString` and `__proto__` are
  unknown keys, and map keys that touch a prototype are dropped. Maps and lists are filtered entry by entry and capped (32 keys, 20 items).
- Secret denylist ([`secrets.ts`](../../../packages/core/src/telemetry/secrets.ts)): before an `id`, `token`, `route`,
  `tokens` or `token_map` value is accepted, it is accepted by the allowlist first (so the check never scans long input) and then checked against known secret shapes (Gemini `AIza`, `sk-` keys
  incl. Anthropic, Resend `re_`, 32/40/64-char hex, Google OAuth `GOCSPX-`, AWS `AKIA` key ids, JWTs, Postgres URLs with a password, `Bearer`, GitHub and Vercel
  tokens, private-key PEM headers). A match is written as `[redacted:secret]` and counted in `redacted_secrets`, never
  the value. A 64-hex digest is redacted too: no field logs a file hash, and a new one needs a deliberate kind. A canary
  test pushes every shape through `logger` and `annotateEvent`.
- Only plain objects are walked: an `Error`, a `Map` or a class instance in a group is dropped whole.
- Logging never breaks the work it describes: `logger.emit` and `errorFields` catch their own failures (a throwing
  getter becomes `log.failed` or `error.type: "Unreadable"`).
- Errors are described by [`errorFields`](../../../packages/core/src/telemetry/redact.ts): the tagged error's `type`
  and `kind`, the cause's class and a Postgres SQLSTATE. Never the message or stack, because provider and Drizzle
  messages embed receipt data and bound `params:`.

There is no field for an email, an IP, a user agent, a cookie, a token, a file name, a group name, receipt text, a
prompt or model output. Adding one means adding it to the schema, which is where review happens.

## Sampling

[`sampling.ts`](../../../packages/core/src/telemetry/sampling.ts) decides after the unit has finished. Errors (5xx,
4xx other than 401 and 429, an `error` field, level `error`), slow units (`duration_ms` at or above `LOG_SLOW_MS`,
default 1000) and anything that called a model are always kept. Only routine units are sampled, at `LOG_SAMPLE_RATE`
(default 1, `0.1` in production, never below `0.01` so routine 401s and 429s can't vanish entirely), and a kept sampled line carries `sample_rate` so counts can be weighted back up.

What counts as routine:

- Routes declare it in `withRequestEvent` as a flag or a per-request predicate. Auth GETs are routine only for
  session and list reads (`lib/auth-routine.ts`); OAuth callbacks, email verification and password resets answer
  with redirects that can hide a failure, so they are always logged.
- A 429 response is routine, and a 401 on a routine route is not counted as an error, so a flood can't fill the
  logs. Routes where rejections are the signal opt out with `keepRateLimited`: auth POSTs (sign-in, sign-up,
  password reset: the credential-stuffing signal) and the contact form keep every 429. The CSP-report route skips the event entirely (`skipEvent`) once its per-IP limiter rejects.
- A unit that logged a notice is never routine (requests, page renders and ticks alike).

## Effect code

`withWideEvent(event)` makes `event` the fiber's current event (`CurrentWideEvent`, a `Context.Reference`); child fibers inherit
it. `annotateEvent(fields)` merges into it and is a no-op outside one. `WideEventLoggerLive` routes `Effect.log*`
inside a unit into its `notices` (an error raises its level) and outside one into a standalone `unit: "log"` line
through the same allowlist.

## Testing

- [`telemetry.test.ts`](../../../packages/core/tests/telemetry/telemetry.test.ts): the allowlist against adversarial
  input (nested objects, emails in messages, cause chains and error names, prototype tricks, caps), `errorFields`,
  sampling, formatting and the Effect logger.
- [`runner.test.ts`](../../../packages/core/tests/jobs/runner.test.ts): `job.attempt` and `job.tick`.
- [`http.test.ts`](../../../apps/web/tests/lib/http.test.ts) and the route tests: one request event per request.
- [`otlp.test.ts`](../../../packages/core/tests/telemetry/otlp.test.ts): sinks get what stdout gets, sampling and
  the allowlist apply first (a raw Drizzle `params:` message never reaches the exporter), flush scheduling, the OTLP
  mapping, and the throttled failure notice; [`instrumentation-node.test.ts`](../../../apps/web/tests/instrumentation-node.test.ts):
  no endpoint, no SDK import.
- [`wide-events.int.test.ts`](../../../apps/web/tests/lib/wide-events.int.test.ts) (CI `test:int`): one real upload writes
  exactly one request event and one `job.attempt`, with no customer data.

## Sentry

Errors only, and only with a valid `SENTRY_DSN` (`parseSentryDsn`; anything else leaves it off).

- **Server** ([`sentry-server.ts`](../../../apps/web/lib/telemetry/sentry-server.ts)): `@sentry/node`, started in
  `register()` before env validation. No tracing, no OpenTelemetry provider, no module hooks, no default
  integrations: uncaught exceptions, unhandled rejections and what we report. `failureResponse` reports 5xx and
  defects (never expected 4xx, nor an `OcrError` the photo caused: `invalid-output`, `bad-image`, `refused`,
  `unsupported-file`) and `onRequestError` reports render, route and action failures, through
  [`reportError`](../../../apps/web/lib/telemetry/errors.ts). Reported errors are stand-ins: our `errorFields` as type and message plus the original's stack frames,
  never its message or cause chain (security plan B1: AI SDK errors carry the receipt). Sending is flushed by the
  same `after()` as OTLP.
- **Log events** ([`sentry-log-issues.ts`](../../../apps/web/lib/telemetry/sentry-log-issues.ts)): an event sink turns
  every error-level record into an issue named after its `event`, so one alert rule covers `backup.overdue`,
  `email.send_failed` and any event added later.
  - A unit (request, page, job) that is an error only because of `Effect.logError` is named by that notice
    (`error_notices`), wherever it ran. A dead `job.attempt` is `job_dead:<kind>:<error>`, also when the reaper ended
    the job (`lease-expired`).
  - Left out: what `reportError` already sent (`request.error`, `route.failure`, requests and pages with an `error`), and
    `health.ready`, which `health.not_ready` covers. A 5xx a handler answers itself, such as Better Auth's, has no
    `error` and is sent.
  - Sent: the record's codes as tags (event, kind, action, error type, kind and code, route, status, request id, names of
    failed checks), taken after the log allowlist. No user or workspace id.
  - An event with an `action` or failed `checks` is one issue per action or set of checks
    (`health.not_ready:queue`), so one failure doesn't hide another. A request's action comes from its URL, so only
    the auth endpoints we mount count; anything else is `other`.
  - At most one event per issue every 6 hours, or 5 minutes after a send that failed. An issue needs one event to open;
    the logs have the counts. The limit is per process, and Vercel runs as many as traffic needs, so the real cap on the
    free plan's 5,000 events a month is Sentry's own: spike protection and the DSN rate limit
    ([setup](../../production-environment.md#9e-provider-privacy-and-alert-settings)).
  - Sentry's own dedupe applies to exceptions only: it would drop a message equal to the last one sent, so an event that
    came back would never reopen its issue.
- **Browser** ([`sentry-client.ts`](../../../apps/web/lib/telemetry/sentry-client.ts)): `@sentry/browser`'s bare
  `BrowserClient` with global handlers, dedupe, event filters (Sentry's default ignore list, and `allowUrls` set to
  our own origin so third-party script errors from Turnstile or GA aren't sent) and navigation/fetch breadcrumbs, loaded in its own chunk from
  `instrumentation-client.ts` after hydration starts. `next.config.ts` inlines the DSN only when it is valid; without
  one the branch is `if ("")` and no Sentry code ships (CI greps `.next/static` to hold that). Error boundaries
  report browser errors; server render errors (they carry a digest) were already reported by the server.
- **Scrubbing** ([`sentry-event.ts`](../../../apps/web/lib/telemetry/sentry-event.ts)): every event is rebuilt from
  an allowlist in `beforeSend`: error types, messages through `scrubMessage` (Drizzle `params:` and AI SDK payloads
  cut, emails and long numbers masked, AI SDK content errors replaced whole), stack frames without variables or
  source lines, our tags, release (the short commit SHA, as `/api/health`), environment, runtime/browser/OS names,
  and the request's method and URL through `scrubUrl` (no query or hash; reset tokens, invitation and receipt ids
  replaced, security plan B5). `dataCollection` is all off as well. No tunnel: the browser posts to Sentry's ingest
  host, which joins `connect-src` only when the DSN is set (a tunnel would forward cookies, security plan B2/B3).
- **Source maps**: `withSentryConfig` uploads browser and server maps in production builds and deletes the browser ones,
  so none is public; frames are matched by the debug IDs `scrubEvent` keeps ([production-environment.md](../../production-environment.md#9c-sentry)).

## PostHog

Product analytics, only with a project key (`POSTHOG_KEY=phc_…`; a personal `phx_` key leaves it off): named events
from the server, described here, and [visits to the public pages](#visitor-analytics-in-the-browser) from the browser.
`register()` loads [`posthog.ts`](../../../apps/web/lib/telemetry/posthog.ts) (`posthog-node`) as an event sink.

- **Events are projections of wide events** ([`analytics.ts`](../../../apps/web/lib/telemetry/analytics.ts),
  `fromRecord`): a successful `receipt.upload` becomes `receipt_uploaded` (a replayed one doesn't: it was counted the
  first time), `receipt.export` becomes `csv_exported` with `source: list`, a `receipt.update` that corrected fields
  becomes `receipt_edited` (which fields, never their values; [line counts](#line-edits) when lines changed; marking a
  receipt reviewed or not a duplicate sends nothing), a `receipt.delete` or `receipt.bulk_delete` that deleted at least
  one receipt becomes `receipts_deleted`
  ([below](#what-a-deletion-sends)), a `QuotaExceeded` 429 for the day or the per-minute burst becomes `plan_limit_hit` (with that `limit`), and a
  receipt `job.attempt` that succeeded or died becomes `receipt_scanned` or `receipt_scan_failed`. They start from the record that
  already passed the allowlist, so PostHog can't see a field the logs don't. A `job.attempt` an admin started
  (`trigger: admin_rerun`) isn't the user's scan and sends nothing.
- **The rest go through `track()`**, which schedules the sinks' `after()` flush itself (`scheduleFlush`), so it doesn't
  depend on a wide event in the same request: `signed_up` from Better Auth's `user.create.after` hook, and what only
  the browser knows through server actions. In [`app-use-actions.ts`](../../../apps/web/lib/app-use-actions.ts) those are
  `csv_exported` with `source: receipt` (the receipt page builds that file in the browser) and `app_opened`, the first
  time a user looks at the signed-in app each UTC day. The day is a `hitRateLimit` counter, so it holds across
  devices. `app_opened` is skipped for Global Privacy Control and Do Not Track, checked in the browser and again in
  the request's headers. The browser never waits for either, and drops their failures.
- **Order:** `receipt_uploaded` is dated from the start of its request. An instant upload's scan finishes inside that
  request, so dated at the end it would come after its own `receipt_scanned` and break ordered funnels. Every other
  event is dated when it is sent.
- **One allowlist for both paths** (`checkEvent`): a closed set of event names, each with its own props of a known
  kind (short codes, integers, booleans). Ids must be opaque ids. Unknown props are dropped at runtime, so a cast
  can't add one.
- **Identity:** `distinctId` is the Better Auth user id (except for `account_deleted`); the workspace id goes both as the plain prop `workspace_id`
  (usable on the free plan) and as `groups.workspace` (needs the paid group-analytics add-on). No GeoIP lookup
  (`$geoip_disable`) and no IP (the server sends the event). Work an admin does while
  impersonating is skipped: the active scope carries `impersonatedBy`, so `annotateCaller` sets `impersonated_by`
  on every scoped request, and a receipt job enqueued then carries it in its payload onto its `job.attempt` events.
- **Person properties:** approximate location, and `$internal_or_test_user: true` for a platform admin (so the
  project's internal-user filter leaves them out); nothing else. PostHog copies them onto each event as it arrives,
  so they must be sent before the request's first event: `annotateCaller` does it through `noteCaller` as soon as a
  route knows its caller, and server actions call `noteActionCaller` before `track()`. The location is the host's
  geolocation headers on Vercel ([`geo.ts`](../../../apps/web/lib/telemetry/geo.ts): country, region, city, each
  validated), sent as a `$set` of `$geoip_country_code`, `$geoip_subdivision_1_code` and `$geoip_city_name`, PostHog's
  own names, so its location breakdowns and map work. Sent only when something changed since that server instance last
  sent it, and never while impersonating. Never in the logs: the wide event has no city field. The `user.create.after`
  hook sends the location before `signed_up`; `install_offer` doesn't send it.
- **Account counts:** `signed_up` carries `device_accounts` and `network_sign_ups_today`, two integers counted on our server
  ([how](auth.md)). No IP address, hash or cookie value is sent or logged.
- **Off the request path:** captures are queued in memory and sent by the same `after()` flush as OTLP. On Vercel the
  SDK's timer is off (`flushInterval: 0`); Docker keeps a 10 s timer and shuts down on `SIGTERM`. Exception
  autocapture is off (Sentry owns errors).
- A user's first 3 plan-quota 429s a minute are kept (`keepQuotaRejection`, a `quota429:<user>` counter) and become
  `plan_limit_hit`; the rest of a burst are routine (sampled), flagged `quota_repeat`, and send nothing.
- **Failures.** A failed send logs `telemetry.export_failed` (`kind: posthog`) on stdout at most once a minute, never
  through the sinks.
- Not built: `$ai_generation` events.

### Line edits

`receipt_edited` shows where the reader goes wrong on line items. `ReceiptRepo.update` compares the stored lines with the
sent ones (`editedItems`) and puts the result on the wide event as `receipt_edit`. Counts and booleans only.

| Prop                                                               | Meaning                                                                          |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `lines_total`                                                      | Lines after the save                                                             |
| `lines_changed`, `lines_added`, `lines_removed`                    | How many were corrected, added and removed                                       |
| `lines_name`, `lines_quantity`, `lines_unit_price`, `lines_amount` | Of the changed lines, how many had that corrected                                |
| `totals_mismatch_before`, `totals_mismatch_after`                  | The totals check complained before the save, and after it (any edit)             |
| `lines_mismatch_before`, `lines_mismatch_after`                    | The lines didn't add up to the subtotal before the save, and after it (any edit) |

`fields` counts the receipt's own fields, so it is 0 when only lines changed. The line counts are left out when no line
changed.

The totals check passes as soon as the subtotal matches the total, however wrong the lines are, so the lines have their
own check (`linesCheck`). Lines that reach the total another way, such as with the discount as a line, count as fine. Its
two props are left out when there is no subtotal, no line, or a line without an amount.

A save refused because the receipt changed sends no event; in the logs it is `outcome: Conflict` with
`error.kind: changed`.

### What a deletion sends

| Event               | When                                    | Props                                                                                                                                                                                                                                                                                                                      |
| ------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receipts_deleted`  | Once per request that deleted a receipt | `count`: really deleted, never what was asked for. `source`: `receipt` (the receipt page), `selection` (chosen in the list) or `filter` (everything matching). `failed` (shown as Failed in the list), `needs_review` and `recent` (added in the last 24 hours) say how many were like that; one receipt can be in several |
| `workspace_deleted` | The owner deleted a workspace           | `plan`, and `receipts`: how many went with it. These aren't in `receipts_deleted`                                                                                                                                                                                                                                          |
| `account_deleted`   | Someone deleted their own account       | `plan`, `age` (`day`, `week`, `month` or `year`: younger than that; else `older`) and `receipts`: how many went with it, also not in `receipts_deleted`. Their own workspaces go too and send no `workspace_deleted`                                                                                                       |

- All go out after the delete has committed. A refusal, a skip or a "Confirm it's you" sends nothing, and neither does
  what an admin does in the admin area.
- The three counts come back with the rows `removeMany` locks anyway, so they cost no extra query.
- **`account_deleted` is about nobody** (`userId: null`): the SDK gives each one a new random id and tells PostHog to keep
  no person for it (`process_person_profile: false`). So it has no id that leads back to the person, and `age` is a rough
  range because an exact age would give their sign-up day, to match with a `signed_up`. Matching is harder, not
  impossible: `receipts` is exact (the delete ratio needs it), so an unusual number can still point to the one person who
  uploaded that many. A platform admin's own account isn't counted, because PostHog's
  internal-user filter can't recognise it.
- The plan is read just before the delete ([`deletions.ts`](../../../apps/web/lib/telemetry/deletions.ts)). If that fails
  or takes over 2 seconds, the delete goes on and the event has no `plan`.

### A sign-up and the visits before it

At an email, Google or GitHub sign-up, [`visit-link.ts`](../../../apps/web/lib/telemetry/visit-link.ts) reads
posthog-js's first-party cookie (`ph_<project key>_posthog`) from the request, so PostHog shows which visits led to an
account and which accounts share a browser.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server (sign-up)
  participant P as PostHog
  B->>P: public page visits (visitor id V, device id D)
  B->>S: sign-up, with the PostHog and consent cookies
  S->>P: $identify: V belongs to user A
  S->>P: signed_up by A, $device_id D
  S-->>B: visits_linked cookie
  Note over B: once answered: posthog.reset(), visitor id W, still device D
  B->>P: later visits (W, D), not joined to A
```

- **Consent.** The same rule as in the browser (`allowedTools`): after a Decline, or with Global Privacy Control or Do
  Not Track, the PostHog cookie isn't read and nothing is linked, even if an old one is still there. Nor while server events are off.
- **Two ids.** `$device_id` stays the same for the browser, so sign-ups can be grouped by it. The visitor id is one
  person's visits: an `$identify` event with `$anon_distinct_id` joins them to the user. The joined page views carry the
  first page, referrer and campaign; the person has no `$initial_*` properties, so break sign-ups down by the first page view.
- **Several accounts in one browser never merge.** The server sets `visits_linked` with the sign-up. The sign-up form
  calls `posthog.reset()` as soon as it is answered, because the page can stay open for whoever is next; after Google or
  GitHub the next public page does, before its first page view. That makes a new visitor id and keeps the device id. While the mark is still there, another
  sign-up sends `$device_id` only. PostHog also refuses to merge a visitor id that belongs to an identified user.
- **Sign-up only.** Nothing runs in `/app`, and signing in links nothing. An account an admin creates gets no visits. Both ids must be UUIDs; anything else counts
  as no cookie, and a failure never reaches the sign-up. Like the device cookie, the mark is set for every email sign-up
  that is answered, so the answer is the same for an address that already has an account.
- **Reading the numbers.** The first account made in a browser gets the visits, even one made with a mistyped address that
  is never confirmed; the next one gets only the visits after that. A sign-up attempt for an address that already has an account links
  nothing but still starts a new visitor id.

### Visitor analytics in the browser

`posthog-js` counts visits to the public pages, signed in or not. When it runs, the consent card and its
analytics cookies are in [web.md](../web.md#consent-and-analytics).

- **Loading.** `VisitorAnalytics` imports [`visitor-analytics.ts`](../../../apps/web/lib/consent/visitor-analytics.ts)
  after the page's `load` event and an idle callback, so it is never in a page's first scripts. It is the slim build
  with autocapture, history page views and web vitals bundled in: no recorder, surveys or feature flags, and it can't
  load a script. `advanced_disable_flags` means the project's remote settings aren't read either.
- **Key and host** are the server's `POSTHOG_KEY` and `POSTHOG_HOST`, fixed at build (`next.config.ts`), because the
  CSP header and the policy pages are built then too. The Docker image is built without them, so it never loads this.
- **One filter for every event** ([`visitor-events.ts`](../../../apps/web/lib/consent/visitor-events.ts), the library's
  `before_send`): only `$pageview`, `$pageleave`, `$autocapture`, `$rageclick` and `$web_vitals`, only while a public
  page is open and allowed; `/receipt-to-csv` sends page views and leaves only. Properties are an allowlist too
  (`SENT_PROPERTIES`), so a name that a library update adds is dropped until it is listed, and the e2e tests fail on a
  sent name outside it. Events go out one at a time, so nothing waits in a queue when someone objects.
- **Consent per event.** The filter reads the `consent` cookie each time, so a choice made in another window applies to
  the next event. The store also re-reads it on `focus`, `pageshow` and `visibilitychange`.
- **No profile from the browser.** It never calls `identify()`, and its events have no person profile. Only a sign-up
  links visits to an account, [from the server](#a-sign-up-and-the-visits-before-it).

| Sent from the browser                        | Source                  | Personal data                                                                          |
| -------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------- |
| Page address and path                        | `location`              | No: public pages only, cut to the path                                                 |
| Referrer                                     | `document.referrer`     | No: cut to the path; dropped when it is an app page                                    |
| `utm_*` tags                                 | Page address            | No, unless a campaign link puts some in; ad click ids and other parameters are dropped |
| Clicked element: tag, class, text, link      | Autocapture             | No: never in forms, dialogs or the pricing question, and no typed values               |
| Visitor, device, session and window ids      | Random, made in browser | A pseudonymous id, kept for about 6 months or until Decline                            |
| Browser, OS, screen size, language, timezone | `navigator`             | Device details                                                                         |
| Time on page and scroll depth                | `$prev_pageview_*`      | No: dropped when the page before wasn't a public one                                   |
| Loading times                                | `web-vitals`            | No                                                                                     |
| IP address                                   | The connection          | Yes: PostHog derives the location, then discards it (project setting)                  |

The page title is never sent: just after leaving the app it can still name a merchant. The library's diagnostics
(`$sdk_*`, `$config_defaults`, rate-limit and retry counters) are left out too.

## Readiness

`GET /api/health/ready` ([`health.ts`](../../../packages/core/src/health.ts)) is what an outside uptime check watches. It
answers `ok`, `down` or `not_configured` per check and nothing else, 503 when one is down.

- **Queue** ([`stalled.ts`](../../../packages/core/src/jobs/stalled.ts)): down when work has been due for 17 minutes
  (`DRAIN_STALLED_AFTER_MS`) **and** no tick drained the queue in that time. The cron calls every 5 minutes, so two calls
  in a row can be missed (a deploy, a `pg_net` timeout) and the third still arrives in time, with 2 minutes of slack.
  Time in backoff doesn't count: a retry is due from its `run_at`. An idle queue, a backlog, an owner at the running cap,
  a paused queue or kind, and jobs waiting through a deploy are all `ok`.
- **Role timeouts**: the database probe reads `statement_timeout` and `idle_in_transaction_session_timeout` instead of
  `select 1`. When either is `0` it logs `db.timeouts_missing` once per process, and the check stays `ok`. Local and CI runs (an app on
  localhost) don't log it.

## OTLP export

When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, `register()` in `instrumentation.ts` loads
[`otlp.ts`](../../../packages/core/src/telemetry/otlp.ts) and adds it as an event sink. Unset, the OpenTelemetry SDK is
never imported and nothing leaves the process but stdout.

- **Same events in both places.** `formatEvent` samples and runs the allowlist once; stdout gets the JSON line and
  each sink gets the same object. A sink can't see a field stdout doesn't.
- **Mapping.** `service`, `version`, `env`, `region` and `instance` become the resource attributes `service.name`,
  `service.version`, `deployment.environment.name`, `cloud.region` and `service.instance.id`
  (`OTEL_RESOURCE_ATTRIBUTES` overrides them). `event` becomes `EventName` and the body, `level` the severity (9 info,
  17 error), and the other fields attributes, groups flattened with dots (`ocr.tokens_in`).
- **Off the request path.** Records go into the SDK's batch processor (sent in batches of up to 512; past 2,048 queued,
  new ones are dropped). The first event of a request schedules one `after()` flush (`setFlushScheduler` in `lib/log.ts`), bounded
  at 2 s, so a Vercel function sends its logs before it freezes and the response never waits. Events written outside
  a request go out on the processor's 1 s timer; the Docker server flushes on `SIGTERM`, best-effort: Next's own
  `SIGTERM` handler exits the process without waiting for it, so what can be lost is bounded to events written
  outside a request in the last second or so (request events already went out in their `after()` flush). The same
  holds for PostHog and Sentry.
- **Failures.** A failed export never fails the work it describes. It is reported as `telemetry.export_failed` on
  stderr at most once a minute, never through the sink (so a broken endpoint can't feed itself). A failed start
  logs `telemetry.start_failed` and the app runs on with stdout only.
- **Transport.** OTLP/HTTP, `http/protobuf` by default or `http/json` (`OTEL_EXPORTER_OTLP_PROTOCOL`); gRPC isn't
  bundled. The endpoint must be `https`, except plain `http` to `localhost`, `127.0.0.1` or a compose service name
  (`otel-collector`), so the bearer token in the headers never crosses a network in cleartext; anything else logs
  `telemetry.start_failed` with `error.kind` `insecure-endpoint` or `invalid-endpoint`. Endpoint and headers are the
  standard OTel variables, so switching from Axiom to another backend is a
  change of env only. Setup: [production environment §9b](../../production-environment.md#9b-axiom).
- **Edge.** Only the Node runtime exports. Nothing in the app logs from the edge runtime today.
- `@effect/opentelemetry` isn't needed for logs: every event, Effect or not, already goes through one `emit`. It
  comes with traces, if they are ever wanted.
