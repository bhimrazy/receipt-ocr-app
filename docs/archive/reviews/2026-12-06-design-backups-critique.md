# Design critique: Database backups admin UI (before build)

Date: 2026-12-06. Inputs: `docs/archive/plans/2026-12-06-database-backups.md` on `feat/database-backups`, the admin panel as
built (`apps/web/app/admin/`, mainly Settings, Jobs and Job detail), `packages/ui`, and the engineer's sketch.
Static mock: `backups.html` and `settings.html` in this folder, built from the app's compiled CSS. Screenshots are in
`shots/`, at 1440 and 390 px, in dark and light.

## Verdict

The sketch is close. The information is right and the copy is mostly plain. Three things would make the build
wrong, and they are cheap to fix now:

1. **The disabled-with-tooltip controls can't be reached.** `Button` has `disabled:pointer-events-none`, so a
   tooltip on a disabled Delete or Back up now never opens on hover or keyboard focus. It also never opens on
   touch.
2. **A switch that asks for step-up is the wrong control here.** No other admin control works like that, and
   turning backups off is the one change on this page that lowers safety. It needs a confirm step.
3. **"Last 30 runs" is mostly expired rows.** About 23 of the 30 are daily copies that no longer exist. The
   owner's real question is "what can I restore from?", and the default view should answer it.

Everything else is should-fix or a nit.

## Answers to the three questions

1. **A sub-page or all inline? A sub-page, `/admin/settings/backups`.** The Settings page is a column of
   `SettingsSection` config blocks. A run list with row actions would make it the longest and busiest section, and
   it would push the other settings below it. Keep a short read-only summary on Settings (spec below). Don't add a
   ninth nav item: on a phone it would move Settings further into More. Do show failures outside Settings (S1).
2. **A table or a list at 1440 px? A table, but with 7 columns, not 9.** At 1440 the content area is 1104 px
   (1440, less the 256 px sidebar and 80 px padding), and 7 columns fit with room to spare (see
   `shots/backups-html@1440-dark.png`). The Drill column goes: a run only counts as Succeeded after its restore
   check passes (the manifest is written last), so Drill says the same thing as Status. Kind moves under the time,
   the way Jobs puts the kind under the job id. Below `lg` (1024 px), render a stacked list. Tablet widths still
   have the sidebar, which leaves 432 to 688 px, too narrow for the table.
3. **Back up now in the Schedule card or the page header? The page header**, in `AdminPageHeader` `actions`.
   Job detail puts its actions there. It is the page's main action, and it works when the schedule is off, so it
   doesn't belong to Schedule. At 390 px it wraps under the description and goes full width.

## Blockers

| # | Finding | Fix |
|---|---|---|
| B1 | Reasons are shown only in tooltips on disabled buttons. `disabled:pointer-events-none` stops hover, a disabled button isn't focusable, and touch has no hover. This fails WCAG 2.1.1 and 1.3.1 in practice. It also breaks the product rule "no button for an action the viewer can't take". | **Delete:** render it only on rows where it is allowed (manual, more than 24 hours after it finished, and not the newest good copy). For the other rows, "Kept until" already tells the owner when the copy goes. **Back up now:** keep the button visible, disabled, with the reason as visible text under it (`text-xs text-muted-foreground`), linked with `aria-describedby`. The OCR chain form's no-key Switch already works this way. |
| B2 | The On/Off switch flips, then asks for step-up. If step-up is cancelled, the switch has to snap back. Turning backups off happens without a confirm. The only admin switches (OCR chain) are part of a form with Save; immediate privileged changes use a status line plus a button (Jobs, Queue controls). | Follow Queue controls: a row with "Scheduled backups" and its state, plus a `Button variant="outline" size="sm"` labelled **Turn off** or **Turn on**. Both open `ConfirmDialog` (Turn off uses `destructive`); its `onConfirm` runs `withStepUp(() => settleAction(...))` and then `notify.success`. This is the same `runAdminAction` shape as `workspace-actions.tsx`. No `Switch` on this page or on the Settings summary. |
| B3 | The default list is "the last 30 runs, newest first". Daily copies are kept 7 days, so about 23 of the 30 rows are Expired, with no actions. The kept monthly copies, up to 90 days old, fall off the end. | Use two views, switched with links (`?show=all`) styled like `RangeSwitcher`. **Kept copies (n)** is the default: every run whose file still exists (Succeeded, not deleted, `expires_at` in the future), newest first, about 17 at most. **Last 30 runs** is the full history, including Failed, Deleted and Expired. |

## Should-fix

| # | Finding | Fix |
|---|---|---|
| S1 | A failed or overdue backup shows only on a sub-page of Settings. The owner gets the Axiom email, but the admin panel never shows the problem on the pages they open. | Add a `BackupAlarm` beside `QueueAlarms` at the top of **Operations**, using the same `Alert variant="warning"` and the same copy as the backups page, with a link to it. It shows only when backups are set up and on and the last good copy is older than 26 hours, or the last run failed. The Settings summary badge turns to "Failing" too. |
| S2 | The sketch uses a "breadcrumb back to Settings". `SettingsBreadcrumb` belongs to the customer app and links to `/app/settings`. | Use `AdminPageHeader back={{ href: "/admin/settings", label: "Settings" }}` (desktop). Also add `/admin/settings/` to `backFor()` and `"/admin/settings": "Settings"` to `labelFor()` in `components/app-nav.tsx`, so the phone app bar shows "‹ Settings". |
| S3 | The statuses don't match the model. "Timed out" is just a failure. "Drill" is a separate column although it can't differ from Status. | Use 6 statuses with Badge tones: **Requested** (`secondary`), **Running** (`default`), **Succeeded** (`success`), **Failed** (`destructive`), **Deleted** (`secondary`), **Expired** (`secondary`). Timed out becomes Failed with the note "No result after 2 hours". Each status has a note line under the badge (table below). |
| S4 | Two "set up" states are missing. In the first, the app is set up but nothing has run. In the second, storage is set but `BACKUP_GITHUB_TOKEN` is not. The app can also see only its own variables, not the runner's GitHub secrets. | Spec below under "States". Show only the names of the missing app variables, never values. Say in plain words that the runner's secrets are set in GitHub and that the page can't check them. |
| S5 | Download: if step-up opens a dialog, the click that started the download is gone by the time the URL comes back. A pre-signed URL in the page HTML would expire, and it would leak into the page. | On click, the button shows `Loader2` and "Preparing…", then runs `withStepUp(() => downloadBackupAction({ id }))`. The action returns the 5-minute URL, and the client calls `window.location.assign(url)` (the response is an attachment, so the page stays put). Never call `window.open`: popup blockers stop it after an await. Then show the toast "Download started. The file is encrypted; decrypt it with the owner key." Never put URLs in the page HTML. |
| S6 | "After a click … the page refreshes." A run takes about 3 minutes, and a single refresh shows only Requested. | While any run is Requested or Running, poll with `startBackoffPoll` (`lib/backoff-poll`, as `ProcessingPoller` does) and call `router.refresh()`. Stop when no run is in flight. When a run finishes while the page is open, show a toast: "Backup finished. Restore check passed." or "Backup failed at upload." |
| S7 | Delete takes away the trash button, which held focus, and the focus is then lost. | Pass `focusAfterConfirm` to `ConfirmDialog`, pointing at the row's time heading (phone) or the row header cell (table) with `tabIndex={-1}`. |
| S8 | A date inside a sentence is set in monospace ("Last good backup 6 Dec 2026, 21:16 UTC"). In the mock it looks pasted in (`shots/settings-html@1440-light.png`). | Use monospace and `tabular-nums` for values that stand alone: table cells, the phone row's time, size, duration, checksum. A date inside a sentence or an Alert stays in the body font. |
| S9 | The checksum's meaning isn't clear. The plan stores two hashes, one for the dump and one for the encrypted file. | Show the **encrypted file's** SHA-256: it is the one the owner can check against the file they download (`shasum -a 256`). The column header is "SHA-256". Show 8 characters and an ellipsis, plus a copy button that copies the full hash, with the toast "Copied the SHA-256". The size shown is the encrypted size too, since that is what downloads. |
| S10 | Relative times have no rule. | Under 48 hours, write "27 hours ago", always with the absolute UTC time. From 48 hours, write days with the date ("since 2 Dec 2026, 21:16 UTC (4 days ago)"), as `docs/product-standards.md` requires. |

## Nits

- Write "daily" instead of "nightly": it's literal, and 21:15 UTC is not night everywhere.
- Don't use the text arrow "Manage backups ->". Use a `buttonVariants({ variant: "outline", size: "sm" })` link
  reading **Open Database backups** with a lucide `ArrowRight`, so the page has one name everywhere.
- Kind values: **Daily**, **Weekly (Sunday)**, **Monthly (1st)**, **Manual, by admin@…**. A manual run shows who
  asked for it; the email comes from the audit row or the run's `requested_by`.
- Don't show the checksum copy button on Deleted or Expired rows. There is no file left to check, so show "–".
- The Schedule description says the values are read-only and why ("Set in code…"), so nobody looks for an edit
  control.
- Keep the "03:00 in Kathmandu" hint. The only audience is the owner, so the place name is fine. If an admin
  outside Nepal is ever added, show the browser's local time instead.

## States and exact copy

### Page header (all states except not set up)

- Back link: **Settings**
- Title: **Database backups**
- Description: "Encrypted copies of the database, kept in a separate bucket. Only the owner's offline key can open
  them. To restore, follow the [backup runbook]; this page has no restore button."
- Action: **Back up now** (`Button`, default variant, lucide `DatabaseBackup`). Clicking it runs step-up, then shows
  the toast "Backup requested. It takes about 3 minutes." The new row appears as Requested. There is no confirm:
  the action is cheap and not destructive.
- Disabled reasons, shown under the button:
  - A run in flight: "A backup is running. Wait for it to finish."
  - No GitHub token: "Back up now needs `BACKUP_GITHUB_TOKEN` in the server environment."

### Status Alert (one at a time, under the header, `mb-8`)

| State | Variant | Title | Description |
|---|---|---|---|
| OK | `success` | Last good backup 2 hours ago | 6 Dec 2026, 21:16 UTC. Restore check passed. Next run 7 Dec 2026, 21:15 UTC. |
| Overdue or failed (on, last good copy over 26 h old or last run failed) | `warning` | No good backup since 5 Dec 2026, 21:16 UTC (27 hours ago) | The last scheduled run stopped at upload. [View the run on GitHub]. (When a run is in flight, add: "A new backup is running now.") |
| Off | `warning` | Scheduled backups are off | No copies are made unless you back up now. Turn them on under Schedule. |
| Set up, never run | `default` | No backups yet | Back up now to make the first copy and check that it restores. Then turn on scheduled backups. |
| Not set up | `warning` | Backups aren't set up on this server | Set these in the server environment, then redeploy: `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID` (only the missing names, as a list of `code`). The runner's own secrets are set in GitHub, and this page can't check them. Steps are in the [backup runbook]. |

When the app isn't set up, show the header (without Back up now) and this Alert only. Hide Schedule and Backups.

### Schedule (`AdminSection`, `id="backups-schedule"`)

- Description: "Set in code. Changing the time or how long copies are kept needs a pull request."
- Card (`rounded-lg border border-border bg-card`):
  - Row: **Scheduled backups**, with the line "On. Next run 7 Dec 2026, 21:15 UTC." or "Off. Nothing runs on a
    schedule." Button: **Turn off** or **Turn on** (outline, sm).
  - `dl`, 3 columns from `sm`, stacked at 390:
    - **When:** "Daily at 21:15 UTC". A muted line under it: "03:00 in Kathmandu. GitHub can start it a few
      minutes late."
    - **Keeps:** "Daily copies for 7 days" / "Sunday copies for 4 weeks" / "1st-of-month copies for 90 days" /
      "Manual copies for 7 days", one per line.
    - **Restore check:** "Each backup is restored into a throwaway database. Every table's row count must match the
      source."
- Turn off: `ConfirmDialog`, destructive.
  - Title: "Turn off scheduled backups?"
  - Description: "No copies are made until you turn them back on. Copies already made are kept until their dates."
  - Confirm label: **Turn off**
  - Toast: "Scheduled backups are off."
- Turn on: `ConfirmDialog`.
  - Title: "Turn on scheduled backups?"
  - Description: "The first one runs 7 Dec 2026, 21:15 UTC."
  - Confirm label: **Turn on**
  - Toast: "Scheduled backups are on."

### Backups (`AdminSection`, `id="backups-list"`)

- Description: "Newest first. Every copy is encrypted (.dump.age); decrypt it with the owner key as the runbook
  says." This replaces the footnote.
- `action`: links styled like the segmented `RangeSwitcher`: **Kept copies (6)** | **Last 30 runs**. Use
  `aria-current="page"` on the current one, `nav aria-label="Which backups"`, and `max-md:min-h-11`.
- Status notes, shown under the badge in the table and as line 3 of a phone row:

| Status | Note |
|---|---|
| Requested | Waiting for GitHub to start it |
| Running | Restore check in progress (or the current stage: "Dumping", "Uploading") |
| Succeeded | Restore check passed |
| Failed | "Stopped at dump" / "Stopped at upload" / "Checksum didn't match after upload" / "Restore check failed: row counts differed" / "No result after 2 hours" |
| Deleted | Deleted 3 Dec by admin@… |
| Expired | Removed by the retention rules on 4 Dec |

- Empty Kept view (set up, nothing kept): use the dashed empty box from Jobs, with "No copies kept yet. Back up now
  to make one."
- Delete (manual copies only): `ConfirmDialog`, destructive.
  - Title: "Delete the manual backup of 3 Dec 2026, 14:05 UTC?"
  - Description: "The file is removed from the bucket and can't be recovered. Its row stays here as Deleted."
  - Confirm label: **Delete backup**
  - Flow: confirm, step-up, then the toast "Deleted the backup of 3 Dec, 14:05 UTC."
- Failed rows: **View run** (outline, sm, lucide `ExternalLink`) opens the GitHub Actions run in a new tab, with
  `aria-label` "View the GitHub run of 6 Dec 2026, 21:16 UTC (opens in a new tab)".

## Layout

### 1440 px (`lg` and up): table (`shots/backups-html@1440-dark.png`)

Use the Jobs table markup: `overflow-x-auto rounded-lg border bg-card`, `min-w-[52rem]` (scrolls inside the card
only between 1024 and about 1180 px), `caption.sr-only` "Backups, newest first".

| Column | Cell | Align |
|---|---|---|
| Started (UTC) | `th scope="row"`: time in mono `text-xs`; under it, muted: kind (and "by email" for manual) | left |
| Status | `Badge`; under it, muted `text-xs`: the note | left |
| Size | mono, `tabular-nums`, "4.2 MB" (decimal, 1 decimal place) | right |
| Took | mono, from `formatAge(seconds)` ("3 min") | right |
| Kept until | mono date, or "–" | left |
| SHA-256 | 8 characters, an ellipsis, and a copy button (`size="icon-sm"`, ghost) | left |
| (Actions, `sr-only` header) | **Download** (outline, sm) and a trash icon button (ghost, icon-sm) where allowed; **View run** on failed rows | right |

Use no dropdown menu: each row has at most two actions, and a one-item menu only adds a click.

### 390 px (below `lg`): stacked list (`shots/backups-html@390-dark.png`, `@390-light.png`)

Use the `ul.divide-y rounded-lg border bg-card` list from Connections and Members. Give it an `aria-label`. Each
`li` has `px-4 py-3`:

1. The time in mono `text-sm` followed by a muted "UTC", in an `h3`, with the status `Badge` at the right.
2. Muted `text-xs`: kind · size · took.
3. Muted `text-xs`: note · "Kept until 12 Dec 2026".
4. Only when a row has an action: the checksum (8 characters) and its copy button on the left; **Download**, the
   trash button or **View run** on the right. Don't make the buttons full width: nine full-width Download buttons
   made the mock 2,465 px tall at 390, and the compact row cut it to 2,165 px.

Below `md`, buttons and icon buttons are already 44 px. No horizontal overflow at 390 px in either theme. Back up now
goes full width at 390 px (`max-sm:w-full`), with its reason under it.

### Settings summary (`shots/settings-html@1440-light.png`)

Make it the last `SettingsSection`, `id="database-backups"`, titled **Database backups**, described as "Encrypted
daily copies in a separate bucket." Put a `badge` beside the title. Show one line of text and the **Open Database
backups** link. Don't put a switch here.

| Badge | Line |
|---|---|
| **On** (`success`) | Last good backup 6 Dec 2026, 21:16 UTC (4.2 MB). Restore check passed. |
| **Off** (`secondary`) | Scheduled backups are off. Last good backup 6 Dec 2026, 21:16 UTC. (Or "No backups yet.") |
| **Failing** (`warning`) | No good backup since 5 Dec 2026, 21:16 UTC (27 hours ago). In `text-warning`. |
| **Not set up** (`secondary`) | Not set up on this server. The setup steps are on the Database backups page. |

Use `warning`, not `destructive`, for Failing, so it matches the page's Alert.

## Accessibility notes (WCAG 2.1 AA)

- Contrast, computed from the theme tokens:
  - Warning title on `warning/10`: 4.86:1 in light, 10.1:1 in dark.
  - Muted text on that background: 5.12:1 in light, 6.06:1 in dark.
  - Link on that background: 5.22:1 in light, 8.80:1 in dark.
  - Destructive and success badge text: at least 5.46:1 in both themes.
  - All pass.
- Every icon button has an `aria-label` that names the row, for example "Download the backup of 5 Dec 2026, 21:16
  UTC", "Copy the SHA-256 of …", "Delete the manual backup of …". Icons are `aria-hidden`.
- The table has a caption, `scope="col"` headers and a `th scope="row"` time. The phone list uses an `h3` per row,
  so screen-reader heading navigation works.
- Render the table and the list both, and hide one with `hidden lg:block` / `lg:hidden`. `display: none` keeps the
  hidden copy out of the accessibility tree, so nothing is read twice.
- Status is never colour alone: each badge has a word and a note.
- `ConfirmDialog` starts focus on Cancel; after Delete, focus goes to the row (S7).

## Decisions for the owner

1. **Where it lives:** a Settings sub-page, with failures also shown on Operations. *Recommended.* The other option
   is a top-level "Backups" nav item, which on a phone moves Settings and the others further into More.
2. **What to call the drill in the UI:** "Restore check". *Recommended:* it is plain to a non-specialist. The
   runbook should use the same phrase, adding "(drill)" once. The other option is "Drill" everywhere.
3. **Warn on a sudden size drop** (this needs backend work, outside the UI): today the restore check compares a
   backup with its own source. A copy of a database that was emptied by mistake still passes. *Recommendation:* in
   a later PR, flag a run whose size or total row count falls by more than half against the last good copy. Show it
   as a warning note on the row and in the Alert. Not needed for v1.
