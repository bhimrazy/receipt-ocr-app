# Feedback messages: audit and rule (2026-12-03)

How the app tells people that something happened: toasts, inline alerts, field errors, success text, confirmation
dialogs and status labels. The owner asked for a toast audit on 2026-11-17. This review lists every message, sets one
rule, and records what the fixing PR changed and what it left.

## Inputs

- Code on `fix/feedback-messages` (from `main` at `1a52364`): every file under `apps/web/app` and
  `apps/web/components` that renders a toast, an `Alert`, a `FieldError`, `role="alert"`, `role="status"`,
  `aria-live` or a `ConfirmDialog`, plus `packages/ui/src/components/{toast,alert,field,confirm-dialog}.tsx`.
- Base UI 1.9.0 source in `node_modules/@base-ui/react/toast` for how toasts are announced.
- The sources listed under [Sources](#sources).

## How the pieces announce today

| Piece                                   | Announced as                                                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toast viewport (Base UI)                | `role="region"`, `aria-live="polite"`, label "Notifications". Every toast is read politely. F6 moves focus into it. Timers pause on hover, on focus and while the window is hidden.     |
| Toast with `priority: "high"`           | Also copied into a visually hidden `role="alert"`, so it is read at once. Before this PR no toast used it, so error toasts were polite.                                                |
| `Alert` (packages/ui)                   | `role="alert"` for `destructive`, `role="status"` for every other variant.                                                                                                            |
| `FieldError` (packages/ui)              | `role="alert"`.                                                                                                                                                                       |
| `ConfirmDialog` and `ReasonDialog`      | Alert dialog. A returned error stays in the open dialog as `role="alert"` text.                                                                                                       |
| `<Toaster>`                             | Mounted only in `app/app/layout.tsx` and `app/admin/layout.tsx`. A toast survives client navigation inside `/app` or inside `/admin`, but not a redirect from one to the other.        |
| Inline text                             | Lost on navigation.                                                                                                                                                                   |

## Inventory

One row per distinct message or family of messages. "Announced": A = assertive (`role="alert"`), P = polite, N = not
announced, D = dialog. "Survives": does it stay after the user navigates. The last column is what the fixing PR did;
"Kept" means it already follows the rule.

### Signed-in app

| Where (file)                                  | Trigger                                      | Kind       | Mechanism                 | Copy (before)                                                                                    | Ann. | Survives | Change                                                                                       |
| --------------------------------------------- | -------------------------------------------- | ---------- | ------------------------- | ------------------------------------------------------------------------------------------------ | ---- | -------- | -------------------------------------------------------------------------------------------- |
| Upload (`upload-panel.tsx`)                   | A file doesn't fit in storage                | warning    | toast + row label         | "Skipped {file}" / server text "Delete receipts to make room." ; row "Doesn't fit · {size}"     | P    | yes      | Kept (owner rule D3). Now 10 s, through `notify.warning`.                                     |
| Upload                                        | Batch uploaded                               | success    | inline `Alert` success    | "{n} receipts uploaded. They're being scanned now." + link                                     | P    | no       | Kept: the user is watching the batch, and it carries a link.                                  |
| Upload                                        | Queue stopped (limit, storage full)          | error      | inline `Alert` destructive| server text + "The rest are still here; scan them when your limit resets."                     | A    | no       | Kept: blocks the task.                                                                        |
| Upload                                        | File rejected (type, size, batch full)       | warning    | inline `Alert` warning    | "Not added: {reasons}." / "Up to {max} receipts at a time..."                                  | P    | no       | Kept.                                                                                         |
| Upload queue rows                             | Uploading, uploaded, failed, waiting         | progress   | row label + progressbar   | "Uploading…", "Scanning…", "Uploaded", "{error}" + Retry                                       | N    | no       | Kept. Per-row errors are not announced; see follow-ups.                                       |
| Upload footer                                 | Offline, paused, busy, quota                 | info       | inline `aria-live`        | "You're offline. These stay here..." and others                                                | P    | no       | Kept.                                                                                         |
| Upload                                        | Limit reached, storage full                  | warning    | empty-state card          | "You've reached today's limit" and others                                                       | N    | no       | Kept (page state, not an event).                                                              |
| Camera (`camera-sheet.tsx`)                   | Camera problem                               | error      | inline `role="alert"`     | "Camera access was blocked. Allow it in your browser's site settings..." and 7 others          | A    | no       | Kept.                                                                                         |
| Photo review (`review-sheet.tsx`)             | Edit not saved, too large, prepare failed    | error      | inline `Alert`            | "The photos couldn't be prepared. Nothing was uploaded. Try again."                            | A    | no       | Kept.                                                                                         |
| Receipt detail (`receipt-actions.tsx`)        | Delete receipt                               | confirm    | `ConfirmDialog`           | "Delete the {merchant} receipt?" / "Delete receipt" / "Keep receipt"                           | D    |          | Kept.                                                                                         |
| Receipt detail                                | Delete fails                                 | error      | inline in dialog          | "Couldn't delete this receipt. Try again."                                                      | A    | no       | Kept.                                                                                         |
| Receipt detail                                | Delete succeeds, page goes to Receipts       | success    | toast                     | "Receipt deleted"                                                                               | P    | yes      | Copy: "Deleted the receipt".                                                                  |
| Retry (`retry-receipt-button.tsx`)            | Retry fails (server or network)              | error      | toast                     | "Couldn't retry" / server text or "Check your connection and try again."                       | P    | yes      | Now assertive and stays until dismissed. Title "Couldn't retry the scan".                     |
| Retry                                         | Retry accepted                               | none       | status badge changes      | (none)                                                                                          | N    |          | Kept: the row or page shows Scanning.                                                         |
| Receipt detail (`receipt-result.tsx`)         | Scan failed                                  | error      | inline `Alert`            | "This receipt couldn't be scanned" + cause + tries left                                        | A    | no       | Kept.                                                                                         |
| Receipt detail (`processing-poller.tsx`)      | Still scanning after minutes                 | warning    | inline `role="status"`    | "Still scanning after a few minutes. Something may have gone wrong." + Check again             | P    | no       | Kept.                                                                                         |
| Review (`receipt-review.tsx`)                 | "Looks right"                                | success    | inline state + Undo       | "Reviewed by {name} · {date}" + Undo                                                           | N    | no       | Kept (focus moves to Undo).                                                                   |
| Review                                        | Mark reviewed or Undo fails                  | error      | toast                     | "Couldn't mark this receipt reviewed" / "Couldn't undo the review" + cause                     | P    | yes      | Now assertive and stays.                                                                      |
| Review                                        | "Not a duplicate"                            | undo       | toast with Undo           | "Marked as not a duplicate" + Undo                                                              | P    | yes      | Now 10 s.                                                                                     |
| Review                                        | Not a duplicate or its Undo fails            | error      | toast                     | "Couldn't save that" / "Couldn't undo that"                                                     | P    | yes      | Assertive, stays. Copy names the action: "Couldn't mark it as not a duplicate".               |
| Editor (`receipt-editor.tsx`)                 | Bad BS date                                  | error      | field text + form `Alert` | "Enter a BS date as YYYY-MM-DD, like 2080-04-09." shown twice on submit                         | P+A  | no       | Field text only; submit moves focus to the field.                                             |
| Editor                                        | Save fails                                   | error      | inline `Alert`            | server text or "Couldn't save your changes."                                                    | A    | no       | Kept.                                                                                         |
| Editor                                        | Save succeeds (also marks it reviewed)       | success    | none                      | (none; the form closes)                                                                         | N    |          | New toast "Saved your changes", with "The receipt is marked reviewed." when it was not.       |
| Receipts list (`selection-actions.tsx`)       | Bulk delete                                  | confirm    | `ConfirmDialog`           | "Delete {n} receipts?" ... "This can't be undone."                                             | D    |          | Kept.                                                                                         |
| Receipts list                                 | Bulk delete result                           | success/warning | toast                | "Deleted {n} receipts" / "Nothing was deleted" + skipped reasons                               | P    | yes      | Kept; through `notify`.                                                                       |
| Receipts list                                 | Add to group result                          | success/warning | toast                | "Added {n} to {group}" + already-in / skipped                                                   | P    | yes      | Kept; through `notify`.                                                                       |
| Add-to-group dialog                           | Matching ids, add, or create group fails     | error      | toast                     | server text                                                                                     | P    | yes      | Moved inline under the picker's search box (`role="alert"`); the dialog stays open.           |
| Receipts list                                 | Export of a selection fails                  | error      | toast                     | server text                                                                                     | P    | yes      | "Couldn't export the receipts" + cause; assertive, stays.                                     |
| Receipts list                                 | Selection, paging                            | info       | sr-only `aria-live`       | "{n} receipts selected."                                                                        | P    | no       | Kept.                                                                                         |
| Receipt groups chips (`receipt-groups.tsx`)   | Add/remove or create fails in the picker     | error      | toast                     | server text                                                                                     | P    | yes      | Inline under the picker's search box.                                                         |
| Receipt groups chips                          | Remove from a chip fails                     | error      | toast                     | server text                                                                                     | P    | yes      | "Couldn't remove it from {group}" + cause; assertive, stays.                                  |
| Groups page (`groups-manager.tsx`)            | Create, save                                 | success    | toast                     | "Created {name}" / "Group saved"                                                                | P    | yes      | "Saved {name}".                                                                               |
| Groups page                                   | Create or save fails                         | error      | `FieldError`              | server text                                                                                     | A    | no       | Kept.                                                                                         |
| Groups page                                   | Delete group                                 | confirm, success | dialog, toast       | "Delete “{name}”?" ; "Deleted {name}. Its receipts are kept."                                  | D, P | yes      | Title "Deleted {name}", description "Its receipts are kept."                                  |
| Group picker (`group-picker.tsx`)             | Name too long                                | error      | inline `role="alert"`     | "Group names can be up to {max} characters."                                                    | A    | no       | Kept.                                                                                         |
| Section loads (`section-error.tsx`)           | A section fails to load                      | error      | card `role="alert"`       | "{label} couldn't load." + Try again                                                            | A    | no       | Kept.                                                                                         |
| Spending (`spending/page.tsx`)                | Totals fail to load                          | error      | card `role="status"`      | "Spending totals couldn't load just now. Reload the page to try again."                        | P    | no       | Not changed; see follow-ups.                                                                  |
| App error boundary (`app/app/error.tsx`)      | Render error                                 | error      | card, no role             | "Something went wrong" ...                                                                      | N    | no       | Not changed; see follow-ups.                                                                  |
| Settings profile (`account-settings.tsx`)     | Save name                                    | success    | inline `role="status"`    | "Profile updated." / "Your name is already saved."                                             | P    | no       | Toast "Saved your name" / info toast "No changes to save".                                     |
| Settings profile                              | Empty name or save fails                     | error      | inline `Alert`            | "Enter your name." / "Couldn't save your profile. Try again."                                  | A    | no       | Kept.                                                                                         |
| Settings email                                | Change requested                             | info       | inline `role="status"`    | "Check {email}: approve the change from the link we sent there within 1 hour..."               | P    | no       | Kept: it is an instruction the user must act on.                                              |
| Settings password                             | Changed                                      | success    | inline `role="status"`    | "Password changed."                                                                             | P    | no       | Toast "Changed your password".                                                                |
| Settings password                             | Validation or failure                        | error      | inline `Alert`            | "Enter your current password." and others                                                       | A    | no       | Kept.                                                                                         |
| Settings delete account                       | Delete                                       | confirm, info | dialog, inline status  | "Delete your account?" / "Email me the link" ; "We sent a link to {email}..."                   | D, P | no       | Kept (instruction).                                                                           |
| Delete-account link page                      | Token expired or blocked                     | error      | inline `Alert`            | "This link has expired or was already used." + Request a new link                              | A    | no       | Kept.                                                                                         |
| Workspace switcher                            | Switch or create fails                       | error      | inline `role="alert"`, `FieldError` | "Couldn't switch workspace. Try again." / "Enter a name for the workspace."          | A    | no       | Kept.                                                                                         |
| Members invite (`invite-form.tsx`)            | Invite sent, bad email, failure              | success, error | inline `Alert`        | "Invite sent. Or share this link:" / "Enter an email address, like name@example.com."          | P, A | no       | Kept (carries the link).                                                                      |
| Members (`role-select.tsx` `useCopyLink`)     | Copy link                                    | success    | button label              | "Copied" (not announced); a refused copy showed nothing                                         | N    | no       | Label in `aria-live`; a refused copy shows an error toast.                                    |
| Members table                                 | Remove member, demote self                   | confirm    | `ConfirmDialog`           | "Remove {email}?" / "Change your role to {role}?"                                              | D    |          | Kept.                                                                                         |
| Members table                                 | Remove succeeds                              | success    | none (row disappears)     | (none)                                                                                          | N    |          | Toast "Removed {email}".                                                                      |
| Members table                                 | Role change fails                            | error      | inline `Alert`            | "Couldn't change the role. Try again."                                                          | A    | no       | Kept. Success stays silent: the select shows the new role.                                    |
| Pending invites                               | Cancel invite                                | confirm, success | dialog, none        | "Cancel the invite for {email}?" ; (no success message)                                         | D    |          | Toast "Cancelled the invite for {email}".                                                     |
| Security cards (`security/*`)                 | Passkey added or removed, 2FA on or off, password set, provider disconnected | success | inline `role="status"` | "Passkey added. You can now sign in with it." and others                | P    | no       | Kept: the card itself changes, and the line next to it explains the new state.                |
| Security cards                                | Failures and validation                      | error      | inline `Alert` or `role="alert"` | "That code isn't right. Check the time on your phone and try the newest code."        | A    | no       | Kept.                                                                                         |
| Security (`resend-verification-button.tsx`)   | Resend fails                                 | error      | inline `role="status"`    | server text                                                                                     | P    | no       | Error now in a `role="alert"` region; success stays `role="status"`.                          |
| Step-up dialog                                | Code sent, wrong code, load fails            | info, error | inline                   | "We emailed a 6-digit code to {email}." / "Enter the code."                                    | P, A | no       | Kept.                                                                                         |
| Upgrade modal (`upgrade-modal.tsx`)           | Payment done, modal closed                   | progress → success or info | toast     | "Payment received. Turning on Pro..." → "Pro is on for {name}." or the slow-webhook text + Open Plan and billing | P | yes | Success "Turned on Pro for {name}". Slow text stays until dismissed.                       |
| Upgrade modal                                 | Paddle overlay error, modal closed           | error      | toast                     | "The checkout hit a problem. Nothing was charged; try again."                                  | P    | yes      | Assertive, stays.                                                                             |
| Upgrade modal, billing page                   | Checkout won't start or load                 | error      | inline `role="alert"`     | "Checkout couldn't load. Turn off content blockers..."                                         | A    | no       | Kept.                                                                                         |
| Billing page (`checkout-button.tsx`)          | Paid, slow, blocked                          | progress, error | inline                | same copy as the modal's toast                                                                  | P, A | no       | Kept: here the button is still on screen.                                                     |
| Shared files (`shared-files-notice.tsx`)      | Files shared in or failed                    | info, warning | inline `Alert`         | "{n} files shared from another app" + Keep / Discard                                           | P    | no       | Kept.                                                                                         |
| Offline bar                                   | Offline                                      | warning    | bar `role="status"`       | "You're offline. Opening pages and saving changes need a connection."                         | P    | yes      | Kept.                                                                                         |
| Impersonation banner                          | Stop impersonating fails                     | error      | none                      | (button re-enabled, nothing said)                                                               | N    |          | Error toast "Couldn't stop impersonating" + cause.                                            |

### Admin

| Where (file)                                    | Trigger                                              | Kind          | Mechanism                  | Copy (before)                                                       | Ann. | Survives | Change                                                       |
| ----------------------------------------------- | ---------------------------------------------------- | ------------- | -------------------------- | ------------------------------------------------------------------- | ---- | -------- | ------------------------------------------------------------ |
| User detail (`user-actions.tsx`)                | Change plan, role; resend verification; lift ban; delete user; ban; reset 2FA | confirm | `ConfirmDialog` or `ReasonDialog` | "Move {email} to the Pro plan?", "Ban {email}?" and others | D | | Kept. |
| User detail                                     | Any of those fails                                   | error         | inline in dialog           | server text, for example "This is the last admin. Promote someone else first." | A | no | Kept. |
| User detail                                     | Success                                              | success       | toast                      | "Plan changed.", "Role changed.", "Verification email sent.", "Ban lifted.", "User deleted.", "{email} is banned.", "Two-step sign-in reset for {email}." | P | yes | Verb first, names the target: "Moved {email} to Pro", "Made {email} an admin", "Sent a verification email to {email}", "Lifted the ban on {email}", "Deleted {email}", "Banned {email}", "Reset two-step sign-in for {email}". |
| User detail                                     | Sign in as user succeeds                             | success       | toast before a redirect to `/app` | "Signed in."                                                  | P    | no       | Removed: it was never seen. The banner in `/app` confirms it. |
| Signed-in devices (`sessions-list.tsx`)         | Sign out one or all                                  | confirm, success | dialog, toast           | "Signed out on every device." / "Device signed out."               | D, P | yes      | "Signed out every device" / "Signed out the device".          |
| Workspace detail (`workspace-actions.tsx`)      | Role change, remove member, cancel invitation, delete workspace | confirm, success | dialog, toast | "Role changed.", "Member removed.", "Invitation cancelled.", "Workspace deleted." | D, P | yes | "Made {email} a manager", "Removed {email} from {workspace}", "Cancelled the invitation for {email}", "Deleted {workspace}". |
| Jobs (`job-buttons.tsx`)                        | Re-run, cancel, pause, resume, clear cooldown        | confirm, success | `ReasonDialog`, toast   | "Job queued again", "Job cancelled", "{label}: resumed" (also said for a cleared cooldown), "{label}: paused" | D, P | yes | "Queued the job again", "Cancelled the job", "Resumed {label}", "Paused {label}", "Cleared the cooldown on {label}". |
| Support inbox (`status-buttons.tsx`)            | Mark open, close, reopen (one click)                 | success       | toast                      | "Marked open", "Closed", "Reopened"                                 | P    | yes      | "Opened / Closed / Reopened the message from {sender}".       |
| Support inbox                                   | Status change fails                                  | error         | toast                      | server text                                                         | P    | yes      | "Couldn't change the status" + cause; assertive, stays.       |
| Settings, OCR models (`ocr-chain-form.tsx`)     | Save                                                 | success       | toast                      | "OCR models saved."                                                 | P    | yes      | "Saved the OCR models".                                       |
| Settings, OCR models                            | Provider check after saving fails                    | warning       | inline `role="status"`     | "Saved, but a connection check failed." + list                     | P    | no       | "A connection check failed after saving." (the toast already said Saved). |
| Settings, OCR models                            | Save fails; no runnable model                        | error         | inline `role="alert"`      | server text; "No model can run. Turn on a model whose provider has an API key..." | A | no | Kept. |
| Settings, plan limits (`plan-limits-form.tsx`)  | Save; save fails; a limit lowered                    | success, error, warning | toast, inline    | "Plan limits saved." ; server text ; "Lowering a limit stops anyone..." | P, A, P | | "Saved the plan limits"; the rest kept.        |
| Settings, connections (`connections-card.tsx`)  | Check now, send test email                           | info, error   | inline `aria-live`         | "Sent. Check your inbox." / "Email isn't set up. Set RESEND_API_KEY and EMAIL_FROM." | P | no | Kept. |
| Reason dialog (`reason-dialog.tsx`)             | Reason too short                                     | error         | inline `role="alert"`      | "Write at least {n} characters."                                   | A    | no       | Kept.                                                        |
| Operations (`queue-panel.tsx`, `auto-refresh.tsx`) | Alarms, refresh                                   | warning, info | `Alert`, `role="status"`   | "The oldest due job has waited {age}" ; "Updated {time} UTC · every 30 s while open" | P | no | Kept. |
| Admin error boundary (`app/admin/error.tsx`)    | Render error                                         | error         | card `role="alert"`        | "This page didn't load" ...                                        | A    | no       | Kept.                                                        |

### Auth, support form and public pages

None of these needs a toast: every message belongs to the form or screen the user is looking at, and success either
replaces the form or lands on a page that says what happened. No `<Toaster>` is added to the root layout.

| Where (file)                                       | Trigger                                    | Kind     | Mechanism                    | Copy                                                                                                  | Ann. | Survives       | Change |
| -------------------------------------------------- | ------------------------------------------ | -------- | ---------------------------- | ----------------------------------------------------------------------------------------------------- | ---- | -------------- | ------ |
| Sign in, sign up (`credentials-form.tsx`, `lib/auth-errors.ts`) | Submit fails                  | error    | form-level `AuthError`       | "That email and password don't match an account. Check both and try again." and the auth error map    | A    | no             | Kept.  |
| Sign in, sign up                                   | OAuth or link failure (`?error=`)          | error    | form-level alert on load     | "This confirmation link has expired. Sign in and we'll email you a new one." and others              | A    | URL            | Kept.  |
| Sign in                                            | After a password reset (`?reset=1`)        | success  | `AuthNotice`                 | "Password updated. Sign in with your new password."                                                 | P    | URL            | Kept.  |
| Sign up, sign in unverified (`check-email.tsx`)    | Account created, link sent, resend         | success  | whole card + `role="status"` | "We sent a confirmation link to {email}. Open it to finish creating your account." / "We sent another link." | P | no      | Kept.  |
| Forgot password                                    | Request sent; fails                        | success, error | whole card; `AuthError` | "If an account exists for {email}, we sent it a link to reset the password."                        | P, A | no             | Kept.  |
| Reset password                                     | Passwords differ; link unusable            | error    | `AuthError`; whole card      | "The two passwords are different. Type the same password in both fields." / "This reset link can't be used" | A, N | no      | Kept.  |
| Two-step sign-in                                   | Wrong or expired code                      | error    | `AuthError`                  | "That code isn't right. Check your app and enter the newest code."                                  | A    | no             | Kept.  |
| Accept invitation                                  | Wrong account, unverified, unusable        | error    | whole card                   | "This invitation is for a different email" and others                                                | N (focus on heading) | no | Kept.  |
| Turnstile (`turnstile.tsx`)                        | Widget fails to load                       | error    | inline `role="alert"`        | "The security check didn't load. Turn off content blockers for this site, or reload the page."     | A    | no             | Kept.  |
| Support widget (`support-panel.tsx`)               | Send fails; sent                           | error, success | `Alert`; panel `role="status"` | server text such as "Tell us a little more" ; "Your message is on its way. We'll reply to {email}." | A, P | while mounted | Kept.  |
| Newsletter (`newsletter-signup.tsx`)               | Subscribe fails; succeeds                  | error, success | field-linked `role="alert"`; `role="status"` | "Enter a valid email address" ; "Check your inbox. If this address isn't on the list yet..." | A, P | no | Kept.  |
| Newsletter confirm, unsubscribe pages              | Emailed link result                        | success, error | whole card             | "You're on the list" / "This link has expired"                                                      | N    | URL            | Kept.  |
| Cookie banner                                      | Choice saved                               | success  | banner `role="status"`, focused | "You accepted analytics cookies. You can change this at any time in Cookie settings..."          | P    | no             | Kept.  |
| `global-error.tsx`, `not-found.tsx`, `offline.html` | Crash, 404, offline                       | error    | whole page                   | "Something went wrong", "Page not found", "You're offline"                                          | N    | n/a            | Kept.  |

### Counts

- 30 toast calls in 13 files before. All now go through `notify`; a unit test fails if app code calls `toast.add`,
  `toast.update` or `toast.promise` directly.
- 9 error toasts became assertive and stay until dismissed (retry x2, review x2, not-a-duplicate failure, export,
  support status, checkout, chip remove), plus 2 new ones (impersonation stop, refused copy).
- 5 toast errors moved inline (group picker: create and toggle on the receipt page; matching ids, add and create in
  the add-to-group dialog).
- 2 inline successes became toasts (name saved, password changed), plus the "already saved" note as an info toast.
- 3 silent successes now confirm with a toast (receipt edit saved, member removed, invite cancelled).
- 1 toast removed (admin "Signed in.", lost in the redirect).
- 2 duplicates removed (BS date shown twice on submit; "Saved" in the OCR check note after the "Saved" toast).
- 28 toast titles reworded to start with a verb and name the target.
- 3 announcement fixes: the "Copied" labels (2) are live, and the resend-verification error is `role="alert"`.

## The rule

1. **Errors tied to a form or a field stay inline.** Next to the field (`FieldError`, linked with
   `aria-describedby`) or at the form top or bottom (`Alert variant="destructive"`). They are read at once
   (`role="alert"`) and stay until the user fixes them. An error inside an open dialog, sheet or picker is a form
   error.
2. **A failure that blocks the task is inline.** A failed scan, a stopped upload batch, a page or section that didn't
   load: an inline alert or card where the work happens, never a toast that goes away.
3. **A toast is for the result of an action whose effect is away from where the user is looking.** Bulk actions,
   background work, retry, a delete that takes the user to another page, a dialog that closes, a row that disappears,
   a save that leaves the form looking the same. If the page itself shows the new state next to the control (a
   switched card, a new row the user is looking at, a select's new value), that is the confirmation; add nothing.
4. **An error from a one-click action with no form** (retry from a list, a chip's remove, export, a support status
   button) is an error toast that is read at once and stays until dismissed. The UI first puts back what it changed.
5. **Never a toast and inline text for the same event.** A persistent status label on the item (a queue row's
   "Doesn't fit", a receipt's "Scanning") is state, not a message, and may sit beside a toast.
6. **Destructive actions confirm first** in `ConfirmDialog`, naming the target and the consequence ("This can't be
   undone."). Where the data can be put back, the result toast offers **Undo** instead of, or after, the dialog.
   Deletes that remove files for good don't offer Undo.
7. **Copy.** Success starts with a past-tense verb and names the target: "Deleted 3 receipts", "Saved your name",
   "Moved ana@example.com to Pro". No full stop after a one-line toast title; descriptions are full sentences. Errors
   say what went wrong, then what to do: "Couldn't retry the scan" + "Check your connection and try again." Reuse a
   server message as the description, not the title.
8. **Copy to clipboard** changes the button's label to "Copied" for 2 s inside an `aria-live` span. If the browser
   refuses, an error toast says so.

### Toast mechanics

| What               | Rule                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API                | `notify.success / info / warning / error / loading / update` from `@receipt-ocr/ui/components/toast`, never `toast.add`.                                                |
| Announcement       | Success, info, warning and loading are polite (the viewport's `aria-live="polite"`). Errors use `priority: "high"`, which Base UI copies into a hidden `role="alert"`. |
| Duration           | 5 s for success and info. 10 s for a warning, and for any toast with an action. Errors and loading stay until dismissed or updated. Timers pause on hover, focus and while the window is hidden. |
| Actions            | At most one, two words or fewer: Undo, View, Retry, "Open Plan and billing". The action is a shortcut; what it does must also be possible somewhere else, except Undo.  |
| Placement          | Bottom right from `sm` up; bottom centre on phones, above the tab bar (`--app-bottom-inset`).                                                                          |
| Stacking           | Base UI's limit of 3, newest in front; the stack expands on hover or focus. F6 moves focus into the stack.                                                              |
| Repeats            | A failure the user can trigger again (retry, export, copy, a status button) passes a stable `id`, so Base UI updates the one toast in place instead of stacking copies. |
| Where it is mounted | `/app` and `/admin` layouts only. Auth and public pages have no toasts. A toast fired just before a redirect to the other area is lost, so don't fire one.             |
| Close button       | Labelled "Dismiss notification".                                                                                                                                        |

### Why this rule

- **GitHub's Primer** now says "Toasts pose significant accessibility concerns and are not recommended for use",
  citing WCAG 2.2.1 Timing Adjustable, 1.3.2, 2.1.1 and 4.1.3, and that toasts are missed under magnification. It
  sends form errors to validation messages, failures to banners or dialogs, and says simple successes need no
  confirmation when the result is self-evident. Adrian Roselli's update of 10 November 2025 notes GitHub stopped
  using toasts. We keep toasts, but only for rule 3, and never as the only record of an error (rule 4 makes errors
  stay).
- **GOV.UK** says not to use a notification banner for validation errors ("use an Error message component and Error
  summary component instead"), and uses a success banner only to confirm "the outcome of an action on a previous
  page". Rule 1 and rule 3 follow that split: the form keeps its errors; a result that happened elsewhere gets a
  message where the user lands.
- **Carbon (IBM)** separates inline notifications, "frequently used in conjunction with field-level messages for errors
  in forms", from toasts, "best used with system-generated messages that do not correspond to a specific section of
  the UI", and keeps toasts with actions on screen "until dismissed by user". Actions "should not block the user from
  continuing with their current task". That is rule 2 and the 10 s action duration.
- **Stripe** (Stripe Apps toast, SDK v9) uses short toasts ("Invoice updated"), 4 s without an action and 6 s with
  one, a pending type that stays until updated, and Undo as the example action. Our 5 s and 10 s are a little longer
  because many of our titles name a receipt, file or email.
- **Linear** documents undoing a delete with Cmd/Ctrl+Z and keeps deleted issues 30 days. We have no soft delete for
  receipts, so receipt deletes confirm first and offer no Undo (rule 6).
- **Base UI** toasts announce politely by default and urgently with `priority: "high"`; F6 reaches the viewport; the
  default timeout is 5000 ms and the default limit 3. `notify` sets the priority and timeout from the kind, so a call
  site can't get them wrong.
- **Adrian Roselli, "Defining Toast Messages"**: timed toasts risk WCAG 2.2.1; interactive toasts need keyboard access
  and a large enough dismiss target. Base UI pauses the timer on hover and focus, errors don't time out, and the close
  button keeps its 44 px hit area on phones.

## Saving an edit marks the receipt reviewed, with Undo

Partly shipped. Since #235, saving changes to a scanned receipt also marks it reviewed (`updateReceipt` in
`packages/core/src/repository.ts` sets `reviewedAt` and `reviewedBy`). Before this PR the UI said nothing: the form
closed, and the header's "Reviewed by ..." appeared out of view. Now the save shows "Saved your changes" with "The
receipt is marked reviewed." when it wasn't already.

Not shipped: the button still reads "Save changes", not "Save and mark reviewed", and there is no Undo that restores
the old values (the header's Undo only clears the reviewed state). This PR doesn't build it. Under this rule the
follow-up is: the button label from the 2026-11-14 decision, and the save toast's Undo action restoring the previous
values and the previous reviewed state, 10 s.

## Not changed, for follow-up

- Upload queue rows: a per-file failure ("The upload failed. Try again.") is not in a live region, so a screen reader
  user hears only the footer. Announce row errors through one polite region under the queue.
- `spending/page.tsx` uses `role="status"` for a load error; `app/app/error.tsx` has no role and doesn't move focus.
  Use `SectionError` and move focus to the heading.
- Auth forms show errors below the submit button, not beside the field; only the newsletter form links its error to
  the input. The support form's server errors ("Tell us a little more") are not tied to fields.
- `check-email.tsx` and the forgot-password card both move focus to the heading and render `role="status"`, so the
  same text may be read twice.
- Unknown Better Auth error codes fall through to the raw server message (`authErrorMessage`).
- Group delete could offer Undo once groups are soft-deleted; today it only confirms.
- "Not a duplicate" can be undone only from its toast (10 s). After that there is no way back in the UI.

## Owner decisions

1. **Error toasts stay until dismissed.** Recommended: yes (WCAG 2.2.1; Carbon and Primer agree a failure shouldn't
   vanish). The cost is a stack that needs closing after a bad connection; the limit of 3 caps it.
2. **Keep toasts at all, given Primer's advice?** Recommended: keep them, only for rule 3. Removing them would leave
   bulk results, deletes that navigate and the payment outcome with no message.
3. **Save and mark reviewed, with Undo.** Recommended: build it as described above in its own PR.
4. **A way back from "Not a duplicate".** Recommended: a "Mark as possible duplicate" item in the receipt's menu, when
   someone asks for it; not now.

## Sources

All fetched 2026-12-03.

- GitHub Primer, "Accessible notifications and messages",
  https://primer.style/accessibility/patterns/accessible-notifications-and-messages/ (no date shown), and "Notification
  messaging", https://primer.style/product/ui-patterns/notification-messaging/.
- GOV.UK Design System, "Notification banner", https://design-system.service.gov.uk/components/notification-banner/
  (last change in its history: August 2022).
- Carbon Design System, "Notifications" pattern, https://carbondesignsystem.com/patterns/notification-pattern/.
- Stripe, "Toast component for Stripe Apps" (SDK v9), https://docs.stripe.com/stripe-apps/components/toast.
- Linear, "Delete and archive issues", https://linear.app/docs/delete-archive-issues.
- Base UI, "Toast", https://base-ui.com/react/components/toast, and the 1.9.0 source the app installs.
- Adrian Roselli, "Defining Toast Messages", https://adrianroselli.com/2020/01/defining-toast-messages.html (posted
  14 January 2020, last updated 21 August 2026).
- W3C, WCAG 2.2: 2.2.1 Timing Adjustable, 4.1.3 Status Messages.
