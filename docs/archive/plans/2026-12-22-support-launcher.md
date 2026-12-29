# Brand support launcher (2026-12-22)

The owner asked for a friendlier launcher modelled on bhimraj.com.np (a round photo with a small chat badge), on the
marketing site and, visible by default, in the signed-in app. After the first round he chose the ReceiptOCR mark in
place of his photo: same round launcher and chat badge, speaking as the product. Today the site shows a plain emerald chat bubble and the app has
no launcher at all (the form opens only from Help and feedback and Report a problem).

## Critique of what ships today

Screenshots were taken against a local compose stack at 390 and 1440, light and dark (scratch only, not in the repo).

- **Site.** The emerald bubble with a white ring reads as a generic chat widget, the same mark as every SaaS help
  desk. Nothing ties it to ReceiptOCR. It is clear and well placed (bottom right, off the hero below `lg`, lifted over
  the cookie banner through `--site-bottom-inset`).
- **App.** No launcher. Help is two taps deep on phones (account sheet, then Help and feedback) and one menu deep on
  desktop. Someone stuck on a receipt has no visible way to reach us.
- **Panel.** "How can we help?" with a close button. Functional but bare: no mark, no line on what to send.

## What can collide in the app

| Thing                             | Where                                                                                                                                        | Outcome                                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone tab bar                     | fixed bottom, 4 rem plus home indicator                                                                                                      | Launcher sits above it, already handled by `--app-bottom-inset`.                                                                                     |
| End of a page                     | `main` pads 2 rem plus the tab bar                                                                                                           | A 44 px launcher would cover the last ~20 px of a page (the last line item's amount, the pager). Pad `main` by the launcher's height while it shows. |
| Right-aligned amounts in lists    | history rows, line items                                                                                                                     | Only while scrolling past; the end-of-page padding keeps the final row clear.                                                                        |
| History selection bar             | phones: replaces the tab bar while selecting; from `md`: sticky in the bottom-right corner once a receipt is ticked, Delete at its right end | Hide the launcher at every width while either bar is in the page (`data-slot="selection-bar"`): the bar is the task.                                 |
| Add receipts page (`/app/upload`) | full-width Take photos and Choose files                                                                                                      | Hide on phones: the Scan tab is a focused task.                                                                                                      |
| Camera, review and crop           | `FullScreen` dialog, z-50 with scrim                                                                                                         | Already covered and made inert by the modal; no change.                                                                                              |
| Upgrade banner                    | inline at the top of `main`                                                                                                                  | No overlap.                                                                                                                                          |
| Upgrade modal, drawers, dialogs   | z-50 with scrim                                                                                                                              | Cover the launcher; no change.                                                                                                                       |
| Toasts                            | phones: centred above the tab bar; desktop: bottom right, z-50                                                                               | A toast briefly covers the launcher on desktop. Accepted: both are transient and the toast is the more urgent.                                       |
| Cookie banner                     | holds the bottom slot and publishes its height                                                                                               | Launcher lifts above it, as on the site.                                                                                                             |
| Installed PWA (`standalone`)      | home indicator                                                                                                                               | Bottom offset already includes `env(safe-area-inset-bottom)`.                                                                                        |

## Decisions

- **Look.** A round emerald (`primary`) launcher with the Scan line mark (`BrandMark small`) in `primary-foreground`,
  the same pairing as the brand tile and app icon, and a 20 px emerald badge with lucide `MessageCircle` in the
  bottom-right corner, cut out with a `background` ring so it reads against the emerald. Theme tokens only.
- **Size.** Site: 44 px on phones, 48 px from `sm`, as today. App: 40 px circle inside a 44 px button at every width.
- **Position.** Unchanged: bottom right, 0.5 rem from the edge on phones (above the tab bar in the app), 1.25 rem from
  `sm`. The badge sits 2 px outside the circle, so it ends about 4 px from the phone's edge.
- **Open state.** The button stays put and shows a close (X) on the secondary surface; the mark moves into the panel
  header.
- **Name.** "Help and feedback", the name the menus already use, everywhere (it was "Contact support" on the site).
  Open: "Close help and feedback". The panel title is the same words.
- **Panel header.** The 40 px mark, "Help and feedback", then "Questions, bugs or ideas? We read every message." (the
  dialog's description). The rest of the panel keeps "we".
- **Focus.** A 2 px `foreground` outline offset 2 px, so it never reads as a second emerald ring.
- **Motion.** The launcher fades up once when it mounts and lifts 2 px on hover, both only under
  `prefers-reduced-motion: no-preference`. No looping or bouncing.
- **Hidden.** Landing hero below `lg` (existing); `/app/upload` below `md`; at every width while a receipt selection
  bar is in the page. Everywhere else in the app it shows.
- **Nudge bubble.** Not in this PR. It needs per-page timing, visit memory and dismissal rules to stay polite; that is
  its own small track if the launcher alone doesn't bring messages.

## For the owner

1. **"We read every message."** True today with one person answering; drop the second sentence if that may change.
2. **Nudge bubble later**, after a week of launcher data, or never in the app (recommended: site only, if at all).
