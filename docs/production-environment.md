# Production environment setup

How to give an environment (Production or Preview) the keys it needs, one service at a time. The services and
variables are the same wherever the app runs; the steps for adding them are written for Vercel, where it runs today.
On Docker or a VPS, set the same variables in the container's environment instead. Follow the steps in order: each one
unlocks part of the app, and you can stop after step 3 with a working app.

## Checklist

| Step                                                         | Unlocks                                 | Needed?  | Time   |
| ------------------------------------------------------------ | --------------------------------------- | -------- | ------ |
| [1. Storage (Cloudflare R2)](#1-storage-cloudflare-r2)       | Uploading receipts                      | Yes      | 10 min |
| [2. AI keys (Gemini, Claude)](#2-ai-keys)                    | Reading receipts                        | Yes      | 10 min |
| [3. Email (Resend)](#3-email-resend)                         | Sign-up verification, password reset    | Yes      | 15 min |
| [4. Sign in with Google](#4-sign-in-with-google)             | The Google button                       | Optional | 15 min |
| [5. Sign in with GitHub](#5-sign-in-with-github)             | The GitHub button                       | Optional | 5 min  |
| [6. Bot protection (Turnstile)](#6-bot-protection-turnstile) | Spam protection on sign-up and forms    | Optional | 5 min  |
| [7. Deploy and check](#7-deploy-and-check)                   | Everything above goes live              | Yes      | 5 min  |
| [8. Queue drain (cron)](#8-queue-drain-cron)                 | Failed or cut-off reads retry alone     | Yes      | 10 min |
| [9. Optional extras](#9-optional-extras)                     | Analytics, logs, error tracking         | Optional | varies |
| [10. Payments (Paddle)](#10-payments-paddle)                 | Pro subscriptions                       | Optional | 30 min |
| [11. Database backups](#11-database-backups)                 | Daily encrypted, restore-checked copies | Yes      | 30 min |

The database, auth secret and site URL are already set; see [Already set](#already-set).

## How to add a variable

1. Vercel → the project → **Settings → Environment Variables → Add New**.
2. Type the **Key** and paste the **Value**.
3. Tick the environment: **Production** (the live site) or **Preview** (pull-request previews). Give each its own
   value: separate keys mean a leaked preview key can't touch production.
4. If the table below says **Secret**, switch on **Sensitive**, then **Save**.

- **Secret**: a password or API key. Sensitive values can never be read back, not even by you, so save a copy in
  your password manager first.
- **Config**: a setting that isn't secret (a bucket name, an email address). Leave Sensitive off so you can see it
  later.

**Never mark a variable that is read at build Sensitive.** Production is built in GitHub Actions (`vercel pull`, then
`vercel build`), and `vercel pull` returns Sensitive values empty, so the build sees them as unset while the running
site still gets them. Read at build: every `NEXT_PUBLIC_*`, `SENTRY_DSN`, `POSTHOG_KEY` and
`OTEL_EXPORTER_OTLP_ENDPOINT` (they decide what the browser bundle, CSP and privacy page include). None of them is a
secret.

Keep the master copy of every value in Infisical ([secrets.md](secrets.md)), not only in Vercel.

Nothing changes on the live site until the next deploy ([step 7](#7-deploy-and-check)).

> Only add a variable once you have its real value. A placeholder is worse than nothing: the app thinks the service
> is ready and then fails on every request.

---

## 1. Storage: Cloudflare R2

**Unlocks:** uploading receipts. Without it, every upload fails.

<details>
<summary><b>Get the values from Cloudflare</b> (bucket, endpoint, access keys)</summary>

1. Open the Cloudflare dashboard → **R2 Object Storage**. The first time, turn R2 on (it asks for a payment method
   even for the free allowance).
2. **Create bucket**
   - Name: `receipt-ocr` for Production, `receipt-ocr-staging` for Preview.
   - Location: **Eastern North America** (close to Vercel's servers).
   - Leave public access **off** and add no custom domain. The app shows images through short-lived private links.
3. Copy your **Account ID** from the right-hand side of the R2 page. Your endpoint is
   `https://<account-id>.r2.cloudflarestorage.com`.
4. **Manage API tokens → Create API token**
   - Permissions: **Object Read & Write**.
   - Buckets: **Apply to specific buckets only** → pick the one bucket.
5. **Create API token** and copy the **Access Key ID** and **Secret Access Key** straight away. The secret is shown
   only once.
6. Do steps 2, 4 and 5 again for the other environment's bucket.

More help: [Create buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/),
[API tokens](https://developers.cloudflare.com/r2/api/tokens/).

</details>

**Add to Vercel**

| Key                    | Example                                                       | Kind   |
| ---------------------- | ------------------------------------------------------------- | ------ |
| `S3_ENDPOINT`          | `https://<account-id>.r2.cloudflarestorage.com`               | Config |
| `S3_REGION`            | `auto`                                                        | Config |
| `S3_BUCKET`            | `receipt-ocr` (Production) or `receipt-ocr-staging` (Preview) | Config |
| `S3_ACCESS_KEY_ID`     | 32 letters and digits                                         | Secret |
| `S3_SECRET_ACCESS_KEY` | 64 letters and digits                                         | Secret |

**Check:** after deploying, `/api/health/ready` shows `"storage":"ok"`.

**Lifecycle rule for `_health/`:** the Connections check writes a tiny object under `_health/` and deletes it. If
a run is cut off, one can be left behind. In the bucket's **Settings → Object lifecycle rules**, add a rule for the
prefix `_health/` that deletes objects after 1 day.

<details>
<summary><b>Lifecycle rule for raw photos</b> (needed before turning on Admin → Settings → Original photos)</summary>

The app deletes each raw photo after 90 days. This rule is the backup for one it misses.

1. Cloudflare dashboard → **R2 Object Storage** → open the bucket (`receipt-ocr` for Production).
2. **Settings → Object Lifecycle Rules → Add**.
3. Fill in the form:

   | Field                                      | Value                   |
   | ------------------------------------------ | ----------------------- |
   | Object lifecycle rule is enabled           | On                      |
   | Rule name                                  | `delete-old-raw-photos` |
   | Apply to objects with the following prefix | `originals/`            |
   | Delete uploaded objects after              | Ticked, `91` **Days**   |
   | Abort incomplete multipart uploads after   | Not ticked              |
   | Transition objects to Infrequent Access    | Not ticked              |

4. **Read the prefix again before saving.** The form calls it optional, but with an empty prefix the rule covers the
   whole bucket and deletes every receipt older than 91 days.
5. **Save changes**. The list then shows this rule and Cloudflare's default one, which stays as it is.

Do the same in `receipt-ocr-staging` before turning the switch on there. What the feature keeps, and how to delete
everything at once: [deployment.md](deployment.md#original-photos-migration-0016) and the
[runbook](runbook.md#original-photos-look-one-up-or-delete-them-now).

</details>

**CORS: leave it unset.** The browser never calls R2 directly: uploads go through the app, and images load in a
plain `<img>` from a signed link, which needs no CORS. With no policy, no website's scripts can read the bucket's
responses, which is the strictest setting. Add one only when a feature needs it (direct browser uploads to R2, or a
script that fetches an image), and keep it to the one origin and the methods used:

```json
[
  {
    "AllowedOrigins": ["https://receipt-ocr.bhimraj.com.np"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

Per-PR preview addresses change, so they can't have a policy. The fixed preview domain can: for the Preview bucket,
use `https://preview.receipt-ocr.bhimraj.com.np` as the one allowed origin (see [Domains](#domains)).

---

## 2. AI keys

**Unlocks:** reading receipts. Gemini is the default; Claude is an optional second choice the app falls back to.

### Gemini

<details>
<summary><b>Get a paid Gemini key from Google</b></summary>

Use a **paid** key. On the free tier Google may use what you send to improve its products, and receipts are personal
data.

1. [Google Cloud Console](https://console.cloud.google.com) → create a project (e.g. `receipt-ocr`) or pick yours.
2. **Billing** → link a billing account to that project.
3. [Google AI Studio](https://aistudio.google.com) → **Get API key → Create API key** → choose the same project.
   The key list should say **Paid**. If it says Free, billing isn't linked yet (step 2).
4. Lock the key to Gemini: Cloud Console → **APIs & Services → Credentials** → your key → **API restrictions →
   Restrict key** → tick **Generative Language API** → **Save**.
5. Recommended: **Billing → Budgets & alerts** → a monthly budget that emails you at 50%, 90% and 100%.

More help: [API keys](https://ai.google.dev/gemini-api/docs/api-key),
[Billing](https://ai.google.dev/gemini-api/docs/billing).

</details>

| Key                            | Example | Kind   |
| ------------------------------ | ------- | ------ |
| `GOOGLE_GENERATIVE_AI_API_KEY` | `AIza…` | Secret |

### Claude (optional)

<details>
<summary><b>Get a Claude key with a spending limit</b></summary>

1. [Anthropic Console](https://console.anthropic.com) → **Settings → Workspaces → Create workspace** (e.g.
   `receipt-ocr-production`; make another for Preview).
2. Open the workspace → **Limits** → set a **monthly spend limit**. When it's reached, the app simply moves to the
   next model.
3. **API keys → Create key** inside that workspace, and copy it. It's shown only once.

Don't reuse a personal or development key.

More help: [Workspaces](https://docs.anthropic.com/en/api/workspaces).

</details>

| Key                 | Example    | Kind   |
| ------------------- | ---------- | ------ |
| `ANTHROPIC_API_KEY` | `sk-ant-…` | Secret |

**Check:** after deploying, **Admin → Settings → OCR models** shows **API key set** next to each provider. Pick and
order the models there. Keys are never typed into or shown in the admin page.

**Optional spend guards** (Config): `OCR_DAILY_CAP`, the most receipts read per day across everyone (`1000` in Production), and
`OCR_MONTHLY_BUDGET_USD`, the monthly budget the admin page tracks (e.g. `50`).

---

## 3. Email: Resend

**Unlocks:** verification emails at sign-up, password resets, workspace invites and the support form. Without it,
nobody can finish signing up.

<details>
<summary><b>Verify your domain and get a key from Resend</b></summary>

1. [Resend](https://resend.com) → **Domains → Add domain** → `receipt-ocr.bhimraj.com.np`, the app's own
   subdomain (not the apex `bhimraj.com.np`), so this app's mail settings and reputation stay apart.
2. Resend lists a few DNS records. Add each one at your DNS provider (where the domain is managed), exactly as shown.
   Also add a DMARC record if you don't have one: name `_dmarc`, type `TXT`, value `v=DMARC1; p=none;`.
3. Back in Resend, press **Verify DNS records** and wait for **Verified**. It usually takes minutes, sometimes a few
   hours.
4. **API Keys → Create API key** → permission **Sending access** → domain: the one you just verified. Copy it.

More help: [Domains](https://resend.com/docs/dashboard/domains/introduction),
[API keys](https://resend.com/docs/dashboard/api-keys/introduction).

</details>

| Key                            | Example                                         | Kind   |
| ------------------------------ | ----------------------------------------------- | ------ |
| `RESEND_API_KEY`               | `re_…`                                          | Secret |
| `EMAIL_FROM`                   | `ReceiptOCR <hello@receipt-ocr.bhimraj.com.np>` | Config |
| `SUPPORT_EMAIL`                | `receipt-ocr@bhimraj.com.np`                    | Config |
| `RESEND_NEWSLETTER_SEGMENT_ID` | segment id from Resend (optional)               | Config |
| `RESEND_ON_DEVICE_SEGMENT_ID`  | a second segment id from Resend (optional)      | Config |

- `RESEND_NEWSLETTER_SEGMENT_ID` turns on the product-updates signup (home page form, sign-up checkbox). It needs a
  **full-access** `RESEND_API_KEY`: opt-outs are read from the contacts before any mail, so with a sending-only key no
  confirmation mail goes out. Unset, the signup is hidden. See [the plan](archive/plans/2026-11-08-newsletter.md).
- `RESEND_ON_DEVICE_SEGMENT_ID` turns on "Email me if you build it" under the pricing page question, a separate list
  with its own confirmation mail. It needs the product-updates list above to be on as well.
- `EMAIL_FROM` must use the domain you verified (`receipt-ocr.bhimraj.com.np`).
- Roles: **From** is `EMAIL_FROM`, a `hello@` address on the verified domain, for every automated email (inbox
  checkers flag `noreply` senders). Mail sent to it should forward to `SUPPORT_EMAIL`.
  **Reply-To** is `SUPPORT_EMAIL` on all of them, so replies reach a human. `SUPPORT_EMAIL` is also where
  support-form messages go; those carry the visitor's address as Reply-To instead. Unset, no Reply-To is sent.
- If you ever send marketing or newsletters, use a separate subdomain (for example
  `news.receipt-ocr.bhimraj.com.np`) so complaints there cannot hurt transactional deliverability.
- `SUPPORT_EMAIL` is where support-form messages and the "first OCR model keeps failing" notice go, so it must be an inbox you read. Resend only sends mail; to
  receive at that address, set up a mailbox or forwarding (for example Cloudflare Email Routing to your Gmail).
- On Preview, only send to Resend's test address `delivered@resend.dev`.

**Check:** sign up with a new address and the verification email arrives.

---

## 4. Sign in with Google

**Unlocks:** the "Continue with Google" button.

**One client per environment, in separate Google Cloud projects.** A leaked or rotated preview secret then never
touches production, each client lists only its own redirect address, and the consent screen (which belongs to the
project) can stay in **Testing** for staging while production is published.

| Google Cloud project            | Holds                                                                                                                       | Status                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `receipt-ocr` (Production)      | Published consent screen, the production web client, the production Gemini key                                              | Set up now                                |
| `receipt-ocr-staging` (Preview) | Consent screen left in Testing (test users only), a client for the preview domain, a preview Gemini key with a small budget | Only if previews ever need Google sign-in |

Today only Production gets Google sign-in. Previews use email and password: their addresses change with every pull
request, and Google needs each redirect address listed exactly.

<details>
<summary><b>Create the sign-in client in Google Cloud</b></summary>

1. [Google Cloud Console](https://console.cloud.google.com) → your project → **Google Auth Platform** (it used to be
   called "OAuth consent screen") → **Get started**.
2. **Branding**
   - App name: `ReceiptOCR`. User support email: yours.
   - Home page: `https://receipt-ocr.bhimraj.com.np`. Privacy policy: `…/privacy`. Terms: `…/terms`.
   - Authorised domain: `bhimraj.com.np`.
   - A logo is optional; adding one starts a short Google review.
3. **Audience** → **External**. While it says **Testing**, only the test users you list can sign in. Press
   **Publish app** to open it to everyone. No extra Google review is needed for the basic scopes this app uses.
4. **Data access → Add or remove scopes** → tick `openid`, `.../auth/userinfo.email` and
   `.../auth/userinfo.profile`.
5. **Clients → Create client** → **Web application**
   - Authorised JavaScript origins: `https://receipt-ocr.bhimraj.com.np`
   - Authorised redirect URIs: `https://receipt-ocr.bhimraj.com.np/api/auth/callback/google`
6. **Create**, then copy the **Client ID** and **Client secret**. Download the JSON as a backup: the secret may not
   be shown again.

For a staging client later, repeat in the `receipt-ocr-staging` project with the origin
`https://preview.receipt-ocr.bhimraj.com.np` and the redirect URI
`https://preview.receipt-ocr.bhimraj.com.np/api/auth/callback/google`. Leave its audience in **Testing** and add
yourself as a test user. The authorised domain `bhimraj.com.np` already covers the preview subdomain.

More help: [Google Auth Platform](https://support.google.com/cloud/answer/15544987),
[Better Auth: Google](https://www.better-auth.com/docs/authentication/google).

</details>

| Key                    | Example                                 | Kind   |
| ---------------------- | --------------------------------------- | ------ |
| `GOOGLE_CLIENT_ID`     | `1234…-abc….apps.googleusercontent.com` | Config |
| `GOOGLE_CLIENT_SECRET` | `GOCSPX-…`                              | Secret |

Add both to **Production** only. Never paste the production client into Preview.

**Check:** the sign-in page shows the Google button, and signing in returns you to the app.

---

## 5. Sign in with GitHub

**Unlocks:** the "Continue with GitHub" button.

**One OAuth app per environment.** A GitHub OAuth app allows exactly one callback URL, so production and a staging
app can't share one anyway. Create the production app now; previews use email and password. If previews ever need it,
create a second app, `ReceiptOCR (staging)`, with the callback
`https://preview.receipt-ocr.bhimraj.com.np/api/auth/callback/github`, and add its values to **Preview** only.

<details>
<summary><b>Create the sign-in app in GitHub</b></summary>

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   - Application name: `ReceiptOCR`
   - Homepage URL: `https://receipt-ocr.bhimraj.com.np`
   - Authorization callback URL: `https://receipt-ocr.bhimraj.com.np/api/auth/callback/github`
   - Leave **Enable Device Flow** off.
3. **Register application** → copy the **Client ID**.
4. **Generate a new client secret** → copy it. It's shown only once.

More help: [Creating an OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app).

</details>

| Key                    | Example               | Kind   |
| ---------------------- | --------------------- | ------ |
| `GITHUB_CLIENT_ID`     | `Ov23li…`             | Config |
| `GITHUB_CLIENT_SECRET` | 40 letters and digits | Secret |

Add both to **Production** only.

**Check:** the sign-in page shows the GitHub button.

---

## 6. Bot protection: Turnstile

**Unlocks:** an invisible human check on sign-up, sign-in, password reset and the support form.

<details>
<summary><b>Create the widget in Cloudflare</b></summary>

1. Cloudflare dashboard → **Turnstile → Add widget**.
2. Name: `receipt-ocr`. Hostname: `receipt-ocr.bhimraj.com.np`.
3. Widget mode: **Managed**. Pre-clearance: **No**.
4. **Create**, then copy the **Site key** and **Secret key**.

More help: [Get started](https://developers.cloudflare.com/turnstile/get-started/).

</details>

**Production**

| Key                              | Example       | Kind   |
| -------------------------------- | ------------- | ------ |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `0x4AAAAAAA…` | Config |
| `TURNSTILE_SECRET_KEY`           | `0x4AAAAAAA…` | Secret |

**Preview: use Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/), not a
second widget.** A real widget only passes on the hostnames listed in it, and every pull-request preview has a new
random address. The test keys always pass on any host, so previews still run the whole Turnstile flow. Previews sit
behind Vercel Deployment Protection, so bots can't reach them anyway.

| Key                              | Value                                 | Kind   |
| -------------------------------- | ------------------------------------- | ------ |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `1x00000000000000000000AA`            | Config |
| `TURNSTILE_SECRET_KEY`           | `1x0000000000000000000000000000000AA` | Secret |
| `TURNSTILE_ALLOWED_HOSTNAMES`    | `example.com`                         | Config |

The test keys report the hostname `example.com`, and the app checks the hostname, so Preview needs that third
variable. Never use the test keys in Production: they let every request through.

Add **both keys or neither** in each environment: with only one, the app refuses to start.

**Check:** the sign-up page loads, and signing up still works.

---

## 7. Deploy and check

1. GitHub → **Actions → Vercel Production Deployment → Run workflow** (branch `main`). For Preview, push to any pull
   request.
2. When it finishes, open `https://receipt-ocr.bhimraj.com.np/api/health/ready`. You should see
   `"database":"ok"` and `"storage":"ok"`.
3. Sign in as an admin, open **Admin → Settings → Connections** and press **Check now**. Each AI provider, file
   storage and its read/write access should say **Working**; a problem shows a short hint naming the variable to
   fix. For AI providers, Working means the key is accepted and the models are visible; billing and credit are not
   checked. Press **Send test email** to get one message at your own address. Nothing is shown but statuses, so keys
   stay private.
4. Sign up with a fresh email, confirm it, and upload a receipt.

### If something's wrong

| You see                                            | Likely cause                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| `"storage":"not_configured"`                       | An `S3_` variable is missing, or no deploy since you added it.              |
| `"storage"` is anything else (not `ok`)            | Wrong endpoint, a typo in a key, or the token isn't allowed on that bucket. |
| Connections says **Key rejected**                  | The key is wrong or revoked: paste a fresh one, save, and deploy again.     |
| Connections says **Billing or quota**              | The provider account needs credit or a higher limit.                        |
| Admin shows **no API key** for a provider          | The key isn't set for this environment, or no deploy since.                 |
| Uploads go in but receipts fail to read            | The key is wrong or has no billing; check the provider's usage page.        |
| No verification email                              | Domain not verified in Resend, or `EMAIL_FROM` uses a different domain.     |
| Google says "Access blocked" or "app not verified" | The app is still in **Testing**: publish it (step 4.3).                     |
| Google says "redirect_uri_mismatch"                | The redirect URI doesn't match exactly (https, no trailing slash).          |
| The site won't start after adding Turnstile        | Only one of the two Turnstile keys is set.                                  |

---

## 8. Queue drain (cron)

Receipts are read by jobs in the Postgres queue. The upload request runs its own job and its retries in `after()`, but
a job that was cut off (deploy, crash, the function's time limit) or is waiting for a retry needs something to run it
without anyone keeping a page open. That is `/api/jobs/drain`: one bounded pass over the queue (reaps expired leases,
then runs due jobs, three at once, claiming for the first 230 s of a 290 s budget so a job at its 50 s OCR deadline
still finishes within the route's 300 s limit, Vercel's maximum on Hobby). It never sleeps for a retry's backoff; that job waits for the next
call. Any number of callers at once is safe: jobs are claimed with `FOR UPDATE SKIP LOCKED`.

It is protected by `CRON_SECRET` (`Authorization: Bearer <secret>`). With no secret set, or a wrong or missing
one in the request, it answers `401` and runs nothing. `GET` and `POST` do the same.

Two triggers call it:

| Trigger                | Schedule         | Why                                                                                   |
| ---------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| Vercel Cron (built in) | daily, 03:00 UTC | Backstop. [`apps/web/vercel.json`](../apps/web/vercel.json). Hobby allows once a day. |
| Supabase `pg_cron`     | every 5 minutes  | The real recovery loop. Live in production since 2026-11-08 (job `drain-jobs`).       |

### 8a. Vercel

1. **Settings → Environment Variables → Add New**: `CRON_SECRET`, a long random value (`openssl rand -hex 32`),
   **Sensitive**, Production. Vercel Cron sends it as the bearer token by itself.
2. Redeploy. Under **Settings → Cron Jobs** the daily `/api/jobs/drain` job should be listed.

### 8b. Supabase (every 5 minutes)

Use the **same secret value** as Vercel's. Add it in **Integrations → Vault** (name `cron_secret`) rather than in
step 2's SQL: the SQL Editor keeps query history, so a pasted secret stays there in plain text. If you do run step 2,
delete that query from the history afterwards. Then run steps 1 and 3 in the **SQL Editor** of the production project;
the secret is read from Vault at run time, never stored in the cron job's SQL.

```sql
-- 1. Extensions (or Dashboard -> Integrations -> Cron / Database -> Extensions)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. The secret, in Vault
select vault.create_secret('<CRON_SECRET>', 'cron_secret', 'Bearer secret for /api/jobs/drain');

-- 3. Every 5 minutes (enough for retries; every minute only adds calls). A slower schedule needs
--    STALE_AFTER_MS in packages/core/src/jobs/live.ts raised to at least twice the period.
select cron.schedule(
  'drain-jobs',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://receipt-ocr.bhimraj.com.np/api/jobs/drain',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 60000
  );
  $$
);
```

`cron.schedule` with an existing name replaces that job, so re-running step 3 is safe. `vault.create_secret` is not:
the name is unique, so to change the secret use `vault.update_secret` (or edit it in the Vault UI). The job runs as a database role, so
it needs no key in the app.

**Check it works** (after a minute or two):

```sql
-- Did cron fire?
select start_time, status, return_message
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'drain-jobs')
order by start_time desc limit 10;

-- What did the app answer? (pg_net keeps responses for 6 hours)
select created, status_code, left(content, 200) as body, error_msg
from net._http_response order by created desc limit 10;
```

Expect `status_code` 200 and a body like `{"claimed":0,...}`, or 202 and `{"running":true}` when the pass was still working after 45 s (it goes on without the caller, so `timeout_milliseconds` can stay at 60000). `401` means the Vault secret differs from Vercel's, or
`CRON_SECRET` isn't set on Vercel (an unset secret logs the `jobs.drain_unconfigured` notice; a wrong one logs a sampled `outcome: unauthorized`). `cron.job_run_details` only says the
request was sent; the response is in `net._http_response`.

**Stop it** (pause, or if something goes wrong):

```sql
select cron.unschedule('drain-jobs');
-- later: remove the secret
delete from vault.secrets where name = 'cron_secret';
```

To pause the queue itself without touching cron, use **Admin → Jobs → Pause**: the drain keeps running but claims
nothing.

**Rotate** the secret: set the new value in Vercel, redeploy, then
`select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<new>');`. Calls fail with
`401` between the two steps; the next minute after both is fine.

**Later, with a worker:** the same code runs as a long-running process. A future `apps/worker` calls
`runWorkerLoop({ registry: JOB_REGISTRY, worker, budgetMs, stopClaimingBeforeMs, maxJobs, idleMs, signal })` from
`@receipt-ocr/core` on the shared runtime and aborts `signal` on SIGTERM. Keep the cron on as a fallback: whatever is
free does the work.

---

## 9. Optional extras

None of these is needed to run the app. Each is off until its variables are set; unset, its code isn't loaded and
it makes no network calls.

| Service              | What it adds                                     | Status                                                           |
| -------------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| Vercel Web Analytics | Cookie-free page counts on public pages          | **Works.** Vercel → Analytics → Enable; no variable              |
| Google Analytics 4   | Visitor analytics on public pages, after consent | **Works.** Set `NEXT_PUBLIC_GA_MEASUREMENT_ID` (9a)              |
| Axiom                | Searchable logs kept longer than Vercel's        | **Works.** Set `OTEL_EXPORTER_OTLP_ENDPOINT` and `_HEADERS` (9b) |
| Sentry               | Error grouping and alerts, server and browser    | **Works.** Set `SENTRY_DSN` (9c)                                 |
| PostHog              | Product events and visits to public pages        | **Works.** Set `POSTHOG_KEY` and `POSTHOG_HOST` (9d)             |

Do them in this order when the time comes: Axiom first (logs are what you need during an incident), then Sentry, then
PostHog once there are users to learn from.

### 9a. Google Analytics 4

1. [analytics.google.com](https://analytics.google.com) → **Admin → Create → Property**. Name `ReceiptOCR`, your time
   zone and currency. Skip the business questions.
2. **Data collection → Data streams → Add stream → Web.** URL `https://receipt-ocr.bhimraj.com.np`, name `Production`.
   Copy the **Measurement ID** (`G-…`).
3. In the stream's **Enhanced measurement** settings, turn off **Page changes based on browser history events**. The
   app sends its own page views without query strings; GA's would send the full URL.
4. **Admin → Data settings → Data retention:** 2 months. Leave **Google signals** and ads links off.
5. Vercel: add `NEXT_PUBLIC_GA_MEASUREMENT_ID` (Production, **Config**, not Sensitive). It is read at build time, so
   redeploy ([step 7](#7-deploy-and-check)).
6. Check: open the site in a private window. The consent card appears; after **Accept**, GA → Reports → Realtime shows
   you. In `/app` nothing is sent.

### 9b. Axiom

1. [app.axiom.co](https://app.axiom.co) → sign up → **Datasets → New dataset** `receipt-ocr` (kind **Events**, which
   Axiom asks for OpenTelemetry logs).
2. **Settings → API tokens → New token**, with only **Ingest** on that dataset. Copy it (`xaat-…`).
3. Vercel (**Production only**, not Preview: previews would spend the query allowance):
   `OTEL_EXPORTER_OTLP_ENDPOINT=https://api.axiom.co` (Config) and
   `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>,X-Axiom-Dataset=receipt-ocr` (Secret).
4. Redeploy. Events keep going to Vercel's logs too; Axiom gets the same events, already sampled and scrubbed. The
   privacy page then names Axiom as the log store (it reads the endpoint at build time).
5. Check: sign in and open `/app`, then open the dataset's **Stream** in Axiom: a `page.render` or request event appears within
   a few seconds. Nothing arriving: look in Vercel's logs for `telemetry.export_failed` (a wrong token or dataset) or
   `telemetry.start_failed`. The free Personal plan is US-only (the EU edge is paid). Optional:
   `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production` (Config).

### 9c. Sentry

1. [sentry.io](https://sentry.io) → **Create project → Next.js**, name `receipt-ocr`. Copy the **DSN**.
2. **Security & Privacy** and **Allowed Domains:** see [9e](#9e-provider-privacy-and-alert-settings).
3. Vercel (Production): `SENTRY_DSN` (Config). It is read at build too: the build inlines it into the browser code
   and adds Sentry's ingest host to the CSP, so redeploy after setting it. No `NEXT_PUBLIC_` copy is needed. A value
   that isn't a DSN (say, an auth token pasted by mistake) leaves Sentry off.
4. Alerts and quota protection: see [9e](#9e-provider-privacy-and-alert-settings).
5. Check: `curl -s https://<host>/api/health` shows the commit; issues carry the same 7-character release.

What is sent: server 5xx and defects (from `failureResponse` and `onRequestError`), every error-level log event (one
issue per event name and the action or check that failed, at most one event each every 6 hours in each process), uncaught exceptions, unhandled
rejections, dead jobs, and browser errors outside or inside error boundaries. Errors only: no tracing, Replay,
Feedback or Logs. Each event is rebuilt from an allowlist (see [observability](architecture/flows/observability.md#sentry)).

Source maps (security plan M11): `production.yml` builds with `UPLOAD_SOURCE_MAPS=1`, which makes Next emit browser
and server maps. A separate step then runs the pinned Sentry CLI (`tools/deploy-cli`) on the files that deploy:
the browser bundles in `.vercel/output/static/_next` (not `public/`: `sw.js` must not change), and the server files, which `vercel build` doesn't copy (each function's
`.vc-config.json` points at them in `apps/web/.next/server` through `filePathMap`, and `vercel deploy` reads them
from there). The CLI takes each bundle with a map on disk (`<name>.js.map`, else by `sourceMappingURL`), one directory at a time. It skips `*-manifest.*` files
(`server-reference-manifest.js` holds the Server Actions encryption key), and the step checks its list for them before sending anything.
`sourcemap upload` stamps a debug ID into each file and map and sends them under release = the 7-character commit, which the build also
reports (`GIT_COMMIT_SHA` for the browser bundle, Vercel's `VERCEL_GIT_COMMIT_SHA` on the server). The next step deletes every `*.map` in `.vercel/output` and `apps/web/.next` before
`vercel deploy` and fails the job if one is left, so none is public. Only the upload step holds the token: not the
build (it runs repository code), and never Vercel. Sentry matches frames by debug ID (`scrubEvent` keeps the IDs), so
they show original files, lines and function names.

The upload is best effort: if `SENTRY_AUTH_TOKEN` or one of the `SENTRY_ORG`, `SENTRY_PROJECT` variables is
missing, or the upload fails or takes over 5 minutes, the run shows a warning and deploys anyway, with minified stack traces for
that release. Where they live and the token's scope and rotation:
[deployment.md](deployment.md#5-deploy) and [secrets.md](secrets.md#operator-tokens-how-to-create-each-one).
Previews and Docker builds emit no maps. Docker: pass `--build-arg SENTRY_DSN=...` and
`--build-arg GIT_COMMIT_SHA=$(git rev-parse HEAD)` to `docker/Dockerfile.prod` for browser reporting and the release;
`SENTRY_DSN` in the container's environment alone turns on server reporting only.

### 9d. PostHog

1. [posthog.com](https://posthog.com) → sign up, region **US** (or EU; it decides the host). Project `ReceiptOCR`.
2. **Billing:** stay on Free with no card: usage is hard-capped at the free allotment (1M events a month) and PostHog
   emails at 80% and 100%. If a card is ever added, set **Product analytics → billing limit $0** the same day.
3. Vercel (Production): `POSTHOG_KEY` (the `phc_` project key, **Config**, not Sensitive: it is read at build for the
   privacy page, and PostHog designs it to be public; the build also puts it in the browser code that counts visits) and `POSTHOG_HOST`
   (`https://us.i.posthog.com` or `https://eu.i.posthog.com`).
4. Redeploy: visits are counted, and the privacy page names PostHog, only when `POSTHOG_KEY` is set at build.
5. Check: sign up or upload a receipt, then **Activity** in PostHog shows `signed_up` or `receipt_uploaded` with the
   user's id as the person and no email or name.

Server events (`lib/telemetry/analytics.ts`): `signed_up` (`method`, `standalone`, `entry`, `device_accounts`, `network_sign_ups_today`, `$device_id`), `receipt_uploaded` (`mode`, `plan`, `size_choice`),
`receipt_scanned` (`trigger`, `model`, `fallback`, `calls`, `reading_ms`, `primary_failure_kind`: why the first model didn't answer, when
`fallback`), `receipt_scan_failed` (`trigger`, `error_kind`), `receipt_edited` (`fields`: how many, and `true` for each field
corrected), `csv_exported` (`count`, `source`: `list` or `receipt`), `app_opened` (`standalone`: installed app or browser tab; the
first time each UTC day, not with Global Privacy Control or Do Not Track), `plan_limit_hit` (`limit`: `day`, `month`, `pool`, `minute` or `storage`, `plan`; a user's first 3 a minute),
`install_offer` (`action`, `surface`, `platform`: the in-app install card, menu rows and Settings),
`upgrade_cta` (`action`: opened or dismissed, `surface`, `level`) and `checkout_started` (`interval`, `via`, `level`;
see [billing](architecture/flows/billing.md#upgrade-offer)). `signed_up` also
carries `standalone` (signed up from the installed app) and `entry` (the tool page that linked to sign-up, from an allowlist in `lib/sign-up-entry.ts`, sent with the sign-up request and through the OAuth state). Its `device_accounts` is how many
accounts the browser has and `network_sign_ups_today` how many were created from its network since midnight UTC, the new one included in
both ([how they are counted](architecture/flows/auth.md)). Unless the visitor turned analytics off, it also carries PostHog's
`$device_id` for the browser, and the visits before it join the account ([how](architecture/flows/observability.md#a-sign-up-and-the-visits-before-it)). Each
carries the user id, `workspace_id` as a plain prop (PostHog's `groups` need the paid group-analytics add-on) and the
`workspace` group. Nothing is sent for what an admin does while impersonating a user,
including the scans of receipts they upload. Platform admins carry the person property `$internal_or_test_user`, so keep the
project's **Filter out internal and test users** on. The mark is never cleared by the app: when someone stops being an
admin, remove it from their person in PostHog.

Visits to the public pages arrive as `$pageview`, `$pageleave`, `$autocapture`, `$rageclick` and `$web_vitals`
([what is sent](architecture/flows/observability.md#visitor-analytics-in-the-browser)). The project's own autocapture,
replay, heatmap and survey switches have no effect: the site doesn't read them.

### 9e. Provider privacy and alert settings

Set once per provider; recheck after creating a new project. Why each one, and the free-plan limits:
[observability on free plans](archive/reviews/2026-11-08-observability-free-tier.md).

**Privacy** (done for production on 2026-11-08):

- [x] **Sentry → Settings → Projects → receipt-ocr → Security & Privacy:** **Data Scrubber** on, **Use Default
      Scrubbers** on, **Prevent Storing of IP Addresses** on, **Additional Sensitive Fields** `email`. The same
      switches exist org-wide under **Settings → receiptocr → Security & Privacy**.
- [x] **Sentry → Projects → receipt-ocr → Client Security → Allowed Domains:** `receipt-ocr.bhimraj.com.np` (not
      `*`); add staging domains as extra lines. Server-side events are unaffected (they send no `Origin` header).
      Turn **Enable JavaScript source fetching** off once uploaded maps resolve frames.
- [x] **PostHog → Settings → Project → Privacy → IP data capture configuration:** **Discard client IP data** on.
- [x] **Vercel:** `POSTHOG_KEY` stored as Config, not Sensitive (see above: a Sensitive value is empty at build, and the
      privacy page then omits PostHog).

**Quota, alerts and dashboards** (O1 to O10 in the review):

- [ ] **Sentry → Settings → Projects → receipt-ocr → Inbound Filters:** on for browser extension errors, events
      from localhost, legacy browsers (all), web crawlers, React hydration errors, ChunkLoadErrors and health-check
      transactions. Filtered events don't count against the 5k a month.
- [ ] **Sentry → Settings → Spike Protection:** enable for receipt-ocr, add the Sentry Notification action, then
      **User Settings → Notifications → Spike Protection** on. It needs a month of baseline.
- [ ] **Sentry → Alerts → Create Alert → Issues:** "A new issue is created" OR "The issue changes state from
      resolved to unresolved", filter `environment` = `production`, email, every 30 minutes. Delete the default
      every-new-issue rule. This one rule covers every error-level log event (`backup.overdue`, `email.send_failed`...).
      Resolve an issue once it is fixed: only a resolved issue emails again when it comes back.
- [ ] **Sentry → Projects → receipt-ocr → Client Keys (DSN) → Configure:** Allowed Domains as above; **Rate limits**
      30 per minute if the field is editable on the free plan. With spike protection, this is the real cap on the
      monthly quota: the app limits repeats per server instance only.
- [ ] **Axiom → Monitors → New → Threshold**, notifier Email (the free plan's 3; confirm the attribute path from
      one event in **Stream** first): server errors (`severity_text == "error"`, not `job.attempt`, ≥ 3 in 10 min,
      every 5 min); scans retrying (`job.attempt` with `queue.outcome` `retry` or `lost`, ≥ 5 in 15 min); OCR
      spend (`sum(ocr.cost_micro_usd)` ≥ 2,000,000 in 60 min, every 15 min).
- [ ] **Axiom:** `OTEL_EXPORTER_OTLP_*` in Vercel for Production only; dataset `receipt-ocr`, ingest-only token.
- [ ] **Axiom → Dashboards → "Ops"**, default range 24 h: requests by status class per 15 min, p95 `duration_ms`
      by route, scans by `queue.outcome` per hour, p50/p95 `timings_ms.ai.extract` by `ocr.model`, OCR spend per
      hour. Check **Settings → Usage** monthly (10 GB-hours of query compute is the binding limit).
- [ ] **PostHog → Organization → Billing:** no card (see 9d).
- [ ] **PostHog → Dashboards → "Founder weekly"**, last 30 days: activation funnel `signed_up` → `receipt_uploaded`
      → `receipt_scanned` → `csv_exported` (7-day window, breakdown by `method`), weekly active uploaders, 8-week
      `receipt_uploaded` retention, `plan_limit_hit` by `plan`. **⋯ → Subscribe**, weekly, Monday morning.
- [ ] **PostHog alert, one browser:** a `signed_up` event with `device_accounts` of 3 or more.
- [ ] **PostHog alert, one network:** a `signed_up` event with `network_sign_ups_today` of 3 or more and `device_accounts` of
      2 or more. Both, because offices and mobile networks share an address. "Today" is the UTC day.
- [ ] **Uptime:** a free external check (UptimeRobot, Better Stack or similar) on `GET /api/health/ready` every
      5 minutes, alert on any status other than 200, email after 2 failures. It covers the database, storage and the
      queue drain (`"queue":"down"` once due jobs have waited 17 minutes with no drain). Healthy answers aren't logged, so the pinger costs no log volume.

---

### 9f. Receipt-to-CSV page (launch flag)

| Variable              | Example | Type   |
| --------------------- | ------- | ------ |
| `RECEIPT_TO_CSV_PAGE` | `1`     | Config |

Off (unset) in Production until the launch gate in the
[decisions](archive/design/receipt-to-csv-decisions.md) passes. `1` shows the signed-out `/receipt-to-csv` page and its links
(sitemap, `llms.txt`, landing hero and FAQ, footer); unset or `0`, the page is a 404 and nothing links to it. To try it
on a preview, set it for **Preview** only and redeploy: the pages that read it are built ahead, so a change needs a
deploy. The Docker image reads it at build, not at run: `docker build --build-arg RECEIPT_TO_CSV_PAGE=1 ...`.
[How it works](architecture/flows/receipt-to-csv.md).

## 10. Payments (Paddle)

Pro subscriptions are sold through Paddle Billing, the merchant of record. Billing is on only when **all six**
required variables below are set; with any missing, the app shows no Upgrade button and the webhook answers `503`. How
it works is in [Billing](architecture/flows/billing.md).

| Variable                          | Kind   | Value                                                                                     |
| --------------------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `PADDLE_ENV`                      | Config | `sandbox` or `production`                                                                 |
| `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN` | Config | Paddle → My account → Settings → Authentication, client-side tokens. Public by design     |
| `PADDLE_PRICE_PRO_MONTHLY`        | Config | Price id (`pri_...`) of the monthly Pro price                                             |
| `PADDLE_PRICE_PRO_YEARLY`         | Config | Price id (`pri_...`) of the yearly Pro price                                              |
| `PADDLE_API_KEY`                  | Secret | Same page, API keys. Permissions and expiry: [account settings](#paddle-account-settings) |
| `PADDLE_WEBHOOK_SECRET`           | Secret | The webhook destination's secret key (Notifications)                                      |
| `PADDLE_PRICE_PRO_LEGACY`         | Config | Optional. Comma-separated old Pro price ids that existing subscriptions still pay         |

**Keep the four Config values Config (not Sensitive).** They are read at build time: the pricing page decides whether
to show the checkout, and the client token adds Paddle's origins to the Content Security Policy. Production builds in
GitHub Actions after `vercel pull`, which returns Sensitive values empty, so a Sensitive one would turn the checkout
off on the built pages. The two Secrets are read only when a request runs (checkout, portal, webhook), so they can and
should be Sensitive. **Redeploy after changing a Config value.**

**`PADDLE_ENV` must match the account the secrets come from.** Set the sandbox and live values in separate
environments (Preview and Production). A sandbox key never works on the live API, but the webhook check only proves the
event was signed with `PADDLE_WEBHOOK_SECRET`: with `PADDLE_ENV=production` and a sandbox destination's secret, the
live site would accept sandbox (test) events as real subscriptions. While Production still has `PADDLE_ENV=sandbox`,
the pricing page says Pro opens soon and only platform admins see the checkout, marked "Test mode: no real charge".

Also set `OCR_DAILY_CAP` to about `1000`. It is the emergency fuse across all plans and should sit above the Free pool
(300 a day) and normal Pro use.

### Paddle account settings

Do these in the dashboard **before the first checkout, in the sandbox and again in live**: the two accounts share no
settings, products, keys or destinations. Menu names are the ones in Paddle's
[go-live checklist](https://developer.paddle.com/build/go-live-checklist); older dashboards call some of them
"Developer tools". The [Paddle docs review](archive/reviews/2026-11-09-paddle-docs-review.md) has the reasons and sources.

1. **Default payment link (required).** Paddle → **Checkout → Checkout settings** (the docs call it "Checkout
   configuration") → **Default payment link**; direct links:
   [sandbox](https://sandbox-vendors.paddle.com/checkout-settings) and
   [live](https://vendors.paddle.com/checkout-settings). Without it, every `POST /transactions` fails with
   `transaction_default_checkout_url_not_set` (HTTP 400, "no default payment link has been set for this account") and
   the Upgrade button says "The checkout couldn't start". Set it to **`https://receipt-ocr.bhimraj.com.np/pay`** in
   both accounts.
   - Paddle appends `?_ptxn=txn_…` to this link for a transaction's payment link (`checkout.url`), the "update payment
     method" links in its emails (failed renewals included) and `subscription.management_urls`, and expects the page
     to load Paddle.js and open the checkout
     ([default payment link](https://developer.paddle.com/build/transactions/default-payment-link)). `/pay` does that,
     without a sign-in ([billing flow](architecture/flows/billing.md#from-checkout-to-plan)).
   - It can also be set over the API: `PATCH /settings/checkout-url` with `{"default_url": "<url>"}`, using a key with
     `checkout_settings.write` (not the app's key, which shouldn't have it). In the sandbox the domain needs no
     approval; in live the host must be approved first, or Paddle answers `checkout_url_domain_not_approved`
     ([default payment link](https://developer.paddle.com/build/transactions/default-payment-link),
     [update checkout URL](https://developer.paddle.com/api-reference/settings/update-checkout-url)).
   - **State on 2026-11-09:** the sandbox default link is `https://receipt-ocr.bhimraj.com.np/` (set over the API). It
     gets repointed to `/pay` once `/pay` is deployed. Live isn't set yet.
   - Check it: open `https://receipt-ocr.bhimraj.com.np/pay`. It should say "Payments for ReceiptOCR" and link to
     pricing. A transaction's `checkout.url` should open Paddle's overlay there.
   - In live the link's host must be an **approved domain, matched exactly** (or its `www.` form). Approving
     `bhimraj.com.np` doesn't cover `receipt-ocr.bhimraj.com.np`; submit the subdomain itself
     ([10c](#10c-switch-from-sandbox-to-live)). In the sandbox any domain works.
2. **Sales tax.** **My account → Settings → Sales tax**: prices **exclusive** of tax. `/pricing` and the Upgrade button
   say "plus sales tax or VAT", which is only true when this is exclusive and the Pro prices' tax mode is "account
   setting" (or the prices themselves are exclusive). With inclusive or "based on location", buyers in the EU or UK pay
   $9 including VAT and the copy is wrong.
3. **Currencies.** **My account → Settings → Currencies**: balance currency **USD** (payouts are USD by SWIFT or
   Payoneer). On the same page, leave **automatic currency conversion off** unless the owner decides otherwise (review,
   decision 2): with it on, checkout charges a converted local price while `/pricing` shows USD.
4. **Payment methods.** **Checkout → Checkout settings → Payment methods**. Card is always on; turn on the others you
   want (PayPal, Apple Pay, Google Pay). Live doesn't copy the sandbox.
5. **Product and prices.** **Catalog → Products**: `ReceiptOCR Pro`, tax category **SaaS** (standard digital goods is
   the other default). Prices: **9.00 USD a month** and **90.00 USD a year**, no trial, quantity 1 to 1, tax mode
   "account setting". They must match `PRO_PRICE` in `apps/web/lib/pricing.ts` and what `/pricing` prints: the website
   review checks that the site's prices match the catalog.
6. **API key.** **My account → Settings → Authentication → API keys**. Permissions, and nothing more:
   `customer.write` (find the buyer by email, create them and keep their email current; write includes read), `transaction.write` (the checkout, and whether a customer has payments),
   `customer_portal_session.write` (portal links) and `subscription.write` (cancel after a refund or chargeback). Never
   `notification_setting.write`.
   - **Expiry.** Paddle's default is **90 days** and the maximum is one year
     ([authentication](https://developer.paddle.com/api-reference/about/authentication)). An expired key turns
     checkout, portal links and refund cancels into `http-401` errors. Note the date in the calendar, and add an
     **email** notification destination (Notifications, type email) for `api_key.expiring` (seven days before) and
     `api_key.expired`.
7. **Client-side token.** Same page, client-side tokens: `test_…` in the sandbox, `live_…` in live.
8. **Retain (live only; the sandbox has only cancellation flows).** **Retain → Payment recovery**: the dunning window
   and what happens at its end. Keep Paddle's default **30-day** window: our Pro grace is 30 days too
   (`PAST_DUE_GRACE_DAYS`, review decision 3), and a longer window would let Paddle recover a payment after Pro has
   ended. End action: **cancel** the subscription. **Retain → Cancellation flows**: offer discounts
   only. A "switch plan" offer to a price outside `PADDLE_PRICE_PRO_*` would end Pro, and a "pause" offer ends it while
   paused.

### 10a. Webhook destination

1. Paddle → **Events → Notifications → New destination** (older dashboards: Developer tools → Notifications).
2. URL: `https://receipt-ocr.bhimraj.com.np/api/billing/paddle/webhook`. Type: webhook. Usage type: platform events
   (add simulation events in the sandbox if you use the webhook simulator).
3. Events: `subscription.created`, `subscription.updated`, `subscription.activated`, `subscription.canceled`,
   `subscription.past_due`, `subscription.paused`, `subscription.resumed`, `transaction.completed`,
   `adjustment.created` and `adjustment.updated` (refunds and chargebacks). Other events are answered with 200 and
   dropped.
4. Save, then copy the destination's **secret key** into `PADDLE_WEBHOOK_SECRET` (Secret) and redeploy.

The sandbox and the live account each need their own destination. Reuse an existing live destination rather than
recreating it: a new one has a new secret.

Paddle retries a delivery that doesn't get a 200 within **five seconds**: in the **sandbox only 3 times in about two
minutes**, in live up to 60 times over about two days
([handle delivery](https://developer.paddle.com/webhooks/about/respond-to-webhooks)). After that the delivery is
`failed`; replay it from the destination's logs. If Vercel's firewall or bot protection is ever turned on, exempt
`/api/billing/paddle/webhook`.

### 10b. Check it in the sandbox

A shorter walkthrough to follow along is in [testing-payments.md](testing-payments.md). Check with a **real sandbox
checkout**, not `POST /transactions/preview`: a preview doesn't need the default payment link, a customer or an
approved domain, so it passes while real checkouts fail.

1. Open **Settings → Billing** in a workspace you own. The Upgrade button should appear, and clicking it should open
   Paddle's overlay. "The checkout couldn't start" means Paddle refused the call: find `billing.checkout_failed` in the
   logs; `billing.provider_error_code` is Paddle's reason (`transaction_default_checkout_url_not_set` is the missing
   [default payment link](#paddle-account-settings)). Platform admins see the fix on the button for the account-setup
   codes.
2. Pay with a Paddle sandbox test card: `4242 4242 4242 4242`, any name, any future expiry, CVV `100`. The card
   `4000 0000 0000 0002` is declined ([test cards](https://developer.paddle.com/concepts/payment-methods/card)).
3. The page shows "Payment received" and refreshes until the workspace is Pro (usually a few seconds).
4. In the database, `billing_events` should have the new rows with `outcome = 'applied'` and `billing_subscriptions`
   one row for the workspace. An outcome of `unmatched` means the workspace was missing or unknown, the buyer isn't its
   owner, or the price isn't one of the `PADDLE_PRICE_PRO_*` ids (`billing.unmatched_reason` on the job's log line).
5. In **Admin → Jobs** (`/admin/jobs`), `billing.apply_event` jobs should be `succeeded`. A `dead` job names the problem
   in the logs (`billing.outcome`, `error`).
6. In Paddle, **Notifications → the destination → Logs** lists each delivery and its HTTP status. `401` means the
   secret is wrong or the server clock is far off (the tolerance is 30 seconds). Sandbox retries stop after about two
   minutes, so replay a failed delivery once it's fixed.
7. Cancel from **Billing → Cancel subscription** (the Paddle portal). The page should say Pro stays until the period
   end.
8. Refunds: refund a test transaction in full in Paddle. The workspace should drop to Free at once and the subscription
   show as canceled in Paddle shortly after. After a partial refund, cancel the subscription in Paddle yourself if Pro
   should end ([runbook](architecture/flows/billing.md#runbook)).

Sandbox emails go only to addresses on your account's domain (others are forwarded to the account email), and Retain's
payment recovery doesn't run there, so failed-renewal emails can't be checked in the sandbox.

### 10c. Switch from sandbox to live

Steps 1 to 4 are written out click by click in [Set up the live Paddle account](runbooks/paddle-live-setup.md) and can
start any time. Run the [Paddle sandbox tests](runbooks/paddle-sandbox-tests.md) before step 5.

1. **Verify the account**: Paddle → **Get started** (an account administrator: your date of birth, home address, legal
   name, the website and what you sell), then **Business account → Payouts → Payout settings**. The automated review
   waits until at least one domain is approved.
2. **Website approval**: **My account → Settings → Website approval**, submit `receipt-ocr.bhimraj.com.np` (the exact
   host the checkout and the default payment link use). Paddle looks for a product description and its features,
   prices that match the live catalog, Terms (with the seller's legal or brand name), Refund and Privacy policies
   reachable from the navigation, a contact form or email reachable from the homepage, and HTTPS. Most are approved
   automatically; a manual review takes about 5 to 7 business days
   ([domain verification](https://www.paddle.com/help/start/account-verification/what-is-domain-verification)).
3. In the live account, create the Pro product and its monthly and yearly prices exactly as in the sandbox (amount,
   currency, tax category, tax mode), and note the two new price ids.
4. Repeat the [account settings](#paddle-account-settings) in live. Set the default payment link to
   `https://receipt-ocr.bhimraj.com.np/pay` once the domain is approved; until then live transactions fail.
5. Create the live webhook destination ([10a](#10a-webhook-destination)) and copy its secret.
6. Create a live API key (the permissions and an expiry date, as in the account settings) and a live client-side
   token.
7. In Vercel (Production), replace: `PADDLE_ENV=production`, `PADDLE_API_KEY`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`,
   `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO_MONTHLY` and `PADDLE_PRICE_PRO_YEARLY`. Keep the sandbox values in
   Preview.
8. In the **sandbox** account, turn off the production webhook destination, and start no more sandbox checkouts on the
   site. Then note the time **in UTC** (`date -u`) for step 9, and redeploy (the client token and the CSP are built in).
9. Clear the sandbox billing rows ([below](#clear-the-sandbox-billing-rows)), before the test in step 10.
10. Test once for real. Paddle suggests a 100% discount with a code (**Catalog → Discounts**, enabled for checkout):
    check out with it and a real card, check [10b](#10b-check-it-in-the-sandbox) steps 3 to 6, then cancel the test
    subscription and archive the discount. Or make one real purchase and refund it in Paddle.

Subscriptions made in the sandbox do not exist in live. Do not reuse sandbox ids in production.

#### Clear the sandbox billing rows

The billing tables don't say which Paddle account a row came from. Left in place, an account that tested a sandbox
checkout keeps its sandbox customer id: the live API doesn't know it, so its checkout and portal fail. A sandbox
subscription that is still active also keeps its workspace on Pro for free and blocks a live checkout. Only
`production-db` needs this; previews stay on the sandbox.

**This deletes production rows: take a [backup](#11-database-backups) first, and run the delete only with the owner's
approval of the counts.**

| Table                   | What reads it                                                                                                                       | After clearing                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `billing_subscriptions` | The workspace's plan and limits, the owner's workspace cap, the Billing page, the portal, and the guards on deleting or leaving     | Its workspace is Free unless the owner is comped (`user.plan = 'pro'`) |
| `billing_checkouts`     | The customer for the next checkout, the portal check, linking a new subscription, and whether an unconfirmed account counts as used | The next checkout finds or creates a live customer                     |
| `billing_events`        | The apply job (repeat deliveries, refunds waiting for a transaction) and the refund check                                           | A queued job for a missing event ends without doing anything           |

No table references these three, so their order doesn't matter. They reference `organization` and `user`, which the
delete doesn't touch. `billing_events` has no foreign keys.

Write the time from step 8 with its UTC offset, as in `'2027-01-15 08:30:00+00'`. Without the offset, or with a local
time, the cutoff can land hours late and take live rows with it. Nobody has paid in live yet, so do this before step 10.

1. Count, read-only: every row before that time is from the sandbox.

   ```sql
   select 'subscriptions' as what, count(*) from billing_subscriptions where created_at < '<time>+00'
   union all select 'checkouts', count(*) from billing_checkouts where created_at < '<time>+00'
   union all select 'events', count(*) from billing_events where received_at < '<time>+00'
   union all select 'jobs not finished', count(*) from jobs
     where kind like 'billing.%' and state in ('queued', 'running');
   ```

2. List the workspaces whose plan may change, and decide with the owner which to comp in Admin first. Anyone with a
   second workspace keeps it, but can't create another on Free.

   ```sql
   select s.organization_id, s.user_id, s.status, s.current_period_end, u.plan as buyer_plan
   from billing_subscriptions s left join "user" u on u.id = s.user_id
   where s.created_at < '<time>+00' and (s.status <> 'canceled' or s.current_period_end > now());
   ```

3. With approval, delete. Fill in the time and the three approved counts from step 1. It runs as one statement, and any
   other count raises an error and deletes nothing.

   ```sql
   do $$
   declare
     cutoff constant timestamptz := '<time>+00';
     n bigint;
   begin
     set local lock_timeout = '3s';
     delete from billing_subscriptions where created_at < cutoff;
     get diagnostics n = row_count;
     if n <> <subscriptions> then raise exception 'subscriptions: %', n; end if;
     delete from billing_checkouts where created_at < cutoff;
     get diagnostics n = row_count;
     if n <> <checkouts> then raise exception 'checkouts: %', n; end if;
     delete from billing_events where received_at < cutoff;
     get diagnostics n = row_count;
     if n <> <events> then raise exception 'events: %', n; end if;
   end $$;
   ```

4. Check that nothing is left, this time without the cutoff. Before the first live purchase all three are zero; a row
   here arrived during the switch, so look at it before going on.

   ```sql
   select (select count(*) from billing_subscriptions) as subscriptions,
     (select count(*) from billing_checkouts) as checkouts,
     (select count(*) from billing_events) as events;
   ```

5. Open Billing in a workspace from step 2: it shows the plan you expect.

---

## 11. Database backups

**Unlocks:** a daily encrypted copy of the database in its own bucket, checked by a restore every time, and the
**Admin → Settings → Database backups** page. Off until every step below is done; until step 4 the nightly
**Database Backup** run fails, because no copy exists. How it works: [backups](architecture/flows/backups.md). Do it after the
`0014_backup_runs` migration has run on the database.

<details>
<summary><b>1. The bucket</b> (Cloudflare R2)</summary>

1. **R2 → Create bucket**: `receipt-ocr-backups` (Production only; previews don't back up), location as the receipts
   bucket, public access **off**.
2. **Settings → Object lifecycle rules → Add rule**, one per prefix, **Delete objects** after: `daily/` 7 days,
   `weekly/` 28 days, `monthly/` 90 days, `manual/` 7 days.
3. **Settings → Bucket lock rules → Add rule**, one per prefix, **Retain for**: `daily/` 7 days, `weekly/` 28 days,
   `monthly/` 90 days, `manual/` 1 day. These stop any token from deleting or overwriting a copy early.
4. **Manage API tokens → Create API token** twice, each **Object Read & Write** on **this bucket only**: one named
   `backup-runner` (GitHub), one named `backup-app` (Vercel). Copy each Access Key ID and Secret Access Key.

</details>

<details>
<summary><b>2. The encryption key</b> (on your own machine, never in the repo or a server)</summary>

1. Install [age](https://age-encryption.org) and run `age-keygen -o receipt-ocr-backup.key`. It prints the public key
   (`age1...`, or a much longer `age1pq1...` from age 1.4). To use more than one key, make them all the same kind.
2. Keep `receipt-ocr-backup.key` in your password manager and a second copy offline (printed, or on a drive in a
   drawer). Losing it makes every backup unreadable; nobody else holds it.
3. The public key is not secret; it goes into GitHub below.

</details>

<details>
<summary><b>3. The database role</b> (Supabase SQL editor, as `postgres`)</summary>

1. Make a password: `openssl rand -hex 32`.
2. Paste [`scripts/db-backup-role.sql`](../scripts/db-backup-role.sql) with `REPLACE_WITH_PASSWORD` replaced, and run
   it. It can be run again to change the password.
3. Its URL is the session pooler's (port 5432; GitHub's runners have no IPv6 for the direct host), with user
   `backup_runner.<project-ref>`:
   `postgres://backup_runner.<project-ref>:<password>@<pooler-host>:5432/postgres`.

</details>

<details>
<summary><b>4. GitHub</b> (Settings → Environments → New environment `db-backup`)</summary>

1. **Deployment branches and tags:** selected branches, `main` only. Do this before adding any secret.
2. **Environment secrets:** `BACKUP_DATABASE_URL` (step 3), `BACKUP_S3_ENDPOINT`
   (`https://<account-id>.r2.cloudflarestorage.com`), `BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY`
   (the `backup-runner` token).
3. **Environment variables:** `BACKUP_ENCRYPTION_PUBLIC_KEYS` (the `age1...` key; more than one, one per line),
   `BACKUP_S3_BUCKET` (`receipt-ocr-backups`), `BACKUP_S3_REGION` (`auto`), and `BACKUP_DATABASE_SSL_CA` (the
   Supabase CA certificate, the same PEM as the app's `DATABASE_SSL_CA`).
4. **Personal access tokens → Fine-grained → Generate:** repository access **only this repository**, permission
   **Actions: Read and write**, nothing else. This is `BACKUP_GITHUB_TOKEN` below; set a calendar reminder for its
   expiry. Its reach if it leaks: Actions write on this repository lets it start any workflow that has
   `workflow_dispatch` (backups, and deploys of `main`; environments still gate their secrets), re-run or cancel
   runs, and delete run logs. It can't read code or secrets or push. A GitHub App installed on this repository
   only, with Actions write, would limit it the same way and give short-lived tokens; worth it if more than the
   owner gets admin access.

</details>

<details>
<summary><b>5. Vercel</b> (Production only)</summary>

| Variable                      | Value                                           | Type      |
| ----------------------------- | ----------------------------------------------- | --------- |
| `BACKUP_S3_ENDPOINT`          | `https://<account-id>.r2.cloudflarestorage.com` | Sensitive |
| `BACKUP_S3_REGION`            | `auto`                                          | Config    |
| `BACKUP_S3_BUCKET`            | `receipt-ocr-backups`                           | Config    |
| `BACKUP_S3_ACCESS_KEY_ID`     | the `backup-app` token's key id                 | Sensitive |
| `BACKUP_S3_SECRET_ACCESS_KEY` | the `backup-app` token's secret                 | Sensitive |
| `BACKUP_GITHUB_TOKEN`         | the fine-grained token from step 4              | Sensitive |
| `BACKUP_GITHUB_REPOSITORY`    | `owner/name` of this repository                 | Config    |

Redeploy. The privacy page gains its backups line in the same build.

</details>

**Turn it on**

1. **Admin → Settings → Database backups → Back up now.** After about 3 minutes the run shows Succeeded, "Restore
   check passed".
2. Download that copy and do the [monthly owner-key check](runbook.md#monthly-owner-key-check) once now.
3. **Turn on** scheduled backups.
4. **Axiom → Monitors → New → Threshold:** `event == "backup.overdue"`, ≥ 1 in 24 h, every hour, email.

---

## Preview environment

Pull-request previews use the staging database, so give them their own storage and keys too. Otherwise test uploads
land in the production bucket, and a leaked preview key reaches production. In Vercel, add each of these with only
**Preview** ticked.

| Key                            | Value for Preview                                                     | Kind   | Notes                                         |
| ------------------------------ | --------------------------------------------------------------------- | ------ | --------------------------------------------- |
| `S3_ENDPOINT`                  | Same as Production (one Cloudflare account)                           | Config |                                               |
| `S3_REGION`                    | `auto`                                                                | Config |                                               |
| `S3_BUCKET`                    | `receipt-ocr-staging`                                                 | Config |                                               |
| `S3_ACCESS_KEY_ID`             | From a second R2 token limited to `receipt-ocr-staging` only          | Secret | Never reuse the Production token              |
| `S3_SECRET_ACCESS_KEY`         | From that token                                                       | Secret |                                               |
| `GOOGLE_GENERATIVE_AI_API_KEY` | A separate key, ideally in its own Google project with a small budget | Secret |                                               |
| `ANTHROPIC_API_KEY`            | A key from a preview workspace with a low spend limit                 | Secret | Optional                                      |
| `RESEND_API_KEY`               | A separate key                                                        | Secret | Optional; send only to `delivered@resend.dev` |
| `EMAIL_FROM`, `SUPPORT_EMAIL`  | Same as Production                                                    | Config |                                               |
| `DATABASE_URL`                 | The **staging** database's transaction pooler URL                     | Secret | Already set                                   |
| `BETTER_AUTH_SECRET`           | Its own secret, never Production's                                    | Secret | Already set                                   |
| `OCR_DAILY_CAP`                | `50`                                                                  | Config | Already set                                   |

Leave out for Preview: `BETTER_AUTH_URL` (previews use their own address), the Google and GitHub sign-in keys
(callback URLs can't match random preview addresses). For Turnstile, use the test keys in [step 6](#6-bot-protection-turnstile). Previews are
behind Vercel Deployment Protection, so only the team can open them.

---

## Domains

| Domain                               | What it does                                          |
| ------------------------------------ | ----------------------------------------------------- |
| `receipt-ocr.bhimraj.com.np`         | Production                                            |
| `receiptocr.vercel.app`              | 308 redirect to production                            |
| `preview.receipt-ocr.bhimraj.com.np` | Fixed preview: branch domain for git branch `preview` |
| `preview-receipt-ocr.vercel.app`     | Same, on a Vercel address                             |

**The `preview` branch.** Pushing to `preview` runs the Preview workflow, which deploys and points both preview
domains at the new deployment. To refresh it with any branch: `git push origin <branch>:preview` (add `--force-with-lease`
if it isn't a fast-forward). It uses the staging database and the Preview variables, and sits behind Vercel Deployment
Protection. Only the owner should push to `preview`; add a branch rule for it later. Every non-production deployment
sends `X-Robots-Tag: noindex` and a disallow-all `robots.txt`.

Google and GitHub sign-in stay off on Preview (owner decision): leave their variables unset there and use email and
password.

---

## Already set

These were set when the project was created. Listed so a new environment doesn't miss them.

| Key                   | What                                                                              | Kind   |
| --------------------- | --------------------------------------------------------------------------------- | ------ |
| `DATABASE_URL`        | Supabase connection (transaction pooler, port 6543)                               | Secret |
| `DATABASE_SSL_CA`     | Supabase's CA certificate (PEM), so TLS is verified ([db.md](architecture/db.md)) | Config |
| `BETTER_AUTH_SECRET`  | Signs sessions: `openssl rand -base64 32`, one per environment                    | Secret |
| `BETTER_AUTH_SECRETS` | Optional, for rotating the secret: `1:<current secret>`                           | Secret |
| `BETTER_AUTH_URL`     | `https://receipt-ocr.bhimraj.com.np` (Production only)                            | Config |
| `ADMIN_EMAILS`        | Who becomes admin on sign-up, comma-separated                                     | Config |
| `LOG_SAMPLE_RATE`     | `0.1`: keep 10% of routine logs (Production)                                      | Config |
| `OCR_DAILY_CAP`       | `1000` Production, `50` Preview                                                   | Config |
| `CRON_SECRET`         | Bearer secret for `/api/jobs/drain` ([step 8](#8-queue-drain-cron))               | Secret |

Two-step sign-in and "confirm it's you" need nothing new: they use `BETTER_AUTH_SECRET(S)` and the mailer above.
`ADMIN_MFA_ENFORCE` exists only as an emergency off switch for the admin requirement (see
[deployment.md](deployment.md#admin-locked-out-of-two-step-sign-in)); leave it unset. Passkeys take their relying-party id from `BETTER_AUTH_URL`'s host (`receipt-ocr.bhimraj.com.np`), so nothing new there either.

### Database role settings

On the `postgres` role in staging and production since 2026-11-09: `statement_timeout = '10s'` and
`idle_in_transaction_session_timeout = '15s'`. The server ends a long statement before the app's 15 s client timeout
(`DATABASE_QUERY_TIMEOUT_MS`) gives up. Check with `select rolconfig from pg_roles where rolname = 'postgres'`; undo
with `ALTER ROLE postgres RESET statement_timeout; ALTER ROLE postgres RESET idle_in_transaction_session_timeout;`.
A long query in the SQL editor needs `SET statement_timeout = 0` first, and a long migration statement
`SET LOCAL statement_timeout`. Details: [db.md](architecture/db.md#design-principles-and-invariants).

`DIRECT_URL` (for database migrations) never goes to Vercel. It lives in the `staging-db` and `production-db`
GitHub environments, used only by the **Database Migration** workflow.

Every variable is also explained in `apps/web/.env.example`, and [deployment.md](deployment.md#4-environment-variables)
has the full reference.

## From a terminal

The owner's Codespace has a helper that pushes values from a private file, skips empty ones and never prints a value:
`python3 ~/receipt-ocr-push-vercel.py prod` to preview, then add `--apply`. It isn't part of the repository.
