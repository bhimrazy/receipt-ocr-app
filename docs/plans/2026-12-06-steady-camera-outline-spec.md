# Spec: a steady live receipt outline in the camera

2026-12-06. Design spec for the build PR that moves detection into a worker, smooths the corners and adds hysteresis
to "sure". Scope: `apps/web/components/capture/camera-sheet.tsx`, the hand-off to the review sheet, and one small
addition to `crop-editor.tsx`. Background: [edge detection plan](2026-11-12-edge-detection.md) ("the live outline
flickers by construction").

> **Changed after the measurement report** (`.research/receipts/benchmarks/crop/detector-improvements.md`, section 4), as built in
> [#345](https://github.com/bhimrazy/receipt-ocr-app/pull/345):
>
> - Section 3: the values are the measured ones, as durations. Corners follow an EMA with a 489 ms time constant while the new outline
>   has IoU above 0.85 with the shown one; a different outline replaces it after 500 ms (and 2 checks); the outline hides after 500 ms of
>   misses; sure needs 750 ms of `apply` checks with the outline within 2% of where the run began, and drops after 500 ms without or when
>   the outline moves more than 2%. The dead zone and the outlier rule are gone; a dead zone of 2% stays for reduced motion.
> - Section 8: the shutter does not refine and compare. The photo is the same frame, so the live outline is used as it is. A sure outline
>   starts the photo on `apply` only if it has held still for 300 ms and one detection on the saved photo finds the same paper (IoU above
>   0.85); otherwise `suggest`. A dashed outline gives `suggest`. With no outline, the photo's own detection is used, capped at `suggest`.
> - Section 6: the hint is dropped as soon as the outline is sure, and "Hold steady" waits 1.5 s.

## 1. Critique of the current outline

What works: the outline uses the emerald accent and the dashed or solid difference for "suggest" or "apply", which
does not depend on colour alone. The camera is pinned dark like a native camera, and the overlay is `aria-hidden`.

| Finding                                                                                                                                                                                                                    | Severity | Fix in this spec                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------- |
| The outline is replaced every 250 ms and the SVG mounts and unmounts, so it jumps, blinks out on one missed check and swaps dashed and solid on single checks. It reads as broken, not as "looking".                       | High     | Smoothed corners, eased redraw, fade on loss (sections 3 and 4). |
| No dark band under the emerald line. `#34d399` on white paper or a white table is about 1.9:1, below the 3:1 for graphics (WCAG 1.4.11). The crop editor already draws a `stroke-background/80` band; the camera does not. | High     | Same band as the crop editor (section 5).                        |
| The 15% emerald fill is the same in both states and tints the paper green, so the receipt is harder to read on screen.                                                                                                     | Medium   | Fill only when sure, at 10% (section 5).                         |
| Stroke width and dash length are in video pixels (`max(w, h) / 200`, `/ 50`), so the line is thinner or thicker per camera resolution and does not match the crop editor's 2 px line.                                      | Medium   | Draw in CSS pixels (section 5).                                  |
| Nothing tells the user what dashed means or what to do.                                                                                                                                                                    | Medium   | One short hint (section 6).                                      |
| The review sheet detects again on the saved photo, so the crop offered can differ from the outline shown.                                                                                                                  | High     | Reuse the live outline (section 8).                              |
| A "suggest" outline is not visible in the crop editor: the photo opens whole and the outline only appears after "Reset".                                                                                                   | Low      | Dashed ghost of the detected outline (section 8).                |

## 2. States

| State     | Entered when                           | Outline                                     | Hint                                         |
| --------- | -------------------------------------- | ------------------------------------------- | -------------------------------------------- |
| Searching | Camera live, no outline shown          | none                                        | "Fit the whole receipt in view", after 1.5 s |
| Tracking  | An outline is shown, not sure          | dashed                                      | "Hold steady", after 1.5 s                   |
| Sure      | See the thresholds                     | solid, with fill                            | none                                         |
| Fading    | The outline has been lost (thresholds) | last style, fading out at the last position | none                                         |

"Starting the camera…" and the problem states are unchanged; no outline and no hint show in them.

## 3. Thresholds (starting values; tune on a phone)

Counts assume about 6 checks a second. If the worker's rate varies by device, use whichever is longer: the count or
the time given.

| Rule                           | Starting value                                                                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detection rate                 | 6 a second (4 to 8)                                                                                                                                                              |
| Corner smoothing across checks | Each check moves the target corners halfway to the new ones (EMA, alpha 0.5)                                                                                                     |
| Dead zone                      | A corner change under 0.4% of the frame's long side leaves the target alone (stops shimmer)                                                                                      |
| Outlier                        | A check with any corner more than 12% of the long side from the target is held back. Two in a row that agree with each other become the new target (a new receipt or a big move) |
| Enter sure                     | 3 checks in a row at `apply`, 400 ms or more, and no target corner moved more than 2% of the long side over them                                                                 |
| Leave sure                     | 3 checks in a row not at `apply` (`suggest` or none), 400 ms or more                                                                                                             |
| Lost                           | 2 checks in a row with no quad, 300 ms or more; then the outline fades                                                                                                           |

## 4. Motion

- **Following.** Each animation frame, every displayed corner moves toward its target by
  `1 - exp(-dt / 80 ms)` of the remaining distance. This is an ease-out that is independent of frame rate: about 90%
  of the way in 185 ms. Write the polygon's `points` through a ref in the frame loop; do not set React state 60 times
  a second.
- **Appearing.** The first outline fades in over 200 ms at its detected position. No scale, no grow from the centre.
- **Big moves.** When an outlier becomes the new target (two agreeing checks), do not glide across the screen: fade the
  old outline out over 120 ms and fade in at the new position over 120 ms.
- **Losing the receipt.** Hold the last position and style through the "lost" grace, then fade the opacity to 0 over
  200 ms, ease-out, at that position. No snap, no shrink, and no restyle while fading (a sure outline fades out solid).
  If a quad returns during the fade, fade back in from the current opacity and glide from the last position.
- **Sure and not sure.** Draw two stacked stroke layers (dashed and solid) and cross-fade their opacity over 150 ms,
  ease-out, in either direction; the fill fades in or out with the solid layer. Do not animate `stroke-dasharray`. No
  pulse, bounce or vibration on becoming sure.
- **Shutter.** The outline keeps tracking through the existing white flash; it is not frozen or reset by a shot.

Durations match the 150 ms fades used elsewhere in the app
([motion critique](../reviews/2026-12-05-pushed-screen-motion-critique.md)).

## 5. Look

The camera sheet is pinned `dark`, so every token below resolves to the dark theme in both app themes.

Draw the overlay in CSS pixels: an SVG over the video's `object-contain` rectangle (computed from the stage size and
the video's aspect), with a `viewBox` of that rectangle's width and height, as `crop-editor.tsx` does with its box.
Quad points map with `x * width`, `y * height`.

| Layer | Not sure (tracking)                                              | Sure                                |
| ----- | ---------------------------------------------------------------- | ----------------------------------- |
| Band  | `stroke-background/80`, 4 px, dashed 8 on 6, round joins         | `stroke-background/80`, 5 px, solid |
| Line  | `stroke-primary`, 2 px, dashed 8 on 6 (same pattern as the band) | `stroke-primary`, 3 px, solid       |
| Fill  | none                                                             | `fill-primary/10`                   |

The band is dashed with the line, so the gaps show the scene and the dashes keep a dark edge on white paper.

**Light and dark scenes.** The app theme does not change the camera; the scene brightness does.

- White receipt on a white or bright table: the band carries it (band against white about 11:1, emerald against the
  band about 5.9:1).
- Receipt on a dark table, or in low light: emerald on a near-black scene is about 10:1; the band is invisible and
  harmless.
- With the torch on, glare can wash the paper out; the band still separates the line from it.

## 6. Hint

Yes: one line, because dashed versus solid means nothing to a first-time user and the outline alone cannot say what
to do.

- **Where.** Centred at the top of the viewfinder, 12 px below the top bar, inside the video area, so it never covers
  the shutter, the tray or the Done button. `pointer-events-none`.
- **Style.** A pill: `rounded-full bg-background/80 backdrop-blur-sm px-3 py-1.5 text-sm text-foreground`, one line,
  `w-max max-w-[calc(100%-2rem)]`, wrapping to two lines if a longer translation needs it. No icon.
- **Timing.** A hint shows only after its state has lasted the time in the table in section 2, stays at least 1.5 s
  once shown (unless the outline becomes sure, which removes it), and fades in and out over 150 ms (instant with reduced motion). Changing from one hint to another
  replaces the text without a gap.

| When                                            | Copy                                    |
| ----------------------------------------------- | --------------------------------------- |
| Searching for 1.5 s                             | Fit the whole receipt in view           |
| Tracking for 1.5 s                              | Hold steady                             |
| Tracking for 4 s (still not sure though steady) | Try a darker surface behind the receipt |
| Sure                                            | no hint (the solid outline says it)     |

The third line exists because the main reason a steady outline stays unsure is a light receipt on a light surface,
which the [edge detection plan](2026-11-12-edge-detection.md) names as the hard case. "Hold steady" would be wrong
advice there. See decision D2.

## 7. Reduced motion

With `prefers-reduced-motion: reduce`:

- No position easing: the outline moves straight to the smoothed target on each check. Smoothing, the outlier rule and
  the sure hysteresis stay; they are about data, not motion.
- Raise the dead zone to 2% of the long side, so the outline does not step six times a second on a held phone.
- Fades (appear, lose, sure cross-fade, hint) are instant, as `motion-reduce:transition-none` does elsewhere in the
  camera.

## 8. Shutter, review and crop

At the shutter, take the smoothed target quad (not the mid-glide display) and the sure state, then refine once on the
captured photo. "Agrees" below means every corner of the refined quad is within 3% of the long side of the live quad.

| Live state at the shutter | Refined result                     | Starting edit (`detected`, `level`)           | What the review shows                                 |
| ------------------------- | ---------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| Sure                      | agrees                             | refined quad, `apply`                         | Starts cropped, as today for `apply`                  |
| Sure                      | no quad                            | live quad, `apply`                            | Starts cropped to what was shown                      |
| Sure                      | disagrees (phone moved at the tap) | live quad, `suggest`                          | Starts whole; Reset offers the outline that was shown |
| Tracking                  | agrees                             | refined quad, `suggest`                       | Starts whole; Reset offers it                         |
| Tracking                  | no quad or disagrees               | live quad, `suggest`                          | As above                                              |
| Searching                 | any                                | today's `detectOnBitmap`, capped at `suggest` | Starts whole; Reset offers it if found                |

Rules behind the table: a crop the user did not see as solid never starts applied (photos nobody opens upload with
the starting edit), and refinement never upgrades a level. Library and camera-app photos keep today's path.

**Crop editor addition.** When `edit.detected` exists and the current quad is not it (a `suggest` photo starts on the
full frame), draw the detected outline as a ghost behind the handles: `stroke-primary/70`, 1.5 px, dashed 8 on 6, on
a `stroke-background/60` 3 px band, no fill. It is the same dashed "suggestion" as the camera, and shows what Reset
will do. Hide it once the quad equals `detected`. `aria-hidden`, like the existing overlay. See decision D3.

No new copy in the review sheet. "Reset" and its label "Reset to detected" stay.

## 9. Accessibility

- The overlay stays `aria-hidden`. State reaches screen readers through one visually hidden `aria-live="polite"`
  region carrying the hint text, plus "Receipt found" when entering sure. Announce a state only after it has held for
  1 s, and the same message at most once every 5 s, so a wavering outline does not chatter. Do not announce "lost".
- Sure is never colour-only: dashed versus solid line, fill, and the hint disappearing.
- Contrast: line on band about 5.9:1, band on white paper about 11:1 (1.4.11 met). Hint text `#e4e4e7` on
  `background/80` over a white scene is about 8.9:1 (1.4.3 met).
- The hysteresis caps sure or not-sure changes well under three a second, so nothing flashes (2.3.1).
- No new controls; focus order (shutter first), tap targets and the 390 px layout are unchanged. The pill must not
  overflow at 390 px.

## 10. Auto-capture (follow-up, not this PR)

I would want it later, off by default at first, once the outline above has been used on real receipts and the rate
of sure-but-wrong outlines is measured (an auto shot of a wrong crop uploads unseen). How it should look:

- A toggle in the top bar, `aria-pressed`, label "Auto", 44 px target, next to the torch.
- When on and sure for 500 ms, an emerald ring fills around the shutter's rim over 800 ms; moving (leaving sure)
  empties it at once. When full, it fires the normal shutter and flash. Reduced motion: no ring; the hint reads
  "Taking the photo…" for the same 800 ms.
- After an auto shot, the next one waits until the outline is lost or the target moves more than 25%, so one
  receipt is not shot twice. The batch limit stops it like the shutter.
- Announce "Photo taken" through the same live region.

## 11. Owner decisions

| #   | Decision                                                            | Options                                        | Recommendation                                                                                                                                                               |
| --- | ------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Hint text in the viewfinder                                         | None; one line as in section 6                 | One line. The outline alone does not say what to do, and the cost is one pill.                                                                                               |
| D2  | The "Try a darker surface behind the receipt" line after 4 s unsure | Include; leave it out                          | Include. It is the most common cause of a steady unsure outline, and the advice is true for this detector. Drop it if a better detector removes the white-on-white weakness. |
| D3  | Dashed ghost of a suggested outline in the crop editor              | Add now; later; never                          | Add in this PR. Small, and it makes the camera's dashed outline and the review agree.                                                                                        |
| D4  | A shot taken while the outline was dashed                           | Start whole with Reset (as now); start cropped | Start whole. Unopened photos upload with the starting edit, so precision matters more than recall.                                                                           |
| D5  | Auto-capture                                                        | Next PR, off by default; never                 | Next PR, off by default, after measuring sure-but-wrong crops with the existing `crop_outcome` events.                                                                       |
