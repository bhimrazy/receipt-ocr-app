# Deployment

How to set up a new environment, and what to do on every release after that. Local development is in the
[README](../README.md).

Production runs on Vercel with Supabase Postgres and Cloudflare R2. The Docker image (`docker/Dockerfile.prod`) runs
the same app on Bun anywhere else.

## What you need

| Piece    | Production choice            | Alternatives                               |
| -------- | ---------------------------- | ------------------------------------------ |
| App host | Vercel                       | Any Docker host (`docker/Dockerfile.prod`) |
| Database | Supabase Postgres            | Any Postgres 15+                           |
| Storage  | Cloudflare R2                | AWS S3, RustFS, any S3-compatible store    |
| OCR      | Google Gemini API key        | —                                          |
| Email    | Resend                       | None: mail is logged instead of sent       |
| Sign-in  | Google and GitHub OAuth apps | Email and password only                    |

## First-time setup

### 1. Database

Create the Postgres database. On Supabase, note both connection strings:

- **Transaction pooler (port 6543)** for the app: `DATABASE_URL`.
- **Session pooler (port 5432)** for migrations: `DIRECT_URL`. Schema changes fail on the transaction pooler.

On Vercel, apply migrations with the **Database Migration** workflow (see [Migrations](#migrations)). For a
brand-new database you can also apply them from your machine:

```bash
DIRECT_URL='<session pooler URL>' bun run db:migrate
```

`drizzle-kit` records what it applied in `drizzle.__drizzle_migrations`, so running it again only applies new files.

Then, as a one-time setup step, run the two `ALTER ROLE` statements (10 s `statement_timeout`, 15 s
`idle_in_transaction_session_timeout`) on the role the app connects as; the SQL, how to check and undo it, and what it
affects are in [db.md](architecture/db.md#design-principles-and-invariants).

On Supabase, also (staging first, then production):

1. **Switch the Data API off:** Integrations, Data API, turn **Enable Data API** off. The app never uses it, and with
   it off none of the generated REST endpoints answer, whatever the grants. The migrations also revoke every grant
   to `anon`, `authenticated` and `service_role` in `public` (`service_role` bypasses row-level security), so a
   table is not reachable even if the API is switched back on.
2. **Enforce SSL:** Database, Settings, SSL Configuration, turn **Enforce SSL on incoming connections** on. Supabase
   reboots the database to apply it (a few seconds on a small project), so do it outside busy hours. Supabase
   doesn't enforce it by default.
3. **Check `DATABASE_SSL_CA`** is set for the environment (Vercel, and the Database Migration workflow's secrets).
   Without it the pool encrypts but does not verify the server ([db.md](architecture/db.md#design-principles-and-invariants)).

### 2. Storage

Create a private bucket (for example `receipt-ocr`) and an API token with read and write access to it. Receipt
images are served through short-lived signed URLs, so the bucket stays private.

Add an object lifecycle rule for the prefix `originals/` that deletes objects after 91 days
([why](#original-photos-migration-0016)). Give it that prefix and no other: receipts live in the same bucket.

### 3. OAuth apps (optional)

Each provider turns on only when both its ID and secret are set. Use these callback URLs:

- Google: `https://<your domain>/api/auth/callback/google`
- GitHub: `https://<your domain>/api/auth/callback/github`

### 4. Environment variables

Set these in Vercel (Project → Settings → Environment Variables, Production) or in the container's environment.
`apps/web/.env.example` explains each one; [production-environment.md](production-environment.md) walks through them in order
(R2, AI keys, Resend), marking which are secrets.

| Variable                                   | Required          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                             | Yes               | Transaction pooler URL on Supabase.                                                                                                                                                                                                                                                                                                                                                                                           |
| `DIRECT_URL`                               | For migrations    | Session pooler URL. Not needed by the running app; CI reads it from the `staging-db` and `production-db` GitHub environments, not from Vercel.                                                                                                                                                                                                                                                                                |
| `BETTER_AUTH_SECRET`                       | Yes               | `openssl rand -base64 32`. See [Rotating the auth secret](#rotating-the-auth-secret).                                                                                                                                                                                                                                                                                                                                         |
| `BETTER_AUTH_SECRETS`                      | No                | Versioned secrets for rotation, current first: `2:<new>,1:<old>`.                                                                                                                                                                                                                                                                                                                                                             |
| `BETTER_AUTH_URL`                          | Yes               | The exact origin users visit, e.g. `https://receiptocr.example.com`. Requests from any other host (such as a `*.vercel.app` alias) are refused. Leave it unset for Vercel previews.                                                                                                                                                                                                                                           |
| `NEXT_PUBLIC_SITE_URL`                     | No                | Not read any more. Canonicals, the sitemap and social cards use `PRODUCTION_HOST` in `apps/web/lib/seo-hosts.ts`.                                                                                                                                                                                                                                                                                                             |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`    | Yes               | For R2, `S3_REGION=auto`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Yes               |                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `S3_FORCE_PATH_STYLE`                      | No                | `true` for RustFS and other self-hosted stores.                                                                                                                                                                                                                                                                                                                                                                               |
| `GOOGLE_GENERATIVE_AI_API_KEY`             | Yes               | Gemini key.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ANTHROPIC_API_KEY`                        | No                | Claude key. Offers the Claude models in **Admin → Settings**; Gemini stays the default. Use a key of its own with a monthly spend limit in the Anthropic Console.                                                                                                                                                                                                                                                             |
| `GROQ_API_KEY`                             | No                | Groq key. Offers Qwen 3.8 27B (vision) in **Admin → Settings**. Free-plan limits (30 requests and 8K tokens a minute, 1K requests a day) are in [ai.md](architecture/ai.md#groq). **Before adding a site key, enable Zero Data Retention** in the Groq org's Data Controls settings: without it Groq may log inputs and outputs for up to 30 days ([Your Data](https://console.groq.com/docs/your-data), checked 2026-11-07). |
| `OPENAI_API_KEY`                           | No                | OpenAI key. Offers GPT-6 Luna and GPT-6.1 Terra in **Admin → Settings**. Use a project key with a spend limit. OpenAI keeps requests up to 30 days for abuse monitoring; zero data retention needs OpenAI's approval (see [ai.md](architecture/ai.md#openai)).                                                                                                                                                                |
| `STORAGE_ORPHAN_SWEEP_DELETE`              | No                | `true` lets the daily orphan sweep delete stored files no receipt row points at. Unset (the default), it only reports them on its `job.attempt` event; review a few runs first. Never share a bucket between databases ([jobs](architecture/flows/jobs.md#orphan-sweep)).                                                                                                                                                     |
| `OCR_DAILY_CAP`                            | No                | Spend guard: OCR rounds per UTC day across all users (each upload or retry is one round, plus each provider attempt).                                                                                                                                                                                                                                                                                                         |
| `RESEND_API_KEY`, `EMAIL_FROM`             | Yes in production | Without them, verification and reset links are only logged.                                                                                                                                                                                                                                                                                                                                                                   |
| `SUPPORT_EMAIL`                            | Yes in production | Inbox for support-form messages.                                                                                                                                                                                                                                                                                                                                                                                              |
| `ADMIN_EMAILS`                             | Recommended       | Comma-separated emails made admin when they sign up.                                                                                                                                                                                                                                                                                                                                                                          |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No                | Google sign-in.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | No                | GitHub sign-in.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `TRUSTED_IP_HEADERS`                       | Off Vercel only   | The header your proxy sets to the client IP, e.g. `x-forwarded-for`. The app refuses to start in production without it, because rate limits would otherwise share one bucket. Leave unset on Vercel.                                                                                                                                                                                                                          |
| `TRUSTED_PROXIES`                          | No                | Required if your proxy appends to that header rather than overwriting it (nginx's default). Otherwise every client shares one rate-limit bucket, and the app logs `http.client_ip_unresolved`.                                                                                                                                                                                                                                |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`           | No                | Cloudflare Turnstile site key. Set with `TURNSTILE_SECRET_KEY` to turn bot protection on; see [Bot protection](#bot-protection-turnstile). Baked in at build time.                                                                                                                                                                                                                                                            |
| `TURNSTILE_SECRET_KEY`                     | No                | Turnstile secret key. Server only.                                                                                                                                                                                                                                                                                                                                                                                            |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`            | No                | GA4 id (`G-…`): the consent card asks, then GA after consent; see [Analytics and cookie consent](#analytics-and-cookie-consent). Build time; an invalid value leaves GA off.                                                                                                                                                                                                                                                  |
| `NEXT_PUBLIC_CORNER_MODEL`                 | No                | `off` turns off the camera's on-device outline model; see [the runbook](runbook.md#turn-off-the-camera-outline-model). Unset, it is on. Build time.                                                                                                                                                                                                                                                                           |
| `AUTH_REQUIRE_EMAIL_VERIFICATION`          | No                | Defaults to `true` in production. Set `false` only for tests.                                                                                                                                                                                                                                                                                                                                                                 |
| `ADMIN_MFA_ENFORCE`                        | No                | Defaults to on in production: admins need two-step sign-in. `false` is the emergency off switch (see [Admin locked out](#admin-locked-out-of-two-step-sign-in)).                                                                                                                                                                                                                                                              |
| `OCR_PROVIDER`                             | No                | `fixture` returns canned results. Tests only.                                                                                                                                                                                                                                                                                                                                                                                 |

### Bot protection (Turnstile)

Optional. With it on, sign-up, sign-in, password reset, resending the confirmation link and the support form
require a passed [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) check. It is invisible unless
Cloudflare needs the visitor to do something.

1. In the Cloudflare dashboard, open **Turnstile**, add a widget for your domain in
   **Managed** mode, and copy the site key and secret key.
2. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` together. The app refuses to start with only one.
   Tokens must report the `BETTER_AUTH_URL` hostname; `TURNSTILE_ALLOWED_HOSTNAMES` (comma-separated) overrides that.
3. Redeploy. The site key is inlined into the client bundle when the app is built, so changing it needs a new build;
   the secret is read at runtime. The Content Security Policy allows `challenges.cloudflare.com` only when the site
   key is set.

If Cloudflare cannot be reached when a form is submitted, the request is refused rather than let through. For local
and test runs, Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) work
on any host: site `1x00000000000000000000AA` with secret `1x0000000000000000000000000000000AA` always passes; secret
`2x0000000000000000000000000000000AA` always fails. Their siteverify reports the hostname `example.com`, so set `TURNSTILE_ALLOWED_HOSTNAMES=example.com` with them. `scripts/test.sh --turnstile` does that.

### Analytics and cookie consent

Analytics runs only on public pages (`isAnalyticsPath` in `apps/web/lib/consent/config.ts`), never in `/app`
or `/admin`, and page addresses are sent without their query string.

- **Vercel Web Analytics** (cookie-free page counts) is on in every Vercel build. Turn it on for the project in the
  Vercel dashboard (**Analytics → Enable**); no env var is needed. Visitors can switch it off in Cookie settings, and
  Do Not Track and Global Privacy Control turn it off, and with GA configured it waits for a choice. Docker images run no analytics.
- **PostHog** counts visits the same way, keeps an analytics cookie and stops on Decline, once `POSTHOG_KEY` is
  set for the build ([production-environment.md, 9d](production-environment.md#9d-posthog)). The consent card shows on
  public pages until the visitor answers.
- **Google Analytics 4** is optional. Bump `CONSENT_VERSION` when turning it on, so earlier answers don't count for
  it. Set `NEXT_PUBLIC_GA_MEASUREMENT_ID` and rebuild. The consent card then asks about it, and gtag.js loads only after a visitor accepts, with Consent Mode v2 signals denied by default and only
  `analytics_storage` ever granted. The CSP adds Google's origins only when the id is set. In the GA property:
  - Admin → Data streams → Enhanced measurement: turn off **Page changes based on browser history events**. The app
    sends its own page views with stripped URLs; GA's history events would send the full URL.
  - Leave Google signals and ads links off. Nothing in the app asks for advertising consent.

When analytics cookies start covering something new, bump `CONSENT_VERSION` in
`apps/web/lib/consent/config.ts`: the card asks again, and an earlier objection to visit counts still holds.
Don't bump it when the card's text and what waits for an answer stay the same: a new sentence in the privacy policy is enough,
and with Google Analytics on a bump stops analytics for everyone who accepted until they answer again. New cookies or storage keys need an entry in `apps/web/lib/consent/cookies.ts`
(a unit test fails otherwise); check that the summary on `/cookies` still holds.

### 5. Deploy

**Vercel.** `.github/workflows/production.yml` deploys `main` automatically after CI passes on a push, unless the
release changes migrations (see [Migrations](#migrations)). Pull requests get a preview deploy from
`.github/workflows/preview.yml`. To deploy by hand, run the **Vercel Production Deployment** workflow from the
Actions tab on `main`; a manual run deploys once CI passed on that commit and production has its migrations.

The Vercel workflows use two GitHub environments (Settings → Environments):

| Environment         | Used by                                                                                  | Branch policy                       | Secrets                                                                   | Variables                                           |
| ------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| `vercel-preview`    | `preview.yml`                                                                            | None: previews run from PR branches | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                      | None                                                |
| `vercel-production` | `production.yml` (deploy job) and `vercel-cleanup.yml` (`plan`, `delete`), all from main | Selected branches → `main` only     | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `SENTRY_AUTH_TOKEN` | `PRODUCTION_DOMAIN`, `SENTRY_ORG`, `SENTRY_PROJECT` |

Don't add a branch policy to `vercel-preview`, or previews stop, and put nothing there that only production may
read: a PR branch can change `preview.yml` and print what that environment holds. Create `vercel-production` with
its branch policy **before** adding secrets to it (an environment without one lets any branch's workflow read them);
if either environment is missing, GitHub creates it empty on the next run and that workflow fails at `vercel pull`.
The Sentry values are the organization and project slugs; neither is secret, and the Sentry URL comes from the
organization token itself. Without any of them, or without the token, the deploy warns and goes on
without uploading source maps.

**Every production secret is stored as Vercel _Sensitive_.** Sensitive values can't be read back, so `vercel pull` in
CI gets empty or placeholder values for them and the build must not depend on them: `lib/env.ts` treats a malformed
runtime-only secret as unset during `next build` and refuses it only when the server starts. Mark any new production
secret Sensitive when you add it.

**The Vercel token reaches PR runs.** `vercel-preview`'s `VERCEL_TOKEN` is available to same-repository PR runs
of `preview.yml`. Both environments hold team-scoped Vercel tokens for now, and a team-scoped token can deploy to
production, so a PR branch could do so with the preview one. The split keeps `SENTRY_AUTH_TOKEN` and the production
variables away from PR runs, but not this. What limits it today: production
secrets are Sensitive, so the token can't read them back, and the repository has no outside collaborators (fork PRs
get no secrets). The full fix is a separate Vercel project for previews with its own token. Treat the token as a
production credential and rotate it if a PR workflow might have leaked it.

**Docker.** Build `docker/Dockerfile.prod`, run migrations once with the `builder` stage
(`bun run db:migrate`, as the `migrate` service in `docker-compose.yml` does), then start the image with the
variables above, `TRUSTED_IP_HEADERS` included.

### Migrations

Migrations run **only by hand**, through [`db-migrate.yml`](../.github/workflows/db-migrate.yml) (Actions →
**Database Migration** → Run workflow on `main`, choosing `staging-db` or `production-db`). It runs
`bun run db:migrate` with that environment's `DIRECT_URL` (the session pooler URL, port 5432). No other workflow runs
it, and previews never do.

`production.yml` never deploys code whose migrations may not be applied. On its automatic path it compares
`apps/web/drizzle/` between the commit CI tested and the commit production runs
(`.github/scripts/last-deployed-sha.sh`: the commit the live site reports at `/api/health`; if that can't be read the
gate skips). If anything changed there, it skips the deploy and the run summary says what to do. It also skips a
commit that is not newer than production (a CI re-run on an older commit). `deploy-production` repeats that check
on every run, re-runs included, so no path deploys an older commit; a rollback is a promote in Vercel.
After deploying, the job fails if `/api/health` doesn't report the new commit within about three minutes, or if
`/api/health/ready` then doesn't report the database and storage working (see runbook.md, Production did not move and
Production is not ready). A manual run instead checks that CI passed on the commit and that the newest successful
**Database Migration** run for `production-db` had the same `apps/web/drizzle/`; otherwise it refuses: "main has
migrations production hasn't run: run Database Migration for production-db first."

CI on `main` may rely on the merged PR's run for its slow jobs, when that run tested exactly the same files; the
summary of `CI OK` links it ([how it is proved](architecture/tooling.md#when-main-skips-the-slow-jobs)).

```text
push to main → CI → production.yml: newer than production, no migration changes → deploy
                                    migration changes                         → skip ("run Database Migration ...")
                                    older than production                     → skip
```

How the migration job behaves:

- Migrations run as `postgres`, whose role has a 10 s `statement_timeout`. A statement that may take longer (an index
  build or a backfill on a big table) must start with `SET LOCAL statement_timeout = '…'` next to the existing
  `SET LOCAL lock_timeout` ([db.md](architecture/db.md#design-principles-and-invariants)).
- `bun run db:migrate` (drizzle-orm's migrator, through `packages/db/src/migrate.ts`, which prints the Postgres
  error that `drizzle-kit migrate` hid) applies all pending files in **one transaction**, so a failed run leaves that database exactly
  as it was. It then checks that every journal entry is recorded and fails if one was skipped
  ([db.md](architecture/db.md)).
- A `preflight` job runs before the environment's approval. It requires a successful CI run for a push of this
  commit (wait for CI after merging), and it fails, rather than skips, when started from any ref but `main`. For
  `production-db` it also requires the newest successful `staging-db` run to have the same
  `apps/web/drizzle/` as this commit ("run staging first on this commit"). Runs are named `Migrate <environment>`,
  which is how these lookups find them; any lookup that fails refuses the run.
- The URL isn't printed: GitHub masks the secret, the check step validates its shape without echoing it and also
  masks the decoded username (it carries the Supabase project ref) and password, and `drizzle-kit` runs without `--verbose`.
- CI's static job runs `bun run db:generate` (no database needed) and fails if `apps/web/drizzle/` changes, so a
  schema change can't merge without its migration.
- One run per database at a time (`concurrency: db-migrate-<environment>`, never cancelled while running). GitHub
  keeps only one _pending_ run per group, so a second run started while one waits (for example for approval) cancels
  the waiting one.

The environments, set up in this order (GitHub: Settings → Environments → New environment):

1. **Create the environments with the branch policy first:** `staging-db` and `production-db`, each with
   Deployment branches → Selected branches → `main` only. Adding a secret to an environment without that policy lets
   any branch's workflow read it.
2. **Then add the secrets:** `DIRECT_URL` in each.
3. **Then merge** anything that relies on them.

| Environment     | Branch policy                          | Secret                                                 |
| --------------- | -------------------------------------- | ------------------------------------------------------ |
| `staging-db`    | `main` only                            | `DIRECT_URL`: `receipt-ocr-staging` session pooler URL |
| `production-db` | `main` only; required reviewer (owner) | `DIRECT_URL`: `receipt-ocr` session pooler URL         |

Both exist today. If one is ever missing, GitHub creates it empty, with no branch policy, on the first run; the job
then fails at "Check the secret is set".

### Staging and previews

- **Getting a preview:** until launch, a PR deploys a preview only when it has the `preview` label. Add it once the PR
  is ready to look at: `gh pr edit <number> --add-label preview`. The deploy starts at once and its link is posted on
  the PR. Later pushes don't redeploy; to refresh it, remove and re-add the label. Each deploy counts toward Vercel's
  100 a day, which production shares.
- **Production skips merges that ship nothing:** when everything since the last production deploy is docs, Markdown,
  tests, benchmarks, repo scripts or CI config (`.github/scripts/shipped-files.sh`), the gate skips the deploy; the next
  merge that changes the app deploys it all.
- **Staging database:** Supabase project `receipt-ocr-staging` (us-east-1, same region as production and the `iad1`
  functions). Migrate it before production on every release with migrations, and check it there first.
- **Previews:** set the Vercel project's **Preview** variables to staging: `DATABASE_URL` (staging transaction
  pooler), separate storage bucket or prefix, and a different `BETTER_AUTH_SECRET` from production. Leave
  `BETTER_AUTH_URL` unset: on a preview (`VERCEL_ENV=preview`) the app uses `https://$VERCEL_BRANCH_URL`, or
  `https://$VERCEL_URL` when there is no branch alias. Sign-in, invite, verification and reset links then point at the
  preview, never at production. The preview's own hosts are trusted on a preview even when `BETTER_AUTH_URL` is set
  there (it then only changes the canonical origin and email links). Production ignores both variables and always
  uses exactly `BETTER_AUTH_URL`.
- **Fixed preview:** pushing to the `preview` branch deploys it and serves it at
  `preview.receipt-ocr.bhimraj.com.np`. See [Domains in production-environment.md](production-environment.md#domains).
- **Protect previews:** turn on Vercel Deployment Protection (Project → Settings → Deployment Protection, Vercel
  Authentication for preview deployments) so only your team can open them. They hold a working sign-in against the
  staging database.
- **Previews never run migrations.** A PR that adds a migration has no tables on staging until it merges and someone runs
  **Database Migration** on `staging-db`, so pages that touch the new schema fail on that PR's preview. Test those against the
  local compose stack (`scripts/test.sh`), which applies every migration to a fresh database.
- **Email:** keep verification on. Give Preview its own `RESEND_API_KEY` and `EMAIL_FROM` (a separate key, and
  Resend's test addresses such as `delivered@resend.dev` for throwaway accounts); previews then send links to the
  preview. Without a mailer, email sign-up can't complete on a preview.
- **Google and GitHub sign-in** need each preview host registered as a callback URL, which the random hosts make
  impractical. Leave the OAuth variables unset for Preview so the buttons are hidden, and use email and password.
- **Turnstile:** tokens must come from one of the preview's hosts. Use Cloudflare's test keys for Preview, or leave
  Turnstile off there.
- **Indexing:** only `PRODUCTION_HOST` (`apps/web/lib/seo-hosts.ts`) is indexable. Every other host gets
  `Disallow: /` in robots.txt, `X-Robots-Tag: noindex, nofollow` on every response (next.config.ts, keyed on the
  request host) and no `/llms.txt`, so custom preview domains are covered without any Vercel setting. Both checks
  read the `Host` header, so a reverse proxy in front of the Docker image must pass the original `Host` through
  (nginx: `proxy_set_header Host $host;`), or production is served as noindex.

### 6. First admin

Put your email in `ADMIN_EMAILS` before you sign up. For an account that already exists:

```sql
UPDATE "user" SET role = 'admin' WHERE email = 'you@example.com';
```

Then open `/admin/settings` and check the plan limits and the OCR model chain. Until something is saved there, the
app uses the defaults in `packages/core/src/plans.ts` (Free: 20 receipts a day and 100 a month) and the chain Claude Haiku 5.5,
Gemini 3.5 Flash-Lite, then Qwen 3.8 27B on Groq; a step whose provider has no key is skipped.

### 7. Check it works

- Sign up with email and confirm the verification email arrives.
- Upload a receipt and confirm it is read, appears in History and exports to CSV.
- Open `/admin` and confirm the receipt shows on the overview.
- `curl https://<your domain>/api/health/ready` returns `"ok":true`. Point an uptime monitor at it: it also
  answers 503 when due jobs have waited 17 minutes and nothing drains the queue, so it needs the
  [drain cron](production-environment.md#8-queue-drain-cron). For a container's liveness probe use `/api/health`, since a
  restart doesn't fix a stopped drain. When something breaks, see the [runbook](runbook.md).

### Upload size limit

The app accepts files up to 10 MB (`MAX_UPLOAD_BYTES`), but Vercel rejects any request body over **4.5 MB** with a 413.
The browser therefore shrinks photos (long edge 2,000 px, JPEG) before uploading and refuses a file that is still over
`DEPLOYMENT_BODY_LIMIT_BYTES` (4 MB, leaving room for the multipart envelope), so large PDFs are turned away with a
clear message instead of a failed request. Both constants live in `packages/core/src/upload-limits.ts`. A Docker
deployment without that proxy limit can raise `DEPLOYMENT_BODY_LIMIT_BYTES` up to 10 MB by editing the constant and rebuilding.
On Docker, also cap request bodies in the reverse proxy in front of the image (for example nginx
`client_max_body_size 11m;`), so oversized requests are refused before they reach the app.

### Installable app (PWA)

Nothing to configure. `next.config.ts` serves `/sw.js` with `Cache-Control: no-cache`, on Vercel and in Docker, so
browsers pick up a new worker on their next visit. If a CDN or proxy sits in front of a Docker deployment, make sure
it does not cache `/sw.js` either. The service worker needs HTTPS (or `localhost`).

## Every release

Code that needs a new migration will fail against the old schema, while the old code keeps working against the new
schema. So **apply migrations first, then deploy**. Migrations therefore run while the previous release is still live,
and must stay **backward compatible with the code currently in production**: expand, then contract. Add tables,
nullable or defaulted columns and indexes in one release; drop or rename only in a later release, once no live code
reads the old shape.

A release without migration changes deploys by itself after CI. For one with migrations:

1. **See what's new since the last deploy:**

   ```bash
   git fetch origin
   GITHUB_REPOSITORY=bhimrazy/receipt-ocr-app .github/scripts/last-deployed-sha.sh  # last deployed commit
   git diff --name-only <that sha> origin/main -- apps/web/drizzle '*.env.example'
   ```

   New files in `apps/web/drizzle/` are migrations. Changes to an `.env.example` mean new or changed variables.

2. **Read each new migration.** They are plain SQL files. Look for anything that rewrites or drops data, or that the
   live code can't run against.

3. **Back up** production. On Supabase, check point-in-time recovery or take a backup from the dashboard. Elsewhere:

   ```bash
   pg_dump "$DIRECT_URL" --format=custom --file=backup-$(date +%F).dump
   ```

4. **Add new environment variables** in Vercel or the container before the deploy that needs them.

5. **Merge the PR to `main`.** After CI, **Vercel Production Deployment** skips the deploy; its summary says the
   release adds migrations.

6. **Migrate staging:** Actions → **Database Migration** → Run workflow on `main`, environment `staging-db`. Check
   staging (sign in on a preview, open the pages the migration touches).

7. **Migrate production:** run **Database Migration** again with `production-db` and approve it in GitHub (required
   reviewer). If either run fails, see [the runbook](runbook.md#migration-failed).

8. **Deploy:** run **Vercel Production Deployment** by hand on `main`. On Docker, run `bun run db:migrate` with the
   production `DIRECT_URL`, then roll out the new image.

9. **Smoke test.** Run the checks from [step 7](#7-check-it-works).

### Rolling back

- **Code:** in Vercel, open Deployments and promote the previous production deployment. On Docker, run the previous
  image tag. After a Vercel rollback, new deploys don't go live until one is promoted: promote the fix-forward deploy
  with `vercel promote <deployment-url>` (runbook.md, Rollback).
- **Database:** migrations only go forward. Old code runs against the newer schema, so a code rollback normally
  needs nothing else. If a migration damaged data, restore the backup from step 3.
- **Password hashes:** from the release that introduced `$scrypt$` hashes (`apps/web/lib/password.ts`), roll forward
  rather than back past it. Sign-in upgrades each password hash to that format, and the previous release can't read
  it: its password sign-in answers 500 for those users even with the right password, until they reset the password
  (the reset writes the old format). Social sign-in is unaffected. The same applies to the few minutes of deploy skew.

### Old deployments

Every deployment keeps its own copy of the functions, and Hobby counts them all towards Functions Storage (10 GB).

- **Retention policy (automatic):** the project deletes previews, canceled and errored deployments after 1 week and
  production deployments after 1 month. Vercel always keeps the one production's domain points at and the last 3
  ready production deployments. Set on 2026-11-09 through the API (`PATCH /v9/projects/{id}/deployment-expiration`);
  see it in project Settings → Build and Deployment → Deployment Retention Policy.
- **Clearing a backlog now:** Actions → **Vercel Cleanup** → Run workflow, from main. Choose how many ready production
  deployments to keep (default 3, the live one always stays) and the minimum age of previews to delete (default 1
  day). The `plan` job lists what it would delete in the run summary, `approve` waits for the owner in the
  `vercel-cleanup` environment (a required reviewer, no secrets), and `delete` then runs with the
  token of the main-only `vercel-production` environment, as `plan` does. The live domain is that environment's
  `PRODUCTION_DOMAIN` variable.
- **Undo:** a deleted deployment can be restored for a while (up to 30 days, shorter for young ones) in project
  Settings → Security → Recently Deleted Deployments.

### Rotating the auth secret

The auth secret signs sessions and encrypts stored OAuth tokens.

Before the first rotation (step 0), set `BETTER_AUTH_SECRETS=1:<current BETTER_AUTH_SECRET>` and deploy. Nobody is signed
out, and tokens sealed from then on carry a version, so `BETTER_AUTH_SECRET` can later be removed safely.

To rotate:

1. Keep `BETTER_AUTH_SECRET` as it is, and set `BETTER_AUTH_SECRETS=2:<new secret>,1:<current secret>`.
2. Deploy. New sessions and tokens use version 2, and version 1 still decrypts older tokens.
3. Remove old versions only once nothing sealed under them is still needed. Removing `BETTER_AUTH_SECRET` before
   step 0 above makes tokens sealed without a version unreadable.

Changing the current version signs everyone out. Losing every secret makes stored OAuth tokens unreadable, so users
have to sign in with their provider again.

In production the current secret must be at least 32 characters, or the app refuses to start. Secrets are stored as
Vercel Sensitive, so nobody can read them back: keep a copy in a password manager, because step 1 needs the current
value. Without it you can still rotate by setting only the new version. That signs everyone out, and the app never
reads stored OAuth tokens, so nothing else breaks. Since two-step sign-in shipped it also loses every TOTP secret and
backup code sealed under the old version.

The production secret was last replaced on 2026-11-08, during the pre-launch reset. Step 0 was done the same day,
before two-step sign-in shipped: production has `BETTER_AUTH_SECRETS=1:<current secret>` and `BETTER_AUTH_SECRET`
set to the same value.

**Two-step sign-in secrets are sealed with these keys too, and never re-sealed.** Keep every version listed for as long
as any `two_factor` row was written under it: removing one makes those authenticators unreadable, and their users can
then only sign in after an admin reset. To check what is still in use:
`select split_part(secret, '$', 3) as version, count(*) from two_factor group by 1;` (rows without a `$ba$` prefix use
the legacy `BETTER_AUTH_SECRET`). Emailed step-up codes are keyed by the current secret, so a rotation only invalidates
codes sent in the last 10 minutes.

**Free scan counts are keyed by these secrets as well** (`ocr_rounds.allowance_key`): keep a replaced version listed
until the next UTC month starts, so this month's counts carry over.

### Admin locked out of two-step sign-in

- **Another admin exists:** they open Admin → Users → the admin → Reset 2FA (after checking it is really them). The
  locked-out admin signs in with their password and enrols again.
- **Only admin, lost the authenticator and the backup codes:** in the Supabase SQL editor (production needs the
  owner's go), `delete from two_factor where user_id = '<id>'; update "user" set two_factor_enabled = false where id = '<id>';`.
  They sign in with their password and enrol again in Settings → Security; enrolling needs no admin access.
- **Emergency, enforcement itself is in the way** (a bug, not a lost phone): `ADMIN_MFA_ENFORCE=false` in Vercel and
  redeploy. Admin changes still need step-up, so the admin still needs a factor for those.

## Release notes

Steps specific to one release, newest first.

### One row per rate-limit key (migration 0018)

- **`0018_rate_limit_key`** makes `rate_limit.key` `NOT NULL` and its index unique, as Better Auth's limiter expects.
  It first keeps the highest count per key and removes rows without a key.
- `lock_timeout` 3 s, `statement_timeout` 5 s. Auth requests wait while it runs, a moment on a small table. Don't run it
  during a backup, which holds the table; if it times out, nothing is applied, so run it again.
- **Run Database Migration** on `staging-db`, then `production-db`, **then** deploy. The code before this release works
  with the new index, so rolling the deployment back needs no database change.

### Free scans per workspace owner (migration 0017)

- **`0017_free_allowance_per_owner`** adds the nullable `ocr_rounds.allowance_key` and a partial index on it.
  `lock_timeout` 3 s, `statement_timeout` 30 s. It holds uploads and quota reads back while it runs, a moment on a
  small table.
- **Run Database Migration** on `staging-db`, then `production-db`, **then** deploy: the new code reads and writes the
  column on every upload. The old code ignores it, so rolling the deployment back needs no database change.

### Original photos (migration 0016)

- **`0016_receipt_originals`** creates `receipt_originals` with row-level security, a foreign key to `receipts` and an
  index on `created_at`. New empty table, `lock_timeout` 3 s; adding the key briefly holds back writes to `receipts`.
- **Run Database Migration** on `staging-db`, then `production-db`, **then** deploy: the new code reads the table on
  every receipt deletion. The old code ignores it.
- **Owner step, before turning it on:** in the bucket's **Settings → Object lifecycle rules**, add a rule for the prefix
  `originals/` that deletes objects after 91 days. The app deletes each photo itself at 90 days; the rule is the backstop
  for a purge that isn't running, and for a file left without a row by an upload that was cut off. Check the prefix
  before saving: a rule without one deletes every receipt older than 91 days.
  Every field is in [production-environment.md](production-environment.md#1-storage-cloudflare-r2).
- The feature is off until an admin turns it on under **Admin, Settings, Original photos**.
- To look one up, or to delete them all at once in an incident:
  [runbook](runbook.md#original-photos-look-one-up-or-delete-them-now).
- **Rolling back past this release** after originals were kept needs two steps first, or deleting those receipts fails:
  [runbook, Rollback](runbook.md#rollback).

### App rate limits in their own table (migration 0011)

- **`0011_app_rate_limits`** creates `app_rate_limits` (`key` primary key, `count`, `window_start`) with row-level
  security and an index on `window_start`. New empty table, `lock_timeout` 3 s.
- **Run Database Migration** on `staging-db`, then `production-db`, **then** deploy: the new code writes only to the
  new table. Until the deploy the old code keeps counting in `rate_limit`, so every app limit (sign-in attempts per
  address, auth emails, contact replies, invitations and the rest) starts from zero once, at the deploy.
- The old rows in `rate_limit` are left for Better Auth to prune within the hour.

### Data API grants revoked (migration 0010)

- **`0010_data_api_grants`** revokes every privilege `anon`, `authenticated` and `service_role` hold on tables,
  sequences and functions in `public`, and the default privileges `postgres` gives them on objects it creates later.
  It runs only when all three roles exist, so on plain Postgres (CI, Docker) it changes nothing. Catalog changes only,
  no table lock beyond the grant update; `lock_timeout` 3 s.
- The app connects as `postgres`, the owner, and is unaffected; so are the migrator and the `drain-jobs` cron job
  (`pg_cron` runs it as `postgres`, and `pg_net` calls out over HTTP). Run **Database Migration** on `staging-db`,
  then `production-db`, before or after the deploy.
- **Check after migrating** (both return no rows):

  ```sql
  select grantee, table_name, privilege_type from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role');
  select defaclrole::regrole, defaclobjtype, defaclacl from pg_default_acl
    where defaclnamespace = 'public'::regnamespace
      and defaclacl::text ~ '(anon|authenticated|service_role)=';
  ```

  A row in the first query means a grant made by another role (a table created in the dashboard's Table Editor is
  owned by `supabase_admin`): revoke it by hand and create tables through migrations only.

- **Owner steps, once per project:** switch the Data API off, enforce SSL and confirm `DATABASE_SSL_CA` is set, as in
  [1. Database](#1-database).

### Provider tokens no longer stored (migration 0009)

- **`0009_oauth_tokens`** sets `access_token`, `refresh_token`, `id_token` and both expiry columns to null on every
  `account` row that has one. Data only, no schema change. `lock_timeout` 3 s; one small `UPDATE`.
- **Run Database Migration** on `staging-db`, then `production-db`, **then** deploy, as usual. Code from before this
  release still writes sealed tokens on each Google or GitHub sign-in until the deploy; the daily `maintenance.purge`
  clears those (and any a later path writes), so no second migration run is needed. No code reads the token columns.
- **Check the day after the deploy:** `select count(*) from account where access_token is not null or refresh_token is
not null or id_token is not null` returns 0.
- `/api/auth/get-access-token`, `/api/auth/refresh-token` and `/api/auth/account-info` now answer 404. Google and
  GitHub sign-in, connecting and disconnecting are unchanged.

### Support retention (migration 0008)

- **`0008_support_retention`** adds `support_messages_retention_idx` (the purge's
  `coalesce(closed_at, greatest(created_at, updated_at))`), `step_up_codes_expires_idx` (`expires_at`) and the check
  `support_messages_closed_after_created_check` (`closed_at is null or closed_at >= created_at`). Plain `CREATE INDEX`
  and an inline-validated check: both tables are small, and the migration runner holds every lock until commit, so
  `NOT VALID` plus `VALIDATE` in the same run would scan under the same lock. `lock_timeout` 3 s, `statement_timeout`
  30 s. While it runs, writes to both tables wait (reads of `support_messages` too, for the check); milliseconds at
  today's volume.
- No code depends on it: the purge query is unchanged and works with or without the index, so run **Database
  Migration** on `staging-db`, then `production-db`, before or after the deploy. If the check fails on existing rows,
  the migration rolls back and changes nothing; find them with
  `select id from support_messages where closed_at < created_at`.

### Billing plan default dropped (migration 0007)

- **`0007_billing_plan_default`** drops the `'pro'` default on `billing_subscriptions.plan`, which 0005 added only for
  its backfill (catalog-only, no rewrite). It also sets `paid_period_start` to `current_period_start` on rows linked
  before 0005 that have none (one row on `production-db`, none on `staging-db`), so a plan or interval change's payment
  counts on them. `lock_timeout` 3 s, `statement_timeout` 10 s. Every insert since the 0005 release sets `plan`, and the
  code before this release reads `paid_period_start` the same way, so run **Database Migration** on `staging-db`, then
  `production-db`, **then** deploy. It must run after `0006`: drizzle silently skips a migration older than the last
  one applied.
- The release also adds the `billing.refund_wait_check` job kind. Code from before it doesn't claim that kind, so after
  a rollback those jobs wait in the queue until the next deploy runs them.

### Billing plan column (migration 0005)

- **`0005_billing_plan`** adds `plan` (`text not null default 'pro'`), `paid_transaction_id` and `paid_period_start`
  to `billing_subscriptions`, and sets `paid_transaction_id` from `billing_checkouts` for rows that have a checkout.
  No table rewrite (a constant default is stored in the catalog); `lock_timeout` 3 s. The code before this release
  keeps working: it never reads the columns, and a row it inserts defaults to `pro`, which is right because it links
  only at a Pro price. Run **Database Migration** on `staging-db`, then `production-db`, then deploy.
- **After the deploy**, on each database, re-run the backfill for subscriptions the old code linked between the
  migration and the deploy (it never set `paid_transaction_id`). It is idempotent and touches only null rows:

  ```sql
  begin;
  set local lock_timeout = '3s';
  update billing_subscriptions s set paid_transaction_id = c.provider_transaction_id
  from billing_checkouts c
  where c.provider = s.provider and c.provider_subscription_id = s.provider_subscription_id
    and s.paid_transaction_id is null;
  commit;
  ```

  Expect `UPDATE 0` unless a checkout completed during the release. A row left null can still be revoked by a
  chargeback; a full refund revokes it once a renewal records its paid transaction.

- **Follow-up release:** migration 0007 drops the column default (see above).

### Squashed baseline again (2026-11-08)

- **`0000_baseline` through `0003_schema_fixes` were squashed into a new `0000_baseline`**, before launch. A database
  migrated with the old files already has these objects, so the baseline's `CREATE` statements would fail (and roll
  back): it must be reset, not migrated. Reset each one
  (staging first) with the SQL below, then run the **Database Migration** workflow on `staging-db`, then
  `production-db` (the owner approves), then deploy by hand. Don't `DROP SCHEMA public`: it would lose Supabase's
  grants and default ACLs. The reset deletes every account and receipt, so it is only for these pre-launch databases.

  Pre-check, and keep the output:

  ```sql
  show server_version; -- 17.x on Supabase
  select tablename, tableowner from pg_tables where schemaname = 'public' order by 1; -- the 23 tables below
  select typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typtype = 'e'; -- job_state, receipt_status
  select current_user;
  select has_schema_privilege('anon', 'public', 'USAGE') as anon_usage;
  select jobname, schedule, active from cron.job order by 1;
  select name from vault.secrets order by 1;
  select 'receipts' as t, count(*) from public.receipts
    union all select 'user', count(*) from public."user"; -- expect test data only
  ```

  Reset (no `CASCADE`, no `IF EXISTS`, so a missing or unexpected object rolls it all back). It lists every table the
  old migrations created, and `drizzle` holds only the bookkeeping table:

  ```sql
  begin;
  set local lock_timeout = '5s';
  drop table
    public.receipt_group_members, public.receipt_groups, public.receipt_items,
    public.ocr_calls, public.ocr_rounds, public.jobs, public.job_controls,
    public.admin_audit_log, public.app_settings, public.user_credentials,
    public.receipts, public.step_up_codes, public.step_up_events,
    public.passkey, public.two_factor, public.invitation, public.member,
    public.session, public.account, public.verification, public.rate_limit,
    public.organization, public."user";
  drop type public.job_state, public.receipt_status;
  drop table drizzle.__drizzle_migrations;
  drop schema drizzle;
  commit;
  ```

  From migration `0001_billing` on, the list also needs `public.billing_events, public.billing_subscriptions` (before
  `public.organization` and `public."user"`, which `billing_subscriptions` references), from `0004_billing_checkouts`
  on `public.billing_checkouts` as well (it references both), and from `0006_support_messages` on
  `public.support_messages` (before `public.receipts`, `public.organization` and `public."user"`).

  Post-check: `pg_tables` for `public` returns no rows, no enum types are left, `select count(*) from pg_class c join
pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'` is 0, the `drizzle` schema is gone, and
  `anon_usage`, `cron.job` and the Vault secret names are unchanged from the pre-check. pg_cron, Vault and pg_net live
  in their own schemas (`cron`, `vault`, `net`) and are not touched; the `drain-jobs` job fails its calls only while
  the tables are missing. After the migration, `select hash from drizzle.__drizzle_migrations` returns one row.

- **Tested locally** on Postgres 17.10 and 18.6: the old four files applied, then this reset, then the new baseline,
  gives the same `pg_dump --schema-only` as the baseline on an empty database.

### Schema fixes: receipt dates as `date` (`0003_schema_fixes`, now part of the baseline)

- **Run Database Migration before deploying** (`staging-db`, then `production-db`, then deploy by hand, as in
  [Every release](#every-release)). Written for the empty databases of the 2026-11-08 reset; nothing to back up or
  backfill.
- **Not fully backward compatible:** it changes `receipts.receipt_date` from text to `date`, and the previous
  release's dashboard query runs text functions on that column. Between the migration and the deploy, Home's spending
  section fails for anyone with completed receipts, saving an unreal date (`2026-02-30`) in the editor fails, and a
  receipt whose model date isn't a plausible ISO day fails to complete (it can be retried after the deploy). Deploy
  right after `production-db` succeeds. Rolling the code back afterwards has the same effect, so roll forward instead.
- **What it changes:** the `USING` cast keeps a real `YYYY-MM-DD` day from 2000 to the upload day + 1 and nulls
  anything else; `currency` is upper-cased and anything that isn't three letters becomes null. New checks on
  `receipt_date`, `currency`, `attempts` (1 to 3) and `receipt_items.quantity` (at least 1); new indexes on
  `(organization_id, receipt_date)` and on five foreign keys; `receipts_last_attempt_at_idx` and
  `member_organization_id_idx` dropped; `passkey.created_at` set not null. The file starts with
  `SET LOCAL lock_timeout = '5s'`, so if it waits on a lock it fails cleanly and can be rerun.
- **Check after migrating:** `select data_type from information_schema.columns where table_name = 'receipts' and
column_name = 'receipt_date';` returns `date`.

### Squashed baseline and row-level security (2026-11-07)

- **Migrations were squashed into one `0000_baseline`**, before launch. Both databases must be reset, not migrated.
  Reset each one (staging first) with the SQL below, then run the **Database Migration** workflow on `staging-db`,
  then `production-db` (the owner approves), then deploy by hand. Production auto-deploy may be skipped because the
  release adds a migration. Don't `DROP SCHEMA public`: it would lose Supabase's grants and default ACLs.

  Pre-check, and keep the output:

  ```sql
  select tablename, tableowner from pg_tables where schemaname = 'public' order by 1;
  select typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typtype = 'e';
  select current_user;
  select has_schema_privilege('anon', 'public', 'USAGE') as anon_usage;
  select 'receipts' as t, count(*) from public.receipts
    union all select 'user', count(*) from public."user"; -- expect empty or test data only
  ```

  Reset (no `CASCADE`, no `IF EXISTS`, so anything unexpected rolls it all back):

  ```sql
  begin;
  set local lock_timeout = '5s';
  drop table
    public.receipt_group_members, public.receipt_groups, public.receipt_items,
    public.ocr_calls, public.ocr_rounds, public.jobs, public.job_controls,
    public.admin_audit_log, public.app_settings, public.user_credentials,
    public.receipts, public.invitation, public.member, public.session,
    public.account, public.verification, public.rate_limit,
    public.organization, public."user";
  drop type public.job_state, public.receipt_status;
  drop table drizzle.__drizzle_migrations;
  drop schema drizzle;
  commit;
  ```

  Post-check: `pg_tables` for `public` returns no rows, no enum types are left, and
  `has_schema_privilege('anon', 'public', 'USAGE')` is unchanged from the pre-check.

- **RLS** is enabled on every table with no policies. The app role (`postgres`) bypasses it. In the Supabase
  dashboard each table shows the **RLS enabled** badge. The Data API is unused, so also remove `public` from
  Project Settings, Data API, **Exposed schemas**: then `anon` and `authenticated` cannot reach any table even by
  mistake. `service_role` bypasses RLS by design, so only removing `public` from the exposed schemas protects
  against a leaked service-role key.

### Admin panel (earlier release, now part of the baseline)

- **Migration:** adds the `admin_audit_log` and `app_settings` tables and the `receipts.model` column. It also makes
  `receipts.user_id` nullable with `ON DELETE SET NULL`, so receipts outlive a deleted uploader, and adds an index
  on `receipts.last_attempt_at`. It doesn't rewrite existing rows.
- **New variables:** `SUPPORT_EMAIL`, plus `TRUSTED_IP_HEADERS` on Docker hosts (and `TRUSTED_PROXIES` if the proxy appends to the header).
  `BETTER_AUTH_SECRETS` is optional.
- **Auth hardening:** existing sessions, OAuth tokens and pending reset links keep working. Don't rotate the auth
  secret in the same release. Setting `BETTER_AUTH_SECRETS=1:<current secret>` now is recommended (see
  [Rotating the auth secret](#rotating-the-auth-secret)).
- **Vercel:** leave `TRUSTED_IP_HEADERS` and `TRUSTED_PROXIES` unset. After deploy, check the logs for
  `http.client_ip_unresolved`; it should never appear.
- **After deploy:** the Free plan default drops to 20 receipts a day. Change it in **Admin → Settings** if you want
  something else.
