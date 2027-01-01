# Data protection

What Receipt OCR stores, how sensitive each kind of data is, and how it is protected: in transit, at rest, by
hashing or encryption, by retention and by access control. This page is the reference for those rules. Sections
describe the code as it is; anything not built is under [Planned](#planned).

## Contents

- [Rules](#rules)
- [Data classes](#data-classes)
- [Protection by class](#protection-by-class)
- [Keys and secrets](#keys-and-secrets)
- [Retention](#retention)
- [Access](#access)
- [Backups](#backups)
- [Logs and telemetry](#logs-and-telemetry)
- [Planned](#planned)
- [Standards this follows](#standards-this-follows)

## Rules

1. **Don't store what the app doesn't use.** The cheapest protection is absence.
2. **Hash what only needs checking; seal what must be replayed; leave the rest as plain columns.** A verifier
   (password, emailed token, one-time code) is stored one-way. A secret the server must use again (a TOTP seed) is
   encrypted by the application. Business data that is searched, summed and exported is not application-encrypted;
   it is protected by the provider's encryption, access control, retention and backups.
3. **Keys live apart from the data.** Application keys are in the host's secret store, never in the database, the
   repository or a backup.
4. **Every class has a retention rule.** The privacy policy states the ones for personal data in plain, general terms;
   the exact ones are under [Retention](#retention).
5. **Logs carry ids, not content.** Emails, names, receipt text, file names and tokens never reach logs, Sentry or
   PostHog.

## Data classes

| Class                   | What it holds                                                                                                                                                                                                                                                                 | Sensitivity                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| C1 Credentials          | Passwords, session tokens, verification and reset tokens, step-up codes, TOTP seeds, backup codes, application keys. Google and GitHub tokens are not stored                                                                                                                  | Highest: each one grants access                        |
| C2 Customer content     | Receipt files and original photos in object storage; `receipts` (merchant, amounts, dates, seller tax id, the structured extraction, file name); `receipt_items`; support messages                                                                                            | High: financial records and free text                  |
| C3 Identity and contact | `user` (email, name, image); `invitation.email`; session IP and user agent; `step_up_events.ip`; the admin audit log (actor email, IP, target, reason); a contact-form visitor's address in a job payload                                                                     | Personal data                                          |
| C4 Billing identifiers  | Paddle customer, subscription and transaction ids; normalized webhook events. No card data, address or tax number: Paddle is the merchant of record                                                                                                                           | Low: identifiers, not credentials                      |
| C5 Operational          | The usage ledger (`ocr_rounds`, `ocr_calls`), whose recent Free rows hold a keyed hash of the workspace owner's mailbox (HMAC-SHA-256 under the auth secrets, so a copy of the database can't be matched against known addresses), job records, rate-limit counters, settings | Low: ids, counts and states; the hash is personal data |

The tables behind each class are in the [data model](../data-model.md).

## Protection by class

**In transit, every class.** Browsers reach the app over HTTPS with HSTS (two years, subdomains;
[`next.config.ts`](../../../apps/web/next.config.ts)). The app reaches Postgres over TLS verified against the
provider's CA when `DATABASE_SSL_CA` is set ([db.md](../db.md#design-principles-and-invariants)); object storage,
the model providers, Resend and Paddle over HTTPS. Receipt images reach the browser only through signed URLs valid
for at most 15 minutes ([storage.md](../storage.md)).

**At rest, every class.** The database provider encrypts the disk (AES-256) and the object store encrypts each
object (AES-256-GCM, provider-managed keys). That protects against loss of the provider's media, not against a
reader of the database. The table below is what the application adds.

| Data                                        | Stored as                                                                                                                                                                                                                                                                                                                                                                                                                     | Why                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Password                                    | scrypt `N=2^15, r=8, p=3` (OWASP's 32 MiB row), random salt, parameters stored in the hash (`lib/password.ts`). Better Auth's older `N=2^14, r=16, p=1` hashes still verify and are re-hashed at the next password sign-in; a wrong password against one is padded to the current cost, so sign-in timing doesn't reveal which addresses have accounts. Stored parameters are capped at `128·N·r` ≤ 64 MiB and `N·r·p` ≤ 2^23 | Verifier                                                     |
| Verification, reset and trust-device tokens | SHA-256 of the token (`verification.storeIdentifier`)                                                                                                                                                                                                                                                                                                                                                                         | Verifier; the token is long and random                       |
| Emailed step-up code                        | HMAC-SHA-256 under the auth secret, bound to the session, with an attempt cap                                                                                                                                                                                                                                                                                                                                                 | Verifier; six digits need a keyed hash                       |
| Session token                               | Plain. The cookie must also carry an HMAC under the auth secret, so the row alone signs nobody in                                                                                                                                                                                                                                                                                                                             | Looked up on every request                                   |
| TOTP seed, backup codes                     | Sealed: XChaCha20-Poly1305 under the versioned auth secret                                                                                                                                                                                                                                                                                                                                                                    | The server must read them to check a code                    |
| Google and GitHub tokens                    | Not stored: the account hooks null access, refresh and id tokens and their expiries before every write                                                                                                                                                                                                                                                                                                                        | Not used by the app; sign-in matches the provider account id |
| Passkey public keys                         | Plain                                                                                                                                                                                                                                                                                                                                                                                                                         | Public by design                                             |
| Rate-limit keys that name an address        | SHA-256 of the normalized address                                                                                                                                                                                                                                                                                                                                                                                             | Keeps addresses out of a counter table; rows are short-lived |
| Public form and sign-up count IP keys       | HMAC-SHA-256 of the UTC day and IP under the auth secret                                                                                                                                                                                                                                                                                                                                                                      | Keeps IP addresses out of a counter table                    |
| C2, C3, C4, C5 columns                      | Plain columns                                                                                                                                                                                                                                                                                                                                                                                                                 | Queried, aggregated, searched and exported                   |
| Receipt files                               | Objects keyed `users/<user id>/receipts/<receipt id>.<ext>`: ids only, never a file name or an address                                                                                                                                                                                                                                                                                                                        | The key appears in URLs and logs                             |
| Job payloads                                | Ids, object keys and a send time. The one payload with an address (the contact-form reply) is emptied whenever the job ends                                                                                                                                                                                                                                                                                                   | Job rows outlive the work                                    |

**What is not application-encrypted, and why.** Receipts, line items and support messages. The product sums
amounts, searches merchants, groups and deduplicates receipts, and admins triage support text; none of that works
on ciphertext without deterministic encryption or blind indexes, which leak equality and add keys to manage. An
application key would also sit in the same environment as the app, so it would stop a reader of a database dump but
not a compromised app. Grants, retention and encrypted backups address the dump; nothing in this class is a bearer
secret. Data that would change this answer (card numbers, bank account numbers, government ids) is not stored.

**Provider tokens.** Better Auth would store each Google or GitHub sign-in's access, refresh and id tokens. The
`account` create and update hooks null them, `maintenance.purge` nulls any that reach a row anyway (an older release
still serving during a migration), `account.updateAccountOnSignIn` is off so a sign-in doesn't rewrite the row, and `/get-access-token`, `/refresh-token` and `/account-info` answer 404 (`disabledPaths`). Without the tokens
the app cannot revoke the provider's grant when an account is deleted; users remove it in their Google or GitHub
settings.

**Original photos** (off by default) are the full photo behind a cropped receipt, so they can show more than the receipt:
a table, a hand, another paper. The browser re-encodes them, and the server removes the metadata of whatever it receives
before storing it: EXIF with its location, XMP, IPTC, comments and anything after the image
([`jpeg-metadata.ts`](../../../packages/core/src/jpeg-metadata.ts)). They are stored under
`originals/<receipt id>-<nonce>.jpg`, never sent to a model provider and never shown in the app. **Off** stores only the
cropped receipt; **Admin workspaces only** also stores the full photo in workspaces an administrator owns; **Everyone**
also stores it in every workspace ([flow](../flows/upload-and-extraction.md#original-photos)).

**Uploaded receipt files keep their metadata.** The browser re-encodes most images, which removes EXIF and GPS. PDFs, HEIC
outside Safari, shared files and direct API uploads are stored, and sent to the model provider, as received.

## Keys and secrets

| Key                                          | Protects                                                                          | Held in           | Rotation                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------- |
| Auth secret keyring (`BETTER_AUTH_SECRETS`)  | Session cookie signatures; sealed TOTP seeds and backup codes; step-up code HMACs | Host secret store | Versioned, current first. A new version signs everyone out; old versions stay listed for decryption |
| Database credentials                         | All of Postgres                                                                   | Host secret store | On suspicion of exposure or operator change                                                         |
| Object storage keys                          | One bucket per environment                                                        | Host secret store | Same                                                                                                |
| Provider keys (models, email, billing, cron) | Calls to those services, webhook verification                                     | Host secret store | Same; each provider's console                                                                       |
| Disk and object encryption keys              | Storage media                                                                     | The providers     | Provider-managed                                                                                    |

- The host secret store is Vercel's write-only Secret variables; values cannot be read back. Operator copies are
  covered in [secrets.md](../../secrets.md). The full variable list is in
  [deployment.md](../../deployment.md#4-environment-variables).
- **Rotate the auth secret** by adding a version, never by replacing one
  ([runbook](../../deployment.md#rotating-the-auth-secret)). Rotate on suspected exposure or an operator leaving,
  and otherwise about once a year. A version is removed only when no `two_factor` row is sealed under it; the
  runbook has the count query. If a secret and a copy of the database are both exposed, re-sealing does not help:
  affected users re-enrol two-step sign-in.
- The auth secret and a database backup are never kept in the same place: a backup holds the sealed values.
- Better Auth's cipher binds no context (no AAD) to a value. It is used only where Better Auth owns the column.

## Retention

| Data                                                                | Kept                                                                                          | Enforced by                                                                                                                     |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Account, workspaces, receipts, files                                | Until the user deletes them                                                                   | Delete flows ([data model](../data-model.md#what-happens-on-delete)); files by `storage.delete` jobs queued with the row delete |
| Original photos                                                     | 90 days, or until the receipt, workspace or uploader's account is deleted                     | `maintenance.purge`, daily; delete flows, as above; a bucket lifecycle rule at 91 days as the backstop                          |
| Support messages                                                    | 12 months after closing, or after the last change if never closed                             | `maintenance.purge`, daily                                                                                                      |
| Verification rows                                                   | 1 day after expiry                                                                            | Better Auth deletes an expired row it reads; `maintenance.purge`, daily, deletes the rest                                       |
| Better Auth's rate-limit counters                                   | About an hour                                                                                 | Better Auth prunes rows older than its longest window                                                                           |
| The app's rate-limit counters (`app_rate_limits`)                   | 2 days after a window starts; the longest window is a day                                     | `maintenance.purge`, daily                                                                                                      |
| Usage ledger                                                        | Indefinitely; unlinked from the user and workspace when they are deleted                      | `SET NULL` foreign keys                                                                                                         |
| Free allowance key on the usage ledger (`ocr_rounds.allowance_key`) | 32 days, also after the account is deleted: Free scans count per owner and month              | `maintenance.purge`, daily, sets it to null                                                                                     |
| Billing records                                                     | While the workspace exists; afterwards without the workspace's identity                       | Delete flows                                                                                                                    |
| Sessions and emailed step-up codes                                  | 1 day after expiry                                                                            | `maintenance.purge`, daily                                                                                                      |
| Step-up events (method, outcome, IP)                                | 90 days; the lockout reads 15 minutes                                                         | `maintenance.purge`, daily                                                                                                      |
| Job records                                                         | 30 days after success, 90 after dying or a cancel; `email.welcome` rows while the user exists | `maintenance.purge`, daily                                                                                                      |
| Contact-reply payload (address, name)                               | Until the job ends, whichever way                                                             | Emptied when it succeeds, dies, is reaped dead or is cancelled                                                                  |
| Invitations                                                         | 30 days after expiry, whatever the status                                                     | `maintenance.purge`, daily                                                                                                      |
| Admin audit log                                                     | 2 years                                                                                       | `maintenance.purge`, daily                                                                                                      |

`maintenance.purge` is one job kind that runs once a day through the [job queue](../flows/jobs.md) and deletes in
batches of 500. New retention rules are added to it; nothing is deleted by a database scheduler.

## Access

- **One database role.** The app, migrations and Better Auth connect as the table owner. `DATABASE_URL` goes
  through the pooler; `DIRECT_URL` is for migrations only.
- **Row-level security is on for every table, with no policies** ([db.md](../db.md#design-principles-and-invariants)).
  The provider's API roles `anon` and `authenticated` therefore read no rows. `service_role` bypasses RLS, so RLS
  is not the control for that key.
- **The API roles hold no grants.** `0010_data_api_grants` revokes every privilege `anon`, `authenticated` and
  `service_role` have on tables, sequences and functions in `public`, and the default privileges for objects
  `postgres` creates later. `rls.int.test.ts` asserts it wherever those roles exist.
- **The app never uses Supabase's Data API,** and it is switched off for each project; Postgres connections must use
  TLS (Enforce SSL) ([deployment.md](../../deployment.md#1-database)).
- **Schema changes go through migrations only,** never the provider's table editor: objects created there receive
  the provider's default grants.
- **Object storage is private:** no public access, no custom domain, one access key scoped to one bucket per
  environment ([production-environment.md](../../production-environment.md)).
- **Tenant scoping is in the application:** every receipt query is scoped to the caller's workspace
  ([core.md](../core.md)). Platform admins act through audited admin actions
  ([admin actions](../flows/admin-actions.md)).
- **Provider consoles** (database, hosting, storage) can read everything their service holds. Access is the
  owner's accounts.

## Backups

A daily backup, once the owner sets it up ([backups](../flows/backups.md)), copies schemas `public` and `drizzle`
without the data of sessions, verification tokens, step-up codes and rate-limit counters. It holds every other class
above, is encrypted with age to the owner's offline key (the app and the runner can't decrypt it), and is stored in its
own bucket, apart from the auth secret. Copies are kept 7 days, 4 weeks or 90 days by tier; deleted data leaves them
as they expire and is not used meanwhile. Object storage has no second copy.

The backup runner's role (`backup_runner`) can read the backed-up schemas but not those five tables: it has MAINTAIN
on them instead of SELECT, which lets `pg_dump` lock them and dump their definitions while `select` is denied. The
trade-off is that MAINTAIN also allows VACUUM, ANALYZE, REINDEX, CLUSTER and LOCK TABLE on them, so a leaked runner
password could slow those tables, never read or change their rows ([`scripts/db-backup-role.sql`](../../../scripts/db-backup-role.sql)).

## Logs and telemetry

- **Wide events** are built from a typed allowlist ([observability](../flows/observability.md)). A field is
  logged only if the schema names it; unknown keys are dropped. Errors are described with `errorFields(error)`,
  never a message string. A new field is added to the schema with a note on whether it can carry personal data.
- **Sentry** events are rebuilt from an allowlist: no user, headers, cookies, request bodies or frame variables.
- **PostHog** gets named events from the server, and filtered page views and clicks from the browser on public pages
  only ([what is sent](../flows/observability.md#visitor-analytics-in-the-browser)). A sign-up
  links the two while analytics is on: the browser's visits join the account, and `signed_up` carries the browser's id
  ([how](../flows/observability.md#a-sign-up-and-the-visits-before-it)). An account deletion is sent under a random id,
  with no person ([how](../flows/observability.md#what-a-deletion-sends)).
- **Job records** hold ids, states and short error codes, never free text.
- **Third parties** hold what they deliver: the email provider the messages it sent, Paddle the billing identity,
  the model providers each uploaded file for their stated retention. The privacy policy describes them.

## Planned

In build order. Reasons and sources are in the
[principal review](../../archive/reviews/2026-11-14-data-at-rest-principal.md).

1. Database backups with a restore test (STATUS D1): built (#349), off until the owner sets them up.
2. TODO (2026-11-14, after launch): a least-privilege database role for the app (DML only, `BYPASSRLS`), with migrations
   staying on the owner role.
3. TODO (2026-11-14, with bring-your-own-key): envelope encryption for provider keys (per-value data key, key-encryption key
   from `DATA_ENCRYPTION_KEYS`, AAD bound to table, column and row), a KMS-held key-encryption key, and one re-seal
   job covering those values and the auth-secret values ([BYOK plan](../../plans/2026-11-07-byok.md)).

Accepted deviations: backup codes are sealed, not hashed (the two-factor plugin cannot hash them); session tokens
are stored plain (Better Auth has no option to hash them).

## Standards this follows

- OWASP ASVS 5.0: V14 Data Protection (classification and documented protection per class, 14.1.1, 14.1.2,
  14.2.4), V11 Cryptography (key inventory, authenticated encryption, password KDF), V13 Configuration (secret
  management, least-privilege service accounts).
- OWASP Cryptographic Storage and Password Storage cheat sheets.
- NIST SP 800-63B-4 (verifier storage for passwords, look-up secrets and OTP keys) and SP 800-57 Part 1 (key
  lifecycle).
- GDPR Articles 5(1)(e) and 13(2)(a): storage limitation, and stating retention periods in the privacy notice.
