# Avatar support launcher (2026-12-22)

The owner asked for the launcher used on bhimraj.com.np: his round photo with a small chat badge, on the marketing
site and, visible by default, in the signed-in app. Today the site shows a plain emerald chat bubble and the app has
no launcher at all (the form opens only from Help and feedback and Report a problem).

## Critique of what ships today

Screenshots were taken against a local compose stack at 390 and 1440, light and dark (scratch only, not in the repo).

- **Site.** The emerald bubble with a white ring reads as a generic chat widget, the same mark as every SaaS help
  desk. Nothing says a person answers. It is clear and well placed (bottom right, off the hero below `lg`, lifted over
  the cookie banner through `--site-bottom-inset`).
- **App.** No launcher. Help is two taps deep on phones (account sheet, then Help and feedback) and one menu deep on
  desktop. Someone stuck on a receipt has no visible way to reach us.
- **Panel.** "How can we help?" with a close button. Functional, impersonal, and the "we" voice sits oddly beside a
  founder's photo.

## What can collide in the app

| Thing                             | Where                                                          | Outcome                                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone tab bar                     | fixed bottom, 4 rem plus home indicator                        | Launcher sits above it, already handled by `--app-bottom-inset`.                                                                                     |
| End of a page                     | `main` pads 2 rem plus the tab bar                             | A 44 px launcher would cover the last ~20 px of a page (the last line item's amount, the pager). Pad `main` by the launcher's height while it shows. |
| Right-aligned amounts in lists    | history rows, line items                                       | Only while scrolling past; the end-of-page padding keeps the final row clear.                                                                        |
| History selection bar             | replaces the tab bar while selecting (`:root[data-selecting]`) | Hide the launcher on phones while selecting: the bar is the task.                                                                                    |
| Add receipts page (`/app/upload`) | full-width Take photos and Choose files                        | Hide on phones: the Scan tab is a focused task.                                                                                                      |
| Camera, review and crop           | `FullScreen` dialog, z-50 with scrim                           | Already covered and made inert by the modal; no change.                                                                                              |
| Upgrade banner                    | inline at the top of `main`                                    | No overlap.                                                                                                                                          |
| Upgrade modal, drawers, dialogs   | z-50 with scrim                                                | Cover the launcher; no change.                                                                                                                       |
| Toasts                            | phones: centred above the tab bar; desktop: bottom right, z-50 | A toast briefly covers the launcher on desktop. Accepted: both are transient and the toast is the more urgent.                                       |
| Cookie banner                     | holds the bottom slot and publishes its height                 | Launcher lifts above it, as on the site.                                                                                                             |
| Installed PWA (`standalone`)      | home indicator                                                 | Bottom offset already includes `env(safe-area-inset-bottom)`.                                                                                        |

## Decisions

- **Look.** The photo in a circle with a 2 px primary ring, and a 20 px primary badge with lucide `MessageCircle` in
  the bottom-right corner, ringed in the page background so it reads as a sticker. Theme tokens only, so it holds in
  light and dark.
- **Size.** Site: 44 px on phones, 48 px from `sm`, as today. App: 40 px photo inside a 44 px button at every width:
  present, not loud, and the tap target stays at 44.
- **Position.** Unchanged: bottom right, 0.5 rem from the edge on phones (above the tab bar in the app), 1.25 rem from
  `sm`.
- **Open state.** The button stays put and shows a close (X) on the secondary surface, as today; the photo moves into
  the panel header.
- **Name.** "Help and feedback", the name the menus already use, everywhere (it was "Contact support" on the site).
  Open: "Close help and feedback".
- **Panel header.** The 40 px photo, then "Hi, I'm Bhimraj" and "I build ReceiptOCR. Ask me anything, or tell me what to
  fix." The dialog keeps a stable name, "Help and feedback", with the greeting as its description.
- **Voice.** The panel speaks in the first person to match the photo: "Ask me anything", "I'll reply to you@…",
  "I'll see which receipt this is about." Pages and emails keep "we".
- **Motion.** The launcher fades up once when it mounts and lifts 2 px on hover, both only under
  `prefers-reduced-motion: no-preference`. No looping or bouncing.
- **Hidden.** Landing hero below `lg` (existing); `/app/upload` and selection mode below `md`. Everywhere else in the
  app it shows.
- **Image.** `apps/web/public/bhimraj-yadav-avatar.webp`, 96 px source, served through `next/image` at 48 px with an
  empty `alt` (the button carries the name).
- **Nudge bubble.** Not in this PR. The reference needs per-page timing, visit memory and dismissal rules to stay polite;
  that is its own small track if the launcher alone doesn't bring messages.

## For the owner

1. **First person in the panel** (recommended) or keep "we" everywhere. The photo makes "we" read as a team that
   isn't there.
2. **Accessible name "Help and feedback"** (recommended, one name with the menus) or "Message Bhimraj" as on the
   personal site.
3. **Nudge bubble later**, after a week of launcher data, or never in the app (recommended: site only, if at all).
