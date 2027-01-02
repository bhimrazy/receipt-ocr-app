# packages/ui

Shared UI primitives in the shadcn style (registry style `base-nova`), built on [Base UI](https://base-ui.com) and
styled with Tailwind v4, plus the global theme: colour tokens, fonts and the dark-only variant. The web app imports
components from here rather than defining its own buttons, inputs or dialogs.

## Public API

Package exports ([`package.json`](../../packages/ui/package.json)):

| Import                              | What                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `@receipt-ocr/ui/styles.css`        | Theme tokens and Tailwind setup; imported by `apps/web/app/globals.css` |
| `@receipt-ocr/ui/lib/utils`         | `cn()`: `clsx` plus `tailwind-merge`                                    |
| `@receipt-ocr/ui/components/<name>` | One file per component                                                  |

Components in [`src/components`](../../packages/ui/src/components): accordion, alert, alert-dialog, badge, button,
card, confirm-dialog, dialog, dropdown-menu, field, input, label, select, separator, skeleton, switch, table,
textarea, toast (with the `notify` helper), tooltip.

## How the theme reaches a page

```mermaid
flowchart LR
  tokens[styles.css<br/>:root tokens] -- "@theme inline maps<br/>tokens to classes" --> tw[Tailwind v4 utilities]
  source["@source ./components"] -- "scans component classes" --> tw
  globals[apps/web globals.css] -- "@import" --> tokens
  tw --> page[App pages and components]
  comp[packages/ui components] -- "use bg-primary, text-muted-foreground" --> page
```

- Colours are CSS variables on `:root` in [`styles.css`](../../packages/ui/src/styles.css) (emerald `--primary`,
  near-black `--background`), mapped to Tailwind colours with `@theme inline`.
- `@source "./components"` makes Tailwind scan this package; without it, classes used only inside shared components
  would not be generated in the app.
- The app is dark-only: `@custom-variant dark (&)` makes every `dark:` variant always apply.

## Design principles and invariants

- **Tokens, not literals.** App code uses token classes (`bg-primary`, `text-muted-foreground`, `bg-wash`), not hex
  values or raw Tailwind palette colours. [`tests/components/design-tokens.test.ts`](../../apps/web/tests/components/design-tokens.test.ts)
  fails the test run when a literal colour appears in app UI.
- **Touch targets.** Buttons grow to 44 px below the `md` breakpoint (WCAG 2.5.5), see
  [`button.tsx`](../../packages/ui/src/components/button.tsx).
- **Primitives here, composition in the app.** Product components (upload panel, receipt editor, admin tables) live
  in `apps/web/components` and are built from these primitives.
- **No prototype styles.** The Claude Design prototype is the visual target, but its inline styles and tweak panel
  are not copied ([AGENTS.md](../../AGENTS.md)).

## Feedback messages

How the app says that something happened. The audit and the reasons are in the
[2026-12-03 review](../archive/reviews/2026-12-03-feedback-messages.md).

- **Form and field errors stay inline**, next to the field (`FieldError`) or at the form edge (`Alert
variant="destructive"`), and are read at once. An error inside an open dialog, sheet or picker is a form error.
- **A failure that blocks the task is inline** where the work happens (failed scan, stopped upload, a page that didn't
  load), never a toast.
- **A toast is for a result away from where the user is looking**: bulk actions, background work, retry, a delete that
  navigates, a closed dialog, a row that disappears, a save that leaves the form unchanged. If the page shows the new
  state next to the control, add nothing.
- **An error from a one-click action with no form** is an error toast that stays until dismissed.
- **Never a toast and inline text for the same event.** A status label on the item is state and may sit beside a toast.
- **Destructive actions confirm** in `ConfirmDialog`; where the data can be put back, the result toast offers Undo. One
  that asks for text to be typed opens at its title on touch and short screens, so the consequence is read first.
- **Copy:** success starts with a past-tense verb and names the target ("Deleted 3 receipts"), no full stop after a
  one-line title. Errors give the cause, then the next step ("Couldn't retry the scan" + "Check your connection and try
  again.").
- **Toasts go through `notify`** (pass an `id` where the same failure can repeat, so it updates in place) from [`toast.tsx`](../../packages/ui/src/components/toast.tsx), never `toast.add`:
  errors are assertive (`priority: "high"`) and stay; success and info are polite and last 5 s; warnings and toasts
  with an action last 10 s; timers pause on hover and focus. Toasts render only in the `/app` and `/admin` layouts.
- **Testing an error toast:** its text is in the page twice (the toast and Base UI's hidden `role="alert"` copy),
  so assert through `getByRole("region", { name: "Notifications" })` or `getByRole("alert")`, not a bare `getByText`.

## How to test it

`bun run typecheck` covers the package. Visual checks are manual or through
[`scripts/screenshot.mjs`](../../scripts/screenshot.mjs); the token rule runs in `bun run test`.

## Common changes

- **Add a shadcn component.** Run the shadcn CLI from `packages/ui` (its [`components.json`](../../packages/ui/components.json)
  points at this package), review the generated file, replace any literal colours with tokens, and import it in the
  app as `@receipt-ocr/ui/components/<name>`.
- **Add a token.** Define the variable on `:root` in `styles.css`, map it in `@theme inline`, then use the class.

**Planned:** more shared primitives (Spinner, Meter, Checkbox, Avatar, Empty, Pagination) and one form system on
`Field`, from the [shadcn/UI review](../archive/reviews/2026-11-06-shadcn-ui.md).
