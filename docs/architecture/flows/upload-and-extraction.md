# Upload, extraction and result

What happens from the moment a user picks a receipt file to the moment its rows appear. This is the main flow of the
product; most other pages describe a part of it.

## Contents

- [Overview](#overview)
- [1. In the browser](#1-in-the-browser)
- [2. Instant mode](#2-instant-mode)
- [3. Queued mode](#3-queued-mode)
- [Idempotent uploads](#idempotent-uploads)
- [4. Inside extraction: the fallback chain](#4-inside-extraction-the-fallback-chain)
- [5. What the ledger records](#5-what-the-ledger-records)
- [6. Showing the result](#6-showing-the-result)
- [Failure cases](#failure-cases)

## Overview

The work is split into two stages in [`pipeline.ts`](../../../packages/core/src/pipeline.ts):

1. **Ingest** (`ingestUpload`), always inside the request: validate the bytes, refuse a file the workspace's storage
   can't hold, store the file, then in one transaction under the quota locks check the quota and the storage again
   and insert the receipt (with `file_bytes` and `file_meta`), its first round and its `receipt.extract` job.
2. **Extract**, as that job ([Background jobs](jobs.md)): each attempt (`runExtraction`) loads the file by receipt
   id, runs the model chain and writes the result, or records its calls and leaves the job to retry. Only a dead job
   marks the receipt failed.

The two upload modes differ only in when the job first runs.

| Mode      | Used by                                     | First attempt runs                                                       | Response                                                           |
| --------- | ------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `instant` | "Read" on a single file in the upload panel | In the request, before responding (priority 0 Pro, 1 Free)               | `200` `completed` or `failed`; `202` `processing` while it retries |
| `queued`  | "Read N receipts" on several files          | In Next.js `after()`, once the response is sent (priority 4 Pro, 5 Free) | `202` with `status: processing`                                    |

The route has `maxDuration = 300` so its `after()` drain can wait out the job's backoff. If it is cut short, a poll or
the [cron drain](jobs.md#who-runs-the-queue) runs the same job.

## 1. In the browser

[`components/upload-panel.tsx`](../../../apps/web/components/upload-panel.tsx), the capture modules in
[`components/capture`](../../../apps/web/components/capture) and [`lib/capture`](../../../apps/web/lib/capture), and
[`lib/upload-prep.ts`](../../../apps/web/lib/upload-prep.ts):

```mermaid
flowchart LR
  cam["In-app camera<br/>(getUserMedia)"] --> tray["Photos taken<br/>(latest shown)"]
  fallback["Camera app<br/>(input capture)"] --> review
  pick["File picker,<br/>drop, share"] -->|photos| review
  pick -->|PDFs| prep
  tray -->|Done| review["Review: Preview (cropped and turned upright),<br/>filter, size, delete; Crop for corners and rotate"]
  review -->|"rendered canvas"| prep["encodeUpload<br/>(size by shape, quality ladder)"]
  prep --> queue["Batch queue<br/>2 at a time"]
  queue -->|"POST /api/receipts"| server[(Server)]
```

- Files are checked for an accepted type (JPEG, PNG, WebP, HEIC/HEIF, PDF). One batch (camera photos plus picked
  files) holds up to the plan's `batchMax` (10 by default, set in Admin → Settings); picking more keeps the first ones
  and says so. The server still applies the per-minute and daily limits to each upload.
- **Camera.** Asks for the back camera at 2560x1920 (4:3, turned with the phone), about what an upload keeps; a phone
  may give another size. Full screen, with a torch toggle when the track
  supports one. A small copy of the frame is checked for the receipt outline six times a second in a module worker
  (`createImageBitmap` shrinks it, `detectQuad` runs on an `OffscreenCanvas`; one frame at a time, and the page itself
  runs the check where the browser has no worker or `OffscreenCanvas`). Once the worker has loaded the DocCornerNet
  corner model ([ocr-local](../ocr-local.md#corner-model), in the background after the first frame), it also
  looks at the same small frame, and `gateDetections` makes the model's quad the outline, solid only where `detectQuad`
  agrees ([gate](../vision.md#the-corner-model-gate)). `createStabiliser` smooths those checks into one
  steady outline with hysteresis on "sure", and the viewfinder eases a dashed (not sure) or solid (sure) outline toward
  it every animation frame, with a one-line hint. The shutter hands the review sheet that outline,
  unless the frame it was last found in is more than half a second old. The saved photo is
  always detected again: a solid outline becomes its crop if the photo shows the same paper and passes the same gate;
  otherwise the photo's own detection is used, as unsure (see Review), so an outline left behind by a moved phone is never applied; see the
  [design spec](../../archive/plans/2026-12-06-steady-camera-outline-spec.md) and the
  [corner model plan](../../plans/2026-12-06-learned-corner-model.md). The stream stops on close, when the page is hidden and when the panel unmounts. When the phone
  interrupts the camera (the track is muted and the picture goes black), the sheet shows "Starting the camera…" and
  blocks the shutter; the stream is attached again when it returns, or reopened once after 3 s (`watchTrack`). A video
  with no frame only misses that outline check, and the worker stays. `takePhoto` is the one place a photo is taken: it
  reads the frame right after the flash is on screen and also makes the small copy shown beside the shutter; only the
  latest photo shows there, so the viewfinder never changes size.
  A frame that is all black (an iPhone can give one just after the camera opens) or all one colour is read again up to
  twice, without the viewfinder's outline, which is older by then; after that the sheet says
  "Camera not ready, try again" instead of saving it. `framePoster` keeps a 480 px copy of the whole frame, which stands
  in for the photo until the review has decoded it, and for the camera's picture between Done and the review. Outline
  checks wait meanwhile, and the hint is taken away at the tap (its rules are in `lib/capture/outline-hint.ts`).
  Without getUserMedia
  (plain HTTP, old browsers) or when access is blocked, "Take photos" falls back to the phone's camera app through
  `<input capture>`. The camera is touch-only: "Take photos" and `?capture=1` apply on `(pointer: coarse)` devices and viewports under `md`, never on fine-pointer desktops, even with a webcam.
- **Review.** Every photo opens here before upload. The sheet opens on Preview, the receipt as it will upload; Crop, a button
  under the picture, opens the corners. The strip of thumbnails moves between photos in both. `detectQuad` ([`packages/vision`](../vision.md)) finds the receipt on a 256 px copy
  (Otsu thresholds on luma and on a paper channel that sinks coloured tables, largest component of each mask, convex
  hull, four corners, best-ranked candidate), the corner model's answer for a 224 px copy comes from the shared
  outline worker (waiting at most 2 s from the start of a load, then going without; on a device without touch only
  if the model is already cached), and `gateDetections` decides:
  a photo is cropped to the outline when the two agree (`apply`). When they
  don't (`suggest`), or nothing is found, the photo stays whole. It uploads the same whether or not anyone opened it.
  The outline, in the camera and here, sits 2% outside the edges found, so a slightly tight detection
  doesn't cut characters ([crop margin](../vision.md#the-corner-model-gate)).
  - _Upright_: on a touch device (`(pointer: coarse)`, not Save-Data, a browser that can run on-device OCR), the
    sheet sends a 1,024 px copy of each photo to the on-device OCR worker, one at a time, the shown photo first
    ([upright check](../ocr-local.md#upright-check)). The photo shows as taken at once, and its crop waits
    up to 1.5 s for the answer; a sure answer turns the photo upright as the crop appears. A later answer still turns it if nobody has touched
    it and Upload hasn't started. A photo nobody opened waits up to 4 s at Upload. Unsure, failed or too late: the
    photo stays as taken, and Rotate turns it by hand. A desktop downloads nothing for it.
  - _Photo check_: once a photo is shown, and again about 300 ms after a crop or turn settles, `checkPhoto`
    ([`packages/vision`](../vision.md)) reads the crop box when the browser is idle and the hint block shows, in place of its usual text, one amber
    line for the worst issue (dark, glare or washed out; blur is measured but not shown yet), with a Retake button for in-app camera photos.
    Retake reopens the camera for one photo, which goes straight back to Preview in the old one's place.
    It never blocks Upload; a warned photo gets a warning mark on its thumbnail, in place of the crop mark if it has both.
  - _Not cropped_: a photo that starts whole says so in an amber row under the filters and with a mark on its
    thumbnail (`isUncropped`). Upload is never blocked. Photos nobody has opened are marked by the background check,
    which works out the same kind of edit as Upload but from a 1,024 px copy, so close calls can differ. When there is
    an outline we weren't sure of (`guessOf`), Preview draws it on the whole photo and the row offers "Use this crop";
    after that the row offers Undo, which goes back to the whole photo. A photo warning takes the row first, and keeps
    that button unless it needs the place for Retake.
  - _Preview_: the crop warped straight (`packages/vision` solves the homography and warps the pixels) at up to 1.5
    MP, with the four filters (Original, Enhance, Greyscale, B&W; Enhance is the default when a receipt was found, and
    a filter picked on one photo changes only that photo, then is what the next batch starts with) applied after the
    warp. The filter thumbnails are of the same flattened page. About 400 ms after the last change, the edit is
    rendered once at full size and the real upload is encoded from it: the chosen size first, then the other options,
    so the picker shows real bytes. The preview then shows that file, and tapping it opens the full-size view of that
    file: full screen on phones, the stage on desktop (so the size picker stays beside it). It opens at Fit, or for a
    long receipt (height ÷ width ≥ 2) at its width, capped at 100%, from the top, and zooms freely from Fit to 400%
    (100% is one image pixel per CSS pixel) by pinch, Ctrl/Cmd + wheel, click or double-tap, the `−` · readout · `+`
    pill or the keys; drag, wheel and arrows pan within bounds (the maths is `apps/web/lib/capture/zoom.ts`). It is
    captioned from the file itself ("Uploads as 1000 × 2163 px · 241 KB JPEG"); a size change keeps the last image
    until the new file decodes. The row under the picture names the upload size, whose picker lists each option's
    pixels and bytes, and holds Rotate and Crop. "Upload" sends the files already made and encodes any photo that
    wasn't previewed; it waits for the shown photo's crop. While the files are being prepared nothing in the batch can
    be deleted, retaken, changed or discarded, and leaving the page with the browser's Back stops the upload.
  - _Crop_: the whole photo with the crop outline. Corners drag with pointer events (a circular loupe at 2.8x, drawn
    from the canvas already on screen, shows the exact point above the finger) or move with arrow keys. The handle in
    the middle of each side moves that whole side, its corners sliding along the neighbouring sides so every angle is
    kept (`slideEdge` in `lib/capture/edges.ts`); a drag stops at the image border or where corners would get too
    close, rather than freezing. Rotate turns in quarter turns; Auto crop puts the crop back on the receipt we found
    and Whole photo on the whole photo; the frame glides there in 200 ms. While the outline is being worked out the
    photo shows without a frame, with "Finding the receipt…" after 400 ms. Done, the back arrow and Escape return to
    Preview; the corners stay on screen until the new preview is drawn. For an outline we weren't sure of, the frame
    starts on it as a draft: only Done or a moved handle saves it (`settled` on the edit), and leaving any other way,
    or Escape during a drag, keeps the photo whole. A frame dragged out to the whole photo stays there.
  - State (corners, rotation, filter) is kept per photo; a photo is decoded while it is shown. On a switch the stage shows
    the selected photo at once: its finished upload file if there is one, else its small crop from the strip, else its
    poster, until the photo is decoded. Escape or the back arrow goes from Crop to Preview, then asks to discard. The stage
    is a fixed box, so no action moves the controls around it, and the thumbnails, errors and Upload are pinned below the
    part that may scroll; on phones down to 375 x 548 nothing needs to (the e2e suite measures both).
- Photos over 16 MP are decoded straight to 16 MP (`createImageBitmap` resize, size read from the header first), and
  every canvas is released (`width = height = 0`) as soon as its pixels are used, to stay within iOS canvas memory.
- Each photo's edit is rendered to a canvas (straightened at up to 6 MP, so the downscale to the upload size averages
  pixels instead of aliasing thin print) and encoded from it directly, with no intermediate JPEG. If the browser can't
  decode a photo, the original goes through `prepareFile`. If it decodes but the edit can't be rendered or encoded, an
  edited photo is held back with an error on it (sending the original would drop the crop, rotation and filter); an
  unedited one goes as it is. A photo still over the hard cap is held back too. Photos and frames stay on the device
  until upload.
- Every image the browser can decode is oriented, sized and re-encoded as JPEG by `encodeUpload`. The size depends only
  on the photo's shape and the chosen option, never on how well it compresses: **Compact** fits 0.6 MP with the
  short edge kept at 600 px, **Small** 1 MP with 800 px, **Standard** (the default) 2 MP with 1,000 px, **Sharpest**
  the most Claude reads natively. Options that come out the same size for a photo are offered once. All four stay within 2,576 px on the long edge and 4,784 patches of 28 x 28 px, and nothing is upscaled. A receipt
  longer than 1:2.6 (`LONG_RECEIPT_RATIO`) can't keep Standard's width inside that long edge, so it goes at Sharpest
  with no choice offered. Encoding follows one config, `ENCODING` in
  [`lib/upload-encoding.ts`](../../../apps/web/lib/upload-encoding.ts): JPEG at 0.80, then 0.72, then 0.65 (the floor
  for thin print), keeping the first encode under the option's target (350 KB Compact, 500 KB Small, 700 KB Standard,
  1 MB Sharpest). Past the ladder anything up to the 1.5 MB hard cap is sent. Over it, the photo is encoded once more at
  Small's size
  at 0.72, and refused with an error if it is still over. A non-JPEG from the canvas (Safari returns PNG for types it
  can't write) counts as a failed encode. This removes camera metadata (including GPS) and keeps the body far under
  Vercel's 4.5 MB limit. A successful re-encode always replaces the original, so its metadata is gone. PDFs, images
  the browser can't decode (HEIC outside Safari) and images whose encode fails (for example a phone out of canvas
  memory) are sent unchanged, metadata included; stripping those on the server is a known follow-up.
- In the review sheet's Preview step the size line ("W × H px · N KB · Change", every number in a fixed-width slot)
  opens a choice for the batch, remembered for the session (a 2 x 2 grid on phones, one row from `sm`, a list on
  desktop). The ids sent as `size_choice` keep their earlier meaning so history compares: `compact` is Compact (added
  2026-11-09), `smaller` Small, `recommended` Standard, `larger` Sharpest (and every long receipt). The
  upload also carries its quality step, encode count, filter and whether it was rescued, and the server reads the
  file's pixel size from its header, so the `receipt.upload` wide event has bytes per pixel from real phones. A reviewed
  photo also carries `crop_outcome` (`kept`, `adjusted`, `full_image`, `manual` for a hand-drawn crop where detection
  found nothing, or `none`), `crop_level` (the detector's `apply`, `suggest` or `none`), `crop_seen` (the photo was open
  in the review sheet, so the outcome is a choice and not a default), `crop_source` (`camera`, `camera_app` for the
  phone's camera app, or `library`), `crop_start` (`outline` or `full`: the quad the photo started on), `crop_detector` (`model` when the corner model's gate set the level,
  `classical` when `detectQuad` alone did) and `crop_fallback` (why the model had no part: `off`, `not_loaded`, `failed`, `worker_lost`, `crashed`,
  `unsupported`, `save_data` or `desktop`). The server keeps the crop only if outcome, level and seen are all valid, and writes
  them as `crop.outcome`, `crop.level`, `crop.seen`, `crop.source`, `crop.start`, `crop.detector` and `crop.fallback`; a source, start, detector or fallback outside its list is dropped alone.
  Enumerations only, never corners. A photo whose check ran also carries `pc_version`, `pc_issues`, `pc_sharpness`, `pc_laplacian`,
  `pc_p95`, `pc_p5`, `pc_glare`, `pc_retaken` and `pc_ms`; the server keeps them as `photo_check` only when the
  version is the current `PHOTO_CHECK_VERSION` and sharpness, p95 and p5 are all valid, keeps issue tokens from the fixed list, and drops any number outside
  its range. They are aggregate numbers and fixed tokens, with no pixels and no text. A photo whose upright check
  ran also carries `up_decision` (`turned`, `upright`, `unsure`, `late` or `failed`), `up_turn` (0, 90, 180 or 270),
  `up_changed` (the user turned it after the check) and `up_ms`; the server keeps them as the `upright` group only when
  the decision and turn are ours and changed is `0` or `1`. Absent `crop` fields mean an old client, a PDF, or a photo the browser could not
  decode (the original is sent as it is).
- A file still over 4 MB (`DEPLOYMENT_BODY_LIMIT_BYTES` in
  [`upload-limits.ts`](../../../packages/core/src/upload-limits.ts)) is refused before upload.
- **Upload.** One file uses instant mode and opens its receipt. Several upload two at a time in queued mode, each with
  its own progress, status and Retry. A `429` with a short `Retry-After` (the per-minute limit) pauses the queue and
  resumes on its own; a long one (the daily limit) stops it and keeps the rest waiting. When a batch lands, the page stays
  and says so above the drop zone.

## 2. Instant mode

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant R as POST /api/receipts
  participant Q as Quota (core)
  participant S as Bucket
  participant DB as Postgres
  participant O as Ocr chain

  B->>R: multipart file, mode=instant, x-upload-id
  R->>R: Origin check, session, scope
  R->>DB: is the upload id taken? (replay: 200 with that receipt, stop, body unread)
  R->>R: capped body read
  R->>Q: enforceUploadQuota (read-only)
  R->>O: ocr.ready (any model with a key?)
  R->>R: sniff type from bytes, max 10 MB
  R->>DB: sum the workspace's file_bytes (read-only)
  R->>S: put users/{userId}/receipts/{id}-{nonce}.{ext}
  R->>DB: lock user, workspace and (Free) the owner's allowance, id still free?, count usage, sum file_bytes, insert receipt (id = upload id, ON CONFLICT DO NOTHING) + ocr_rounds round 1 + jobs row
  R->>DB: claim that job (attempt 1, lease 90 s)
  R->>S: get file
  R->>O: extract (chain, 50 s deadline)
  O-->>R: extraction + attempts
  R->>DB: one transaction: ocr_calls rows + receipt completed + items; job succeeded
  R-->>B: 200 { receiptId, status: completed }
  B->>B: navigate to /app/receipts/{id}
```

Steps 4, 5 and 7 refuse early, before anything is stored, when the user is over quota, no model can run or the file
doesn't fit in the workspace's storage. Step 9 is the check that counts: it runs inside the transaction that records
the round, under `pg_advisory_xact_lock` on the user and the workspace, so parallel uploads can't all pass. If step 9
refuses, the file stored in step 8 is deleted.

A storage refusal is a 429 with `{ error, kind: "storage", full }` and no `Retry-After`. The batch queue
(`lib/capture/batch-queue.ts`) marks a file that doesn't fit `skipped` ("Doesn't fit", with a toast) and never
sends it again. With `full` it stops instead, keeping that file and the rest waiting, and Scan stays off until the
server's count shows room. While
storage is full and nothing is picked, the panel shows its full state instead of the drop zone.

## 3. Queued mode

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant R as POST /api/receipts
  participant A as after() in the same function
  participant DB as Postgres

  B->>R: multipart file, mode=queued
  R->>DB: ingest (same as instant steps 2 to 7)
  R-->>B: 202 { receiptId, status: processing }
  R->>A: schedule drainJobs (waits for this job's backoff)
  A->>DB: claim, extract, complete; or record calls and retry
  loop until it changes (backoff 2 to 15 s, paused while hidden, 6 min of visible polling)
    B->>R: GET /api/receipts/{id}, or GET /api/receipts/status for a list
    R-->>B: { status } or workspace counts
  end
```

Each attempt logs its own wide event (`job.attempt`, see [Observability](observability.md)) with the outcome, error
kind, queue wait, model, tokens, cost and step timings. A poll that
finds the job due but not running (its drain ran out of time, or its function was killed) drains it.

## Idempotent uploads

The browser makes a v4 UUID for each file when it joins the batch queue (`QueueItem.id`) and sends it as the
`x-upload-id` header on every attempt, so a network drop after the server accepted the file, a double submit, a
Retry click or a queue resume all carry the same id. The server uses it as the receipt's primary key
(`receipts.id` is already a `uuid`; no migration). Without the header (older clients, the load test) the server makes
the id, as before. The queue lives in memory with its `File` objects, so a page reload drops it and there is nothing
to persist; the id lasts as long as the file's queue item.

- **Malformed id**: `400`, before the body is read. The id is never trusted for access: it only names a row.
- **Replay** (same id, same user, same workspace): looked up before the body is read, and before the quota and OCR
  checks, and answered `200` `{ receiptId, status }` (`completed`, `failed` or `processing`, from the receipt's
  current state), whatever the mode. Nothing is stored, counted (`ocr_rounds` is untouched) or queued, and the job is
  left to run on its own. The client treats any `2xx` with a `receiptId` as done.
- **Another user or workspace holds the id**: `409` "This upload can't be retried. Reload the page and try again." The
  message and status are the same whoever holds it, so the answer reveals nothing beyond existence, and the receipt
  is not touched. A fresh id from a reload avoids it; real ids are random, so this is a bug or a probe.
- **Deleted receipt**: `ocr_rounds` outlives the receipt and its `(receipt_id, round)` is unique, so a re-insert
  would fail. Any ledger row for the id counts as taken: the answer is the same `409`, and the receipt is not
  re-created (its `storage.delete` job still targets the old file).
- **Race**: the early lookup is only a shortcut. The insert transaction takes the user's quota lock, looks the id up
  again (this covers two requests by the same user), then inserts with `ON CONFLICT (id) DO NOTHING` (this covers two
  users). Whichever does not insert returns the replay or the conflict, and writes no round or job, so the quota is
  charged once.
- **Objects**: the file is stored before the insert, at a key with a per-request nonce:
  `users/{userId}/receipts/{id}-{nonce}.{ext}`, and the row stores that key. Every request therefore owns its object,
  and one that does not insert (a replay, a conflict, a refusal, a database error that can't have committed) removes
  only its own, never the winner's. Receipts made before the nonce keep their `{id}.{ext}` keys; everything reads the
  key from the row. If the request dies between the put and the remove, the
  [orphan sweep](jobs.md#orphan-sweep) finds the file: it keeps one only when the row for its id names that exact key.

```mermaid
flowchart TD
  req["POST /api/receipts, x-upload-id"] --> valid{"v4 UUID?"}
  valid -- no --> e400[400]
  valid -- yes --> look{"Receipt or ledger row with that id?"}
  look -- "mine (same user and workspace)" --> r200["200 existing receipt, nothing written"]
  look -- "someone else's, or deleted" --> e409[409]
  look -- none --> put["Read body, quota and OCR checks, store file under its own nonce key"]
  put --> tx["Transaction under the quota lock:<br/>id taken? else INSERT ON CONFLICT DO NOTHING"]
  tx -- inserted --> ok["round 1 + job: 200 / 202"]
  tx -- "taken meanwhile" --> look2{"Whose?"}
  look2 -- mine --> rm1["200 existing receipt, remove own object"]
  look2 -- other --> rm["409, remove own object"]
```

### Original photos

Only the cropped, edited photo is uploaded as the receipt. While the admin setting **Original photos** applies (off by
default; see [Settings cache](settings-cache.md)), the full photo is sent too, to look up a bad crop and to benchmark
crop detection. The app never shows it and nothing in the upload flow mentions it. `/receipt-to-csv` and signed-out
pages have no part in it.

```mermaid
sequenceDiagram
  autonumber
  participant P as Upload panel
  participant O as original-queue.ts
  participant R as POST /api/receipts/{id}/original
  participant K as keepOriginal (core)
  participant S as Object storage

  P->>P: receipt uploaded, photo was cropped, turned or filtered
  P->>O: add the picked photo (compressed, never decoded)
  P->>O: busy, while receipts upload or the camera or review is open
  loop one photo at a time, when idle and not busy
    O->>O: load send-originals.ts, decode, re-encode as JPEG at Sharpest, release
    O->>R: photo and edit (low priority, 60 s at most)
    R->>K: setting applies, own upload, none kept yet?
    K->>K: remove the JPEG's metadata
    K->>S: put originals/{receiptId}-{nonce}.jpg
    K->>K: insert receipt_originals, or remove the file if one is there
    R-->>O: 201 kept, 204 already there, 403 off
  end
```

- **Best effort.** Nothing waits for it and no error is shown. No answer within 60 s or a `5xx` gets one retry, at the
  back of the queue; anything else is dropped. The queue outlives the page, so opening the receipt doesn't stop it, and
  the code that encodes and sends is loaded with the first photo. Nothing is sent when the browser asks to save data, for an unedited photo (its upload already shows
  it all), for a PDF, or for a photo the browser couldn't decode or whose size it can't read first. A closed tab loses what wasn't sent.
- **Corners** are 0..1 across the photo as stored: EXIF orientation applied, before the turn, clockwise from its own top
  left. The pixel size is read on the server from the JPEG's header.
- **Who placed them** is `crop_source`: `automatic` (the detected outline, unchanged), `adjusted` (a detected outline
  someone moved), `manual` (none was detected, someone cropped) or `none` (not cropped, the corners are the whole photo).
  It doesn't name the detector, so it holds for the next one. `seen` says whether the photo was open in review. For the
  bench, `seen` with anything but `none` is a crop a person let stand; `automatic` and not `seen` is only the detector's
  answer. Both are what the browser reports, checked against the allowed values.
- **The server decides.** The page only says whether to try. The route checks Origin, session, workspace, read-only
  mode, the setting, that the caller uploaded this receipt, a limit of 60 a minute, the size (2 MB) and the sniffed type
  (JPEG only). An original doesn't count towards the workspace's storage.
- **No file without a row.** When storing the file fails or takes over 20 s, or its row can't be added, the file is
  deleted. After a lost database answer the row is looked up first. What still slips through is found by the
  [orphan sweep](jobs.md#orphan-sweep).
- **Deletion.** It goes with its receipt, or with the daily purge once it is 90 days old
  ([data model](../data-model.md#what-happens-on-delete)). To look one up or delete them all:
  [runbook](../../runbook.md#original-photos-look-one-up-or-delete-them-now).

## 4. Inside extraction: the fallback chain

[`runChain`](../../../packages/core/src/ocr.ts) tries the admin's model chain in order. The chain is the saved one,
filtered to steps that are enabled and whose provider has an API key.

```mermaid
flowchart TD
  start([extract]) --> next{Next step in chain?}
  next -- no --> fail([OcrError with every attempt])
  next -- yes --> time{"At least 2 s left<br/>of the 50 s deadline?"}
  time -- no --> fail
  time -- yes --> model["Call the model<br/>timeout = min(step timeout, time left),<br/>or all of it for the first step after a timeout<br/>1 retry inside the call"]
  model -- ok --> success([extraction + attempts])
  model -- "timeout, rate-limited,<br/>provider-error, not-configured,<br/>refused, unsupported-file,<br/>invalid-output" --> next
  model -- "bad-image" --> fail
```

- Each step's default timeout is 30 s (`DEFAULT_STEP_TIMEOUT_MS`), settable from 5 to 50 s per step in Admin →
  Settings. When the job's previous attempt timed out, the first step gets the whole deadline instead
  (`extendFirstStep`), and a second timeout ends the round ([jobs](jobs.md#retries-dead-jobs-and-cooldowns)).
- A bad image stops the chain because a second model would usually fail the same way and cost a second call. A reply that breaks the schema (`invalid-output`) goes on to the next model.
- One model call is [packages/ai](../ai.md)'s `extractReceipt`; it classifies the error into a kind and returns any
  token usage the provider reported, even on failure.

## 5. What the ledger records

| When                                  | Table        | Rows                                                                                     |
| ------------------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| The upload is accepted (ingest)       | `ocr_rounds` | One, `round = 1`, in the insert transaction                                              |
| An attempt succeeds                   | `ocr_calls`  | One per model call (failed fallbacks and the successful call), with the `complete` write |
| An attempt fails after calling models | `ocr_calls`  | One per model call, under that attempt's `job_attempt`                                   |
| An attempt fails before any model ran | `ocr_calls`  | One with `model = null`, `status = storage-error` or `not-configured`, cost 0            |
| A step is skipped before its request  | `ocr_calls`  | One with `model = null`, its provider and step, `status = unsupported-file`, cost 0      |

Each call row holds the step, model, provider, status, latency, input, cached, cache-write, output and reasoning
tokens, and the cost in micro-USD priced at write time (`null` when unknown). A call that timed out with no usage
may still be billed, so it gets an estimated cost (`estimatedCostOf` in packages/ai): 8,000 input tokens per image or
PDF page, and 200 output tokens per second it ran, at the model's price. Both figures err high. Its token columns stay
`null`, which is how an estimate is told apart: a priced call with `output_tokens` null (`isEstimatedCost`). Spend
totals include estimates; the wide event counts them in `ocr.estimated_calls`. Calls are written even when the receipt
was deleted or superseded meanwhile: they were made and are billed. The unique index on
`(receipt_id, round, job_attempt, step)` stops an attempt being billed twice.

How these rows become "used today" is in [core: quota ledger semantics](../core.md#design-principles-and-invariants).

## 6. Showing the result

[`app/app/receipts/[id]/page.tsx`](../../../apps/web/app/app/receipts/[id]/page.tsx) loads the receipt through
`getReceiptForWorkspace` (cached per request, so the tab title reads nothing extra), which runs core's `getReceiptWithImage`: the scoped row with its items, plus a signed image URL valid for 10 minutes. A receipt with
any `review_reasons` (missing merchant, date, total or currency, totals that don't add up, an unclear date, a possible duplicate) is flagged "needs review" until someone marks it reviewed. Users correct fields through
`PATCH /api/receipts/:id`; members may edit only their own uploads, owners and admins any.

### Correcting a receipt

One form ([`receipt-editor.tsx`](../../../apps/web/components/receipt-editor.tsx)) holds the details and the line items.
A line opens in place, one at a time; a removed one can be put back until the save. The bar under the form says whether
the lines add up, with core's `linesCheck` and `totalsGap`, so it agrees with the review reasons.

- The lines are sent only when one changed, and then all of them, with their ids. A field nobody changed goes back as it
  was loaded.
- A line the server would refuse is opened, with focus on the field to fix, and nothing is sent.
- After a save, Edit waits until the page has loaded the receipt again, so the next save has the new `version`.
- When the receipt was changed elsewhere, **Load the latest** reads it again and starts the form over. The edits are
  lost; nothing is merged.

The same request takes the line items: `items` is the whole list, in order, and `version` is the receipt's `updatedAt`
as loaded. The save then, in one transaction (`ReceiptRepo.update`):

1. Locks the receipt. Answers 409 while it is being read, or with `kind: "changed"` when `updated_at` isn't `version`.
   `version` is required with `items`, and checked when a save without them sends it.
2. Matches the sent line ids against this receipt's lines only. An id it doesn't find makes a new line with a new id.
3. Replaces the lines, works out the review reasons again and marks the receipt reviewed.
4. Answers the new `version`, so a second save from the same form isn't refused.

Printed totals are never recalculated, and numbers that don't add up never stop a save. A receipt holds up to 300 lines,
as many as the reader returns; the body may be 512 KB, and a user may save 60 times a minute. `parseReceiptItem` in
[`receipt-fields.ts`](../../../packages/core/src/receipt-fields.ts) reads a typed line for the server and the browser
alike.

## Failure cases

| What went wrong                                | What the user sees                                      | Receipt state                                              |
| ---------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| `Origin` is not the app's own                  | `403` "Cross-origin request rejected"                   | No receipt created                                         |
| No active workspace                            | `409` "No active workspace…"                            | No receipt created                                         |
| Over the daily or per-minute limit             | `429` with a message and `Retry-After`                  | No receipt created                                         |
| No model configured                            | `503` "not configured"                                  | No receipt created                                         |
| Not an accepted type, empty, over 10 MB        | `400` / `413`                                           | No receipt created                                         |
| Upload id malformed                            | `400` "Invalid upload id"                               | No receipt created                                         |
| Upload id held by someone else                 | `409` "This upload can't be retried…"                   | Theirs, untouched                                          |
| Retry of an upload already accepted            | `200` with the same `receiptId`                         | As it is; not counted or queued again                      |
| A retryable failure (timeout, 429, 5xx)        | "Reading" while the job retries (up to 4 attempts)      | `processing`; `failed`, retryable, once the job is dead    |
| A timeout, then a timeout at the longer budget | "Reading this receipt took too long and was stopped…"   | `failed`, retryable (a new round)                          |
| Not retryable (unreadable image)               | Instant: `200` with `status: failed` and a retry hint   | `failed`, retryable                                        |
| The function died mid-extraction               | The lease expires; the next drain or poll runs it again | `processing`; read as failed if nothing runs it for 12 min |
| Receipt deleted while being read               | Nothing to show                                         | Gone; the calls are still recorded                         |

Retrying is described in [Retry](retry.md).
