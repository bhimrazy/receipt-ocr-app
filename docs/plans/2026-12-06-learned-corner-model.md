# Spec: the learned corner model in the live camera, gated by agreement

2026-12-06. Build spec for one PR that adds DocCornerNet LEAN (a 1.8 MB ONNX corner model) to the camera's outline
worker and to the review sheet's starting crop. The classical detector (`detectQuad`, v2) stays, as the second
opinion and as the fallback. Builds on the [steady outline](../archive/plans/2026-12-06-steady-camera-outline-spec.md) (#345).

Evidence: the local evaluation of the stock model on 364 real photos (private research notes, decisions 56 to 61).
The weights are MIT (decision 60).

> **Changed during the build** (owner requirements on the download, 2026-12-06), as built:
>
> - Loading: the camera never waits. The runtime chunk loads in the worker after the first frame, the model at low
>   fetch priority. A touch device on Wi-Fi, Ethernet or `4g` without Save-Data prefetches both files in idle time on
>   the upload page; Safari (no `navigator.connection`) and desktops never prefetch.
> - Caching: besides the year-long `immutable` HTTP cache, the service worker keeps the model files and the runtime
>   binary in `receiptocr-models-v1`, cache-first, evicting an older runtime hash and unlisted models.
> - One runtime binary for OCR, the corner model and the prefetch (`ortWasmUrl()`); no `.mjs` or other WASM variant
>   is fetched.
> - The shared worker, and with it the session, is freed 30 s after the camera and the review sheet let go.
> - Owner decisions L1 to L3 below were taken with the recommended defaults (L4 deferred), pending the owner's phone
>   test.
> - **L2 amended (owner, 2026-12-06):** no extra load on desktop. Library photos use the model only on a
>   touch-capable device, or where the service worker already holds it; elsewhere the classical detector decides alone.
> - After review: a stalled worker is restarted once, a stalled still photo fails alone (since 2026-12-30 it also drops
>   the worker, and the photo uses the classical detection), and prefetch also needs the
>   connection not to be cellular.
> - **L4 built (2026-12-30):** the outline and the crop sit 2% outside the found edges, whether or not the detectors
>   agree ([measured](../architecture/vision.md#the-corner-model-gate)).
> - **Prefetch removed (2026-12-30):** the files load only when the camera opens or a photo needs them.
> - After the owner's phone test (a motion-blurred hand-held frame drew v2's huge outline over the hand): once the
>   model is loaded, the outline only ever comes from it. An unsure answer (score under 0.5, a bad quad, or none)
>   gives no outline, so the stabiliser holds the last model outline through its 500 ms miss grace and fades it.
>   v2 still feeds the agreement. Before the model is ready, or when it failed or is off, v2 drives the outline as
>   before.
> - Measured on a local production build: see [ocr-local](../architecture/ocr-local.md#loading-and-caching).

## Why

On real photos the model's outline is right (IoU 0.9 or more with the hand-drawn paper) on 68% of photos, against
50% for v2. Bad outlines (IoU under 0.7) fall from 90 to 29 of 364. It also wins on our own 62 phone photos, which
are not in its training data (mean IoU 0.940 against 0.878). It costs 6.8 ms on one WASM thread on a Mac, in Bun
and in headless Chromium.

The owner's phone test of #345 showed the classical detector's failure modes: a receipt merged with white paper
under it, part of a receipt cut off by a shadow, a huge outline around the hand and background when the receipt is
held, and "sure" almost never reached. These are the cases a learned model handles and a light-blob detector cannot.

The model's own score cannot gate a crop: it is above 0.999 on 356 of 364 real photos, wrong ones included (AUC
0.68 for "IoU 0.9 or more"). Agreement with v2 can.

## The gate

Both detectors look at the same frame. The model gives the outline; v2 says whether to trust it.

| Model output                                                                                                            | Outline shown                       | Level                             |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------- |
| Not loaded, loading, failed, or switched off                                                                            | v2's, as today                      | v2's, as today (`apply` possible) |
| Score under 0.5 ("no document"), or a quad that is not convex or covers under 5% of the frame, or no answer once loaded | none (changed after the phone test) | `none`                            |
| Valid quad, and IoU with v2's quad is 0.9 or more                                                                       | the model's                         | `apply`                           |
| Valid quad, v2 found nothing or disagrees                                                                               | the model's                         | `suggest`                         |

- The stabiliser is unchanged. It smooths whichever quad the gate passes, and "sure" still needs 750 ms of `apply`
  checks with the outline within 2%. So in the camera, solid means the two detectors agreed for 750 ms in a row.
- The #345 shutter rules stay: a sure outline gives `apply` only if it has also held still for 300 ms and the saved
  photo passes the veto. With the model, the veto is the same gate on the saved photo: its gated quad matches the
  live outline (IoU above 0.85) and its level is `apply`. Without the model it is #345's rule (v2's quad on the photo
  matches the live outline).
- Photos in the review sheet (camera photos with no live outline, and library picks) start from the gated detection
  of the photo: `apply` only where the two agree.
- With the model on, v2 alone never gives `apply`. Today's v2 `apply` is rare (2% to 7% of real photos) and was
  right 13 of 13 times on these sets, but it is not needed: the model agreed on all 13 (IoU 0.978 or more).
- A low score hides the outline (changed after the phone test). The lowest score on a real receipt photo was 0.53, so
  this should be rare on receipts.

### The threshold: IoU 0.9 between the two quads

Set in decision 58 before this build, from the same 364 photos. Precision is the share of passing photos whose
model quad has IoU 0.9 or more with the hand-drawn truth; harmful is IoU under 0.7.

| Agreement IoU | Passing (of 364) | Precise       | Harmful | Lowest IoU | Own photos passing (of 62) | Own precise |
| ------------- | ---------------- | ------------- | ------- | ---------- | -------------------------- | ----------- |
| 0.80          | 223 (61%)        | 183 (82%)     | 2       | 0.64       | 50                         | 44          |
| 0.85          | 188 (52%)        | 165 (88%)     | 0       | 0.79       | 44                         | 41          |
| **0.90**      | **154 (42%)**    | **142 (92%)** | **0**   | **0.80**   | **38**                     | **37**      |
| 0.92          | 142 (39%)        | 134 (94%)     | 0       | 0.81       | 37                         | 36          |
| 0.94          | 123 (34%)        | 119 (97%)     | 0       | 0.82       | 35                         | 34          |
| 0.95          | 109 (30%)        | 107 (98%)     | 0       | 0.86       | 31                         | 30          |

- Harm starts below 0.85, so 0.9 keeps a margin and passes 42% of photos, against 4% (13 of 364) that v2 applies
  today. Every passing photo at 0.9 has an outline at IoU 0.80 or more.
- The 12 imprecise passes are near misses (IoU 0.80 to 0.90), mostly a few pixels loose at the model's 224 px input.
  On our own photos 1 of 38 is imprecise (IoU 0.86).
- On the live camera, "sure" needs agreement on every check for 750 ms, so it is stricter than one photo.
- The PR's eval script re-scores this on the current v2 and reports per set; the numbers in the PR come from public
  sets only.

## Where the code lives

| Piece                                                                                                                                                                                   | Where                                                                                                | Why                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The gate (`gateDetections`, `AGREE_IOU`), corner ordering                                                                                                                               | `packages/vision` (`detect/gate.ts`)                                                                 | Model-agnostic geometry over two quads: any second detector, or a retrained model, uses it unchanged. Stays dependency-free.                                          |
| Model descriptor (file, bytes, SHA-256, licence), preprocessing (224 x 224 RGBA to NHWC float32, ImageNet normalisation), output decoding (8 numbers to an ordered quad, sigmoid score) | `packages/ocr-local` (`src/corners/model.ts`), pure                                                  | Model-specific, and ocr-local is where on-device model descriptors, `fetchVerified` and the pinned `onnxruntime-web` already live. Testable without WASM.             |
| Session creation and one inference call                                                                                                                                                 | `packages/ocr-local` (`src/corners/runtime.ts`), the only file importing ONNX Runtime for this model | Reuses the same pinned `onnxruntime-web` 1.31.1, the same `onnxruntime-web/wasm` entry and the same one-thread, no-proxy setup. No second runtime, no new dependency. |
| Worker: v2 plus the model on each frame                                                                                                                                                 | `apps/web/lib/capture/outline.worker.ts`                                                             | The existing outline worker. The model runtime is a dynamic `import()` inside it, so the first checks run v2 at once and ONNX Runtime loads in the background.        |
| Client: frames to the worker, still photos, fallback                                                                                                                                    | `apps/web/lib/capture/outline-detector.ts`                                                           | The existing client gains a request id per message and a call for still photos.                                                                                       |
| Offline eval                                                                                                                                                                            | `packages/ocr-local/bench/corners.ts` (`bun run bench:corners`)                                      | Next to the OCR bench, the one package that already depends on `onnxruntime-web`; `packages/bench` would need a second copy of that dependency.                       |

A new package for one small model would be a second home for the same runtime setup. The package keeps its name;
its architecture page says it holds the on-device models, OCR and corners.

## Loading

- **When.** The worker loads the model on the first frame that asks for it, which the camera sends as soon as it
  starts, and the review sheet on its first photo. Until it is ready, every check runs v2 alone, exactly as today.
- **What downloads.** `onnxruntime-web`'s `ort-wasm-simd-threaded.wasm` (14.85 MB raw, 3.45 MB with brotli on
  Vercel as measured on 2026-12-04; the same hashed `/_next/static/media/` file the receipt-to-CSV page uses, so one
  cached copy serves both) and the model (1,823,651 bytes raw, about 1.6 MB with brotli). Plus the runtime's JS glue
  in a worker chunk. A camera user who has not used the receipt-to-CSV page downloads about 5 MB more, once. Exact
  figures from the build output go in the PR.
- **Where from.** The model is committed under `apps/web/public/ocr/doccornernet-lean-0.2.0-1c936ca/model.onnx`, with
  the upstream MIT `LICENSE` and a `NOTICE` (source, commit, file hash) next to it. The `/ocr/:path*` rule already
  serves those paths `immutable` for a year and the LICENSE and NOTICE as plain text; `.gitattributes` and
  `.prettierignore` already keep the folder byte for byte. A new model gets a new path.
- **Integrity.** `fetchVerified` checks the SHA-256 (refetch once past the HTTP cache, then refuse), as for the OCR
  models. The WASM is fetched by ONNX Runtime itself (streaming compile; the worker keeps no copy of the 14.8 MB
  buffer, unlike the OCR worker, which fetches it for a progress bar this feature does not need).
- **When not.** The model is skipped, and v2 runs alone, when `unsupportedReason()` is not null (no WASM SIMD, no
  `OffscreenCanvas`, no module worker, no SubtleCrypto) or when the browser asks to save data
  (`navigator.connection.saveData`).
- **Failure.** A failed fetch, checksum, session or inference marks the model failed for that worker's life; every
  later check uses v2 alone with today's levels. A worker that crashes or stalls is dropped as today, and checks move to
  the page thread (v2 only).
- **Memory.** One more ONNX Runtime instance in the outline worker (the OCR worker is on another page). The model's
  weights are 1.8 MB; the WASM heap for a 224 px input is small next to the runtime's own code.

## Per tick

- 6 checks a second (167 ms). A check that is still running makes the next tick skip, as today; nothing queues.
- Each check: the page makes two small bitmaps from the video, `createImageBitmap` at v2's size (256 px long side)
  and at 224 x 224 for the model (stretched, no letterbox, as the model was trained), and transfers both.
  The worker runs v2, then the model when it is ready, and replies with both results. The page applies the gate.
- Changed on 2026-12-30: each check reads the video once, at v2's size, and the worker stretches that frame to 224 x 224.
  Reading a full-sensor stream twice, six times a second, was the likeliest load behind a phone losing its picture. On
  the four corner sets (440 photos, `bun run bench:corners --live`) the model's clearly wrong outlines (IoU under 0.7)
  went from 30 to 19 and no harmful crop was applied, before or after.
- Cost on the Mac: v2 about 4 ms, model 6.8 ms plus under 2 ms to draw and normalise. A phone is likely 3 to 5 times
  slower: about 35 to 60 ms of a 167 ms tick, off the main thread. The PR reports measured worker timings from a
  desktop browser; phone timings come from the owner's test.

## Still photos (review sheet)

The review sheet's starting crop becomes asynchronous: v2 runs on the page as today (`detectOnBitmap`), and the
worker returns the model's corners for a 224 x 224 copy. The gate combines them. If the model is still loading, a
still waits for it for at most 2 s from the start of the load, then uses v2 alone. A shared worker serves the camera
and the review sheet, so photos from the camera find the model warm; it closes 30 s after the last user lets go.

The background photo checks and the upload of photos nobody opened use the same gated detection, so an unopened
photo uploads with the crop it would have started on.

## Precompute

- Nothing is precomputed at build time. The ImageNet normalisation is three lookup tables of 256 entries per
  channel, built on the first frame (under 1 ms, no allocation per frame beyond the input tensor).
- The `.ort` form of the model is not used: the `.onnx` is the file the evaluation scored, gives identical outputs,
  and is 100 KB smaller. ONNX Runtime optimises it once at session creation.
- No per-photo precompute ahead of review: a photo's starting crop is detected when it is opened, checked in the
  background, or uploaded unopened, and kept as its edit from then on.
- The files themselves are not fetched ahead either (the idle-time prefetch was removed on 2026-12-30).

## Telemetry

One new field, no image data and no coordinates: `crop.detector` on the upload event, `model` when the photo's
starting crop came through the gate and `classical` when v2 alone decided (model off, failed or not ready). Source:
the client, checked against our own values like the other crop fields. No PII. With `crop.outcome` and
`crop.level` it measures how often an `apply` from the gate is kept, adjusted or dropped, which decides
auto-capture (D5 of the steady-outline spec). No per-frame or load-time events.

Added after review: `crop.fallback`, present when v2 alone decided, says why: `not_loaded` (loading or timed out),
`failed`, `unsupported`, `save_data` or `desktop`. A fixed list, checked on the server like the other crop fields; no
PII. Later also `off` (the build-time switch), `crashed` (loading it ended the page on an earlier visit) and
`worker_lost` (the worker stopped answering, so the model is out though it never failed itself).

## Tests

- Gate: each row of the gate table; the 0.9 boundary; a non-convex or tiny model quad; corner order mapping (a
  model quad starting at any corner comes back top-left first and clockwise).
- Preprocessing against a fixed fixture: a 224 x 224 RGBA image of known pixels gives the expected NHWC floats at
  known indices; a wrong size throws. Output decoding: sigmoid, clamping to the frame, order.
- Client: request ids keep camera ticks and still photos apart; a still waits for the model at most the budget;
  model failure falls back to v2 with today's levels; existing worker stall and error tests stay.
- Starting detection: the veto with the model (gated level and quad match) and without (unchanged #345 rule).
- The offline eval (`bun run bench:corners --set express|roboflow|smartdoc|labels --dir <path>`) prints v2, model
  and gate per set, with coverage, precision, harmful and timings. Data paths are arguments; nothing private is in
  the repo, and per-photo output is written only where `--out` points.

## Not in this PR

- Growing the applied crop by about 2% at agreement. On the agreeing photos it would lift "keeps 97% of the paper"
  a lot (Express 10 to 5 misses, own 7 to 3) at a small IoU cost. It changes what the outline shows, so it is a
  decision (below), not part of the gate.
- A smaller custom ONNX Runtime build (scanic ships one at 1.5 MB). It would be a second runtime binary built by a
  third party; a build of our own from source is a later option if the 3.45 MB matters.
- A retrained, licence-clean model with a corner-error output (decision 58). The gate is model-agnostic, so a
  retrained model drops in as a new descriptor.

## Owner decisions

| #   | Decision                                    | Options                                                                                      | Recommendation                                                                                                                |
| --- | ------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| L1  | Extra one-time download for camera users    | Accept about 5 MB (cached a year); load only after N seconds unsure; build a smaller runtime | Accept. It downloads in the background while v2 runs, is skipped under Save-Data, and is shared with the receipt-to-CSV page. |
| L2  | The gate for library picks too              | Camera only; every photo in the review sheet                                                 | Every photo. The same evidence applies to any photo, and one rule is simpler.                                                 |
| L3  | Agreement threshold                         | 0.85; 0.9; 0.94                                                                              | 0.9: no harmful photo from 0.85 up, and it was fixed before the build. Revisit with `crop.detector` data.                     |
| L4  | Grow the applied crop about 2% at agreement | No; yes, outline and crop together                                                           | Not now. Measure kept and adjusted rates first.                                                                               |
