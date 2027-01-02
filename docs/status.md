# Status and handoff

Where the project stands, what is in flight, and what needs a decision. Read this first when picking the work up on a
new machine; keep it current when something merges or a decision is made. Last updated 2027-01-02.

How the system is built (every app and package, the main flows and the data model) is in
[architecture](architecture/README.md).

## Launch blockers

- Database backups and one restore check (CTO review 2026-12-05 P1-1). Built in #349
  ([plan](archive/plans/2026-12-06-database-backups.md), [how it works](architecture/flows/backups.md)); done when the owner
  has done the set-up ([section 11](production-environment.md#11-database-backups)), a Back up now passed, the owner-key
  check passed once and scheduled backups are on.
- Live Paddle account: website review and account verification
  ([steps](runbooks/paddle-live-setup.md)), then the switch from sandbox.
- Paid hosting and email plans: Vercel Pro before the first charge, a paid Resend plan before launch.
- An uptime check on `/api/health/ready`, and one Sentry alert that emails the owner
  ([section 9e](production-environment.md#9e-provider-privacy-and-alert-settings)).
- Legal details in the terms: the seller and the governing law.
- A check on real phones: the camera and the installed app on an iPhone and a cheap Android.

## Production to-dos (owner)

Steps are in [deployment.md](deployment.md).

- Migrations roll out by hand: run **Database Migration** on `staging-db`, then `production-db` (the owner approves),
  then run **Vercel Production Deployment** by hand. Other releases wait only for
  the owner's approval after CI ([deployment.md](deployment.md#every-release)).
- Point Vercel's Preview variables at `receipt-ocr-staging`, leave `BETTER_AUTH_URL` unset there and turn on Deployment
  Protection for previews ([deployment.md](deployment.md#staging-and-previews)).
- **By 2027-04-14: update the Bikram Sambat table for 2084.** That day the guard test in
  `packages/calendar/tests/bs.test.ts` turns CI red. Do the update once the 2084 almanac is approved
  ([runbook](architecture/dates.md#yearly-table-update-runbook)).
- Run the [Paddle sandbox tests](runbooks/paddle-sandbox-tests.md) again before the live switch and after billing
  changes.
- Paddle stays the payment provider, checked again on 2027-01-01 ([research](research/2027-01-01-payment-providers.md)).
  The live account is being set up ([steps](runbooks/paddle-live-setup.md)). Keep Vercel's Production `PADDLE_*` values on sandbox until the
  steps below are done. The billing follow-up it waited for is merged ([#464](https://github.com/bhimrazy/receipt-ocr-app/pull/464)).
- Before Paddle goes live ([10c](production-environment.md#10c-switch-from-sandbox-to-live)):
  1. In each Paddle account, set the **default payment link** (Checkout → Checkout settings; without it every checkout
     fails with `transaction_default_checkout_url_not_set`), the sales tax mode (exclusive), the API key's permissions
     and expiry, and the rest of [account settings](production-environment.md#paddle-account-settings). Point the
     default payment link at `/pay` in both accounts (F1 in the
     [Paddle docs review](archive/reviews/2026-11-09-paddle-docs-review.md)). Its other follow-ups (F4 to F7) don't block live.
  2. Test a sandbox checkout, submit Paddle's website review once `/pricing` and `/refunds` are live, finish live
     account verification, and switch to live values. `PADDLE_API_KEY` and `PADDLE_WEBHOOK_SECRET` are Sensitive; the
     other four `PADDLE_*` variables are read at build time, so redeploy after changing one.
     `PADDLE_ENV` must match the account the secrets come from.
  3. Not built yet: scan packs ([where they fit](architecture/flows/billing.md#how-scan-packs-will-fit)).
  4. Commitment: before any Pro price change, email current subscribers ahead of their next renewal at the new price
     ([runbook](architecture/flows/billing.md#runbook)). Existing subscribers keep Pro whatever the price settings say
     (the plan is recorded when a subscription links). There is no automated email for this yet.
- Check Preview and staging for a saved Plan limits row (Admin → Settings): a saved row keeps its own numbers, so
  reset it to the defaults there after the 2026-11-14 limits ship. No saved row exists in production.
- Check that `OCR_DAILY_CAP` is `1000` in production, the all-plans fuse (the Free pool is 300 a day; 200 would let Free
  traffic alone stop Pro).
- Support inbox: delete the contact notification emails from before 2026-11-14 (they hold the full message text) from
  the support mailbox, and confirm or change the "usually within 2 business days" promise in the contact auto-reply.
- Renew the GitHub token used for workflow dispatch.
- Preview access can also deploy to production, for anyone who can push a branch here; today only the owner can
  ([deployment.md](deployment.md#5-deploy)). Before adding a collaborator, require an approval on `vercel-preview` or move
  previews to their own Vercel project.
- Keep every new production secret Sensitive in Vercel.
- Product updates signup: built but off until you create a Resend segment (Audiences are now "segments"), set
  `RESEND_NEWSLETTER_SEGMENT_ID`, and use a **full-access** `RESEND_API_KEY` (a sending-only key cannot add
  contacts). Details and limits: [plan](archive/plans/2026-11-08-newsletter.md). The pricing page question's "Email me if
  you build it" opt-in also needs a second segment in `RESEND_ON_DEVICE_SEGMENT_ID`.
- Standing decisions and dated reminders: [decisions.md](decisions.md).
- The production Gemini key must belong to a paid Google project (free-tier content can be used by Google).
- If an admin saved an OCR chain naming `gemini-3.7-flash`, re-save it in Admin → Settings.
- Groq: enable Zero Data Retention in the Groq org's Data Controls before adding `GROQ_API_KEY`; without it Groq may
  keep inputs and outputs for up to 30 days, and the privacy policy says only that AI providers may keep files for a limited time ([deployment.md](deployment.md)).
- OpenAI: requests are kept up to 30 days for abuse monitoring; zero data retention needs OpenAI's approval. The
  privacy policy names OpenAI among the AI providers, so add `OPENAI_API_KEY` knowingly ([ai.md](architecture/ai.md#openai)).
- `receipt-ocr.vercel.app` belongs to another Vercel project, so it is not this app's URL; use the project's own
  `*.vercel.app` URL or the custom domain (the production host is `receipt-ocr.bhimraj.com.np`).

## In flight

Older owner to-dos and rollout steps: [handoff of 2026-11-14](archive/plans/2026-11-14-handoff.md).

A full review ran on 2026-12-29 (security, architecture, database, operations, OCR, product, design, UX). Its first fixes
are merged and the rest follows in small batches.

Open PRs: see [GitHub](https://github.com/bhimrazy/receipt-ocr-app/pulls). Waiting on the owner: the new home page design.

Merged since 2026-12-19, by area:

- CI and deploys: simpler workflows, and previews and production built on Vercel with OIDC and no stored token ([#481](https://github.com/bhimrazy/receipt-ocr-app/pull/481),
  [#482](https://github.com/bhimrazy/receipt-ocr-app/pull/482), [#484](https://github.com/bhimrazy/receipt-ocr-app/pull/484)); source maps go up through Sentry's Next.js config ([#485](https://github.com/bhimrazy/receipt-ocr-app/pull/485)).
- Scans: Pro receipts are read before Free ones when scans are waiting ([#483](https://github.com/bhimrazy/receipt-ocr-app/pull/483)).
- Packages: Effect 4 ([#470](https://github.com/bhimrazy/receipt-ocr-app/pull/470)), Base UI 1.10 ([#472](https://github.com/bhimrazy/receipt-ocr-app/pull/472)), AI SDK 7.1 ([#479](https://github.com/bhimrazy/receipt-ocr-app/pull/479)) and `age-encryption` 0.4 ([#471](https://github.com/bhimrazy/receipt-ocr-app/pull/471)).
- Camera and photo review: finds the receipt's edges on the phone and crops only when two methods agree ([#351](https://github.com/bhimrazy/receipt-ocr-app/pull/351), [#354](https://github.com/bhimrazy/receipt-ocr-app/pull/354)),
  with a small margin ([#442](https://github.com/bhimrazy/receipt-ocr-app/pull/442)); 5 MP photos and no black frames ([#439](https://github.com/bhimrazy/receipt-ocr-app/pull/439)); recovers when the phone interrupts the
  camera ([#434](https://github.com/bhimrazy/receipt-ocr-app/pull/434)); the review opens on the finished receipts, and an unsure photo stays whole with a one-tap crop ([#441](https://github.com/bhimrazy/receipt-ocr-app/pull/441)); no flash of the
  page behind when the review opens ([#456](https://github.com/bhimrazy/receipt-ocr-app/pull/456)).
- Free plan: scans are counted per owner across their workspaces ([#440](https://github.com/bhimrazy/receipt-ocr-app/pull/440), migration `0017`). Email sign-up and email change
  refuse throwaway addresses ([#443](https://github.com/bhimrazy/receipt-ocr-app/pull/443)).
- Analytics: visits to the public pages with a cookie notice ([#423](https://github.com/bhimrazy/receipt-ocr-app/pull/423)), accounts per browser and network at sign-up ([#436](https://github.com/bhimrazy/receipt-ocr-app/pull/436)),
  visits linked to the account they led to ([#438](https://github.com/bhimrazy/receipt-ocr-app/pull/438)), accurate product events ([#404](https://github.com/bhimrazy/receipt-ocr-app/pull/404)), approximate location ([#381](https://github.com/bhimrazy/receipt-ocr-app/pull/381)).
  Receipt, workspace and account deletions are counted ([#489](https://github.com/bhimrazy/receipt-ocr-app/pull/489)).
  Alerts by email for several accounts on one device, repeat sign-ups from one network and a busy sign-up day.
- Sign-up and sign-in: the first email confirmation finishes the account, and Google and GitHub connect from Settings ([#392](https://github.com/bhimrazy/receipt-ocr-app/pull/392)).
- Line items: names, quantities, prices and amounts can be corrected, added and removed on the receipt page ([#490](https://github.com/bhimrazy/receipt-ocr-app/pull/490), [#491](https://github.com/bhimrazy/receipt-ocr-app/pull/491)),
  and quantities can have decimals ([#487](https://github.com/bhimrazy/receipt-ocr-app/pull/487), migration `0019`).
- Workspaces: rename, leave or delete one from Settings ([#495](https://github.com/bhimrazy/receipt-ocr-app/pull/495)).
- Sessions: people who use the app are no longer signed out 7 days after signing in ([#497](https://github.com/bhimrazy/receipt-ocr-app/pull/497)).
- Payments: each Paddle customer stays with one account ([#464](https://github.com/bhimrazy/receipt-ocr-app/pull/464)).
- Phones: a failed share says why ([#492](https://github.com/bhimrazy/receipt-ocr-app/pull/492)); the site header docks at the top ([#465](https://github.com/bhimrazy/receipt-ocr-app/pull/465), [#467](https://github.com/bhimrazy/receipt-ocr-app/pull/467)).
- Tests: cheaper integration tests ([#493](https://github.com/bhimrazy/receipt-ocr-app/pull/493)), faster, steadier e2e ([#488](https://github.com/bhimrazy/receipt-ocr-app/pull/488)), and more cover for storage deletion, workspace access and impersonation ([#486](https://github.com/bhimrazy/receipt-ocr-app/pull/486)).
- Receipts: exports that open correctly in Excel, and search by total, bill number and group ([#413](https://github.com/bhimrazy/receipt-ocr-app/pull/413)); a receipt screen that
  helps with reviewing ([#414](https://github.com/bhimrazy/receipt-ocr-app/pull/414)); the list on phones and tablets ([#424](https://github.com/bhimrazy/receipt-ocr-app/pull/424)); international dates ([#407](https://github.com/bhimrazy/receipt-ocr-app/pull/407)).
- Originals of edited photos, behind an admin switch that is off by default ([#429](https://github.com/bhimrazy/receipt-ocr-app/pull/429)).
- Site: guides ([#374](https://github.com/bhimrazy/receipt-ocr-app/pull/374)), shorter legal pages ([#427](https://github.com/bhimrazy/receipt-ocr-app/pull/427)), faster first paint ([#406](https://github.com/bhimrazy/receipt-ocr-app/pull/406)), the support launcher ([#382](https://github.com/bhimrazy/receipt-ocr-app/pull/382), [#383](https://github.com/bhimrazy/receipt-ocr-app/pull/383)).
- Failures reach a person: error-level events open Sentry issues, readiness covers the job queue, and the restore
  runbook has a rehearsal ([#409](https://github.com/bhimrazy/receipt-ocr-app/pull/409)); admins are warned when the first OCR model keeps failing ([#405](https://github.com/bhimrazy/receipt-ocr-app/pull/405)); scans that were cut
  short recover sooner ([#408](https://github.com/bhimrazy/receipt-ocr-app/pull/408)).
- CI and releases: missing backups, skipped migrations and an unready production fail loudly ([#410](https://github.com/bhimrazy/receipt-ocr-app/pull/410)), and `main` doesn't
  repeat a proven run ([#418](https://github.com/bhimrazy/receipt-ocr-app/pull/418)). The nightly backup run stays red until backups are set up.
- Security: [#385](https://github.com/bhimrazy/receipt-ocr-app/pull/385), [#386](https://github.com/bhimrazy/receipt-ocr-app/pull/386), [#388](https://github.com/bhimrazy/receipt-ocr-app/pull/388), [#389](https://github.com/bhimrazy/receipt-ocr-app/pull/389), [#390](https://github.com/bhimrazy/receipt-ocr-app/pull/390), [#391](https://github.com/bhimrazy/receipt-ocr-app/pull/391), [#393](https://github.com/bhimrazy/receipt-ocr-app/pull/393), [#395](https://github.com/bhimrazy/receipt-ocr-app/pull/395), [#398](https://github.com/bhimrazy/receipt-ocr-app/pull/398), [#399](https://github.com/bhimrazy/receipt-ocr-app/pull/399), [#411](https://github.com/bhimrazy/receipt-ocr-app/pull/411).
- Account security: deleting many receipts asks to confirm it's you ([#447](https://github.com/bhimrazy/receipt-ocr-app/pull/447), [#449](https://github.com/bhimrazy/receipt-ocr-app/pull/449)); an invitation needs an
  inviter who can still invite ([#446](https://github.com/bhimrazy/receipt-ocr-app/pull/446)); sessions, links and limits follow a change of passkey, two-step sign-in,
  email or password ([#450](https://github.com/bhimrazy/receipt-ocr-app/pull/450)); one row per rate-limit key ([#451](https://github.com/bhimrazy/receipt-ocr-app/pull/451), migration `0018`); "Sign out other devices" in
  Settings, Security ([#452](https://github.com/bhimrazy/receipt-ocr-app/pull/452)); trusted devices and waiting two-step sign-ins end with a password change or sign-out
  ([#454](https://github.com/bhimrazy/receipt-ocr-app/pull/454), [#457](https://github.com/bhimrazy/receipt-ocr-app/pull/457)); the admin log keeps only safe failure text ([#458](https://github.com/bhimrazy/receipt-ocr-app/pull/458)). Later: a list of signed-in devices, once duplicate and admin sessions are left out.
- Capture and fields: rotated photos are turned upright on the phone ([#362](https://github.com/bhimrazy/receipt-ocr-app/pull/362)); missing fields stay empty, with no
  guessed date or currency ([#361](https://github.com/bhimrazy/receipt-ocr-app/pull/361)).
- Docs: an index, and finished plans and reviews in the archive ([#412](https://github.com/bhimrazy/receipt-ocr-app/pull/412)).

Database backups (merged, [#349](https://github.com/bhimrazy/receipt-ocr-app/pull/349), 2026-12-06): a daily GitHub Actions run (pg_dump from an exported snapshot, age
encryption to the owner's offline key, a separate R2 bucket with lock and lifecycle rules, a restore check every
run), `backup_runs` and the `step_up_events.session_id` FK dropped (migration `0014`), Admin, Settings, Database
backups, an Operations banner and the `backup.overdue` alert. Off until set up. A size-drop warning is a later PR.

Model research is paused (2026-12-06). The work on custom and open models is kept as a private reference archive in the
gitignored `.research/` folder; app work comes first. The benchmark tooling that merged stays.

Honest OCR benchmark scoring (merged, #333, 2026-12-05, [AI/OCR review](reviews/2026-12-03-ai-ocr.md) P1-2 scoring half
and P2-6 null keys): field accuracy is over all runs with a failed call wrong on every keyed field, per field n, 95%
Wilson interval and made-up and dropped counts, a null key is scored, and `--set tune|holdout` splits the real set
(3 of 9 held out). Still to do: a paid run on the holdout, then the neutral-example prompt rewrite and a committed v3
result file. Both are research and wait with it.

Idempotent uploads (#316, 2026-12-04): the browser sends a per-file `x-upload-id` (v4 UUID) that becomes the receipt id; a
retry returns the existing receipt without a second file, round or job ([flow](architecture/flows/upload-and-extraction.md#idempotent-uploads)).
Each upload's object key now carries a nonce (`{id}-{nonce}.{ext}`), and the orphan sweep keeps a file only if the row
names that exact key. No migration.

Receipt to CSV page (merged, #325, 2026-12-05): the signed-out `/receipt-to-csv` page reads a photo on the device
with `packages/ocr-local`, guesses merchant, date, total and tax, and downloads a one-row CSV. It is gated by
`RECEIPT_TO_CSV_PAGE`: off in any build unless set, a 404 and no links while off ([flow](architecture/flows/receipt-to-csv.md)).
No request carries the photo, its text or its results; visits are counted (page views only) as on the rest of
the public site, and browser Sentry is off on this page (decided in review, open for the owner to reverse).
Launch gate, still open: timing and memory on a budget Android and an iPhone 11 or newer (needs the owner's go on
`OCR_LOCAL_HARNESS=1` for Vercel Preview), guess accuracy on the private set, the Devanagari comparison row, and
photo-check thresholds from labelled real photos ([plan](archive/plans/2026-12-04-try-it-and-photo-check.md)). v1.1:
offline chip, sticky action bar, all-lines CSV, Undo, paste, Save-Data confirm.

Receipt segmenter (merged, #331): `segmentReceipt` in `packages/vision` splits OCR lines into header, items,
totals and footer with no model, scored by `bun run bench:segment` against hand labels. The receipt-to-csv guess
uses it only to empty a merchant read from among the items and to lower, never raise, the total's confidence
([vision](architecture/vision.md#receipt-layout)). Line items are not shown or exported yet; the CTO review of
2026-12-05 says not to extend it until the launch gate passes.

OCR timeout retries and cost (merged, #334; AI/OCR review P1-1, CTO review 2026-12-05 P1-2a): the job attempt after a
timeout gives the first model the whole 50 s deadline, and a second timeout ends the round (`timeout-repeated`, its
own receipt message) instead of four attempts at the same budget. A timed-out call with no usage gets an upper-bound
estimated cost (8,000 input tokens per page, 200 output tokens a second), told apart by null tokens, so spend stops
reading low. No migration. Still open from P1-1: measure output tokens a second and seconds per line per model, and
bound the item cap to what a step can emit.

`maintenance.purge` goes on past a failing table (stopping after two in a row or 30 s) and purges `verification`
(2026-12-03 database review P3-6). Its indexes (migration `0015`, #367) are in production since 2026-12-22.

Reviews from this round: [readiness audit](archive/reviews/2026-11-06-readiness.md) (four lenses, ranked roadmap),
[Midday study](archive/reviews/2026-11-06-midday-study.md), [UX sweep](archive/reviews/2026-11-06-ux-sweep.md).

Reviews of 2026-11-12: [design critique](archive/reviews/2026-11-12-design-critique.md),
[code organization](archive/reviews/2026-11-12-code-organization.md), [principal](archive/reviews/2026-11-12-principal-review.md),
[receipt fields](archive/reviews/2026-11-12-receipt-fields-review.md), [extraction](archive/reviews/2026-11-12-extraction-review.md),
[dates and fields research](archive/reviews/2026-11-12-dates-and-fields-research.md); plan: [edge detection](plans/2026-11-12-edge-detection.md).

Owner decisions (2026-11-12): one stored AD `receipt_date` plus `receipt_date_calendar` (`gregory` | `bikram-sambat`), BS
derived and shown only for receipts printed in BS; BS wins over a disagreeing AD date on NPR bills, flagged. New fields
`invoice_number`, `merchant_tax_id`, `discount`, `service_charge`, `review_reasons`, `receipt_items.position`.
"Needs review" comes from deterministic checks, not model scores; the model may leave merchant, total and currency
empty. Edge detection: auto-crop only when confident, then the benchmarked redesign.

Owner decisions (2026-11-13, from the [billing review round](archive/reviews/2026-11-13-billing-design.md)): Free is 30 scans a
month per person (20 a day stays; superseded 2026-11-14: Free is now 50 a month and 20 a day per workspace, see the plan table below), for everyone, with no dated or phased offers. Upgrade surfaces only from 80% used, none in the account menu, one
"Plan and billing" page, subscription state before checkout state, members of a Pro workspace see plan and usage only.
Every wrong marketing claim from the CEO review is fixed.

## Brand decisions (owner, 2026-11-07)

Logo: "Scan line" (receipt crossed by a bar that overshoots both edges; keep the overshoot in every drawing). Palette:
refined emerald (the current one; light-context tile `#047857` with a white glyph). Wordmark: `Receipt` + emerald
`OCR`, mono. Masters and the asset table: [`apps/web/brand/README.md`](../apps/web/brand/README.md); regenerate with
`bun run brand:assets`. Done: the name is spelled ReceiptOCR everywhere users see it (one constant, `SITE_NAME` in
`apps/web/lib/site.ts`; emails use `BRAND`), and copy says "scanned", not "read", where the app processes a receipt
(admin screens keep "reads" as operational jargon). "Receipt OCR" stays only as the category phrase in descriptions.

## Decisions waiting on the owner

1. ~~Classic as the homepage (then delete `app/(lab)` and `components/marketing`)~~ Done: the lab landing variants are removed.
2. ~~Plan limits and payment provider~~ Decided 2026-11-14 ([review](archive/reviews/2026-11-14-plan-limits-review.md)),
   all admin-editable, Paddle as the provider:

   |                               | Free                                 | Pro       |
   | ----------------------------- | ------------------------------------ | --------- |
   | Scope                         | the owner, across their workspaces   | workspace |
   | Scans a day                   | 20                                   | 200       |
   | Scans a month                 | 50                                   | 500       |
   | Burst a minute (per user)     | 10                                   | 30        |
   | Members, with pending invites | 2                                    | 5         |
   | Workspaces to own             | 1                                    | 2         |
   | Storage per workspace         | 100 MB                               | 5 GB      |
   | Pool                          | 300 a day across all Free workspaces | none      |

   Free scans are counted per owner since 2026-12-30, so another workspace or a deleted one gives no extra. Members already over the new caps stay. The
   storage cap is enforced at upload from `receipts.file_bytes` (`feat/storage-cap`, migration `0013`), and listed on
   the plan cards from the same release.

3. Who sees estimated cost (recommended: platform admins only); ~~whether customers see the model name~~ decided
   2026-11-14: customers don't see the model name; whether
   members see each other's usage; admin access to receipt photos (recommended: hidden, logged "Show photo").
4. Default OCR chain: decided 2026-11-08. Claude Haiku 5.5, then Gemini 3.5 Flash-Lite, then Qwen 3.8 27B on Groq; steps
   without an API key are skipped ([ai.md](architecture/ai.md#default-chain)). Groq zero data retention must be on first.
5. ~~PostHog: server-only first or browser too~~ Decided 2026-12-29: both ([decisions](decisions.md)). Still open: Sentry tracing off.
6. ~~Members: free seats 3 or 5~~ Decided 2026-11-14: Free 2, Pro 5 members per workspace, pending invites count,
   admin-editable in the plan limits. Still open: single owner + transfer ([members plan](archive/plans/2026-11-06-members-admin-plan.md)).
7. ~~Branch protection on `main` requiring CI~~ Done: a repository ruleset requires CI.
8. ~~BYOK tables (`user_credentials`, `storage_source`)~~ Decided 2026-11-14: drop `user_credentials` (in `0013`,
   `feat/storage-cap`); keep `receipts.storage_source` for BYOK.
9. Usage ledger: retention period (suggested 13 months, then a purge job and a privacy-page line); whether the
   global cap needs a platform-wide lock (it can overshoot by the number of users uploading at the same moment).
10. ~~Passkeys and two-factor~~ Decided 2026-11-08: go for #95 and migration `0002`; a recent sign-in no longer
    counts as step-up, so users without a factor confirm with the emailed code. Still open: whether the everyday
    History CSV export needs step-up.
11. Currencies and conversion ([plan](plans/2026-11-06-currencies-fx.md)): home currency per workspace,
    `numeric(19,4)` amounts, Frankfurter as the only v1 rate source (self-host as the exit), backfill depth,
    which amounts are converted, sign-up default from country.
12. UX decisions ([plan](archive/plans/2026-11-07-ux-decisions.md)): five-slot phone bar with centred Scan and Groups (no
    drawer), the name spelled ReceiptOCR, push notifications deferred until batch capture data. The install offer
    is built (`feat/install-offer`). Still open: the landing sheet's defaults (Android only, 7-day snooze, 3 shows) are the
    design review's and the owner may revise them.
13. ~~Custom plan card: its name, and how a custom deal is delivered~~ Decided 2026-11-08: the card stays "Custom";
    per-workspace overrides are deferred (see "Later, once the app is stable"). Its copy, decided 2026-11-14
    ([design review](reviews/2026-11-14-usage-and-pricing-design.md)): "Let's talk"; "For teams that need more than
    Pro. Tell us what you need and we'll say plainly what we can do."; "Everything in Pro" and "Higher limits on
    request, where we can arrange them"; "Contact us". No own keys or storage lines until each ships. A Free owner's
    Billing page gets one line, "Need more than Pro? Contact us", not a third card.
14. ~~Light and System themes~~ Decided 2026-11-08 (owner took every recommendation in the [spec](archive/plans/2026-11-08-light-theme.md)): System as the default for everyone,
    per-device storage (no account sync), toggle in Settings, account menu and footer (not the header), a light iOS
    splash set, emails out of scope.
15. ~~Usage card and plan lists~~ Decided 2026-11-14: the design review's spec in full (month-first card, the day only
    from 80% of today's limit or when used up, storage only from 80% and always on Billing, upgrade button only at
    100% of the month, a text link at 100% of the day, "Need more? Contact us" for a Pro owner at 100%), and its plan
    rows exactly. Storage rows go live only in the release that enforces the cap.
16. Open 2026-12-30:
    - The product name: keep ReceiptOCR or choose a distinctive one.
    - Deploys and migrations have a standing go since 2026-12-22. A release with a migration is still run by hand.

## Roadmap (order)

**Next up (ordered, 2026-11-08):** [plans/2026-11-08-next-up.md](archive/plans/2026-11-08-next-up.md). The list below is the
longer-term roadmap.

**Shipped (#184):** upgrade call-to-action for Free workspaces (Home card, meter button, at-limit banner, all
opening an in-app upgrade modal with Paddle's overlay checkout):
[plans/2026-11-08-upgrade-cta.md](archive/plans/2026-11-08-upgrade-cta.md), owner took every default. Hidden on production
for everyone but platform admins until live Paddle keys replace the sandbox ones.

**Shipped:** the photo-flow rework, owner decisions recorded 2026-11-09 (all recommended, plus a file-size rule).
Sizing and preview ([sizing review](archive/reviews/2026-11-09-upload-sizing.md),
[compression research](archive/reviews/2026-11-09-image-compression.md)): Compact / Small / Standard / Sharpest by shape
(four options from 2026-11-09: Compact is a new 600 px option, Small the earlier 800 px Compact), a
JPEG quality ladder to land normal photos at 700 KB or less (1.5 MB hard cap), the real encoded file in the preview
with "Actual pixels", and bytes per pixel in telemetry. Then edge handles in the crop editor and the rest of the
layout-stability pass ([plan](archive/plans/2026-11-09-crop-edge-handles.md)).

From the [combined plan](archive/plans/2026-11-06-combined-plan.md):

1. ~~Usage capture + quota ledger~~ (shipped in #27).
2. Usage surfaces: admins have Operations and usage per user; the customer Usage page is not built ([usage design](archive/plans/2026-11-06-usage-design.md)).
3. Observability: wide events (#52), then OTLP export to Axiom (#135), Sentry errors (#139) and server PostHog (#141), all
   off unless their env is set; provider privacy settings done 2026-11-08
   ([§9e](production-environment.md#9e-provider-privacy-and-alert-settings); its quota, alert and dashboard
   steps are still to do). Source maps go to Sentry from the production build.
   Browser PostHog counts visits to the public pages
   ([observability](architecture/flows/observability.md#visitor-analytics-in-the-browser)). Next: PostHog `groupIdentify` for the workspace plan once billing lands
   ([observability](archive/plans/2026-11-06-observability.md)) with the [security requirements](archive/reviews/2026-11-06-security-plan.md).
4. Accuracy: arithmetic checks, low thinking, a real benchmark set, then Flash-Lite-first cascade
   ([extraction cost and accuracy](archive/plans/2026-11-06-extraction-cost-accuracy.md)). No Docling/OCR-first pipeline.
   Benchmark set and engines to compare (Qwen3-VL-8B via an OpenAI-compatible host, LlamaExtract, Mistral OCR):
   [parsers landscape](archive/plans/2026-11-06-parsers-landscape.md). LangChain, Reducto, Unstructured and OCR-to-markdown
   models: no.
   Real benchmark set (CORD/CORU committed, SROIE/ReceiptBench local, the owner's 40 Nepal receipts, BS-date and
   Devanagari scoring fixes): [receipt benchmark set](plans/2026-11-07-receipt-benchmark-set.md). Long receipts as
   multi-part receipts: [long receipt capture](plans/2026-11-07-long-receipt-capture.md).
   Two-tier OCR (LiteParse, OCRia-1, open-weight OCR models): cheap model first, escalate on arithmetic checks; no
   OCR-first parser ([two-tier OCR review](archive/reviews/2026-11-07-two-tier-ocr.md)).
5. Providers: Anthropic, Groq and OpenAI are wired in (#59, #106, #110). Anthropic and Gemini are benchmarked (#85); Groq and OpenAI
   have no committed results yet. Next: per-model options
   and limits on the model table, effort per step (#111), then key source (BYOK).
6. ~~Passkeys and two-factor~~ (#95): TOTP, backup codes, passkeys, step-up and admin enforcement.
7. Members, seats and per-workspace quota; monthly limits and billing after decisions.
   Payment provider for a Nepal-based seller: Paddle (MoR) first, Dodo fallback, Khalti/eSewa prepaid months for NPR
   later; no Stripe Atlas yet ([payments](archive/plans/2026-11-07-payments.md), [NPR rails](plans/2026-11-07-payments-nepal.md)).
8. Load test: `scripts/load.sh` (by hand, and from `.github/workflows/load.yml` on demand) runs the production image on
   1 vCPU / 1 GB against k6; [`packages/bench/README.md`](../packages/bench/README.md#load-test-small-server). Re-run it after changes
   to the hot path and commit the new summary. Latest: reads hold 200/s; uploads hold 12/s and fail by 48/s since the job queue (ladder not yet filled in).
9. Product: landing claims, free no-signup tool, duplicate detection, per-currency totals, accounting exports.
   Currency honesty (no USD default, 3-decimal amounts) and conversion to a home currency:
   [currencies and FX](plans/2026-11-06-currencies-fx.md).
10. Read-only agent access over MCP: personal tokens first, then OAuth for Claude.ai and ChatGPT ([MCP server](plans/2026-11-07-mcp-server.md)).
11. Bring your own AI key (Pro perk, maybe a capped Free on-ramp), then own storage (R2 first), on envelope
    encryption with rotation ([BYOK plan](plans/2026-11-07-byok.md)). After billing.
12. Security and incident readiness: owner MFA and secrets out of the Codespace, the 2026-11-10 upgrades, backups, admin kill switches with break-glass, a status page, abuse rules ([plan](plans/2026-11-07-security-incident-readiness.md)).
13. In-app feedback: "Send feedback" in the account menu and Settings, "Your feedback" list, admin inbox with email
    replies; public board later ([feedback and requests](archive/plans/2026-11-07-feedback-and-requests.md)).
14. Dual-calendar dates and receipt fields. Track 1 (shipped, #224): migration `0003_receipt_fields` (new columns,
    CHECKs `NOT VALID`, backfills), the vendored BS table and resolver in `@receipt-ocr/calendar`,
    `reviewReasons()` as the Needs review rule, BS-first display for BS receipts, the editor's AD/BS date and new
    fields, zod PATCH parsing, CSV `receipt_date_bs` and the new columns. Extraction v3 (#228: `dates[]`, bill
    number, tax id, discount, service charge, nullable merchant/total/currency; synthetic Nepal bench fixtures.
    Benchmarked 2026-11-13: no loss on the core fields, Nepal stored date 67% → 100% on Haiku and 17% → 100% on
    Flash-Lite, Haiku +30% cost per receipt). Shipped: migration `0004` validating
    the `0003` CHECKs, list badges from `review_reasons`. Next: Nepal fiscal-year and
    BS-month presets ([research](archive/reviews/2026-11-12-dates-and-fields-research.md),
    [dual-calendar dates](archive/plans/2026-11-07-dual-calendar-dates.md)). Also not built: the `receipt.redate` job that
    re-resolves BS-dated receipts after a correction to the month table (same plan, section 5.4).

## Later, once the app is stable (owner notes, 2026-11-07)

- **App-like mobile screens (owner, 2026-11-09).** A design and layout review of the phone versions of the landing
  page, sign-in and sign-up, so the installed app feels native there too (full-height layouts, thumb-reach actions,
  no website chrome once installed), then fixes in small PRs. Do it after the first friends' test round, using their
  feedback. Review done 2026-11-09 ([review](archive/reviews/2026-11-09-mobile-pwa-review.md)): 15 findings in five PRs;
  the owner accepted all nine recommended decisions on 2026-11-09. All five PRs are built: PR 1 the installed app
  never shows the website (#195, #196), PR 2 touch feedback (#197), PR 3 full-screen auth (#198), PR 4 keyboard,
  offline and refresh (#199), PR 5 polish in two parts: phone landing header and preview, manifest screenshots and
  iPad splash (#200), then screen transitions and Settings as a grouped list (#202). Left: a pass on a real
  installed iPhone and Android phone, which headless Chromium can't stand in for, starting with finding 14 (Google
  and GitHub sign-in in the installed iOS app; if the session doesn't reach the app, put passkey and email first
  there). Owner decisions, 2026-11-09 (#201): the signed-in app keeps its 16 px phone side gutter and only the auth
  screens use 24 px, because forms need more air than lists; on the iPhone SE, sign-up's "Already have an account?
  Sign in" line stays below the fold rather than hiding the logo on short screens.
- **Long receipts in parts (parked 2026-11-09).** Decided 2026-11-07: split, don't stitch; multi-part receipts
  ("Add part") and automatic splitting of very tall photos, sent as several images in one request
  ([plan](plans/2026-11-07-long-receipt-capture.md)). Not built. Until then a very long receipt uploads at the largest
  size the model reads, with a short note. Pick it up when long receipts come up again: benchmark first (8–10 of the
  owner's long receipts, kept local, as one shot vs parts), then auto-splitting (about 1 day) or full multi-part
  (about 4–5 days).
- **Email templates cleanup.** One file per template and no committed `generated.ts` (generate at build, or render
  at runtime if measured cheap): [plan](plans/2026-11-08-email-templates-cleanup.md).
- **Play Store app (Trusted Web Activity).** Wrap the PWA with Bubblewrap for a Play Store listing; its native
  splash should allow the Android 12+ bottom branding image ("A product by / BHIMRAJ YADAV"), which installed web
  apps can't show. Verify when building. Until then Android shows the icon only, the byline is iOS-only.
- **A distinctive product name before paid marketing.** "Receipt OCR" is the category's generic name: weak as a
  trademark and hard to find in search. Choose a distinctive name before spending on marketing, while renaming is
  still cheap ([UX decisions](archive/plans/2026-11-07-ux-decisions.md)).
- **Release-based deploys.** Today every push to `main` deploys after CI (migrations by hand). Move to deploying
  tagged releases (for example `v0.x.y` with release notes), so `main` can take merges without each one going live.
- **Per-workspace overrides for Custom deals (deferred 2026-11-08).** Nothing is built for Custom deals yet: the
  card's "Contact us" opens the support form on Plans & limits, and a deal is handled by hand from there. Today a
  limit can only be raised for a whole plan (Admin → Settings), so a single customer's "more members, workspaces or
  scans" has no mechanism. The `workspace_overrides` row sketched in the [BYOK plan](plans/2026-11-07-byok.md) is
  the likely shape, but it may change before it is built; it needs a migration.
- **Approve new accounts before they can scan (owner, 2026-12-30).** An admin switch with three settings: open, approval
  needed, sign-ups paused. With approval needed, anyone can still sign up, then sees a "Request access" card in place
  of uploads; an admin approves or declines, and the person gets an email. Existing accounts aren't affected. Not
  needed at today's numbers; build it if a wave of sign-ups or misuse makes it necessary. Start with the "Pause new
  sign-ups" and "Pause uploads" switches in the
  [incident readiness plan](plans/2026-11-07-security-incident-readiness.md), which are smaller and also cover an
  emergency.
- **Self-hosting.** Vercel's free (Hobby) plan is for non-commercial use and has hard monthly limits; a busy month or
  paying users outgrow it. The exit is already built: the Docker image (`docker/Dockerfile.prod`, Bun runtime), the
  compose stack and the 1 vCPU / 1 GB load test. Decide between Vercel Pro and a small VPS (plus managed Postgres and
  R2, which stay as they are) when traffic or billing makes it necessary.

## Known follow-ups

- **Invites whose email fails:** the inviter sees success, because Better Auth only logs the failure. Tell them, or mark the
  invite as not sent.
- **Shipping on invoices:** a shipping line printed under the subtotal has no field. When the model leaves it out, the
  receipt is marked as not adding up although it was read right (1 of 3 reads in a test on made-up invoices).
- **Free Pro with an old subscription:** an owner given Pro by an admin, whose own subscription is paused or past due, sees no
  Subscription section in Plan and billing.
- **Admin audit log:** no filter for job actions.
- **Shared files on a phone:** Home's upload panel is hidden once there are receipts, but it still takes a waiting shared file
  if Home opens before Add receipts.
- **Requests without a time limit:** `lib/api-request.ts` waits forever on a stalled connection, which leaves a form busy.

- **Camera and photo review, before the public launch:**
  - A switch to turn edge detection off without a deploy: off, admins, everyone.
  - Crop results by phone type in PostHog.
  - One crash guard shared by edge detection and the upright check.
  - A run on a cheap Android phone, and the new review screen on an iPhone in Safari and with a screen reader.
  - Reading accuracy on long receipts at the smaller upload widths.
  - The edge model in the visible licence notices, and a CI accuracy check with the real model.
  - On the smallest phones (375 x 548) with several photos, the picture in Crop is small while the panel below has room.
- **Flaky tests, seen 2026-12-30:** `receipts-small-screens.spec.ts:153` can measure a 44 px button as 43.9999 px, and
  `visitor-analytics.spec.ts:132` passed only on retry.
- **Sign-up numbers in PostHog:** check the account counts and linked visits with the first real sign-up.

- Admin receipt view with the raw extraction (customers no longer see it).
- **Receipt review and the totals check (#216):**
  - The totals check treats a total equal to the subtotal or the line sum as tax-inclusive prices. So a total
    misread as the subtotal raises no warning. Fixing that needs a `taxIncluded` signal from extraction.
  - At millions of `receipts` rows, revisit how review-style columns are added: the FK `NOT VALID` then
    `VALIDATE`, and the index `CONCURRENTLY`, in separate migrations (`0002` runs as one transaction).
- **From the 2026-11-09 Home incident** ([note](archive/reviews/2026-11-09-home-stuck-incident.md), fixed in #210 by moving to
  node-postgres; server role timeouts applied the same day, see [db.md](architecture/db.md)):
  - Pushed-screen slide transitions, off since #205, are restored (2026-12-05). The incident note had already ruled
    them out as the cause. Restoring them found two smaller faults in Back, both fixed: a double tap stepped back
    twice, and every Back froze for its full 300 ms wait because `requestAnimationFrame` never fires inside a view
    transition's update callback. e2e covers a double tap, Back while loading, a reload and no View Transitions API.
  - `db.pool_error` is only logged once core's Db layer is built; a process that has only built the auth pool logs
    nothing for an idle-client error.
  - A CI job against a real PgBouncer in transaction mode.
- **From the [database review](archive/reviews/2026-11-09-database-review.md)** (owner said go on D4 only so far): D1 backups
  (#131, then Supabase Pro at launch), D2 turn off the Supabase Data API and revoke `anon`/`authenticated` grants, D3
  retention and a purge job.
- **From the 2026-11-12 staff code review (#217):**
  - Covered by the reliability track in flight: the orphaned-object sweep and a non-retryable `NoSuchKey` in the
    extract job.

- Linking a new subscription looks up early revoking adjustments in `billing_events` with a sequential scan. Add a
  partial expression index `billing_events (provider, (payload->'adjustment'->>'subscriptionId')) where outcome =
'unmatched'`; fold it into the next schema change.
- Storage cap per workspace (decided 2026-11-14: Free 100 MB, Pro 5 GB, admin-editable): `feat/storage-cap` adds
  `receipts.file_bytes` and `file_meta` (migration `0013`, which also drops `user_credentials`), the exact sum at
  upload under the workspace lock, the backfill job, and the storage UI in the same release (decided 2026-11-17): Billing
  always, the usage card and phone strip from 80%, the upload panel's full state, the plan cards, the upgrade modal and
  /terms. A file that doesn't fit is skipped and the batch carries on. Per-workspace overrides wait for a custom deal
  (`workspace_limit_overrides`, see decisions). Re-measure `avg(file_bytes)` two weeks after the backfill.
- The one-time "protect your receipts" card (after the fifth receipt) is dismissed with a per-browser cookie, so it
  shows once more on each new device. A per-user column (`user.security_prompt_dismissed_at`) needs a migration;
  fold it into the next schema change.
- The last-sign-in-method guard on `/unlink-account` reads, then Better Auth deletes: two disconnects sent at the same
  moment (Google and GitHub, no password or passkey) could both pass. Needs a lock on the user's account rows if it
  matters; the UI sends one at a time. Accepted (user-initiated, recoverable: Forgot password recreates a
  credential). The same read-then-delete applies to `/passkey/delete-passkey`. Recoverable because Better Auth
  1.7.18's `resetCredentialPassword` (`better-auth/dist/utils/password.mjs`, called by `/reset-password`) creates a
  `credential` account when the user has none; re-check that on every Better Auth upgrade, since the acceptance rests on
  it.
- Settings → Security shows a connected Google or GitHub account by its connection date only (the per-view
  `accountInfo` call to the provider was removed). Showing the address or username would mean storing it at link time.

- `/list-sessions` is an ungated read of the user's own sessions now that `freshAge` is 0 (Better Auth's freshness check
  was its only guard). Low: it shows a session thief the user's other devices; gate it with step-up if that matters.
- Sign-ins finished through `/two-factor/verify-totp` or `/two-factor/verify-backup-code` aren't in `isSignIn`
  (`lib/auth-two-factor.ts`), so a TOTP user's second sign-in from the same browser doesn't replace the earlier
  session. The password step clears the session cookie first, so the earlier token has to be carried through the
  challenge to find it.
- Database review items not done in the schema-fixes PR (#127): backups and a restore drill (H1), revoking `anon` and
  `authenticated` grants and checking the Data API is off (H4), pool on `globalThis` and role-level timeouts (M3), the
  quota statement profile (M4), an `ocr_call_status` lookup table (M1), dropping
  `storage_source` with BYOK (M6, L5; `user_credentials` goes in `0013`), trigram search and admin indexes when they slow down (L2, L3), lock ordering
  between admin re-run and user retry (L4).
- Support messages (from the [support data review](archive/reviews/2026-11-13-support-data-cto.md)): stored, triaged in
  `/admin/support` and deleted by the daily `maintenance.purge` job 12 months after closing (or after sending or the
  last status change, while not closed); the notification mail carries only a link. Migration `0008` indexes the
  purge's scan. Still to do: the Resend bounce webhook and suppression table (PR 4, owner: later).
- Retention: the daily `maintenance.purge` job deletes support messages, expired sessions (1 day after expiry, with
  their step-up codes), `step_up_events` (90 days), invitations (30 days after expiry), finished jobs (30 days; dead or
  cancelled 90) and the admin audit log (2 years); the privacy page gives the ones for personal data in general terms. The columns it
  scans are indexed since migration `0015`.

- Share target: a cross-site form can plant a share in a visitor's cache (the referrer can be hidden). The Keep and
  Discard prompt, the 10-minute expiry and the size caps are the guard.
- Encryption key rotation: re-encrypt job + per-version counts + split from the auth secret (see
  [BYOK plan](plans/2026-11-07-byok.md#9-key-rotation-and-encryption-at-rest)).
- FAQ uses a raw `<details>`; add a server-friendly Disclosure primitive to `packages/ui`.
- PDF page cap gaps: the hand-written page counter (`packages/core/src/pdf-pages.ts`) can undercount when the word
  `stream` sits inside a string or `/stream` is used as a name, when `endobj` sits inside a string, when comments sit
  inside a dictionary, and for encrypted object streams. The list is not exhaustive. The cap is a
  cost guard, not a security boundary: uploads are size-capped, the daily quota bounds total cost and the ledger
  records real tokens per call, so an outlier is visible. If abuse shows up, count with a real reader (pdf.js in a
  worker with a timeout) rather than parsing further by hand.
- Upload encoding numbers (`ENCODING` in `apps/web/lib/upload-encoding.ts`) are from `sharp`, not Safari. Read real
  iPhone bytes per pixel from `receipt.upload` (`file.bytes_per_pixel`, `encode.quality`) and retune; then run the
  quality sweep (q85 / 80 / 72 / 65) on the bench set to confirm the 0.65 floor costs no accuracy. A `budget:<MP>/<floor>`
  prep in `packages/bench/prep.ts` and real long-receipt crops would let the bench measure the size options too.
- B&W uploads are JPEG. A palette PNG would be smaller where the filter output is pure black and white, but canvas
  `toBlob` writes only 32-bit PNG; it needs a small PNG writer. Not done.
- Crop detection, known limits (fixtures in `packages/vision/tests/detect/detect-quad.test.ts`): on a crumpled receipt the sides bow inward and the
  straight quad takes in a strip of table along them; a lighter band of table beside the paper (bounce light) joins
  the paper above the threshold and widens the quad. Both need edge-based line fitting rather than a thresholded
  mask; a mask opening was tried and does not help.
- Image shrinking (browser, `apps/web/lib/upload-prep.ts`): decode large photos at reduced size
  (`createImageBitmap` `resizeWidth`/`resizeHeight`, after reading the dimensions from the header) to cut peak memory
  on phones; and strip metadata on the server for files the browser couldn't decode or encode (for example HEIC
  outside Safari, or a canvas memory error), which still upload with their EXIF.
- Zod at every boundary: `PATCH /api/receipts/[id]` validates by hand and drops bad values; history/export query
  params, `apps/web/lib/env.ts` and customer forms should share Zod schemas (today Zod covers only the AI output
  schema, admin settings and admin actions).
- Bot protection: shipped, optional by env (`NEXT_PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`). Turnstile guards
  sign-up, sign-in, password reset, resend confirmation (Better Auth `captcha` plugin) and `/api/contact`.
  `scripts/test.sh --turnstile` and the CI job "E2E (Turnstile and analytics builds)" run its e2e with Cloudflare test keys.
- Contact-form auto-reply (`email.contact-reply` job, 1 per address and 3 per IP a day): the job's `scrubPayload` empties
  the address and first name once it succeeds or dies. The reply promises an answer "usually within 2 business
  days": owner to confirm or change that number.
- Best-practice reviews ([Next.js](archive/reviews/2026-11-06-nextjs.md), [React](archive/reviews/2026-11-06-react.md),
  [shadcn/UI](archive/reviews/2026-11-06-shadcn-ui.md)): quick wins in progress; later, shared primitives (Spinner, Meter,
  Checkbox, Avatar, Empty, Pagination), Button aligned with base-nova, one form system on `Field`.
- Admin Settings shows "Last saved by…" for a saved OCR chain that was discarded as invalid.
- HEIC conversion untested (no fixture or Safari in CI); add a WebKit e2e project later.
- Better Auth: verify the OAuth callback turns a banned user into `?error=BANNED_USER`.
- Better Auth 1.7.18 (#90): `runInBackgroundOrAwait` now logs and drops errors thrown in email callbacks
  (`sendResetPassword`, `sendVerificationEmail`, `sendDeleteAccountVerification`, `sendChangeEmailConfirmation`), so
  `deliver()`'s "undelivered fails the request in production" no longer holds there: the user is told to check their
  inbox anyway. Refusals that must reach the user (sole owner, per-address caps for deletion and email change) run in
  `hooks.before` instead. Decide whether to surface delivery failures some other way.
- Settings → Delete account: in the type-your-email confirm dialog, Tab can move focus out while the confirm button
  is disabled (Base UI focus guards with a disabled last button; not reproduced locally).
- Account deletion grace period: soft-delete for 7 days with an undo link before the data goes (today the emailed
  link deletes at once).
- E2E for account deletion and email change: the e2e harness doesn't capture email yet (the dev mail log only goes to
  the server's stdout), so these flows are covered by `apps/web/lib/step-up.int.test.ts` only.
- Email change: the new address gets the sign-up wording ("finish setting up your account") from
  `verificationEmail`; and an unverified account's old address gets no notice (Better Auth skips the approval step).
- Delete `apps/web/lib/receipt-permissions.ts` in favour of one permission map in core.
- Benchmark: results are committed for 31 real receipts ([2026-11-07-real](../packages/bench/results/2026-11-07-real.md)); the Nepal set is still small, and the arithmetic-checks cascade (`--cascade`) does not exist yet.
- Load test findings (after #37): upload capacity on the small server fell from 64/s to between 12/s (holds) and
  48/s (fails: end-to-end p95 17 s, Postgres CPU 87%). The quota count (`ocr_rounds` per user, per page and twice per
  upload) is still the top Postgres statement, with the job queue queries next. Next: a performance track that fills
  in the 24/36/48 ladder after #38, profiles both, replaces the quota count with something cheaper, and runs a
  30-minute soak. The app also holds up to 10 connections against a pool max of 5. Pages emit `page.render` events
  from #52 on.
  Step 1 of the 2026-12-03 database review's P1-2 (fix/quota-one-scan): the quota statement reads each round's calls
  once through a LATERAL aggregate and computes the day and the month in one pass over the month's rounds. Step 2
  (outcomes stored on `ocr_rounds`, D5) is still open.

- Perf/SEO follow-ups from [the audit](archive/reviews/2026-11-06-perf-seo.md) on files other tracks own: root layout
  preloads DM Sans with the `opsz` axis (62 KB) and JetBrains Mono (40 KB) on every page, and its `openGraph.url: "/"`
  and 179-char description reach pages without their own metadata (PWA track); receipt page `<img>` has no
  width/height and its `dl` wraps `dt`/`dd` in extra divs, and the history search box is the LCP element after
  hydration (mobile shell track).

Carried over from plans and reviews when they were archived, each checked against the code on 2026-12-29:

- Decided 2026-11-14, not built: the Settings Usage page ([spec](reviews/2026-11-14-usage-and-pricing-design.md)) and the VAT purchase book ([plan](plans/2026-11-14-vat-purchase-book.md)); listed in the [handoff](archive/plans/2026-11-14-handoff.md).
- `/receipt-to-csv` launch gate: the owner sets the pass bar for guesses (suggested: a wrong total on at most 1 of 23), and the phone test also covers portrait photos, a second visit and the CSV download on iOS ([second opinion](archive/design/receipt-to-csv-spec-review.md)).
- `/receipt-to-csv` targets, suggested and not decided: 5% of completed reads lead to a sign-up within 8 weeks of indexing; drop the page under 2% and under 10 sign-ups ([plan](archive/plans/2026-12-04-try-it-and-photo-check.md)).
- `/receipt-to-csv` v1.1 is specified in the archived [spec](archive/design/receipt-to-csv-spec.md) and its [decisions](archive/design/receipt-to-csv-decisions.md).
- Owner to decide: camera auto-capture, off by default, after measuring confident but wrong outlines from the crop outcome events (D5 in the [camera spec](archive/plans/2026-12-06-steady-camera-outline-spec.md)).
- Push notifications wait for data nobody collects yet: record whether the page was hidden when a batch's last receipt finished ([UX decisions](archive/plans/2026-11-07-ux-decisions.md)).
- Replace the photo or scan again on an existing receipt; only a failed read can be retried today ([next up](archive/plans/2026-11-08-next-up.md)).
- Per-receipt "wrong reading" flag with a reason, and an admin view of edit rate per field and model ([review](archive/reviews/2026-11-07-review-state-and-flagging.md)).
- Bulk "Mark reviewed" and a next-to-check step from a receipt ([design critique](archive/reviews/2026-11-12-design-critique.md)).
- Receipt search doesn't cover the seller's tax ID ([data review](archive/reviews/2026-11-14-receipt-data-review.md)).
- Nobody is emailed when a shared workspace is deleted; the dialog asks the owner to tell the others first.
- A suspended owner still counts as an owner when another one leaves or changes role.
- Workspace page, small follow-ups: say so when a delete is refused after some receipts are gone; check every subscription row, not just the current one; take the name in "You're now in" from the workspace that opened; keep the members list when billing can't be read.
- Users can sign out all other devices at once, but can't see a list or sign one out; only admins can ([passkeys plan](archive/plans/2026-11-06-passkeys-2fa.md)).
- No self-serve export of original files and account data; a copy is by request ([readiness](archive/reviews/2026-11-06-readiness.md)).
- PostHog has no event for a workspace created or an invite sent or accepted ([observability plan](archive/plans/2026-11-06-observability.md)).
- No admin view of subscriptions and unmatched billing events; they are read from the database ([billing review](archive/reviews/2026-11-13-billing-cto.md)).
- Revisit the pricing unit if several Pro owners want more workspaces, Pro teams of four or more keep hitting the pool, or most subscribers scan under 150 a month ([options](archive/plans/2026-11-08-pricing-unit-options.md)).

## How to resume on another machine

1. `git clone`, `bun install --frozen-lockfile`, then follow the [README](../README.md) local setup.
2. Tests the way CI runs them: `scripts/test.sh` (compose Postgres on 5433 + RustFS on 9000, fresh test database,
   unit + Playwright e2e). Integration suites: `bun run --filter @receipt-ocr/core test:int` and `--filter @receipt-ocr/web test:int` against a throwaway database.
3. Conventions:
   - One worktree per track under `.claude/worktrees/` (git-ignored), branched from `origin/main`; remove it after
     merge.
   - Squash-merge every PR. For stacked PRs, update each child with merge commits only (no rebase or force push):
     merge the parent branch, then `git merge -s ours <parent squash commit>` after checking the trees match, then
     `git merge origin/main`. GitHub stacks need the async merge endpoint (`PUT …/pulls/{n}/merge-async`).
   - Every PR gets an independent review before merge; fix P0/P1 first.
   - Dependencies: exact pins, ≥7 days old (`bunfig.toml` cooldown), `bun run check:deps`.
   - PR descriptions start with "What does this PR do?".
4. Plans live in `docs/plans/`, reviews in `docs/reviews/`, dated. Add new ones there rather than in local notes. Finished
   ones and the shipped history are in [`docs/archive/`](archive/README.md).
