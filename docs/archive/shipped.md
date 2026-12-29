# Shipped history

Moved from the status page on 2026-12-29, word for word. For anything newer, read the merged PRs.

## Shipped to `main` (2026-11-06)

| PR            | What                                                                                                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #13           | Classic landing lab (`/final-classic`, noindex), SEO plumbing (site URL, robots, sitemap), Vercel `--archive=tgz` deploys                                                                                              |
| #17           | Redesigned sign-in, sign-up, verification, reset and invite flows                                                                                                                                                      |
| #18           | Signed-in app redesign; preview/mock-data flow removed; no-workspace state                                                                                                                                             |
| #19           | Security hardening: email escaping, workspace-name rules, trusted IP headers, hashed tokens, encrypted OAuth tokens, versioned secrets, receipt write policy                                                           |
| #20           | UI foundations: design tokens, Alert/Field, history and members split                                                                                                                                                  |
| #21           | Admin panel: overview, users, workspaces, audit log, settings (plan limits, OCR model chain); migration `0006`                                                                                                         |
| #22           | Receipt completion guarded by attempt; OCR loads receipts by id                                                                                                                                                        |
| #23           | [Deployment guide](../deployment.md)                                                                                                                                                                                      |
| #24           | Default model `gemini-3.8-flash`, `gemini-3.5-flash-lite` offered (`gemini-3.7-flash` doesn't exist)                                                                                                                   |
| #25           | Photos shrunk and re-encoded in the browser (fixes Vercel 4.5 MB 413s, strips camera metadata); PDFs accepted                                                                                                          |
| #26, #28      | Handoff docs: this page, plans and reviews; parser/benchmark/open-model survey                                                                                                                                         |
| #27           | OCR usage ledger: `ocr_rounds` + `ocr_calls` with per-call tokens, cost and latency; quota counted from the ledger under a per-user lock (deletes no longer refund; first 5 failed reads a day free); migration `0007` |
| #29, #30, #33 | Status updates, working principles, Next.js/React/shadcn reviews, job queue plan, security audit                                                                                                                       |
| #31           | Streaming app pages, fewer client auth fetches, polling paused while hidden, lab pages hidden in production, skip link, global error page                                                                              |
| #32           | Better Auth mitigations: exact workspace roles (GHSA-c85h), cookie cache off (revoked sessions stop at once), manual deploy runs only from `main`                                                                      |
| #34           | [Architecture guide](../architecture/README.md) with per-package pages, flows and diagrams                                                                                                                                |
| #35           | Optional Cloudflare Turnstile on sign-up, sign-in, password reset, resend verification and the support form, with hostname pinning                                                                                     |
| #36           | UX sweep: honest landing copy, no sideways scroll at 390 px, quota wording that matches the ledger                                                                                                                     |
| #37           | Postgres job queue: `jobs` table, leases, retries with backoff, per-user fairness, provider cooldowns; uploads and retries run through it in `after()` ([flow](../architecture/flows/jobs.md)); migration `0008`          |
| #38           | Hardening: session check before the upload body, PDF page cap, per-email auth limits, CSP reports, health endpoints, SECURITY.md, [runbook](../runbook.md)                                                                |
| #40           | Load test suite on a 1 vCPU / 1 GB server (`scripts/load.sh`, manual `load.yml`); [results](../../packages/bench/results/load-2026-11-06.md)                                                                              |

## Shipped to `main` (2026-11-07)

Every PR merged 2026-11-07 (plus #42 and #44 from 2026-11-06), by number. Details are in each PR and in the
[architecture](../architecture/README.md) pages.

| PR   | What                                                                               |
| ---- | ---------------------------------------------------------------------------------- |
| #41  | Close five PDF page-count evasions                                                 |
| #42  | Size-target image encoder                                                          |
| #43  | Installable PWA with offline fallback and Android share target                     |
| #44  | Currencies and FX conversion plan                                                  |
| #45  | Three-decimal currencies in the extraction prompt                                  |
| #46  | Phone app shell (tab bar with Scan, app bar with Back, sheets)                     |
| #47  | In-app camera, review step and batch upload                                        |
| #48  | Receipt groups                                                                     |
| #49  | Spending dashboard on Home                                                         |
| #51  | Operations page and jobs view                                                      |
| #52  | Wide events with one schema, allowlist and tail sampling                           |
| #53  | Cookie consent and privacy-respecting analytics                                    |
| #54  | Faster public pages and per-page SEO metadata                                      |
| #55  | Manual database migrations, deploy gate, preview sign-in on staging                |
| #56  | Fix the between-retries quota test flake                                           |
| #57  | Squash migrations into a baseline with row-level security on every table           |
| #58  | Reorganise the env examples                                                        |
| #59  | Anthropic Claude as a second OCR provider                                          |
| #60  | Add an all-rights-reserved license                                                 |
| #61  | Fewer Vercel previews, faster CI, hydration-safe auth e2e                          |
| #62  | Real receipt benchmark set and long-receipt capture plans                          |
| #63  | Product idea review for receipt review state and flagging                          |
| #64  | Real receipt fixtures (CORD, Wikimedia Commons)                                    |
| #65  | Plan for a read-only MCP server                                                    |
| #66  | Release-based deploys and self-hosting, for later                                  |
| #67  | Find the last deploy from workflow runs, stop moving a git tag                     |
| #68  | Step-by-step Vercel environment setup                                              |
| #69  | Plan for bring your own AI key and storage                                         |
| #70  | Check connections panel                                                            |
| #71  | Preview environment keys and R2 CORS guidance                                      |
| #72  | Plan for in-app feedback and feature requests                                      |
| #73  | Show which model reads your receipts                                               |
| #74  | Security hardening and incident readiness plan                                     |
| #75  | Run the M1 quota tests with one attempt per failed read                            |
| #76  | Production-environment.md, sign-in clients per environment                         |
| #77  | Fixed preview domain from the preview branch                                       |
| #78  | Redact secret shapes from telemetry, hash and bound client caches                  |
| #79  | Default Reply-To to SUPPORT_EMAIL                                                  |
| #80  | Label-only previews until launch                                                   |
| #81  | Turnstile setup for Preview                                                        |
| #82  | Edge-cache healthy health checks                                                   |
| #83  | Consistent answer-key format for the real fixtures                                 |
| #84  | Gemini Flash-Lite 400 on every call (maxItems in response schema)                  |
| #85  | Results on 31 real receipts (five models)                                          |
| #86  | Dual-calendar (AD and Bikram Sambat) receipt dates                                 |
| #87  | Extraction prompt v2, proven with a v1/v2 benchmark A/B                            |
| #88  | Show the in-app camera only on touch devices                                       |
| #89  | Rename workspace Admin role to Manager, clearer descriptions                       |
| #90  | Upgrade Better Auth to 1.7.18 (security fixes)                                     |
| #91  | Branded, light/dark-safe emails, prerendered from React Email at build time        |
| #92  | Confirm account deletion by email, step-up for sensitive changes, password notices |
| #93  | Default to Claude Sonnet 5.5, with Gemini as fallback                              |
| #94  | Payment provider research for a Nepal-based seller                                 |
| #96  | Cron-driven queue drain route and worker loop                                      |
| #97  | UX decisions for mobile nav, install prompt, name and push                         |
| #98  | Smoother tab navigation and a centred Scan tab                                     |
| #99  | Two-step review with a filtered preview, loupe and stable layout                   |
| #100 | Scan line mark, masters and asset generator                                        |
| #101 | IOS startup images and maker credit in footer and settings                         |
| #102 | Scope vercel alias set to the team                                                 |
| #103 | Index only the production host, llms.txt, richer structured data                   |
| #104 | Deploy a labelled preview once, skip production deploys that ship nothing          |
| #105 | BYOK admin controls, limits and states                                             |
| #106 | Add Groq as an OCR provider (Qwen 3.8 27B vision)                                  |
| #107 | Two-tier OCR (LiteParse, OCRia-1) and what fits receipts                           |
| #108 | Spell it ReceiptOCR and say scanned                                                |
| #109 | Make the concurrent drain tests race-free                                          |
| #110 | Add OpenAI as an OCR provider                                                      |

## Migrations squashed (2026-11-07, again 2026-11-08)

Before launch the migrations were squashed twice (2026-11-07 and 2026-11-08) into one `0000_baseline`, which also
enables row-level security on every table (no policies; the app role bypasses it, so it is defence in depth for
Supabase's Data API). Migrations `0000`-`0007` are applied on `staging-db` and `production-db`. **From the first real
user onward we never squash again.** Details: [data layer](../architecture/db.md#migrations).

## Shipped 2026-11-12 to 2026-11-13

Production runs `main`, and migrations `0000`-`0007` are applied on staging and production.

- Receipt fields and dates: reviewed receipts and the checks card (#216), receipt fields, review reasons and Bikram
  Sambat dates (#224, #227), extraction v3 (#228), merchant grouping and warnings that clear on save (#235).
- Receipts list and navigation: sortable receipts list with bulk actions (#219), History becomes Receipts (#229), the
  Spending page (#230), the desktop Add receipts button (#226), a slim Home (#240), Report a problem and Help rows (#237).
- Billing v1 fixes: subscriptions bound to the checkout we created (#236), one subscription per workspace and
  current-period refunds (#241), waiting refunds and the plan default dropped (#247).
- Free at 30 a month for everyone, one Plan and billing page, honest marketing claims (#238, #243).
- Support inbox: messages stored with a notify job (#246), admin support list and 12-month purge (#250).
- Email: kind and provider message id on email events, idempotency key from job senders (#244, #248).
- Edge detection: `packages/vision` (#242), measurement harness and baseline (#245), crop outcome on the upload event
  (#249), auto-crop only on a confident detection (#220).
- Photo viewer: pan and zoom (#251), no page zoom from rapid taps on iOS (#252); passed a real-device test.
- Tests layout: `tests/` mirrors `src/` in every package and in `apps/web` (#234, #253, #254).
- Comment cleanup against the comment rules (#255, #256, #257).
- Other: Sentry source-map upload (#214), migrations verify TLS against `DATABASE_SSL_CA` (#222), staff review
  correctness batch (#217).

Daily database backups: #349 replaces the closed #131 (`ops/db-backups`); see Launch blockers.

## Shipped 2026-12-03 to 2026-12-04

- #302 Turbo's local cache capped at 10 GB and 14 days.
- #303 dependency pins (engine.io, ws) and a Windows-only advisory ignored until its fix clears the cooldown.
- #304 one rule for feedback messages (toasts, inline errors, announcements).
- #305 full code audit 2026-12-03 (architecture, database, frontend, AI/OCR, CI/infra) and summary.
- #306 admin second-factor gate and step-up counting hardening; CSV and display-name hardening.
- #308 forward-only deploys and CI before migrations.
- #310 the production Docker image builds again, and CI builds it.
- #311 the quota statement reads each round's calls once, day and month in one pass.

- #309 forms recover from network errors, uploads are guarded on leave, error pages retry.
- #312 duplicate lock on complete, 12 min stale threshold, upload workspace check, batched workspace deletion.
- #313 copy and docs match the code (no Copy JSON claims, no assumed USD on the receipt page).
- #314 a second Windows-only `cross-spawn` advisory ignored until its fix clears the cooldown.
- #315 workspace rows are locked before member rows in deletion and role checks.
- #316 idempotent uploads keyed by a client-made id (details under In flight).
- #317, #318 research on tiny OCR models and the plan for a photo check and a public receipt-to-CSV page.
- #319, #321 on-device photo check in the review sheet (`photo_check` telemetry; `blurry` is telemetry only).
- #320 `packages/ocr-local`: SumoOCR tiny in the browser; about 4.9 MB first visit on Vercel (#324).
- #322 `/receipt-to-csv` design spec, second opinion and decisions.
- #323 receipt field guesses, the page's CSV and the sign-up `entry` (no cookie).
- #325 the signed-out `/receipt-to-csv` page behind `RECEIPT_TO_CSV_PAGE` (off in production until the launch gate).
  The photo check is now `q2`: "overexposed" also needs almost no dark print.

## Shipped 2026-12-05 to 2026-12-06

- #326, #332 STATUS update and the CTO review for 2026-12-05.
- #327 a third Windows-only `cross-spawn` advisory ignored until its fix clears the cooldown.
- #328 memberships and passkeys read once per render.
- #329 research on receipt layout analysis (PP-DocLayoutV4 and a model-free segmenter).
- #330 pushed-screen slide transitions restored, with a Back that never sticks.
- #331 model-free receipt segmenter in `packages/vision`, used in the receipt-to-csv guess.
- #333 benchmark scores all runs and counts made-up and dropped values; tune and holdout split.
- #334 an OCR timeout is retried once with the whole deadline, and timed-out calls are priced (AI/OCR review P1-1).
- #335 the local `.research` folder is ignored.
- #336, #337, #338, #344 benchmark tooling: `--repeat` with per-field agreement, `--interval`, `--unlisted` and
  `--schema-mode`, and `local:` models through an OpenAI-compatible server.
- #339 edge detection finds the receipt on coloured tables (paper channel, second Otsu split, edge ranking).
- #341 a correctly read AD date is kept over a Miti misread by a month or more.
- #343 the Claude system prompt is cached; the benchmark has `--no-cache` for the A/B.

## Shipped 2026-12-07 to 2026-12-19

- [#345](https://github.com/bhimrazy/receipt-ocr-app/pull/345) steady live receipt outline in the camera (a stabiliser over the detected quad; [spec](plans/2026-12-06-steady-camera-outline-spec.md)).
- [#347](https://github.com/bhimrazy/receipt-ocr-app/pull/347) `cross-spawn` pinned to 7.1.2 through an override, which drops its audit ignores.
- [#348](https://github.com/bhimrazy/receipt-ocr-app/pull/348) the receipt poll reads fewer columns, and a signed-out request gets its 401 before the second session read.
- [#349](https://github.com/bhimrazy/receipt-ocr-app/pull/349) database backups with admin controls (migration `0014_backup_runs`; details under In flight).
- [#350](https://github.com/bhimrazy/receipt-ocr-app/pull/350) docs and a code comment stop naming the private research path.
- [#352](https://github.com/bhimrazy/receipt-ocr-app/pull/352) `maintenance.purge` goes on past a failing table and purges `verification`.
- [#353](https://github.com/bhimrazy/receipt-ocr-app/pull/353) `db:migrate` shows migration errors; `0014` drops the `step_up_events` FK by lookup, with a 10 s lock wait.
- [#355](https://github.com/bhimrazy/receipt-ocr-app/pull/355) why the 2026-12-06 load numbers dropped, and a fixed load seed.

Merged 2026-12-19:

- [#359](https://github.com/bhimrazy/receipt-ocr-app/pull/359) landing hero shows a receipt becoming data (redesign PR 1).
- [#360](https://github.com/bhimrazy/receipt-ocr-app/pull/360) never save an unfinished reply; looping item lists are flagged for review.
- [#363](https://github.com/bhimrazy/receipt-ocr-app/pull/363) anonymous question about reading receipts on the phone (pricing).
- [#364](https://github.com/bhimrazy/receipt-ocr-app/pull/364) review, groups and admin-ops e2e specs made reliable; [#366](https://github.com/bhimrazy/receipt-ocr-app/pull/366) the group picker button waits for hydration.
- [#365](https://github.com/bhimrazy/receipt-ocr-app/pull/365) more receipt date formats in the on-device guesser.
- [#367](https://github.com/bhimrazy/receipt-ocr-app/pull/367) purge and user set-null indexes, migration `0015` (merged, not yet run on any database; replaces [#307](https://github.com/bhimrazy/receipt-ocr-app/pull/307)).
- [#368](https://github.com/bhimrazy/receipt-ocr-app/pull/368) safe minor and patch bumps from [#358](https://github.com/bhimrazy/receipt-ocr-app/pull/358); [#357](https://github.com/bhimrazy/receipt-ocr-app/pull/357) rustfs 1.0.6 to 1.0.7; [#370](https://github.com/bhimrazy/receipt-ocr-app/pull/370) vite pinned to 8.2.6 for a critical
  dev-server advisory.
- [#371](https://github.com/bhimrazy/receipt-ocr-app/pull/371) preview deploys gated on the PR author, with a reinstalled CLI.
- [#372](https://github.com/bhimrazy/receipt-ocr-app/pull/372) backups: overdue is judged by the newest copy's age.
- [#373](https://github.com/bhimrazy/receipt-ocr-app/pull/373) the CSV formula guard sees through leading whitespace and line breaks.
- [#375](https://github.com/bhimrazy/receipt-ocr-app/pull/375) Bun upgraded to 1.5.0. The owner waived the 7-day cooldown for the Bun binary only; packages keep it.
- [#377](https://github.com/bhimrazy/receipt-ocr-app/pull/377) the PR template asks for the preview link in the description.

Migration `0014` (in [#349](https://github.com/bhimrazy/receipt-ocr-app/pull/349) and [#353](https://github.com/bhimrazy/receipt-ocr-app/pull/353)) is already applied to `production-db`; `0015` ([#367](https://github.com/bhimrazy/receipt-ocr-app/pull/367)) is not. Auto-deploys skip
while `main` holds a migration newer than the last deploy, so the next production deploy is manual and needs `0015` run
on `production-db` first, on the owner's go.

## Shipped 2026-12-22

- [#381](https://github.com/bhimrazy/receipt-ocr-app/pull/381) a signed-in user's approximate location (country, region, city) goes to PostHog, sent by the server.
- [#382](https://github.com/bhimrazy/receipt-ocr-app/pull/382) support launcher with the ReceiptOCR mark on the site and in the app, and a "Feedback or idea" topic.
- [#383](https://github.com/bhimrazy/receipt-ocr-app/pull/383) a rare one-line nudge beside the launcher on the public pages ([spec](plans/2026-12-22-support-nudge.md)).
- Migration `0015` ran on `staging-db` and `production-db`, so production deploys are automatic again.
