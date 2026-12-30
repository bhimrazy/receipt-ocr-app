# Spec: "Use outline" in Adjust corners, and no flash from camera to review

## Amendment (2026-12-06): the frame starts on the outline; no dashed line in Adjust corners

This replaces Part 1 (sections 1.2 to 1.8) and decisions U2, U3 and U6. Part 2 (no flash) is unchanged and is being
built as written; its "Edit ready" glide and announcements are adjusted below.

**Owner feedback on the Part 1 mock:** "Here it doesn't make sense to show dotted lines. During camera open it was
fine; now we can show the crop line directly in place of the dotted line." The crop frame starts on the outline we
found. Adjust corners never draws the dashed ghost.

### A.1 Why the old rule existed, and what changes

D4 (steady outline spec) and the edge-detection plan keep a `suggest` photo whole because "the auto-crop is silent
for unopened photos". The code confirms that unopened photos exist:

- Every photo goes through the review sheet (camera, camera app and library; `UploadPanel.addFiles`). Nothing
  uploads without the sheet, and a single photo is always seen twice: on Adjust corners and on Preview.
- In a batch, the sheet opens on photo 1. Next goes to Preview, and "Upload N receipts" sends **every** photo.
  Photos 2 to N upload with `startingEdit` (`ReviewSheet.upload`, `preparePhoto`) unless the user taps their number
  in the strip. The strip shows numbers, not thumbnails, so an unopened photo's crop is never visible.
  `crop.seen: false` records these.

So two different risks apply:

| Photo                       | Risk of a wrong starting crop                                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opened (on screen)          | Visible and editable. The frame glides onto the receipt when the edit arrives (Part 2), the area outside is dimmed but still shows any cut text, Full image is one tap, and Preview shows the flattened result before Upload. |
| Never opened (batch 2 to N) | Unseen. A crop that cuts text lowers OCR accuracy with no chance to catch it. The whole image loses nothing; it costs more tokens and puts the receipt in fewer pixels of the capped upload, but no print is lost.            |

How good the outline is on a `suggest` photo matters more than the overall mean. Derived from the gate table in the
[learned corner model plan](2026-12-06-learned-corner-model.md) (364 real photos: model right on 248, under IoU 0.7 on
29; the 154 that pass the gate have 142 right and none under 0.7): on the 210 photos that stay `suggest`, the model's
outline is right (IoU 0.9 or more) on about 50% and under 0.7 on about 14%. On the owner's own photos the model is
far better (mean 0.94, 0.98 on hand-held, cluttered and shadow photos), but white-on-white is weak (0.69 to 0.80 on 2
of 3). v2 alone is worse: mean 0.82, 0.38 on hand-held.

That supports the owner's change for photos on screen, and does not support it for photos nobody opens.

### A.2 Rules

Two edits come from the same detection (no second detection, no extra wait):

- **The shown edit**: what a photo starts on when it becomes the photo on screen.
- **The unseen edit**: `startingEdit` as today, used by the background checks and by Upload for photos never opened.

| Detection (`level`, `detector`)                                                                                     | Shown edit         | Unseen edit                |
| ------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------- |
| `apply` (the model and v2 agree, or a sure camera outline that passed the veto; or v2's rare `apply` with no model) | On the outline     | On the outline (unchanged) |
| `suggest` from the model (`detector: "model"`: its quad, v2 disagreed or found nothing)                             | **On the outline** | Full image (unchanged)     |
| `suggest` from v2 alone (`detector: "classical"`: model not loaded, failed, unsupported, Save-Data or desktop)      | Full image         | Full image                 |
| `none`                                                                                                              | Full image         | Full image                 |

- **"Trustworthy" means the quad is the model's.** Once the model is loaded, the gate never returns v2's quad: a
  model answer that is no use (score under 0.5, not convex, under 5% of the frame) gives `none`. So a
  `detector: "model"` `suggest` is always a usable model quad, and a low-score model answer is already "nothing
  found". The model's score is not a further signal (above 0.999 on 356 of 364 photos, wrong ones included).
- **Camera photos** follow the same table through `startingDetection`: a dashed live outline gives `suggest` with the
  live outline's detector, so a dashed model outline starts on the outline when shown, and a dashed v2 outline (model
  still loading) starts whole.
- **A photo becomes "shown" the first time it is the current photo**, whether the edit is ready yet or not. Its
  shown edit is stored then (`edits[id]`) and is what uploads, with `seen: true`. Opening it during Finding, then
  leaving before the edit arrives, does not count: the edit is only stored for the photo on screen.
- **Default filter** follows the starting crop: Enhance when the shown edit starts on the outline (unless a filter is
  remembered), Original when it starts full. Same rule as today, applied to the shown edit.
- **No dashed line in Adjust corners, ever.** `DetectedGhost` goes. The camera keeps its dashed and solid outline
  (it is live and about "hold steady"); Adjust corners shows one solid frame, the crop. The camera's distinction
  carries over only as wording: when the frame starts on the outline the hint asks the user to check the edges
  (A.4), for `apply` and model `suggest` alike. No badge or "Auto-detected" label on the stage: the hint and the
  glide say it, and a label on the photo covers print at 390 px.
- **Unopened photos keep today's rule** (decision A1). The batch strip is unchanged.

> **Changed after review (2026-12-30).** A camera photo no longer starts on the viewfinder's outline unless that outline
> was sure and the saved photo confirms it. A dashed outline, or a sure one the photo disagrees with, gives way to the
> photo's own detection, held to `suggest` (or nothing found). Upload is unavailable until the shown photo has its edit.

### A.3 Controls

The row stays three tools: **Rotate, Auto crop, Full image** (`grid-cols-3`, one column at `md`). "Reset" goes
(as U2 recommended).

| Tool       | Icon (lucide) | Does                                                                               | Unavailable when                               |
| ---------- | ------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| Rotate     | `RotateCw`    | Turns photo, crop and found outline a quarter clockwise (as today)                 | Finding                                        |
| Auto crop  | `Crop`        | Sets the crop to the found outline (`resetToDetected`), after a drag or Full image | Finding; on the outline already; nothing found |
| Full image | `Maximize`    | Sets the crop to the whole photo (`fullImage`)                                     | Finding; already full                          |

- **Auto crop is the way back** after Full image or a drag. It is the same action as Reset; the name says what it
  does, without pointing at a line the user can no longer see. "Use outline" is dropped: with no dashed line, the
  outline has no on-screen referent.
- On a v2-only photo (starts full), Auto crop is available and applies v2's quad. The user sees the result glide in
  and can undo it with Full image. It is not tinted: no tool is emphasised in any state, because the frame already
  starts where the user most likely wants it.
- "Unavailable" is `aria-disabled="true"` with the 50% look and a no-op click, not `disabled`, so focus stays on the
  button after use (1.3, kept).
- Auto crop and Full image undo each other; no undo history (U1, kept).

### A.4 States and copy

| State                | When                                                                       | Stage                       | Auto crop   | Full image             | Hint (visible, `text-xs text-muted-foreground`)                                                                                  |
| -------------------- | -------------------------------------------------------------------------- | --------------------------- | ----------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Finding              | Decoding or detecting (Part 2)                                             | Photo, pill, no frame       | unavailable | unavailable            | empty (height kept)                                                                                                              |
| On the outline       | Shown edit started on the outline, or after Auto crop                      | Frame on the outline        | unavailable | available              | Cropped to the receipt we found. Check the edges, or drag a corner or side to fix them.                                          |
| On an unsure outline | As above, but the outline was only suggested (`suggest`; added 2026-12-30) | Frame on the outline        | unavailable | available              | We're less sure of these edges. Check them before you continue.                                                                  |
| Full, outline kept   | After Full image on a photo with an outline                                | Frame on the whole photo    | available   | unavailable            | Using the full image. Tap **Auto crop** to crop to the receipt again, or drag the corners.                                       |
| Unsure, full         | Started full because only v2 found an outline (`suggest`, `classical`)     | Frame on the whole photo    | available   | unavailable            | We weren't sure of the receipt's edges, so this starts with the full image. Try **Auto crop**, or drag a corner or side to them. |
| Adjusted             | Any drag or arrow-key move, with an outline found                          | Frame where the user put it | available   | available              | Drag a corner or side to the edge of the receipt, or select one and use the arrow keys. (today's text)                           |
| Nothing found        | `edit.detected === null`                                                   | Frame on the whole photo    | unavailable | unavailable while full | We couldn't find the receipt's edges. Drag a corner or side to them, or select one and use the arrow keys.                       |

- `pointer-fine:` variant of "Tap": "Choose". The bold name is `text-foreground font-medium`, as in the mocks.
- The photo-check warning row keeps its place under the hint in every state.
- "Full, outline kept" and "Unsure, full" look the same; only the hint differs, because "Unsure" is the state the
  user did not choose.
- Auto crop's accessible name is its visible text (no `aria-label`, WCAG 2.5.3). Full image keeps
  `aria-label="Use full image"`. With nothing found, Auto crop has `aria-describedby` to a hidden "No outline was
  found."
- Words: "receipt" and "crop" in copy; never "outline", "detected", "suggestion" or "ghost". (The camera has no copy
  that says "outline" either.)
- "Auto crop" fits one line in the 3-column row at 390 px (mock); a longer translation may wrap inside the 44 px
  button; check at 320 px.

Announcements (the polite region of 1.6, cleared after 1 s):

| Moment                                                                         | Announcement                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Edit ready, starts on the outline (replaces 2.7's `apply` and `suggest` lines) | Receipt found and cropped. Check the edges.                                        |
| Edit ready, starts on an unsure outline (added 2026-12-30)                     | Receipt cropped, but we're less sure of the edges. Check them before you continue. |
| Edit ready, Unsure, full                                                       | Receipt edges unclear. Starting with the full image.                               |
| Edit ready, nothing found                                                      | Couldn't find the receipt's edges. (unchanged)                                     |
| After Auto crop                                                                | Cropped to the receipt.                                                            |
| After Full image                                                               | Using the full image.                                                              |

Canvas label: "Receipt photo" in every state (the "dashed outline" sentence of 1.4 goes).

### A.5 Motion

- **Edit ready, starts on the outline:** the frame, dimming and handles glide from the photo's border to the outline
  over 200 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`, for model `suggest` as for `apply` (2.3 said `apply` only). This
  is the moment a wrong crop is most likely to be noticed: the eye follows the frame in, and the dimmed area shows
  what it left out.
- Auto crop and Full image: the same 200 ms glide between quads (1.5, kept). The edit state changes at once; only the
  drawing follows. A drag during a glide starts from the new quad.
- No ghost fades (there is no ghost). No hover or focus preview on Auto crop: there is no line to preview, and the
  glide on use shows the result.
- Reduced motion: every glide is a cut.

### A.6 Accessibility

- Keyboard order unchanged: corners and sides, then Rotate, Auto crop, Full image. Enter or Space keeps focus on the
  pressed tool, now unavailable (mock A1b), and the announcement says what happened.
- The starting crop is announced (A.4), so a screen-reader user knows the photo was cropped, not only that a receipt
  was found.
- Contrast: hint text is `text-muted-foreground` as today; the bold tool name in the hint is `text-foreground`. The
  frame is the existing solid emerald line on its `stroke-background/80` band (3:1 graphics met on white paper).
- Tap targets: tools stay `min-h-11`. No horizontal overflow at 390 px (mocks).

### A.7 Telemetry

`crop_outcome` already gives `outcome`, `level`, `seen`, `detector` and `fallback`. For shown photos, `level:
suggest, detector: model, seen: true` now means "started on the model's outline", so its `kept`, `adjusted` and
`full_image` split is exactly the rate of starting crops the user accepted, fixed or threw away.

One field is still worth adding: **`crop.start`**, `outline` or `full`, the quad the photo started on. Without it,
"started where" has to be re-derived from `level`, `detector` and `seen` under whichever rule was live at the time,
and the rule is about to change (and may change again under A1). Source: the client, from the starting edit; a fixed
pair checked on the server like the other crop fields; no PII. It goes in `packages/core/src/telemetry/schema.ts`
and the PR's field audit. `adjusted` stays one bucket: how far a crop moved is not needed to decide A1.

### A.8 Build notes

- `edit-state.ts`: `editFromDetection(detection, filter, { shown })`. With `shown`, a `suggest` whose
  `detector === "model"` starts on `detection.quad`; everything else is unchanged. Rename "Reset to detected" in
  comments.
- `review-sheet.tsx`: the decode effect uses the shown edit (`editsRef.current[id] ?? startingEdit(decoded, live,
{ shown: true })`); `upload()` and the background checks keep the unseen edit. Tool row as A.3, hint as A.4.
- Delete `detected-ghost.tsx` and its use in `crop-editor.tsx`, and its tests.
- `crop-outcome.ts`: add `start`.
- Tests: unit for each row of the A.2 table, shown and unseen; a model `suggest` shown photo reports `kept` with
  `start: outline` when untouched; an unopened model `suggest` photo in a batch uploads full with `seen: false`.
  E2E: "Reset to detected" becomes "Auto crop"; a shown suggest photo (model stubbed) opens with the corners on the
  outline and no dashed polygon in the stage; Full image then Auto crop returns to it with focus kept.

### A.9 Owner decisions

| #   | Decision                                          | Options                                                                                   | Recommendation                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Photos nobody opens (batch photos 2 to N)         | Keep today's rule (cropped only on `apply`); also start them on a model `suggest` outline | Keep today's rule. About 1 in 7 `suggest` outlines on the mixed set is under IoU 0.7, and nobody sees it. Revisit with a bar set now: at least 200 shown model-`suggest` photos with `crop.start: outline`, of which `full_image` is 3% or less and `kept` is 80% or more. Then start unseen ones on the outline too. |
| A2  | A shown photo where only v2 found an outline      | Start full, Auto crop available; start on v2's outline; start full and hide Auto crop     | Start full, Auto crop available. v2 is wrong too often to start on (0.38 on hand-held), but on a scan or a dark table its outline is often fine, and one tap shows it.                                                                                                                                                |
| A3  | Name of the action that returns to the found crop | Auto crop; Use outline; Crop to receipt                                                   | Auto crop. Says what it does without a visible line to refer to, and fits the 390 px row. "Crop to receipt" is clearer but wraps.                                                                                                                                                                                     |
| A4  | Show that the starting crop was automatic         | Hint text only; a badge on the stage; different look for `apply` and model `suggest`      | Hint text only, one wording for both. It asks the user to check the edges, which is right for both, and nothing covers the photo.                                                                                                                                                                                     |
| A5  | Add `crop.start` to the crop telemetry            | Add; derive from `level`, `detector` and `seen`                                           | Add. One fixed two-value field, and it keeps the A1 measurement valid across rule changes.                                                                                                                                                                                                                            |

Superseded: U2 (decided: Reset goes), U3 (no tint; nothing needs pushing), U6 (replaced by A1). U1, U4 and U5 stand.

Mocks (static, 390 px, dark and light, not committed): A1 starts on the outline, A1b Auto crop used with focus kept,
A2 after Full image, A3 outline unsure and starting full, A4 nothing found.

---

2026-12-06. Design spec for the next build PR. Two owner reports on the capture flow:

1. Adjust corners is confusing: "there is a dotted line and then you have those crop handles, how is that working?"
2. A flash between screens: "when you capture photos and tap Done, it shows the default screen where you take photos,
   and then it presents the Adjust corners screen."

Scope: `apps/web/components/capture/` (`crop-editor.tsx`, `detected-ghost.tsx`, `review-sheet.tsx`,
`camera-sheet.tsx`), `apps/web/components/upload-panel.tsx` and `apps/web/lib/capture/edit-state.ts`. It builds on
[#351](https://github.com/bhimrazy/receipt-ocr-app/pull/351) (learned corner model): the outline on a photo now comes
from `detectStillPhoto`, which is async and can wait up to 2 s for the model. Nothing here changes which outline is
found or when a photo starts cropped. Background: [steady outline spec](../archive/plans/2026-12-06-steady-camera-outline-spec.md)
(section 8 added the dashed ghost, D3) and [crop editor plan](../archive/plans/2026-11-09-crop-edge-handles.md).

## Part 1: Use outline

### 1.1 What is wrong today

A `suggest` photo (the outline was found but not trusted to apply unseen; D4 in the steady outline spec) opens on the
full image: a solid frame with round handles at the photo's border, and the dashed ghost where the receipt was found.

| Finding                                                                                                                                                                                                   | Severity |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| The one-tap action already exists: "Reset" sets the crop to the detected outline. But it is labelled as an undo ("Reset"), with a scan icon, so nobody connects it to the dashed line. The owner did not. | High     |
| Nothing on screen says what the dashed line is. Two outlines with no legend read as a bug.                                                                                                                | High     |
| The hint ("Drag a corner or side to the edge of the receipt…") is the only guidance, so dragging four corners looks like the only way.                                                                    | Medium   |
| Reset and Full image use `disabled` once their state is reached. Activated from the keyboard, the button disables under the focus and focus drops to the page.                                            | Medium   |
| On a photo where nothing was found, Reset is disabled with no reason given.                                                                                                                               | Low      |

### 1.2 The design

- **Rename "Reset" to "Use outline".** Same action (`resetToDetected`), same slot, new icon `SquareDashed` (lucide),
  which looks like the dashed line it uses. No new control: the row stays Rotate, Use outline, Full image.
- **Emphasise it while it is offered.** While the ghost is visible, Use outline is the one useful action, so it gets
  the primary tint: `text-primary bg-primary/10 hover:bg-primary/15` on the ghost button. Rotate and Full image stay
  plain ghost buttons. Computed: 5.2:1 in light (`#036c4d` on the 10% tint over `#f7f7f8`, 4.8:1 at the 15% hover)
  and 9.0:1 in dark (8.1:1 hover).
- **A legend in the hint area.** While the ghost is visible, the hint line below the tools becomes a legend: a 20 px
  dashed swatch (`stroke-primary`, 2 px, dash 5 on 3, `aria-hidden`) and the text in section 1.4. It replaces the drag
  hint; it does not add a line.
- **Preview on hover and focus.** While Use outline is hovered or has keyboard focus, the ghost goes to full strength
  (`stroke-primary` at 100%, 2 px, band `stroke-background/80` 4 px), so the button points at its line. It returns to
  70% when the pointer or focus leaves.
- **Show the move.** After Use outline (and after Full image), the solid frame and its handles glide from the old quad
  to the new one, so the user sees the frame land on the dashed line. See 1.5.
- **No tap target on the line itself.** Tapping inside or on the ghost to use it was considered and rejected: it is
  hidden, and it collides with corner and side drags near the line.

Mocks (static, not in the repo): see [Mocks](#mocks).

### 1.3 States of the Adjust step

`offered` means `edit.detected !== null && !isDetected(edit)`, which is exactly when `DetectedGhost` draws today.

| State          | When                                                                                  | Stage                                     | Use outline       | Full image             | Hint area                |
| -------------- | ------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------- | ---------------------- | ------------------------ |
| Finding        | Photo decoding or detection running (Part 2)                                          | Photo, no dimming, frame or handles; pill | unavailable       | unavailable            | empty (height kept)      |
| Offered        | `offered`: a `suggest` photo on open, or any drag or Full image away from the outline | Solid frame, handles, dashed ghost        | available, tinted | available unless full  | Legend                   |
| On the outline | `isDetected(edit)`: an `apply` photo on open, or after Use outline                    | Frame on the outline, no ghost            | unavailable       | available              | Drag hint (today's text) |
| Nothing found  | `edit.detected === null` (`level: none`)                                              | Solid frame on the full image, no ghost   | unavailable       | unavailable while full | "Nothing found" hint     |

Rotate is available in every state but Finding. It turns the ghost with the photo (`rotateClockwise` already turns
`detected`), so Use outline works after a turn. The photo-check warning row (`warningRow`) keeps its place under the
hint in every state.

"Unavailable" means `aria-disabled="true"`, the 50% look of `disabled`, and a click that does nothing, not the
`disabled` attribute, so focus stays on the button after it is used (finding 4). Apply this to Full image too.

### 1.4 Copy

| Element                                                        | Copy                                                                                                       |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Button (visible label and accessible name)                     | Use outline                                                                                                |
| Legend (state Offered)                                         | The dashed line is the receipt we found. Tap **Use outline** to crop to it, or drag the corners.           |
| Legend, mouse (`pointer-fine:` variant)                        | The dashed line is the receipt we found. Choose **Use outline** to crop to it, or drag the corners.        |
| Hint, Nothing found                                            | We couldn't find the receipt's edges. Drag a corner or side to them, or select one and use the arrow keys. |
| Hint, On the outline                                           | Unchanged: "Drag a corner or side to the edge of the receipt, or select one and use the arrow keys."       |
| Canvas label while Offered                                     | Receipt photo. A dashed outline shows where the receipt was found.                                         |
| Announcement after Use outline                                 | Cropped to the outline.                                                                                    |
| Announcement after Full image                                  | Using the full image.                                                                                      |
| Description of Use outline, Nothing found (`aria-describedby`) | No outline was found.                                                                                      |

- Drop `aria-label="Reset to detected"`: the visible label is now the name (WCAG 2.5.3). Full image keeps its
  `aria-label="Use full image"`, which contains the visible text.
- "Outline" is the user's word for the dashed and solid lines in both the camera and this screen. Do not use
  "detected", "suggestion" or "ghost" in copy.
- "Use outline" is short enough to stay on one line in the 3-column row at 390 px (about 120 px with the icon). A
  longer translation may wrap to two lines inside the 44 px button; check at 320 px.

### 1.5 Motion

- Use outline and Full image: interpolate the displayed quad from the old corners to the new ones over 200 ms with
  `cubic-bezier(0.2, 0.8, 0.2, 1)` (the push-in curve). The edit state changes at once (so telemetry, the photo
  check and Next see the new crop); only the drawn polygon, dimming and handles follow in `requestAnimationFrame`. A
  drag that starts during the glide starts from the new quad.
- The ghost fades out over 150 ms as the frame arrives (on Use outline), and fades in over 150 ms when the crop
  leaves the outline (first drag, or Full image).
- Hover and focus preview: 150 ms opacity and stroke change.
- Reduced motion: every one of these is instant.

### 1.6 Accessibility

- Keyboard: Tab order is unchanged (corners and sides, then Rotate, Use outline, Full image). Enter or Space on Use
  outline applies it; focus stays on the button (now unavailable), and the announcement says what happened.
- Announcements go through one `aria-live="polite"` region in the review sheet, separate from the photo-warning
  region, cleared after 1 s so the same message can repeat.
- The legend is the button's description: `aria-describedby` on Use outline points to the legend paragraph while
  Offered.
- The dashed versus solid difference is not colour-only: line style, the legend, and the canvas label carry it.
- Contrast: tinted label 5.2:1 (light) and 9.0:1 (dark); legend text is `text-muted-foreground` as today; the
  ghost keeps its dark band (3:1 graphics met on white paper, per the steady outline spec).
- Tap targets: the three tools stay `min-h-11` (44 px). No horizontal overflow at 390 px.

### 1.7 Reset and undo

- **Reset goes away as a concept.** The starting edit is either the outline (`apply`) or the full image (`suggest`,
  `none`), and both are one tap: Use outline and Full image. They are each other's inverse, which is the undo for the
  common case (tap Use outline on a suggestion, then change your mind).
- **No undo history.** The one loss is a hand-adjusted crop replaced by Use outline or Full image. That costs a few
  drags, the result is on screen, and the crop editor plan scoped undo out. See decision U1.
- Rotation is not reset by either action, as today.

### 1.8 Desktop (1440)

The tools are one column in the side panel (`md:grid-cols-1`). Same order, same tint, same legend in the hint block.
No layout change.

## Part 2: no flash from camera to review

### 2.1 Cause, from the code

On Done, `CameraSheet.finish()` stops the stream and calls `onDone`. `UploadPanel.addShots` then, in one render:

1. `setCameraOpen(false)`. The camera is rendered as `{cameraOpen ? <CameraSheet … /> : null}`, so it unmounts at
   once: no exit animation, its full-screen popup and backdrop leave in the same frame.
2. `setReviewing(…)` mounts `ReviewSheet`. It is `next/dynamic` with no `loading` fallback, and nothing prefetches
   its chunk (only the camera chunk is prefetched, `prefetchCamera` on the camera button). The first time, nothing
   renders until the chunk arrives, so the upload page shows. Under `next dev` (the owner's phone test) the first
   load also compiles the chunk, so the gap is long.
3. When the sheet does mount, `FullScreen` opens with the dialog's `data-open:fade-in-0` (100 ms) on a translucent
   `bg-scrim` backdrop, so the page shows through again for about 100 ms, even with the chunk cached.

The same happens in the other direction and on a Retake: the review is `hidden` (its dialog closes with a 100 ms
fade) while the camera mounts and fades in, so the page shows between the two sheets.

Inside the review, the stage then shows "Finding the receipt…" until the photo is decoded and its edit is worked out.
With #351 `openPhoto` returns both together, so the photo itself stays hidden for the whole detection, up to 2 s
while the model loads.

### 2.2 Rule

**The incoming full-screen sheet covers the screen before the outgoing one leaves.** The upload page is never
visible between the camera and the review, in either direction.

### 2.3 Camera to review: what is visible when

| Moment                                                      | On screen                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tap Done                                                    | Camera stays. Done and the shutter become unavailable at once (a second tap does nothing). The video may freeze or go black as the stream stops; both are fine on the dark sheet.                                                                                                        |
| Same frame, review ready                                    | The review sheet mounts on top of the camera and fades in over 150 ms, ease-out, opacity only (no zoom, no slide).                                                                                                                                                                       |
| Review chunk not loaded yet                                 | Camera stays as above. After 300 ms Done shows a spinner in place of its check icon (label unchanged). The review fades in when it mounts.                                                                                                                                               |
| Fade complete                                               | The camera unmounts underneath (review's `onOpenChangeComplete(true)`; a 250 ms timer as a fallback).                                                                                                                                                                                    |
| Photo decoded                                               | The photo appears on the stage, with no frame, dimming or handles. Tools unavailable.                                                                                                                                                                                                    |
| Detection still running after 400 ms from the sheet opening | A pill at the top centre of the stage: spinner and "Finding the receipt…", same style as the camera hint (`rounded-full bg-background/80 backdrop-blur-sm px-3 py-1.5 text-sm`, inside the dark-pinned stage).                                                                           |
| Edit ready                                                  | The pill fades out over 150 ms. The overlay (dimming, frame, handles, ghost if Offered) fades in over 150 ms. An `apply` photo's frame glides from the photo's border to the outline over 200 ms (as in 1.5), so the user sees that it was cropped. The tools and the hint area fill in. |

Focus moves to the review's initial focus (Next, as today) when it opens. The camera is `inert` from the Done tap
until it unmounts.

Theme: the camera is pinned dark; the review follows the app theme. In light theme the fade goes from black to the
light sheet in 150 ms. That is acceptable; do not pin the review dark for it.

### 2.4 Review to camera (Retake) and back

- Retake: the camera mounts over the review and fades in (150 ms); the review is set `hidden` only when the camera's
  fade completes. The camera shows "Starting the camera…" as today.
- Done after a Retake: the review is already mounted, so it opens on top of the camera with the same 150 ms fade, and
  the camera unmounts when it completes. The replaced photo goes through Finding as in 2.3.
- Closing the camera with nothing taken (to the page) is not part of this report and stays as it is.

### 2.5 Build notes

- Prefetch the review chunk with the camera chunk: the same `prefetchCamera` (focus and pointer enter on the camera
  button) also calls `import("@/components/capture/review-sheet")`, and the camera calls it once when it opens. The
  camera is open for seconds before Done, so a miss is rare.
- Replace the `cameraOpen` boolean with a small state: `closed`, `open`, `leaving` (camera rendered and inert, review
  open on top) and, for Retake, `entering` (camera fading in over a still-visible review). `ReviewSheet` gets
  `hidden` only in `open`, and an `onShown` callback from `onOpenChangeComplete(true)` that moves `leaving` to
  `closed`. Keep the 250 ms fallback so a failed chunk or a missed callback never leaves the camera stuck.
- `FullScreen` needs an opt-in to fade over another sheet: `data-open:fade-in-0 duration-150 ease-out`, and no
  backdrop (the sheet under it is opaque). With reduced motion: `motion-reduce:animate-none`.
- Split `openPhoto` into its two steps for the shown photo: `setLoaded` after decode, then the edit when
  `startingEdit` resolves. Keep its cancellation rules. `CropEditor` accepts `edit: EditState | null`: with null it
  draws the canvas at rotation 0 and no overlay or handles, so the box does not move when the edit arrives (a starting
  edit always has rotation 0). The photo check and encodes keep waiting for the edit.
- Next is unchanged during Finding (it goes to Preview, which waits for the edit as today).

### 2.6 Reduced motion

The swap is a cut in one frame: the review mounts opaque and the camera unmounts in the same commit. The pill appears
and leaves without a fade; the overlay appears at once; the frame does not glide. The 400 ms delay before the pill
stays (it is about not flashing text, not motion).

### 2.7 Accessibility

- The stage has `aria-busy="true"` during Finding. The pill is not announced; the announcement below covers the wait.
- When the edit is ready, one polite announcement: `apply`: "Receipt found and cropped."; `suggest`: "Receipt found.
  Use outline to crop to it."; `none`: "Couldn't find the receipt's edges." Not repeated for a photo already shown.
- Done's spinner (chunk miss) keeps the label "Done"; add `aria-busy` to the button.

## Tests the build should add

- Unit: `cropInfo` already reports `kept` with `level: suggest` when Use outline was used, so no new telemetry field.
  This also measures how often a suggestion is accepted, which is the evidence for revisiting D4.
- E2E (`e2e/capture.spec.ts`): rename "Reset to detected" to "Use outline" (line 691); on a suggest photo, Use outline
  is enabled, its press puts the corners on the outline and keeps focus on it; with nothing found it is
  `aria-disabled`.
- E2E, transition: with the camera stubbed as in the existing capture specs, record whether the upload page's heading
  is ever visible between Done and the review's "Adjust corners" (a `MutationObserver` or polling every animation
  frame); it must not be. Run with and without `reducedMotion: "reduce"`.

## Mocks

Static HTML mocks at 390 px, dark and light, from the scratchpad of the spec session (not committed): Offered, Offered
with Use outline focused, On the outline, Finding, Nothing found. They use the real token values. The engineer's PR
carries real screenshots.

## Owner decisions

| #   | Decision                                                                                         | Options                                                                               | Recommendation                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | Undo after Use outline or Full image                                                             | None (the two buttons undo each other); one-step "Undo" for 5 s; full history         | None. The common case is already undone by the other button, and a 5 s Undo adds a timed control and focus rules for a rare loss of a few drags.          |
| U2  | Reset as a separate action                                                                       | Drop it (Use outline takes its slot); keep Reset and add Use outline as a fourth tool | Drop it. Reset and Use outline do the same thing; a fourth tool crowds the 390 px row.                                                                    |
| U3  | Emphasis on Use outline while offered                                                            | Primary tint; plain like the others                                                   | Tint. It is the one action the legend names, and it goes back to plain once used.                                                                         |
| U4  | Frame glide on Use outline, Full image and an `apply` photo opening                              | Glide 200 ms; cut                                                                     | Glide. It shows what the action did, which is the confusion the owner reported. Reduced motion cuts.                                                      |
| U5  | Show the photo during detection                                                                  | Photo with a "Finding the receipt…" pill; spinner only, as today                      | Photo with pill. The wait can reach 2 s with #351, and the photo is ready long before its outline.                                                        |
| U6  | Start a `suggest` photo on the outline instead of the full image (D4 in the steady outline spec) | Keep whole; start on the outline                                                      | Keep whole for now. Unseen photos upload with the starting edit. Revisit with the `kept`/`suggest` rate from `crop_outcome` once Use outline has shipped. |
