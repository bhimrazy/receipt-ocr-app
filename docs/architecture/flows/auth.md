# Sign-up, sign-in and invitations

Authentication is [Better Auth](https://better-auth.com), configured in [`lib/auth.ts`](../../../apps/web/lib/auth.ts)
and served at `/api/auth/*`. It stores users, sessions, accounts, workspaces (organizations), members and
invitations in Postgres through the Drizzle adapter. The plugins: **organization** (workspaces), **admin**
(platform roles, bans, impersonation), **twoFactor** (authenticator apps and backup codes), **passkey**
(`@better-auth/passkey`, WebAuthn) and `nextCookies` (cookies from server actions). The two-factor, passkey and
step-up wiring lives in [`lib/auth-two-factor.ts`](../../../apps/web/lib/auth-two-factor.ts); linking, unlinking and
their notices in [`lib/auth-accounts.ts`](../../../apps/web/lib/auth-accounts.ts).

## Contents

- [What is configured](#what-is-configured)
- [Email sign-up](#email-sign-up)
- [Throwaway addresses](#throwaway-addresses)
- [Email sign-in](#email-sign-in)
- [Google or GitHub sign-in](#google-or-github-sign-in)
- [Every request after sign-in](#every-request-after-sign-in)
- [Two-step sign-in](#two-step-sign-in)
- ["Confirm it's you" (step-up)](#confirm-its-you-step-up)
- [Passkeys](#passkeys)
- [Sign-in methods](#sign-in-methods)
- [Signing out other devices](#signing-out-other-devices)
- [Admins](#admins)
- [Invitations](#invitations)
- [Password reset and account deletion](#password-reset-and-account-deletion)
- [Sensitive account changes](#sensitive-account-changes)

## What is configured

| Setting                       | Value                                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Passwords                     | 8 to 128 characters; all sessions revoked on reset                                                                      |
| Email verification            | Required in production (`AUTH_REQUIRE_EMAIL_VERIFICATION`, default true there)                                          |
| Sessions                      | 7 days, renewed daily by the browser; cookie cache off, so every read checks the row                                    |
| Rate limits (database-backed) | Sign-in 5 per minute, sign-up 3 per minute, invite 20 per hour, delete-user and change-email 10 per hour, per client IP |
| Tokens at rest                | Verification and reset tokens hashed; OAuth tokens encrypted with the auth secret                                       |
| Social providers              | Google and GitHub, each on only when its ID and secret are both set                                                     |
| First admin                   | `ADMIN_EMAILS`, granted when a new account confirms that address                                                        |
| Two-step sign-in              | TOTP (6 digits, 30 s, ±1 step) and 10 backup codes, sealed with the auth secret                                         |
| Step-up                       | Fresh for 10 minutes per session; factor first; without one an emailed code (a recent sign-in never counts)             |

Client IPs for rate limits come from `TRUSTED_IP_HEADERS` and `TRUSTED_PROXIES` ([`lib/env.ts`](../../../apps/web/lib/env.ts)),
so the app's own limiters ([`clientIp`](../../../apps/web/lib/http.ts)) and Better Auth's agree.

## Email sign-up

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant H as Hooks in lib/auth.ts
  participant DB as Postgres
  participant M as Resend

  B->>BA: signUp.email(name, email, password)
  BA->>H: hooks.before: refuse a throwaway domain (400 THROWAWAY_EMAIL)
  BA->>DB: insert user, account (hashed password)
  BA->>H: user.create.after
  H->>DB: ensurePersonalWorkspace: organization + owner member, one transaction
  BA->>M: confirmation email with a link
  H-->>B: sealed sign-up cookie (__Host-signup-proof), no session token
  B->>B: show "check your email"
  B->>BA: open link /api/auth/verify-email
  alt this browser holds a sign-up cookie for the address
    BA->>H: beforeEmailVerification: takeOverUnverified(sealed password hash, name)
  else another browser or device
    BA-->>B: redirect to /confirm-email (nothing written)
    B->>H: choose a password (POST)
    H->>BA: verifyEmail with the chosen password
    BA->>H: beforeEmailVerification: takeOverUnverified(chosen password)
  end
  H->>DB: one transaction: strip sessions, sign-in methods, passkeys, 2FA; set password; email_verified = true; admin role if in ADMIN_EMAILS
  BA->>H: afterEmailVerification: queue the welcome email
  BA->>DB: create session (hook sets active workspace)
  BA-->>B: redirect to the return page
```

- The personal workspace is named "&lt;name&gt;'s Workspace", with the user id as slug
  ([`workspace.ts`](../../../packages/core/src/workspace.ts), [`workspace-name.ts`](../../../packages/core/src/workspace-name.ts)).
  If that hook fails, the next request self-heals it (see below).
- **The first confirmation hands the account to whoever controls the inbox.** Until then the row belongs to nobody:
  `takeOverUnverified` ([`account-takeover.ts`](../../../packages/core/src/account-takeover.ts)) locks the row, checks
  it is still unconfirmed, deletes every session (those it started as another user included), sign-in method,
  passkey, authenticator and pending token, then writes the password and name and sets `email_verified`, all in one
  transaction. Only its result counts as success, so two confirmations racing each other leave one winner.
- **The sign-up cookie** ([`signup-proof.ts`](../../../apps/web/lib/signup-proof.ts)) holds the address, display name,
  password hash and return page, encrypted with the auth secret, for 24 hours. It is set after every email sign-up,
  new address or not, and after a correct password for an unconfirmed account, so the response looks the same either
  way. A cookie for another address, an expired one or a tampered one counts as none. Confirming its own address
  clears it; an expired or damaged link doesn't, so the next link opened there still needs no password.
- **Account counts** ([`account-counts.ts`](../../../apps/web/lib/account-counts.ts)) go out with the `signed_up` event
  and only measure: they refuse nothing, and a failed or slow count (300 ms for the network) is logged as
  `auth.account_count_failed` and left out. Nothing is counted and no cookie is set while product events are off.
  - `device_accounts`: the accounts used in this browser, the new one included, up to 10. They are kept for 400 days in
    `__Host-device-accounts`, encrypted with the auth secret, as short hashes of the user ids under a salt of that
    cookie's own. `hooks.after` adds the account of every sign-up and confirmation link, of most sign-ins (email,
    Google, GitHub, passkey; with a second factor, once the code is checked), and of every session renewal.
    Signing out and deleting an account take nothing away, and an admin's impersonation
    session adds nothing. A cookie that can't be read never fails the request. Every email sign-up sets it, at the same
    size, so the answer stays the same for an address that already has an account. One person can count as 2 or 3: a
    mistyped address, or an unconfirmed sign-up followed by Google with the same address, adds an account.
  - `network_sign_ups_today`: accounts created from the same IP address (the same /64 for IPv6) since midnight UTC, the
    new one included. It is a counter in `app_rate_limits`, under a keyed hash of the day and the address, deleted
    after 2 days. Signing out or deleting an account doesn't lower it. Left out when the client IP is unknown.
- **An expired, damaged or used link in the browser that signed up** goes back to `/sign-in`. With a valid sign-up
  cookie, `?error=TOKEN_EXPIRED` or `INVALID_TOKEN` shows the check-email screen for the address in the cookie
  ([`sign-up-browser.ts`](../../../apps/web/lib/sign-up-browser.ts)), which sends a new link without asking for the
  password. A used link comes back with `?link=1` and no session, and the page says the address is already confirmed.
- **`/confirm-email`** ([`app/confirm-email`](../../../apps/web/app/confirm-email)) is where a link opened elsewhere
  lands. Opening it (a GET, as mail scanners do) writes nothing; only the form's POST confirms. It shows separate
  screens for a used, an expired and a broken link. The display name there is the part of the address before the @.
  Saving is limited to 10 passwords per 15 minutes, counted before the password is hashed and only for a working link,
  against the address it was mailed to (`allowPasswordChoice` in
  [`email-limits.ts`](../../../apps/web/lib/email-limits.ts)).
- **The first admin** is an `ADMIN_EMAILS` address confirmed by a new account: its sign-up link, `/confirm-email`, a
  password reset on a never-confirmed account, or a Google or GitHub sign-up with a confirmed address. Moving an
  existing account to a listed address by an email change grants nothing. `takeOverUnverified` writes the role in the
  transaction that confirms the address. Where verification isn't required there is no takeover, and
  `afterEmailVerification` grants it instead: it tells the two links apart with `confirmedLink`
  ([`lib/auth-verify-email.ts`](../../../apps/web/lib/auth-verify-email.ts)), and when it can't read the link, the
  address is confirmed and no role is granted.
- **The page after a confirmation** is one in the app (`/app…`) or an invitation, asked for directly or in `/sign-in`'s
  `redirect`; anything else opens `/app`. [`confirmation-return.ts`](../../../apps/web/lib/confirmation-return.ts)
  decides, and it runs on the request that asks for the email, on the link in the email, on opening the link, on
  `/confirm-email` and on the page kept in the sign-up cookie.
- Where verification is required, the first confirmation removes any authenticator app or passkey with the rest. Where
  it isn't, a link still confirms, and its auto sign-in is skipped for a user with an authenticator app or a passkey
  (`refuseVerifyEmailSignInWithFactor` in [`lib/auth-verify-email.ts`](../../../apps/web/lib/auth-verify-email.ts),
  from `session.create.before`): the address is still confirmed, and the link lands on
  `/sign-in?verified=1`, where the factor is asked for.
- **A repeat sign-up** gets the same answer as a new one, values included (`customSyntheticUser` and
  `emailSignUpFields`). An unconfirmed address gets a fresh confirmation link; a confirmed
  one gets "you already have an account" with a link to `/sign-in` (only an invitation is kept as the return page),
  under its own per-address cap (`account-exists` in [`email-limits.ts`](../../../apps/web/lib/email-limits.ts)).
- **A password reset** on an unconfirmed account confirms it through the same `takeOverUnverified`, since the reset
  link proves the inbox. Every reset also ends the sessions that account started as another user.
- The sign-up email and the new-address email of an email change are different templates: the second says an existing
  account asked to move to this address.
- Without verification required (local dev, CI), sign-up returns a session at once, and the takeover, the sign-up cookie
  and `/confirm-email` are not used.
- The welcome email is an `email.welcome` job ([jobs](jobs.md#other-job-kinds)), queued by `queueWelcomeEmail` in
  [`lib/welcome.ts`](../../../apps/web/lib/welcome.ts): from `afterEmailVerification` for email sign-ups, and from the
  user-create hook when the account is already verified (Google, GitHub) or verification is off. Invited users take
  the same paths. Signing in again queues nothing, and the queue welcomes a user once.
- Ticking "Send me occasional product updates" queues an `email.newsletter-opt-in` job in the user-create hook.

## Throwaway addresses

Email sign-up and email change refuse an address at a disposable-mailbox domain with `400 THROWAWAY_EMAIL`, shown next
to the field. [`throwaway-email.ts`](../../../apps/web/lib/throwaway-email.ts) checks the domain and its parent domains,
in any case and in either form of an internationalised name, against a list kept in the repo. Nothing is looked up over
the network. The list (server only) is read on the first check, about 1 ms, and stays in memory. The message links to
support, for someone refused by mistake.

- **The check runs in `hooks.before`**, ahead of any account lookup, so the answer is the same whether or not the
  address has an account. A refused sign-up creates nothing, sends nothing and sets no cookie. An email change is
  refused after the step-up and before the per-address cap, so it doesn't count toward that cap. The per-IP limits count
  every request, refused ones too.
- **If the list can't be read**, the address goes through, `auth.throwaway_list_failed` is logged and the next check
  reads it again.
- **Existing accounts are untouched**: sign-in, password reset, confirmation links and accepting an invitation don't
  check. Someone new who signs up from an invitation is checked like anyone else.
- **It is for addresses typed into our forms.** Google and GitHub report an address they have confirmed themselves.
- **Privacy relays are always accepted** (`RELAY_DOMAINS`: Hide My Email, Firefox Relay, DuckDuckGo, SimpleLogin, Proton
  Pass, addy.io, IronVest), even if the list has one. They forward to a real inbox. A domain listed by mistake can be
  added there too.
- Each refusal logs `auth.throwaway_email_refused` with `kind` `sign-up` or `email-change`, and never the address or its
  domain.

**The list** is [`throwaway-domains.json`](../../../apps/web/lib/throwaway-domains.json), copied from the CC0 project
[disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains) with its source, commit,
date and SHA-256. Refresh it about every three months:

1. Pick a commit on the project's `main`, a few days old, and run `bun run throwaway:refresh <commit>`. It checks that
   the commit is on `main`, that the licence is still CC0 and that every line is a plain domain name. It stops if more
   than 10% of the names would go; `--accept-removals` allows that.
2. Run `bunx vitest run --project unit apps/web/tests/lib/throwaway-email.test.ts`. It fails if the names don't match
   the recorded checksum, or if the list would block a privacy relay, a major mailbox provider or a common country
   suffix.
3. Read the added domains in the diff, move the date in [decisions.md](../../decisions.md#on-a-date) and open a PR.
4. The reviewer runs the same command with the commit in the file and sees no diff. The checksum sits beside the names,
   so on its own it only catches an accidental edit.

## Email sign-in

[`components/auth/credentials-form.tsx`](../../../apps/web/components/auth/credentials-form.tsx) calls
`signIn.email`. On success Better Auth sets the session cookie and the form navigates to the `redirect` target, which
[`lib/redirect.ts`](../../../apps/web/lib/redirect.ts) restricts to same-origin paths. If the address is not verified,
Better Auth answers `EMAIL_NOT_VERIFIED` (only after the right password) and sends a fresh link (`sendOnSignIn`); the
form shows "check your email" and the browser gets the sign-up cookie, so the link opened there signs in with that
password.

## Google or GitHub sign-in

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant P as Google or GitHub
  participant DB as Postgres

  B->>BA: signIn.social(provider, callbackURL)
  BA-->>B: redirect to provider
  B->>P: consent
  P-->>B: redirect to /api/auth/callback/{provider}?code
  B->>BA: callback
  BA->>P: exchange code for tokens and profile
  BA->>DB: find or create user and account (tokens encrypted)
  Note over BA,DB: a new user runs the same user.create.after hook
  BA->>DB: create session
  BA-->>B: redirect to callbackURL, or /sign-in?error=CODE on failure
```

An OAuth profile can arrive already verified, so the bootstrap-admin check also runs in the create hook. A provider
account that isn't linked yet never joins an existing user here: if the address already has an account the callback
redirects to `/sign-in?error=account_not_linked` (see [Sign-in methods](#sign-in-methods)).

With verification required, `socialProviderOptions` ([`lib/auth-accounts.ts`](../../../apps/web/lib/auth-accounts.ts))
decides before Better Auth matches the profile:

- A provider account already linked to a confirmed user signs in, whatever the provider now says about its address.
- Otherwise the provider must report the address as confirmed. If it doesn't, the callback creates nothing (no user,
  session or email) and lands on `/sign-in?error=email_not_verified`, with the same answer whether or not an account
  exists.
- If the address belongs to an email sign-up that was never confirmed and never used, `deleteUnusedUnverified`
  ([`account-takeover.ts`](../../../packages/core/src/account-takeover.ts)) deletes that user and its empty workspace,
  and the provider sign-in registers fresh. It locks the user and the workspace and checks both in the same
  transaction. A session, a step-up check, another sign-in method, another member, an invitation, a receipt, a job
  for the workspace, billing, a signed-in support message, a ban, a role or a paid plan each count as used: the row
  stays and the sign-in gets `account_not_linked`, as it does when the workspace is busy or the delete fails. A queued
  newsletter opt-in belongs to the user, not the workspace, so it doesn't count.
- Connecting a provider from Settings follows the [linking rules](#sign-in-methods) and never deletes an account.

Signing in to finish an email change (return page `/change-email`) is for an account that exists already. A provider
account that isn't connected to one creates nothing there, whether or not verification is required, and lands on
`/sign-in?error=provider_account_unknown` (`existingOnly` in `socialProviderOptions`).

Both notices are in [`sign-in-notices.tsx`](../../../apps/web/components/auth/sign-in-notices.tsx).

## Every request after sign-in

```mermaid
flowchart LR
  req[Request] --> proxy{"proxy.ts:<br/>session cookie?"}
  proxy -- "no, on /app or /admin" --> signin[Redirect to /sign-in]
  proxy -- yes --> session["getSession()<br/>reads the session row"]
  session --> scope["listMemberships(user)<br/>query member, once per request"]
  scope -- "membership found" --> ok[Scope: workspace, user, role]
  scope -- none --> heal["ensurePersonalWorkspace"]
  heal -- created --> ok
  heal -- "user is in no workspace" --> none[No-workspace screen]
```

- `session.active_organization_id` is a preference. `pickMembership` picks that workspace if the user is still a member,
  otherwise their oldest membership. Better Auth does not clear the preference on a removed member's other sessions,
  so trusting it would keep their access.
- Banned users and revoked sessions fail `getSession` on the next request. The cookie cache is off in
  [`lib/auth.ts`](../../../apps/web/lib/auth.ts) (with it on, a revoked session kept working on `/api/auth/*` for the
  cache's lifetime, GHSA-fvxx), and server reads also pass `disableCookieCache: true`.
- Reading a session never renews it (`deferSessionRefresh`): a page render can't set the cookie, so the row would move on
  while the cookie ran out 7 days after sign-in. Instead `/app` and `/admin` carry
  [`RenewSession`](../../../apps/web/components/renew-session.tsx), which sends one `POST /api/auth/get-session` once the
  session is a day old and the page is on screen, and again each day a page stays open. That POST moves the row and the
  cookie together. A session that isn't remembered or belongs to an impersonation is never renewed. Public pages send
  nothing. The renewal is a routine request in the logs.
- `/admin` additionally requires `user.role = 'admin'` (`requireAdmin`), and answers 404 otherwise. With
  `ADMIN_MFA_ENFORCE` on (production) it also needs a second factor, [below](#admins).
- Each new session records how it was created in `session.auth_method` (`password`, `mfa`, `oauth`, `email_link`,
  `passkey`, `impersonation`), set in `databaseHooks.session.create.before` by
  [`auth-method.ts`](../../../apps/web/lib/auth-method.ts). A rotated session (2FA on or off) keeps its predecessor's.

## Two-step sign-in

Turned on in **Settings → Security** ([`two-factor-card.tsx`](../../../apps/web/components/security/two-factor-card.tsx)):
password (if the account has one), then a QR code with the key also shown as text, then a code from the app. Only that
first verified code sets `user.two_factor_enabled`, so an abandoned set-up leaves no half-on account. The 10 backup
codes are shown once, to copy or download.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant DB as Postgres

  B->>BA: signIn.email(email, password)
  BA->>DB: create session, then twoFactor's after-hook deletes it
  BA->>DB: verification rows: 2fa-<id> (user id) and its attempt counter, 10 min
  BA-->>B: { twoFactorRedirect } + signed two_factor cookie
  B->>B: /sign-in/two-factor
  B->>BA: twoFactor.verifyTotp(code, trustDevice?) or verifyBackupCode
  BA->>DB: 5 tries per challenge; 10 failures lock the account 15 min
  BA->>DB: create session (auth_method = mfa)
  BA-->>B: session cookie (+ 30-day trust_device cookie if ticked)
```

- Google and GitHub sign-ins aren't asked for the code (the plugin only hooks password sign-in). For those users
  the authenticator still guards step-up and admin access, and the Security page says so.
- Turning it off needs the password and a fresh step-up. A `user.update.after` hook then forgets every trusted device
  of the user, not only the current one, and ends any sign-in waiting for its code. Replacing the authenticator is
  turning it off and on again. An admin reset deletes every `verification` row of the user on purpose.
- Signing out other devices, a new password with other devices signed out, and new backup codes do the same
  (`forgetTrustedDevices` in core, one `delete`; what calls it is under
  [Password reset](#password-reset-and-account-deletion) and
  [Signing out other devices](#signing-out-other-devices)). Trust rows are stored as `trust-device:` plus a SHA-256,
  and waiting sign-ins as `two-step:` plus one (`verificationIdentifiers`, the `verification.storeIdentifier`
  overrides), so the user's pending reset and deletion links stay. The code page then says "This sign-in has
  ended." and offers only "Sign in again".
- Removing a passkey, turning two-step sign-in off or making new backup codes keeps the user's other sessions signed
  in, but what they proved with a factor stops counting (`forgetFactorProofs` clears `step_up_at` and
  `step_up_method`, and an `auth_method` of `mfa` or `passkey` becomes `unknown`), so they verify again with a current
  factor. A session doesn't record which passkey or authenticator it used, so having another one isn't enough. The
  session that made the change is left alone; it needed a step-up minutes earlier. Turning two-step sign-in off
  replaces that session, though: the new one keeps its `auth_method` but not its step-up, so an admin who
  still has a passkey verifies again if signing in proved no factor (Google, GitHub or a trusted device).
- An impersonation session can't call any `/two-factor/*` or `/passkey/*` endpoint (`IMPERSONATING`), so an admin
  can't enrol their own authenticator on a customer's account.
- With a session, some checks aren't answered over HTTP (404): `/two-factor/get-totp-uri` and `/verify-password`
  always, `/two-factor/verify-backup-code`, and `/two-factor/verify-totp` once an authenticator is enrolled (it still
  finishes enrolling one). Step-up checks codes through its own server action.
- Emails: "two-step sign-in is on", "is off", "new backup codes" and "was reset by an administrator". A failed send is
  logged and never fails the change.

## "Confirm it's you" (step-up)

Important actions need a check passed in the last 10 minutes on **this session**. The state is two session columns,
`step_up_at` and `step_up_method`, so nothing can be carried to another session. The policy is pure and unit-tested
([`step-up/policy.ts`](../../../packages/core/src/step-up/policy.ts)):

| Account                   | Can verify with                       |
| ------------------------- | ------------------------------------- |
| Has a passkey             | The passkey (a fresh passkey sign-in) |
| Has an authenticator app  | App code or a backup code             |
| No second factor          | A 6-digit code emailed to them        |
| Platform admin, no factor | Nothing: must enrol first             |

A recent sign-in never passes a check on its own (owner decision, 2026-11-08): a session stolen right after sign-in
would otherwise pass.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant S as Server action or Better Auth hook
  participant V as step-up actions
  participant DB as Postgres

  B->>S: important action
  S->>DB: requireStepUp / checkStepUp: session step_up_at, method, user factors
  S-->>B: { code: STEP_UP_REQUIRED }
  B->>B: withStepUp opens the dialog
  B->>V: verifyStepUpAction(method, code)
  V->>DB: under a per-user lock: lockout check (5 failures in 15 min), record the attempt as failed
  V->>V: check the code (TOTP step not used before)
  V->>DB: on a pass, one transaction: session.step_up_at = now(), the attempt becomes verified
  B->>S: same action again, passes
```

- **One server gate.** `requireStepUp(session, action)` in
  [`step-up-check.ts`](../../../apps/web/lib/step-up-check.ts) for server actions (every admin mutation calls it in
  `run()`), and a global Better Auth `hooks.before` for auth endpoints, mapped in
  [`step-up-paths.ts`](../../../apps/web/lib/step-up-paths.ts): `/delete-user`, `/change-email`, `/change-password`,
  `/unlink-account`, `/two-factor/disable`, `/two-factor/generate-backup-codes`, `/passkey/delete-passkey`,
  `/organization/delete`,
  owner grants through `/organization/update-member-role` or `/organization/invite-member`, and every mutating
  `/admin/*` endpoint. Calling the API directly can't skip it. Left open on purpose: ending sessions
  (`/revoke-session`, `/revoke-other-sessions`, `/revoke-sessions`), the victim's way out, and renaming a passkey.
  Deleting many receipts (`receipts.delete_all`) calls it too, [below](#deleting-many-receipts).
- **Methods come from the enrolled factors** on every check, even while the session is fresh, so a user with a factor
  can't pass or refresh a check with the emailed code.
- **Signing in again replaces the session.** A sign-in (`/sign-in/email`, `/sign-in/social`, `/callback/*`) from a
  browser holding a session of the same user deletes that session and keeps its workspace (`replacePreviousSession`;
  passkey step-ups do the same through `adoptPasskeySession`), so re-signing in leaves no second live session.
- **One client dialog.** [`step-up.tsx`](../../../apps/web/components/step-up/step-up.tsx): `withStepUp(call)` runs the
  call, opens the dialog only when the server says `STEP_UP_REQUIRED`, and retries once. It can open over the dialog
  that asked; closing it returns focus there. `reason` says what passing the check does, for a call that can't be
  undone.
- **Codes.** TOTP is checked by our RFC 6238 helper ([`totp.ts`](../../../apps/web/lib/totp.ts)) against the
  decrypted plugin secret, so the matched time step is stored and can't be replayed. Backup codes go through the
  plugin (single use, compare-and-swap). Emailed codes are `randomInt` 6 digits, stored as an HMAC under the auth
  secret and bound to the session, 10 minutes, 5 guesses, at most 3 sends per 10 minutes.
- **Lockout.** Each guess is recorded before its code is checked, one at a time per user
  (`claimStepUpAttempt`, advisory lock `LOCK_NAMESPACES.stepUp`), so concurrent guesses count like sequential ones.
- **Audit.** Every send, pass and failure is a `step_up_events` row and an `auth.step_up` wide event.

#### Deleting many receipts

Both delete routes (`POST /api/receipts/delete` and `DELETE /api/receipts/:id`) go through `confirmedDelete`
([`confirm-delete.ts`](../../../apps/web/lib/confirm-delete.ts)). It needs a recent check for more than 25 receipts at
once, or when smaller deletes add up to more than 100 in a day (both limits are in
[`bulk-limits.ts`](../../../packages/core/src/bulk-limits.ts)).

- **What counts.** Receipts actually deleted, per person across all their workspaces. Receipts that were skipped or
  already gone, and deletes that were refused or failed, add nothing.
- **How.** `addToDeleteTotal` ([`delete-total.ts`](../../../packages/core/src/delete-total.ts)) adds to one
  `app_rate_limits` row as the last statement of the delete's transaction. Past the limit nothing is added and the
  delete rolls back. The row's lock makes a person's parallel deletes take turns. If the row can't be read or written,
  the delete fails and rolls back too.
- **After a check.** Only a delete that goes over reads the check. One that passes it deletes the total, so the next
  100 don't ask.
- **The day** starts at the first delete counted and lasts 24 hours.
- **Not counted.** Deleting a group keeps its receipts. Trying a receipt again and a failed upload's clean-up delete no
  receipt. Deleting an account or a workspace has its own check.

## Passkeys

- rpID is the host of `BETTER_AUTH_URL` (production `receipt-ocr.bhimraj.com.np`) and the expected origin is exactly
  that origin; resident keys and user verification are required, so a passkey alone is a two-factor sign-in.
- Added in Settings → Security (needs a fresh step-up; Better Auth's `freshAge` is off), renamed and removed
  there; removing needs a step-up. Each add and remove emails the user.
- Sign-in: "Use a passkey" on `/sign-in`, and autofill through `autocomplete="username webauthn"` with conditional
  mediation where the browser supports it. The session gets `auth_method = passkey`.
- As a step-up: the dialog runs a passkey sign-in; an after-hook on `/passkey/verify-authentication` marks the new
  session verified, keeps the previous session's active workspace and deletes the previous session.
- Rate limits per IP: authenticate options 20/min, verify 10/min, register options 10/min.

## Sign-in methods

Settings → Security opens with a checklist (email confirmed; a passkey or two-step sign-in; more than one way to
sign in), each unmet item linking to its control, then a **Sign-in methods** card: email and password, each
configured provider (Google, GitHub), and passkeys. Admin → Users → a user shows the same list read-only. The data
comes from `loadSignInMethods` in [`packages/core/src/account-security.ts`](../../../packages/core/src/account-security.ts).

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant P as Google or GitHub
  participant DB as Postgres

  B->>BA: linkSocial(provider, callbackURL ?linked=, errorCallbackURL ?link=)
  BA-->>B: redirect to provider (state carries the user and session)
  B->>P: consent
  P-->>B: /api/auth/callback/{provider}?code
  B->>BA: callback
  BA->>P: profile
  alt same address as the account, verified by the provider
    BA->>DB: create account row
    Note over BA,DB: account.create.after: notice email, auth.account_linked
    BA-->>B: /app/settings/security?linked=provider
  else different or unverified address, or linked to another user
    BA-->>B: /app/settings/security?link=provider&error=code
  end
```

- **Linking rules** (`accountLinking`, written out in `lib/auth-accounts.ts`): Google or GitHub is connected only
  here, from a signed-in session (`disableImplicitLinking`). The provider must report the account's own address,
  verified; no trusted providers; different addresses are refused (`email_does_not_match`). So a stolen session
  can't attach the thief's Google or GitHub. A Google or GitHub sign-in whose address already has an account is
  refused with `?error=account_not_linked` instead of linked, so an existing account is only entered by its own
  sign-in methods; the sign-in page says to sign in the usual way and connect the provider here.
- **Disconnect** (`/unlink-account`) needs a step-up (`account.unlink`), then `guardUnlink` in `hooks.before`
  refuses with `400 LAST_SIGN_IN_METHOD` if nothing would be left: a password, a configured provider or a passkey.
  Better Auth's own last-account check ignores passkeys, so `allowUnlinkingAll` is on and this guard replaces it.
  `account.delete.after` sends the notice (only for `/unlink-account`, not account deletion).
  `/passkey/delete-passkey` gets the same refusal (`guardPasskeyDelete`) for a user's only passkey when no password or
  configured provider remains. Known edge: the check reads, then Better Auth deletes, so two concurrent unlinks could
  both pass. It needs the user to send them at once, and Forgot password recreates a credential, so it is accepted.
- **Set a password** (Google/GitHub-only accounts): a server action calls Better Auth's server-only `setPassword`
  after `requireStepUp(account.change_password)`; that endpoint has no path, so the `hooks.before` gate can't see
  it and the action's check is the only one. A notice follows.
- **Confirm email** from the checklist resends the link server-side (no captcha); the per-address cap applies.
- **One-time prompt.** After a user's fifth completed receipt, with no passkey and two-step sign-in off, the app shows
  one dismissible card. Dismissing sets a cookie with the user id (per browser; a per-user column needs a
  migration). The shared-workspace nudge wins when both apply.

## Signing out other devices

The last section of Settings → Security
([`other-devices-card.tsx`](../../../apps/web/components/security/other-devices-card.tsx)) calls Better Auth's
`/revoke-other-sessions` after a confirmation: every session of the user ends except the one that asked. It works
without a password, and no step-up guards it ([why](#confirm-its-you-step-up)).

- **Every other session ends.** `signOutOthersAfter` in `hooks.after` deletes them in one statement
  (`endOtherSessions` in core). If that fails, `auth.other_sessions_end_failed` is logged and the hook throws, which
  replaces the endpoint's answer with a 500: the dialog stays open, says some devices may still be signed in, and
  trying again is safe.
- **Trusted devices go too**, once the sessions have ended, so a lost device needs a two-step code again, and a
  sign-in that is waiting for its code ends. A trust row doesn't say which browser it belongs to, so this browser's
  goes with them; the dialog says so to people whose password sign-in asks for a code. If only this fails,
  `auth.trusted_devices_forget_failed` is logged and the sign-out stands ([runbook](../../runbook.md#a-clean-up-after-a-credential-change-failed)).
- Sessions the caller started by impersonating someone end as well. An impersonation session can't call it
  (`IMPERSONATING`), and the card shows no button.

## Admins

```mermaid
flowchart LR
  a["/admin request"] --> role{"role = admin?"}
  role -- no --> nf[404]
  role -- yes --> enrolled{"second factor?"}
  enrolled -- no --> sec["/app/settings/security?required=admin"]
  enrolled -- yes --> proved{"auth_method mfa or passkey,<br/>or a factor step-up this session?"}
  proved -- no --> verify["/app/settings/security/verify"]
  proved -- yes --> ok[Admin]
```

Enforced in `requireAdmin()` ([`session.ts`](../../../apps/web/lib/session.ts)), so every admin page and action
inherits it, and by the global Better Auth `hooks.before` for every `/api/auth/admin/*` endpoint, reads included
(`ADMIN_VERIFY_REQUIRED`, 403). Only `/admin/stop-impersonating` needs no factor: that session is the customer's. Both use
`loadAdminAccess` in [`step-up-check.ts`](../../../apps/web/lib/step-up-check.ts). Session lists sent to the browser
never carry the session token. `ADMIN_MFA_ENFORCE=false` is the emergency off switch; it is on by default in production. Admins never
get the emailed code. An admin can reset another user's two-step sign-in (Admin → Users → user → Reset 2FA): one
transaction removes the authenticator, trusted devices and every session and writes `user.two_factor_reset` to the
audit log; the user is emailed.

Over HTTP, only the admin plugin's reads (`list-users`, `get-user`, `list-user-sessions`, `has-permission`) answer.
Every other `/api/auth/admin/*` endpoint, a new one included, is refused with `ADMIN_PANEL_ONLY` (403) by
[`admin-http.ts`](../../../apps/web/lib/admin-http.ts), so role changes, bans, removals, edits, password sets, account
creation and impersonation go through the panel's server actions, which require a reason, write `admin_audit_log`
and run `prepareUserDeletion`. The hook tells the two apart by `ctx.request`: Better Auth's router passes the incoming
request, an `auth.api.*` call given only `headers` has none. Those in-process calls still meet the peer-admin guard
in `lib/auth.ts` (no self-changes, no banning, removing or editing an admin, never demoting the last one; a `userId`
that isn't a string is refused).

## Invitations

Owners and managers of a workspace invite people from **Settings → Workspace**
([`invite-form.tsx`](../../../apps/web/components/members/invite-form.tsx)).

```mermaid
sequenceDiagram
  autonumber
  participant I as Inviter
  participant BA as Better Auth
  participant DB as Postgres
  participant M as Resend
  participant N as Invitee

  I->>BA: organization.inviteMember(email, role)
  BA->>BA: rate limit 20 per hour per IP
  BA->>DB: hooks.before: 10 per hour per inviter, 3 to one mailbox (app_rate_limits), and room on the plan
  BA->>DB: cancel the older pending invite to this email
  BA->>BA: beforeCreateInvitation: role must be exactly owner, admin or member, and room on the plan
  BA->>DB: insert invitation (7 days)
  BA->>M: email with /accept-invitation/{id}
  N->>BA: open link, sign in or sign up (verified email)
  N->>BA: getInvitation, then acceptInvitation
  BA->>BA: beforeAcceptInvitation: re-check the stored role, the inviter and the room
  BA->>DB: insert member, mark invitation accepted
  N->>BA: organization.setActive(workspace)
  N->>N: go to /app
```

[`accept-invitation.tsx`](../../../apps/web/components/auth/accept-invitation.tsx) handles the invitee side: redirect
to sign-in with a return path, resend verification, accept, decline, or sign out to switch account. Workspace names in
the email are escaped and restricted to plain text (`validateWorkspaceName` in
[`auth-guards.ts`](../../../apps/web/lib/auth-guards.ts)).

An invitation needs an inviter who can still send it: a member without an active ban, where an owner may invite anyone
and a manager (`admin`) anyone but an owner. Core's `usableInvitations` decides, on accept and for Settings → Workspace.
When it says no, accepting answers 403 `INVITER_CANNOT_INVITE`, the invitation stays pending, and the invitee is told to
ask an owner for a new one. The page marks such an invite and hides its link; it holds its seat until it is cancelled or
the address is invited again. Invitations go with their sender's account when it is deleted.

The hourly caps (`limitInvitations`) count every attempt once, resends included, in `hooks.before`: Better Auth cancels
the older invite before its invitation hook runs, and logs and drops an error thrown while sending the email, so a
refusal in either place would come too late. The member limit is checked there for the same reason
(`assertInviteRoom`), only for someone who may invite; `beforeCreateInvitation` checks it again. Better Auth's `resend`
flag is turned off there as well, so a resend is a normal invite: the same checks, a new link, and whoever sends it as the inviter.

When a member is removed or leaves, the groups they made stay but no longer name them as creator
(`releaseMemberGroups`): in `afterRemoveMember` for a removal, and in `hooks.after` for a leave, which runs no
organization hook.

Every role that reaches a membership is checked by `assertWorkspaceRole`
([`auth-guards.ts`](../../../apps/web/lib/auth-guards.ts)) in four organization hooks: `beforeCreateInvitation`,
`beforeAcceptInvitation`, `beforeAddMember` and `beforeUpdateMemberRole`. The role must be exactly `owner`, `admin` or
`member`. Better Auth 1.7.14 accepts comma lists with padding such as `"admin, owner"` (GHSA-c85h), which would let a
workspace admin create an owner.

### Renaming, leaving and deleting a workspace

All three are on **Settings → Workspace** and call Better Auth's organization endpoints.

|                                      | Member | Manager (`admin`) | Owner                                            |
| ------------------------------------ | ------ | ----------------- | ------------------------------------------------ |
| Rename                               | No     | Yes               | Yes                                              |
| Invite, change or remove a non-owner | No     | Yes               | Yes                                              |
| Invite, change or remove an owner    | No     | No                | Yes; one must stay                               |
| Leave                                | Yes    | Yes               | With another owner                               |
| Delete                               | No     | No                | Yes, after a [step-up](#confirm-its-you-step-up) |

- **Pro:** while the subscription can still charge, its buyer can't leave (`assertBuyerStays`) and nobody can delete the
  workspace (`assertNoLiveSubscription`). Once a cancel is scheduled, both work.
- **One owner stays:** before Better Auth writes, core's `giveUpOwnership` takes the workspace's member locks, refuses if
  nobody else is an owner, and makes the person a plain member (`assertOwnerStays`). It runs after every other check, so
  a refused request changes no role.
- **Names:** 1 to 80 characters someone can read, without `<`, `>`, control or text-direction characters
  ([`workspace-name.ts`](../../../packages/core/src/workspace-name.ts)). Names stored before a rule stay until the next
  rename, and the delete dialog accepts them as they look.
- **Before you confirm:** the page reads the same rules and shows what to do instead of a button that would be refused.
- **Leave:** receipts stay, with the person's name. Invites they sent stop working.
- **Delete:** see [below](#password-reset-and-account-deletion). A refused delete leaves the workspace open. A failure part
  way can have deleted some receipts already; deleting again finishes it.
- **What opens next:** Better Auth clears the session's active workspace, so `pickMembership` takes the oldest remaining
  one. With none left, `ensurePersonalWorkspace` makes a new one, under the user's advisory lock so requests that arrive
  together make only one.

Creating extra workspaces is limited by plan: `beforeCreateOrganization` counts workspaces the user **owns** against
the plan's `workspaces` limit, read fresh from the database. `organizationLimit` is off, because its message can't say why.

## Password reset and account deletion

- **Reset:** `/forgot-password` asks Better Auth to email a reset link (token stored hashed); `/reset-password` sets
  the new password, revokes every session and clears the address's failed sign-ins (`clearSignInAttempts`), so the new
  password works at once. Only the emailed link gets that far, and the limit counts again from zero.
- **Trusted devices:** a password reset, or a change that signs out other devices, also asks trusted devices for a
  two-step code and ends a sign-in that is waiting for one. `forgetDeviceTrust` runs from `onPasswordReset` for a
  reset and from `hooks.after` (`forgetTrustAfter`) for a change; a change without "Sign out other devices" keeps
  both. If it fails, `auth.trusted_devices_forget_failed` is logged and the new password stands
  ([runbook](../../runbook.md#a-clean-up-after-a-credential-change-failed)). The password form says so when two-step
  sign-in is on; the reset page says "if", the same to everyone, because it doesn't look up the account.
- **What else does the same** (`forgetTrustAfter`): new backup codes and `/revoke-sessions` (not in the UI) for the
  caller; an admin signing a user out everywhere, banning them or setting their password for that user. Ending one
  session doesn't.
- **Who can ask:** reset and confirmation emails can be requested by typing an address, so each client IP has its own
  3 per hour for an address, under 10 per hour for the address from everyone (`allowRequestedEmail` in
  [`email-limits.ts`](../../../apps/web/lib/email-limits.ts)). The other kinds stay at 3 per hour per address
  (`allowAuthEmail`): deletion and email change need the account's session, and "you already have an account" blocks
  nobody when it is skipped. A skipped email never changes the answer.
- **Return page:** a reset link always opens `/reset-password`, whatever `redirectTo` or `callbackURL` says
  (`ownResetPage`). An expired or used one opens it without a token, and the page offers a new link.
- **Delete own account** (Settings): confirmed by an emailed link (see
  [below](#sensitive-account-changes)). The deletion runs the `beforeDelete` hook, which calls core's
  `prepareUserDeletion`. Workspaces where the user is the only member are deleted with their files; deletion is
  refused while they are the only owner of a workspace with other members. In those that stay, the last transaction makes
  them a plain member, as leaving does, before Better Auth deletes the user; if that delete fails, asking again works.
  Receipts they uploaded to shared workspaces stay, with no uploader.
- **Delete a workspace** (owner): the `beforeDeleteOrganization` hook runs core's `deleteWorkspace`, which deletes
  the workspace (the cascade removes members, invitations and receipts) and queues `storage.delete` jobs for its files
  in the same transaction. Better Auth's own delete then finds nothing left. Account deletion queues the files of the
  workspaces it deletes the same way.

## Sensitive account changes

A stolen or unlocked session must not be enough to delete an account, take it over by changing its email, or change
the password unnoticed.

| Change          | What it needs                                                               | Mechanism                                                                                                                      |
| --------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Delete account  | A step-up to ask; then the emailed link (1 hour, once)                      | Better Auth `user.deleteUser.sendDeleteAccountVerification`, `deleteTokenExpiresIn`; the shared step-up gate in `hooks.before` |
| Change email    | A step-up to ask; then a link and a button press at each address, signed in | [`/change-email`](#changing-the-email-address); the shared step-up gate; no [throwaway address](#throwaway-addresses)          |
| Change password | A step-up and the current password                                          | Better Auth `changePassword`; the shared step-up gate; a notice to the account address from our `hooks.after`                  |
| Admin sets one  | The admin role and an admin step-up (a factor)                              | Admin plugin `setUserPassword`, in-process only (never over HTTP); the same notice from our `hooks.after`                      |
| Reset password  | The emailed reset link                                                      | A notice from `emailAndPassword.onPasswordReset`                                                                               |
| Set a password  | A step-up (Google/GitHub-only accounts)                                     | Server action → `auth.api.setPassword` after `requireStepUp`; a notice                                                         |
| Disconnect      | A step-up; never the last way to sign in                                    | The shared step-up gate, then `guardUnlink` in `hooks.before`; a notice from `account.delete.after`                            |

These use the same ["Confirm it's you"](#confirm-its-you-step-up) gate as every other important action: the
`hooks.before` in [`lib/auth.ts`](../../../apps/web/lib/auth.ts) calls `stepUpGate` first, answering
`403 STEP_UP_REQUIRED`, and only then runs the sole-owner check and the per-address caps, so a refused request sends
nothing and counts nothing. A `/delete-user` call carrying the emailed token is exempt: opening the link proves the
inbox. It is refused while impersonating (`IMPERSONATING`), with the token kept. That call carries only the token; with a
password as well it is refused (400). Settings wraps
each call in `withStepUp`. With a factor, the dialog asks for it; without one, it sends an emailed code. Better Auth's own `session.freshAge` is 0 (off): it would refuse a passkey
registration that already passed step-up, and `/unlink-account`, its only other guarded write, needs step-up.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant H as Hooks in lib/auth.ts
  participant DB as Postgres
  participant M as Resend

  B->>BA: deleteUser({}) after typing the account email
  BA->>H: hooks.before: stepUpGate (a check passed in the last 10 minutes; a recent sign-in doesn't count)
  H-->>B: no: 403 STEP_UP_REQUIRED, the dialog asks to confirm
  BA->>DB: verification row delete-account-{token}, 1 hour (hashed)
  BA->>H: sendDeleteAccountVerification (3 per hour per address)
  H->>M: link to /app/settings/delete-account?token=
  BA-->>B: "Verification email sent", Settings says check your email
  B->>B: open the link (signs in first if needed), press Delete
  B->>BA: deleteUser({ token })
  BA->>H: hooks.before: impersonating (403) or still the only owner of a shared workspace (400)? token kept
  BA->>DB: consume the token (gone even if the next steps refuse)
  BA->>H: beforeDelete: deleteOwnData
  BA->>DB: delete user, sessions, accounts
  BA->>H: afterDelete: log user.deleted
  BA-->>B: session cookie cleared; the page loads /account-deleted
```

- A user who is the only owner of a workspace with other members can't delete the account until another member is
  an owner. Settings shows which workspaces and disables the button (`workspacesBlockingDeletion` in core), no link
  is emailed (`sendDeleteAccountVerification` refuses), and a link sent earlier is checked before Better Auth spends
  it. `prepareUserDeletion` still re-checks under lock.

- The link opens our page rather than Better Auth's `GET /delete-user/callback`, which `hooks.before` answers with
  404 (it would delete on one navigation). So nothing is deleted by a mail scanner or a click alone, and a signed-out user is sent to sign in and back. The token must match the signed-in
  user; a mismatch spends it.
- The email change has its own section [below](#changing-the-email-address). When the address changes,
  `forgetEmailProofs` (from the `user.update` hooks) deletes the user's pending reset and deletion links, spends unused
  step-up codes and clears emailed-code step-ups on every session: the link that completes the change is often opened
  in another browser, so the session that asked for it isn't known, and asking it again costs one code sent to the new
  address. Trusted devices and step-ups with a factor stay, and a write of the address the user already has changes
  nothing. A reset link, deletion link or code is sent only if the address is still the user's (`isStillEmailOf`).
  The same hook queues `billing.customer_email`, so the Paddle customer follows
  ([billing](billing.md#one-paddle-customer-per-account)).
  Neither link ever grants the admin role. With the new address already taken, Better Auth answers the same and sends
  nothing, so the 3-per-hour cap per account address is counted in `hooks.before` on every attempt, not per email sent:
  otherwise a free address would hit 429 while a taken one kept answering 200.
- Notices are sent after the change and never fail the request; `auth.notice_sent` records whether one was delivered.
  Requests and completions are logged as `user.delete_requested`, `user.deleted`, `user.email_change_requested`,
  `user.email_change_approved`, `user.email_changed`, `user.password_changed` and `auth.step_up_required`, with the
  user id only.

### Changing the email address

Two links, one to each address. Opening a link changes nothing: the change is applied by a button on `/change-email`,
pressed while signed in to the account that asked for it, in any browser.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant BA as Better Auth
  participant H as Hooks in lib/auth.ts
  participant P as /change-email
  participant A as changeEmailAction
  participant M as Resend

  B->>BA: changeEmail({ newEmail }) after a step-up
  BA->>M: "approve the change" to the current address
  B->>BA: GET /verify-email?token= (either link)
  BA->>H: hooks.before: holdEmailChangeLink
  H-->>B: token in the __Host-email-change cookie, redirect to /change-email
  B->>P: GET, inspectEmailChange reads the cookie and the session
  P-->>B: signed out: /sign-in?redirect=/change-email, then back
  P-->>B: the step and its button, or why the link can't be used
  B->>A: press the button
  A->>A: the same checks again
  A->>BA: auth.api.verifyEmail inside applyingEmailChange
  BA->>M: first link only: the confirmation to the new address
  A-->>B: /app/settings?change=approved or done
```

- **One way in.** `holdEmailChangeLink` ([`auth-verify-email.ts`](../../../apps/web/lib/auth-verify-email.ts)) answers
  every request to `/verify-email` that carries an email-change token. Better Auth's own handling runs only inside
  `applyingEmailChange` ([`email-change-link.ts`](../../../apps/web/lib/email-change-link.ts)), an `AsyncLocalStorage`
  holding the one token being applied, which no request can set. Sign-up links pass through as before.
- **Links.** Each works for an hour. The cookie is `HttpOnly`, `Secure` and `SameSite=Lax` and lasts as long, so
  neither the token nor an address is in a page's URL. It is cleared when the change is applied or the link can't be
  used. A token we didn't sign is never stored, and neither is one without a known request type.
- **States** (`inspectEmailChange` in [`change-email.ts`](../../../apps/web/lib/change-email.ts)): ready, signed in to
  a different account (the link is kept), new address taken (told only to someone holding the new address's link), done
  already, expired and broken. An admin viewing as a user can't press the button.
- **No second step-up** on the button: asking for the change needed one, the link proves the inbox and the session
  proves the account.
- While verification is required, an unconfirmed account can't ask for a change (`403 CONFIRM_EMAIL_FIRST`) and its
  links can't be used. With verification off, an unconfirmed account skips the first link.

Plan and decisions: [passkeys and two-factor](../../archive/plans/2026-11-06-passkeys-2fa.md).
