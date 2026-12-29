# Pushed-screen motion critique (PR #330)

Date: 2026-12-05. Reviewer: principal designer. Mode: critique, read-only.

Material: frame strips at 390 px, light and dark, animations slowed 10x (push in and Back). The code is in
`apps/web/components/pushed-screen.tsx`, `apps/web/lib/back-transition.ts`, `apps/web/app/globals.css` (lines 260 to
312) and `apps/web/components/app-nav.tsx` (`MobileTopBar`). No live server was run. The frames were enough. 1440 px
is judged from the code only, because the PR has no capture at that width.

## Verdict

Approve, with two should-fix items before the `preview` label. Nothing blocks the merge. The motion model is right: a
short 48 px nudge with a fade, from the right, and the tab bar stays in place. Back now starts in about 30 ms, which
fixes the main complaint behind #205. The visible faults are in the crossfades around the slide, not in the slide:
on Back, two screens of text show over each other, and the app bar's two leading controls mix during the fade.

## What works

- Direction is correct. A screen enters from the right and leaves to the right on Back, as in iOS and Android push
  navigation.
- Scale is right for the web. A 48 px nudge with opacity is close to Material's shared axis X. A full-width iOS push
  needs an edge-swipe gesture and a parallax underlay that a browser can't give reliably. Without a full-width slide,
  a shadow or dim depth cue is not necessary, and adding one would look heavy. Do not add one.
- Push-in easing `cubic-bezier(0.2, 0.8, 0.2, 1)` over 200 ms decelerates well. Push-in to the loading skeleton reads
  cleanly in both themes (strips 1 and 3): the list is gone before the skeleton is in place, so nothing overlaps.
- The tab bar is named and sits above the slide (`z-index: 1`). It does not move in any frame. That is correct: the
  pushed screen belongs to the Receipts tab, and Receipts stays the active tab.
- Reduced motion is correct. CSS sets `animation: none !important` on every view-transition pseudo-element,
  `backWithTransition` skips `startViewTransition` and calls a plain `router.back()`, and
  `e2e/mobile-nav.spec.ts` has a reduced-motion block. A link navigation still goes through React's
  view transition, but with no animation the swap is instant. That is acceptable.
- Light and dark behave the same. No color token is involved. The emerald primary button is the most visible ghost
  in both themes (see S1).

## Findings, ranked

### Blockers

None.

### Should-fix

**S1. Back shows two screens of text over each other.** File: `apps/web/app/globals.css`.
In both Back strips, frame 2 shows "Phone Market" over "Receipts", the green Export CSV button over the search field,
and the receipt's details over the list rows. Cause: the outgoing pushed-screen snapshot has a transparent background
and keeps about 50% opacity, while the incoming root (the list) is already at full opacity after its 150 ms
crossfade. At real speed this is a 60 to 100 ms smear, and it is visible on every Back.
Change: give the exit its own keyframes. Fade the outgoing screen out in the first half and keep the movement:

```css
::view-transition-old(.push-out) {
  animation: push-out 160ms cubic-bezier(0.2, 0, 0, 1) both;
}
@keyframes push-out {
  0% { opacity: 1; transform: translateX(0); }
  50% { opacity: 0; }
  100% { opacity: 0; transform: translateX(48px); }
}
```

Do not delay the incoming root to get a "fade through". That adds latency to Back, and fast Back is the purpose of
this PR.

**S2. The exit easing is not the easing that the code says.** File: `apps/web/app/globals.css`, line 290.
`push-in 160ms cubic-bezier(0.4, 0, 1, 1) both reverse` reads as an ease-in exit. But `animation-direction: reverse`
also reverses the timing function, so the exit that runs starts fast and slows down, which is ease-out. The fast start
is the better choice for Back, because it reads as an immediate response. Keep that behaviour, but make it explicit.
The `push-out` keyframes in S1 do this with `cubic-bezier(0.2, 0, 0, 1)`. If S1 is not taken, at minimum change the
comment or the curve so that the code and the motion agree.

**S3. The app bar's leading slot mixes during the crossfade.** File: `apps/web/app/globals.css`, lines 280 to 284.
Push-in frame 2 shows the "< Receipts" Back link over the brand mark, with "E2E User's Workspace" faintly through it.
Back frame 2 shows the opposite. Both snapshots fade at the same time for 150 ms, so the two controls blend.
Change: make the old app bar fade out faster than the new one fades in:

```css
::view-transition-old(app-bar) { animation-duration: 90ms; }
::view-transition-new(app-bar) { animation-duration: 150ms; }
```

Keep `root` at 150 ms.

**S4. Desktop should not slide.** File: `apps/web/app/globals.css`.
At 1440 px the app bar and tab bar are `md:hidden`. The sidebar is the navigation, and no Back control shows a stack.
A 48 px slide in a wide content column suggests a stack that the layout does not have. It also only runs one way:
a link into a receipt slides, but browser Back cuts, because React commits a history step without a view transition.
Recommendation: at 768 px and wider, replace the slide with the same 150 ms fade that the root uses, so the pushed
screen and the rest of the page change together:

```css
@media (prefers-reduced-motion: no-preference) and (width >= 48rem) {
  ::view-transition-new(.push-in) { animation: fade-in 150ms ease-out both; }
  ::view-transition-old(.push-out) { animation: fade-out 150ms ease-out both; }
}
@keyframes fade-in { from { opacity: 0; } }
@keyframes fade-out { to { opacity: 0; } }
```

Do not set `animation: none` on desktop. The pushed screen would then appear at once over a root that is still
fading, and that looks like a flash. Put this block after the phone rules so that it wins.

**S5. Known issue 1: a second tap on Back can open Home.** File: `apps/web/components/app-nav.tsx` (`MobileTopBar`)
and `apps/web/lib/back-transition.ts`.
The PR says this also happens with transitions off. With transitions on it is worse. `::view-transition` has
`pointer-events: none`, so during the 150 ms app-bar crossfade the user still sees "< Receipts" under their finger,
but the tap goes to the live Home logo. That window is the same 50 to 150 ms window in which the issue occurs. A
double tap on Back is a common habit, and an unexpected tab change makes the user lose their place.
This does not block: the user can recover with one tap, and no data is lost. Fix it in this PR if it is small, or in a
follow-up before launch. Change: keep the `stepping` guard on for 300 ms after Back lands, export a
`backJustLanded()` check, and in the brand-mark `Link`'s `onClick` call `event.preventDefault()` when it returns true.
Alternative: on a top-level tab, render the brand mark as a non-interactive element for that 300 ms.

**S6. Known issue 2: "Back to Home" goes to Receipts.** File: `apps/web/components/app-nav.tsx` (`MobileTopBar`).
After a browser Back from Home to a receipt, `visit.previous` is `/app`. The visible label and the `aria-label` say
Home, and `router.back()` then goes to the real previous entry, which is Receipts. The label is wrong for both
sighted and screen-reader users. This is not caused by this PR or by the motion, and it needs a rare path to occur, so
it does not block. Fix it in a follow-up. Change: when the pathname changes because of `popstate`, do not record the
page left as `previous`. Then `back` falls back to `parent` (Receipts), and the link navigates to the label that it
shows.

### Nits

**N1.** `apps/web/app/globals.css`, line 260 comment: it says the screen slides "back out on Back". After S4, add
"phone widths only" to it.

**N2.** `apps/web/components/pushed-screen.tsx` doc comment says leaving "by a link" slides out. A browser or gesture
Back cuts, which is correct (iOS Safari's own swipe animation would otherwise run twice). Add that to the comment in
one clause, so that nobody "fixes" it later.

**N3.** The PR has no 1440 px capture. After S4, add one desktop pair (light and dark) of a receipt opening, or state
in the description that desktop now fades and why.

**N4.** Durations are 200 ms in and 160 ms out. These are at the short end of the platform range (Material 300 ms,
iOS about 350 ms). Keep them: the movement is only 48 px, and the web app should feel faster than a native full push.
Do not change.

## Owner decisions

1. Desktop motion (S4). Options: slide as on the phone, a 150 ms fade, or no animation. Recommendation: the 150 ms
   fade. It matches the root crossfade and does not suggest a stack that the desktop layout does not have.
2. Double tap to Home (S5). Options: fix in this PR, or in a follow-up before launch. Recommendation: in this PR if
   the change stays under about 20 lines, because the transition makes it more likely. Otherwise do it next.
