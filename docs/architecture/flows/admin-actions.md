# Admin actions and the audit log

The admin panel at `/admin` is for **platform admins** (`user.role = 'admin'`), not workspace owners. Every change it
makes is a server action in [`app/admin/actions.ts`](../../../apps/web/app/admin/actions.ts), and every change leaves
a row in `admin_audit_log`, shown at `/admin/audit`.

## Contents

- [Who can get in](#who-can-get-in)
- [The two write patterns](#the-two-write-patterns)
- [Every action](#every-action)
- [Guards](#guards)
- [Impersonation](#impersonation)
- [Add an admin action](#add-an-admin-action)

## Who can get in

- [`proxy.ts`](../../../apps/web/proxy.ts) redirects visitors with no session cookie to sign-in.
- [`app/admin/layout.tsx`](../../../apps/web/app/admin/layout.tsx) calls `requireAdmin()`; a signed-in non-admin gets
  a 404, so the panel's existence isn't revealed. The layout is `force-dynamic`, so no admin page is cached.
- `requireAdmin()` also needs two-step sign-in: an admin without it is sent to set it up, and one whose session hasn't
  passed it is sent to confirm.
- Every action calls `requireAdmin()` again through `context()`. The browser is never trusted to have checked.
- The first admin comes from `ADMIN_EMAILS` (after verification) or a SQL update
  ([deployment.md, First admin](../../deployment.md#6-first-admin)).

## The two write patterns

Changes to app data go through core and commit with their audit row. Changes that Better Auth owns (roles, bans,
sessions, impersonation) can't join our transaction, so the audit row is written first.

```mermaid
sequenceDiagram
  autonumber
  participant A as Admin (browser)
  participant SA as Server action
  participant C as core transact
  participant DB as Postgres

  A->>SA: e.g. setPlanAction(userId, plan)
  SA->>SA: requireAdmin, Zod parse, guards
  SA->>C: setUserPlan(userId, plan, actor + IP)
  C->>DB: BEGIN
  C->>DB: SELECT user FOR UPDATE
  C->>DB: UPDATE user SET plan
  C->>DB: INSERT admin_audit_log (from, to)
  C->>DB: COMMIT
  SA-->>A: { ok: true }, revalidate admin pages
```

```mermaid
sequenceDiagram
  autonumber
  participant A as Admin (browser)
  participant SA as Server action
  participant DB as Postgres
  participant BA as Better Auth

  A->>SA: e.g. banUserAction(userId, reason, days)
  SA->>SA: requireAdmin, Zod parse, guards
  SA->>DB: INSERT admin_audit_log user.ban
  SA->>BA: banUser, then revokeUserSessions
  alt the call fails
    SA->>DB: INSERT admin_audit_log user.ban_failed (error)
    SA-->>A: { ok: false, error }
  else
    SA-->>A: { ok: true }
  end
```

The second pattern can leave an audit row for a change that then failed, but never a change without a row.

Errors returned to the browser are safe messages only: Zod's first issue, a core `InvalidInput`, `Conflict` or
`NotFound`, a Better Auth `APIError` message, or a generic line. Anything else is logged as `admin.action_failed`.

## Every action

| Action (audit `action`)                                                   | Pattern                | What it does                                                                                                                                    |
| ------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `setRoleAction` (`user.role`)                                             | Better Auth            | Make a user a platform admin or not                                                                                                             |
| `setPlanAction` (`user.plan`)                                             | core                   | Free or Pro; applies on the next request (plans are read from the database, not the session)                                                    |
| `banUserAction` (`user.ban`)                                              | Better Auth            | Ban for 1, 7 or 30 days or indefinitely, with a reason; signs them out everywhere, forgets trusted devices and ends waiting sign-ins            |
| `unbanUserAction` (`user.unban`)                                          | Better Auth            | Lift a ban                                                                                                                                      |
| `revokeUserSessionsAction` (`user.sessions_revoke`)                       | Better Auth            | Sign out of every device, forget their trusted devices and end a sign-in waiting for its code                                                   |
| `revokeUserSessionAction` (`user.session_revoke`)                         | Better Auth            | Sign out of one session                                                                                                                         |
| `resendVerificationAction` (`user.verification_resend`)                   | Better Auth            | Send a new verification email; refused when the address's hourly limit holds it back                                                            |
| `resetTwoFactorAction` (`user.two_factor_reset`)                          | core                   | Clear a user's authenticator app, passkeys, trusted devices and sessions, with a reason, and email them                                         |
| `deleteUserAction` (`user.delete`)                                        | core, then Better Auth | `prepareUserDeletion` with its audit row, then `removeUser`; a failure adds `user.delete_failed`                                                |
| `impersonateUserAction` (`user.impersonate_start`)                        | Better Auth            | Sign in as the user, with a reason of at least 10 characters                                                                                    |
| `setMemberRoleAction` (`workspace.member_role`)                           | core                   | Change a member's workspace role; keeps at least one owner                                                                                      |
| `removeMemberAction` (`workspace.member_remove`)                          | core                   | Remove a member; their receipts stay                                                                                                            |
| `cancelInvitationAction` (`workspace.invitation_cancel`)                  | core                   | Cancel a pending invitation                                                                                                                     |
| `deleteWorkspaceAction` (`workspace.delete`)                              | core                   | Delete the workspace (cascade) and queue its files' deletion                                                                                    |
| `savePlansAction` (`settings.plans`)                                      | core                   | Save plan limits; see [Settings cache](settings-cache.md)                                                                                       |
| `saveOcrAction` (`settings.ocr`)                                          | core                   | Save the model chain                                                                                                                            |
| `saveOriginalsAction` (`settings.originals`)                              | core                   | Choose whose original photos are kept                                                                                                           |
| `checkConnectionsAction` (`connections.check`)                            | core                   | Check AI providers and storage now; statuses only; one run per 30 s per admin                                                                   |
| `checkChainProvidersAction` (none)                                        | core                   | After saving the chain, re-check its providers and warn; read-only, not audited                                                                 |
| `sendTestEmailAction` (`connections.test_email`)                          | core limiter + mailer  | One test email to the signed-in admin only; 3 per hour                                                                                          |
| `rerunJobAction` (`job.rerun`)                                            | core                   | Re-run a dead job in its original round, not charged to the user; see [Admin operations](admin-operations.md)                                   |
| `cancelJobAction` (`job.cancel`)                                          | core                   | Cancel a queued job                                                                                                                             |
| `setQueueControlAction` (`job.pause`, `job.resume`, `job.cooldown_clear`) | core                   | Pause or resume the queue or one kind; clear a provider cooldown                                                                                |
| `setSupportStatusAction` (`support.status`)                               | core                   | Mark a support message open, closed or reopened; closing sets `closed_at`. The row names the message by id and kind, never the sender's address |

Core writes are in [`packages/core/src/admin.ts`](../../../packages/core/src/admin.ts) and
[`settings.ts`](../../../packages/core/src/settings.ts); `insertAudit` and `transact` are in
[`audit.ts`](../../../packages/core/src/audit.ts). Reads for the admin pages are in
[`admin-queries.ts`](../../../packages/core/src/admin-queries.ts).

## Guards

| Guard                                                                  | Where                                                                                                                                   |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Every change needs a "confirm it's you" check from the last 10 minutes | `requireStepUp` in `run`                                                                                                                |
| Can't act on yourself (role, ban, delete, impersonate)                 | `notSelf` in `actions.ts`                                                                                                               |
| Admins can't be banned, deleted or impersonated; demote first          | `notAdmin` in `actions.ts`                                                                                                              |
| Deleting a user or workspace requires typing its email or name         | `confirm` field, checked on the server                                                                                                  |
| Ban and impersonation need a written reason                            | Zod, stored in `admin_audit_log.reason`                                                                                                 |
| A workspace keeps at least one owner                                   | `setMemberRole`, `removeMember`, `prepareUserDeletion`, under `FOR UPDATE` on all its member rows                                       |
| A deleted workspace's files are removed if and only if the rows are    | `deleteWorkspace` locks the organization row so no receipt is added meanwhile, and queues `storage.delete` jobs in the same transaction |

Every audit row stores the actor's id and email, the target's id and a label (email or workspace name), optional
reason and metadata (for example `from` and `to`), and the client IP resolved like the auth rate limiter.

## Impersonation

```mermaid
sequenceDiagram
  participant A as Admin
  participant SA as Server action
  participant DB as Postgres
  participant BA as Better Auth

  A->>SA: impersonateUserAction(userId, reason)
  SA->>DB: audit user.impersonate_start with reason
  SA->>BA: impersonateUser: new session with impersonated_by = admin
  SA-->>A: redirect to /app as the user
  Note over A: banner shown, events log impersonated_by
  A->>SA: stopImpersonatingAction
  SA->>BA: stopImpersonating (deletes that session)
  SA->>DB: audit user.impersonate_stop
  SA-->>A: back to /admin/users/{id}
```

While it lasts, the session is read-only: every write route and server action answers `403` through
`readOnlyRefusal` in [`lib/read-only.ts`](../../../apps/web/lib/read-only.ts) (uploads, edits, deletes, retries,
groups, exports), and Better Auth's account and workspace endpoints are refused in `stepUpGate`
(an emailed account-deletion link, in `hooks.before`). Reads work.

The session ends after one hour whatever the browser sends: a `session.update.before` hook in
[`lib/auth.ts`](../../../apps/web/lib/auth.ts) keeps Better Auth's refresh from moving `expires_at` past
`created_at` + 1 h, and `getSession` in [`lib/session.ts`](../../../apps/web/lib/session.ts) refuses one that is older
or whose admin is gone, banned or no longer an admin (`impersonationAllowed` in
[`impersonation.ts`](../../../packages/core/src/impersonation.ts)).

Better Auth ends sessions by `user_id`, which for this session is the customer's. So every path that ends the admin's
access or credentials also deletes the rows with `impersonated_by` = that admin (`endImpersonationsBy`): ban, removal,
revoking their sessions, an admin-set password, demotion (or `/admin/update-user` leaving them no longer an unbanned
admin), their own sign-out everywhere, password change or reset, removing a factor or replacing backup codes, account
deletion, and a second-factor reset. It runs after the change itself; a failure is logged as
`auth.impersonations_end_failed` and doesn't undo or fail the change.

## Add an admin action

1. **Core first** if it changes app data: add a function in [`admin.ts`](../../../packages/core/src/admin.ts) that
   runs the change and `insertAudit` inside one `transact`. Throw `NotFound`, `Conflict` or `InvalidInput` inside to
   roll back with a safe message. Lock the rows a check depends on (`FOR UPDATE`).
2. **The server action** in [`actions.ts`](../../../apps/web/app/admin/actions.ts): wrap it in `run(name, ...)`,
   parse input with Zod, apply `notSelf` / `notAdmin` where it fits, then call `core(...)`. For a Better Auth call,
   use `audited(ctx, entry, call)` instead.
3. Pick a dotted action name (`target.verb`) and add a label for it in
   [`components/admin/audit-list.tsx`](../../../apps/web/components/admin/audit-list.tsx) if the list needs one.
4. `revalidatePath` the pages that show the change.
5. Test: a unit test in [`actions.test.ts`](../../../apps/web/tests/app/admin/actions.test.ts) for input and guards, and
   [`admin.int.test.ts`](../../../packages/core/tests/admin.int.test.ts) for the transaction.
