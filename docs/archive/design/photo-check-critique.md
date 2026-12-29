# Design critique: photo check in the capture review sheet (PR #319, 4d1263b)

Scope: the amber warning row, Retake, the batch-strip dot and the sr-only live region in
`apps/web/components/capture/review-sheet.tsx` (lines 548-574, 607-612, 796-858, 895-931), the copy in
`apps/web/lib/capture/photo-check.ts`, the retake path in `apps/web/components/upload-panel.tsx` (597-673), and the
tokens in `packages/ui/src/styles.css`. Stage: shipped, final polish.

## What I could and could not see

Seen: the code, the tokens, the existing warning patterns elsewhere in the app, and the four rigs
(`/private/tmp/claude-501/s/029059737072/scratchpad/pr319/shots/rig-{light,dark}-{320,390}.png`). The rig harness
`rig.mjs` is not at the path given, so I can't confirm what the rig wraps the row in.

Not seen: the live review sheet (Docker is down, no server started), so no real photo, crop editor, filter strip,
batch strip, primary button or 1440 side panel around the row; the row's real type size (in the app it inherits
`text-xs` from the hint block; the rig text looks larger than 12 px, so the rig probably renders it at 14 px and
wraps less than the app would at that size but more than the app at 12 px); the 300 ms timing and the flicker in motion;
screen-reader output; the Retake round trip through the camera. Everything about timing, flicker and announcements
below comes from reading the code, not from watching it.

## Overall impression

The restraint is right: one line, amber not red, a triangle icon, upload never blocked, and Retake only where it can
work. The amber reads as "warning, not error" in both themes, clearly apart from the red destructive `Alert`s just
below it. Two behaviours undercut it. First, the check is keyed to the exact crop, so the warning disappears on
the first pointer move or arrow key and comes back 300 ms or more after the crop settles. In the adjust step that
switches the visible text back and forth between the corner-drag instructions and the warning while the user drags,
and it makes screen readers announce the warning again after every nudge. Second, in the adjust step the warning
replaces the only instruction for the crop handles, so a first-time user with a dim photo is never told how to crop.
The copy is close, but it has a dead end ("2 more issues found"), one idiom ("washed out"), and nothing that fits
a picked file.

## Ranked findings

### Must fix

**M1. Warning flickers and the adjust hint swaps in and out during every drag.**
`CropEditor` calls `onChange` on every pointer move (crop-editor.tsx:234) and on every arrow-key nudge (258). Each
change makes a new `shapeKey`, `warnedOf` returns `[]` for a stale check (review-sheet.tsx:549-555), so the row goes
back to "Drag a corner..." at once and the warning comes back about 300 ms plus idle time after the user stops.
On screen that is warning, hint, warning on every adjustment. It is also the worst moment to change text,
because the user's eyes are on the photo.
Change: hide a check only when the photo changes, not when the crop changes. Keep the last result on screen until
the new one lands.

```ts
// Shows the last check for this photo until a newer one lands; upload still sends only a check
// made for the crop being sent (encode path unchanged, line 493).
const warnedOf = (id: string) => {
  const made = checks[id];
  return made ? warnedIssues(made.check.issues) : [];
};
```

The upload path at line 493 already matches `key` on its own, so telemetry stays exact. The retake reset at line 222
already drops the old photo's check.

**M2. The live region announces the warning again after each nudge.**
Because of M1, the `aria-live="polite"` `<p>` (line 610) goes from text to empty and back after every arrow-key pause.
A keyboard or screen-reader user who adjusts a corner in ten nudges can hear "Looks dark. More light helps." up to ten
times. That is the users the arrow-key support was built for.
Change: M1 fixes most of this. In addition, announce only when the warning for a photo changes:

```tsx
// review-sheet.tsx: the region's text changes only when this photo's warning changes, and is
// never cleared between checks of the same photo.
const [announcement, setAnnouncement] = useState("");
const lastAnnounced = useRef<Record<string, string | null>>({});
useEffect(() => {
  if (!current || lastAnnounced.current[current.id] === warning) return;
  lastAnnounced.current[current.id] = warning;
  if (warning) setAnnouncement(warning);
}, [current?.id, warning]);
...
<p aria-live="polite" className="sr-only">{announcement}</p>
```

(Or put `role="status"` on the visible row, which then becomes the only region, and drop the sr-only copy. Either
works if the text no longer clears between checks.)

**M3. The adjust step loses its only instruction.**
"Drag a corner or the middle of a side to the edge of the receipt. You can also select one and use the arrow keys."
is the only place that teaches the crop handles and the keyboard path. It is replaced exactly for the users most
likely to need a fresh crop (bad photo, likely bad detection), and it is replaced 300 ms after it first appears,
so it looks like it was snatched away while being read.
Change: in the adjust step, show both. Put the warning row first and the shortened hint under it:

```tsx
{adjusting ? (
  <div className="flex flex-col gap-2 pt-1">
    {warning ? warningRow : null}
    <p>Drag a corner or side to the edge of the receipt, or select one and use the arrow keys.</p>
  </div>
) : ...}
```

Height check at 390 px: notice row about 44 px (`min-h-11`, Retake sets it) + 8 px gap + 2 lines at 16 px = 84 px,
which fits the existing `min-h-[5.75rem]` (92 px), so nothing below moves. At 320 px the hint can take 3 lines,
and the block grows about 8 px only while a warning shows. That is acceptable; the alternative is a tighter hint.

**M4. The Preview step can clip the warning.**
The preview warning sits in `<div className="h-12">` and the row has `h-full overflow-hidden` (lines 559, 854). At
320 px with Retake, "Glare ... 1 more issue found." already takes 3 lines in the rig. With browser text zoom, a larger
default font or a translated string it takes more, and the overflow is cut off without a sign. A warning that can
be clipped is not acceptable.
Change: `h-12` to `min-h-12` on the wrapper, and drop `h-full overflow-hidden` from the row:
`"flex items-center gap-2 text-left"` (plus the M6 styles). The copy in S1 also keeps every string to 2 lines
at 320 px with Retake at 12 px.

**M5. Copy asks for an action the screen can't offer (product standard, 2026-11-13).**
Library photos and phone-camera-app photos get no Retake (`canRetake` is in-app camera only, line 557), but
"More light helps." and "Avoid direct light." tell the user to reshoot, which they can't do from this screen.
"N more issues found." names issues the user can never see. Change: the copy set in S1, with a variant for when
Retake is offered and one for when it isn't.

### Should fix

**S1. Copy.** Tone is right (plain, hedged with "looks" and "may", no blame). Fixes: name the consequence and the
fix in that order; replace the idiom "washed out" (international reader rule); drop the count; name the
second issue instead. Proposed `photo-check.ts`:

```ts
// With Retake on screen (in-app camera): the fix is the action.
const RETAKE: Record<PhotoIssue, string> = {
  dark: "Photo looks dark, so some text may not be read. Retake it in more light.",
  glare: "Glare may hide some text. Tilt the receipt or the phone and retake.",
  overexposed:
    "Photo looks too bright, so some text may not be read. Retake it out of direct light.",
  blurry: "Photo looks blurry, so some text may not be read. Hold still and retake.",
  no_outline: "The receipt's edges weren't found. Check the whole receipt is in the photo.",
};
// Without Retake (picked file, phone camera app): state the risk only; upload still works.
const NOTE: Record<PhotoIssue, string> = {
  dark: "Photo looks dark, so some text may not be read.",
  glare: "Glare may hide some text.",
  overexposed: "Photo looks too bright, so some text may not be read.",
  blurry: "Photo looks blurry, so some text may not be read.",
  no_outline: "The receipt's edges weren't found. Drag the corners to the receipt.",
};
const SHORT: Record<PhotoIssue, string> = {
  dark: "dark",
  glare: "glare",
  overexposed: "too bright",
  blurry: "blurry",
  no_outline: "no edges",
};
export function photoHint(issues: readonly PhotoIssue[], canRetake: boolean): string | null {
  const [first, ...rest] = issues;
  if (!first) return null;
  const line = (canRetake ? RETAKE : NOTE)[first];
  return rest.length === 0 ? line : `${line} Also: ${rest.map((i) => SHORT[i]).join(", ")}.`;
}
```

Longest Retake string with a second issue is about 95 characters. At 12 px in the about 230 px text column beside
Retake at 320 px, that is about 3 lines, so M4's `min-h-12` matters. If the owner wants a hard 2-line limit, drop
", so some text may not be read" from the RETAKE set (for example "Photo looks dark. Retake it in more light."),
because the row's amber icon already says "this may hurt the result". That is my preference for RETAKE; keep the
consequence in NOTE, where there is no action to carry the message. Update `tests/lib/capture/photo-check.test.ts`.

**S2. Match the app's inline-warning pattern; use body-colour text.**
The other inline warnings use a tinted, bordered container with only the icon in amber:
upload-panel.tsx:324 `rounded-lg border border-warning/30 bg-warning/5 px-3 py-1.5` with
`<CircleAlert className="size-4 shrink-0 text-warning" />` and body text in the default colour. receipt-review.tsx:258
does the same with muted body text. This row is bare amber text. That is a one-off, and amber body text is the weakest
text in light mode (#a14a07 on #f7f7f8 = 5.6:1; foreground is far higher). Change the row to:

```tsx
<div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 py-1.5 pr-1.5 pl-3 text-left text-foreground">
  <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
  <p className="min-w-0 flex-1" data-testid="photo-check">{warning}</p>
  {canRetake ? <Button ...>Retake</Button> : null}
</div>
```

That still reads as a warning (amber icon, amber edge), stays clearly below the red destructive Alerts, and reads
better in light mode. It also groups Retake visually with the message it answers.

**S3. Fade the row in; don't pop it.**
It appears with no transition about 300 ms after settle. With M1, it appears once per photo, so a short fade is
enough: add `animate-in fade-in-0 duration-200` to the row (tw-animate-css is already imported in
`packages/ui/src/styles.css`, and its reduced-motion block at line 303 already turns `animate-in` off). No slide: the
block has a fixed height, so nothing should move.

**S4. Batch dot appears only on photos already opened.**
`checkOnBitmap` runs only for the `current` photo's bitmap (lines 391-419). In a batch of 6, the dot marks only photos
the user has visited, so it works as a reminder, not as a way to find problems. Its meaning is clear to
screen-reader users ("Photo 3, may be hard to read") and learnable for sighted users, because tapping the tile shows
the warning. It is not discoverable before that. Options (owner decision D2): check every photo in idle time
after the first is shown, one at a time, so dots appear up front; or keep the current behaviour and accept the dot as a
reminder. Recommendation: check in the background, one photo at a time, with the existing `whenIdle`, and drop each
decoded bitmap after the check.

**S5. Separate the dot from the tile border.**
`size-2` at `top-1 right-1` sits against the 2 px border; on the selected tile it touches the emerald `border-primary`,
and the two accents meet at 8 px. Change to `-top-1 -right-1 size-2.5 ring-2 ring-background` on the span (the
`li` needs no change, because the button is `relative`). It becomes a badge on the corner, the usual "attention"
pattern, and stays readable on both tile states. Contrast is fine: #fbbf24 on #0a0a0b 11.9:1, #a14a07 on #f7f7f8
5.6:1 (non-text needs 3:1).

### Nice to have

**N1. Retake: add an icon and keep it secondary.** Its weight is right: an outline pill in the hint block, far from
the filled emerald lg primary, so it never competes with Next or Upload. Add `<Camera aria-hidden="true" />` before the
label so it reads as "opens the camera". On desktop (`md:`), `min-h-11` overrides `sm`'s `h-8`, which makes the button
taller than the side panel's other small controls. Use `max-md:min-h-11` if the 1440 panel looks heavy (not seen).

**N2. Offer Retake for every in-app camera photo, not only warned ones.** A photo the check misses (blur, which is
telemetry only, or a cut-off total) has no retake today; the user has to delete it and reopen the camera. A ghost
"Retake" next to the Delete icon in the header would cover it. This is owner decision D3. It is not needed for this
feature.

**N3. Icon consistency.** Other warnings use `CircleAlert`; this row uses `TriangleAlert`. The triangle signals
"warning" better, and the destructive Alerts also use `CircleAlert`, so the triangle helps tell the two apart. Keep the
triangle here and consider moving the other warnings to it later. Not a blocker.

**N4. Alignment jump on mobile.** The hint block is `text-center` on mobile and the warning row is left-aligned, so
switching photos in a batch moves the text between the two alignments. With S2's container this reads as a separate
component and stops looking like a jump.

## Checklist by area

- **Hierarchy**: the primary action stays the strongest element; the warning sits at the hint's level, below the
  photo, filters and controls. That is correct for advice that doesn't block. With S2 it gains a little more weight,
  which matches the other inline warnings.
- **Amber as warning, not error**: yes in both themes (amber + triangle vs. red + `Alert`). S2 keeps that.
- **Copy**: see M5, S1.
- **Adjust-step hint**: M3.
- **Retake**: right weight and right place, next to the message it answers; N1, N2.
- **Batch dot**: S4, S5.
- **Motion**: M1, S3.
- **Accessibility**: text contrast passes AA (dark 11.85:1, light 5.61:1; with S2, foreground on `bg-warning/5`
  is higher). Retake is 44 px tall on mobile (passes); batch tiles are 44 x 44 (pass). Focus rings come from
  `Button` and the tile's `focus-visible:ring-2` (pass). The live region is too verbose (M2). The dot is not
  colour-only (it is a shape) and has an aria-label equivalent (pass). Clipping under text zoom (M4).
- **Light and dark**: both rigs read well. Light amber #a14a07 looks brown-orange, not red (good). S2 improves light
  mode the most.
- **Design language**: the emerald accent stays reserved for selection and the primary action (good). Monospace isn't
  needed: the row is prose with no data. The batch tiles keep `font-mono tabular-nums` (consistent).

## What works well

- The warning never blocks upload, and the primary label doesn't change.
- Retake is shown only where it can work, and it replaces the photo in place, keeping the other photos' edits
  (upload-panel `withReplacement`).
- One line for the worst issue, not a list: right for a capture flow.
- A stale check never reaches telemetry (encode path line 493).
- Blur stays telemetry-only until it is measured: right; a false "blurry" on a sharp photo would teach users to ignore
  the row.

## Decisions for the owner

- **D1. Adjust step: warning and hint together (recommended, M3), or warning only in Preview?** Showing it in
  Preview only gives a calmer adjust step, but the user gets the advice after cropping, when a retake costs the
  crop work. Recommendation: show both in Adjust.
- **D2. Check every photo in a batch up front (recommended), or only the photos the user opens?** S4.
- **D3. Offer Retake on every in-app camera photo, or only on warned ones (current)?** Recommendation: only warned
  ones for now; revisit when blur graduates from telemetry.
- **D4. RETAKE copy: short ("Photo looks dark. Retake it in more light.") or with the consequence?**
  Recommendation: short when Retake is on screen; keep the consequence for the no-Retake variant.
