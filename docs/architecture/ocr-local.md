# packages/ocr-local

On-device OCR: a PP-OCR-family text detector and line recogniser, run in the browser with ONNX Runtime Web on one
WebAssembly thread. The camera's receipt-corner model runs on the same runtime ([corner model](#corner-model)). It never calls our API or a server model. Today only the development harness at `/dev/ocr-local`
uses it: it runs in development and on Vercel preview builds with `OCR_LOCAL_HARNESS=1`, and is a 404 in production. The public `/receipt-to-csv` page is its first user, behind the
`RECEIPT_TO_CSV_PAGE` flag ([flow](flows/receipt-to-csv.md), [plan](../plans/2026-12-04-try-it-and-photo-check.md)).

The first and only model is SumoOCR tiny 1.0.0 (Docsumo, Apache-2.0, fine-tuned from PaddleOCR PP-OCRv6 tiny): 758
Latin-script classes, so no Devanagari.

## Public API

From `@receipt-ocr/ocr-local` ([`src/index.ts`](../../packages/ocr-local/src/index.ts)), with no ONNX Runtime import:

| Export                                      | Does                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ModelDescriptor`, `SUMOOCR_TINY`           | One model: served path, file sizes and SHA-256, licence, scripts, detector and recogniser rules        |
| `readPage(pixels, model, decoder, engine)`  | Page RGBA to lines (text, mean and lowest confidence, box in page pixels) in reading order, plus times |
| `inputSize`, `MAX_INPUT_PIXELS`             | The size a caller draws an image at before reading: 6.5 MP (2,560 x 2,560) at most                     |
| `MAX_LINE_ASPECT`                           | Boxes wider than 50 times their height are not read; `PageResult.skipped` counts them                  |
| `FIRST_VISIT_BYTES`                         | Decoded bytes of the runtime WASM and the model files: the progress bar's total                        |
| `FIRST_VISIT_SIZE_COPY`                     | The "about N MB" the page may print; `null`, so no size is printed, until the launch gate measures it  |
| `Engine`                                    | The two model calls; ONNX Runtime in the browser, a stub in tests                                      |
| `CtcDecoder`                                | Greedy CTC decoding with the space bias and the case and space confidence rules of the reference       |
| `unsupportedReason()`                       | `no-wasm`, `no-simd`, `no-offscreen-canvas`, `no-worker`, `no-module-worker`, `no-secure-context`      |
| `WorkerRequest`, `WorkerReply`, `ErrorKind` | The worker protocol: every reply carries its request id; errors carry a kind and a detail code         |

From `@receipt-ocr/ocr-local/runtime` ([`src/runtime.ts`](../../packages/ocr-local/src/runtime.ts)), the only module
that imports `onnxruntime-web/wasm`: `loadModel(descriptor, onProgress)` fetches the runtime WASM and the three model
files, refetches a model file once past the HTTP cache on a SHA-256 mismatch and then refuses it
(`ModelIntegrityError`), and creates both sessions with `numThreads = 1` and no proxy worker. Each model call checks
its output shape (`ModelShapeError`).

The WASM URL is `new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url)`: the bundler resolves it to
the same hashed file ONNX Runtime's bundle refers to, so one copy is emitted and the binary always matches the pinned
JS glue. The worker reads it with a stream reader for progress and passes it as `ort.env.wasm.wasmBinary`. The cost:
Emscripten's glue keeps its own reference to `wasmBinary`, so the 14.8 MB buffer stays in the worker for its lifetime,
and joining the chunks briefly holds a second copy. ONNX Runtime's own fetch would compile while streaming and keep
neither. The launch gate tries detaching the buffer once both sessions exist.
`ORT_WASM_BYTES` is checked by a unit test against the installed package, so an upgrade fails until it is updated.

### Pipeline limits

- **Input cap.** The worker draws the image within 6.5 MP (`inputSize`, 2,560 x 2,560) and 16,384 px on a side: a
  12 MP photo would cost far more memory, and iOS refuses canvases over about 16.7 MP. A budget in pixels rather than
  a side limit keeps a long receipt's width, so its text stays readable after tiling. A canvas or `getImageData`
  failure is an `image` error, not a crash.
- **Long receipts.** A page longer than 2.5 times its short side, and longer than the detector's 1,280 px, is
  detected in tiles twice the short side long, spread evenly and overlapping by at least a quarter of it
  (`pageTiles`). Boxes from all tiles are merged: one that touches an edge shared with another tile was cut by it and
  loses to a whole copy, and a box mostly covered by one from another tile is the same line. Each tile is resized on
  its own, so copies differ slightly and matching is by overlap, not by where a centre falls. On a 420 x 5,429 px
  stack of the 14 synthetic receipts, one pass reaches the detector at 96 x 1,280 and gives 0 of 114 key tokens.
  With tiles, over 20 placements of the tile edges, it gives 114 of 114 every time and no line twice; the line count
  varies from 334 to 338 because fragments of dashed rules are found or not.
- **Sideways pages.** A page wider than 2.5 times its height is tiled along its width, on the assumption that it is
  a long receipt shot sideways, with its lines running across the short side. A wide page whose lines run along it
  is read in pieces, one per tile.
- **Line aspect.** A box wider than `MAX_LINE_ASPECT` (50) times its height, such as a rule, a barcode or merged
  rows, is not read and is counted in `PageResult.skipped`. One bad box therefore cannot make a recogniser input
  thousands of columns wide, and the page can tell the user that some wide lines were skipped.

### Errors

`ErrorKind` is `model-integrity`, `oom` (only messages that say the WASM heap ran out), `image` or `runtime`. The
detail code is `shape-det`, `shape-rec`, the error's class name, or `unknown`; never a message, which could carry
receipt text. The client adds `timeout` and `disposed`. It runs one request at a time, and each timeout starts when
that request is sent. While the runtime and models download, the worker sends `progress` replies (decoded bytes, in
whole percents) with the request's id. They never answer the request, and each one starts its timeout again: the
first-run budget is an idle timeout, so a slow download that is still moving does not time out. A timeout or crash
ends only that worker; the next read starts a new one, with the cold-start budget. If a request cannot be posted (a
bitmap that cannot be cloned), it fails with `image` and the worker stays. A bitmap whose read never reaches the
worker, because it was refused or `dispose` dropped it, is closed. There is no `AbortSignal`: `dispose()` stops
everything.

## Key modules

| File                                                            | Holds                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`models.ts`](../../packages/ocr-local/src/models.ts)           | The descriptor type and `SUMOOCR_TINY`                                                      |
| [`pipeline.ts`](../../packages/ocr-local/src/pipeline.ts)       | Resize, detect, boxes, crops, recognise, decode, confidence floor, reading order            |
| [`post/db.ts`](../../packages/ocr-local/src/post/db.ts)         | DB post-processing: threshold, 2 x 2 dilation, components, `minAreaRect`, box score, unclip |
| [`post/crop.ts`](../../packages/ocr-local/src/post/crop.ts)     | Line crop at 40 px from the full-resolution page (area pre-shrink, warp, quarter turn)      |
| [`post/ctc.ts`](../../packages/ocr-local/src/post/ctc.ts)       | CTC decoding                                                                                |
| [`post/resize.ts`](../../packages/ocr-local/src/post/resize.ts) | OpenCV-style bilinear and area resizes                                                      |
| [`post/tensor.ts`](../../packages/ocr-local/src/post/tensor.ts) | Detector input size and planar float tensors                                                |
| [`apps/web/lib/ocr-local`](../../apps/web/lib/ocr-local)        | The module worker, its client (timeouts: 20 s first run, 10 s warm) and the harness flag    |

Geometry that is not model-specific lives in `packages/vision` (`minAreaRect`, `rectCorners`, `convexHull`,
`homography`, `warpQuad`), which stays dependency-free.

## Data flow

```mermaid
flowchart LR
  page[page, dynamic import on click] --> client[lib/ocr-local/client.ts]
  client -- "ImageBitmap (transferred)" --> worker[ocr.worker.ts, module worker]
  worker --> canvas[OffscreenCanvas to RGBA, 6.5 MP at most]
  canvas --> tiles[tiles if longer than 2.5 short sides and 1280 px]
  tiles --> prep[resize to multiples of 32, long side 1280 at most]
  prep --> det[det.onnx, ONNX Runtime WASM]
  det --> boxes[DB post-processing, unclip]
  boxes --> crops[line crops at 40 px]
  crops --> rec[rec.onnx, one line at a time, aspect 50 at most]
  rec --> ctc[CTC decode, drop lines under 0.85]
  ctc --> client
  static[(same-origin static files)] -. "models: /ocr/sumoocr-tiny-1.0.0-09471fb/<br/>runtime: /_next/static/media/*.wasm" .-> worker
```

## Corner model

The package also holds the camera's learned receipt-corner model: DocCornerNet LEAN from scanic-ml 0.2.0 (MIT,
456K parameters, 1,823,651 bytes of ONNX), which finds the four corners of the paper in a 224 x 224 stretched copy of
the frame. It runs on the same pinned runtime with the same setup (one thread, no proxy worker) in the camera's
outline worker, not in the OCR worker. How its answer is combined with the classical detector is in
[vision](vision.md#the-corner-model-gate); the plan with the evidence is
[2026-12-06-learned-corner-model.md](../plans/2026-12-06-learned-corner-model.md).

| File                                                                    | Holds                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`corners/model.ts`](../../packages/ocr-local/src/corners/model.ts)     | `DOC_CORNER_LEAN` (path, size, SHA-256, licence), `cornerInput` (224 x 224 RGBA to NHWC float32, ImageNet normalisation by lookup table), `readCorners` (outputs to an ordered quad and a sigmoid score) |
| [`corners/runtime.ts`](../../packages/ocr-local/src/corners/runtime.ts) | `loadCornerModel`: `fetchVerified` at low fetch priority, one session, one call per frame; the only ONNX Runtime import for this model                                                                   |
| [`wasm-url.ts`](../../packages/ocr-local/src/wasm-url.ts)               | `ortWasmUrl()`: the one runtime binary URL the OCR worker, the corner model and the prefetch all use                                                                                                     |
| [`bench/corners.ts`](../../packages/ocr-local/bench/corners.ts)         | `bun run bench:corners --set express\|roboflow\|smartdoc\|labels --dir <path>`: classical, model and gate against hand-drawn corners                                                                     |

### Loading and caching

```mermaid
flowchart TD
  upload[/app/upload on a touch device/] -->|idle, 4g, not cellular, no Save-Data| pre[low-priority prefetch of model.onnx and the WASM]
  cam[camera opens] --> v2[classical outline from the first frame]
  cam --> w[outline worker] -->|first frame with a 224 px square| load[import the runtime chunk, fetch model at low priority, ORT fetches the WASM]
  load --> ready[model ready: gated outline]
  load -. fails or Save-Data or unsupported .-> v2only[classical outline only, as before]
  pre --> sw[(service worker cache receiptocr-models-v1)]
  load --> sw
  sw --> http[(HTTP cache, immutable for a year)]
```

- Nothing loads until it is needed or cheap. The camera shows the classical outline from the first frame; the worker
  imports the ONNX Runtime chunk (74 KB, 21 KB with brotli) only when the first frame asks for the model, and the
  model takes over from the check after it is ready. On a fast desktop, from the video playing: classical outline
  after about 190 ms, model outline after about 570 ms on a first visit and 350 to 380 ms from cache.
- One runtime binary. The corner runtime sets `wasmPaths` to `ortWasmUrl()`, the URL the OCR runtime fetches, so a
  device downloads `ort-wasm-simd-threaded.*.wasm` once for both. The bundled entry embeds its JS glue: no `.mjs`, no
  JSEP, WebGPU or threaded variant is requested (checked in the network log of a production build).
- Cache once. Both files are versioned or content-hashed and served `immutable` for a year. The service worker also
  keeps them in `receiptocr-models-v1`, cache-first: a later visit or the installed app downloads 0 bytes for them
  even after the HTTP cache is evicted. On a miss the network response goes to the page at once and a copy is stored
  in the background (`event.waitUntil`), so download progress and the runtime's streaming compile are unaffected. A
  runtime binary is stored only as `application/wasm`. Storing a new runtime hash drops the old one; on activation,
  model files the new worker no longer lists are deleted. A checksum retry (`cache: "reload"`) goes past both caches
  and replaces the stored copy.
- Prefetch only when cheap: on a coarse-pointer device where the camera works, in `requestIdleCallback`, when
  `navigator.connection` reports a type of Wi-Fi, Ethernet or unknown (or none; never `cellular`), an effective type
  of `4g`, and Save-Data off. Safari has no `navigator.connection`, so it loads on camera open. Desktops never
  prefetch. An open camera cancels a pending prefetch.
- Skipped altogether, with the classical outline as before, where `unsupportedReason()` is not null or Save-Data is
  on, and for library photos on a device without touch (`(any-pointer: coarse)` false) unless the service worker
  already holds the model, so a desktop upload downloads nothing extra.
- A stall does not end the model for the session. A camera check that gets no answer in 2 s drops the worker, and
  the next check starts a new one, once; after that the checks run the classical detector on the page. A still photo
  that gets no answer (2 s for a loading model plus 2 s) fails alone and keeps the worker; the first photo in the
  review sheet therefore waits 4 s at most. While the model is loaded, a frame or photo it did not answer, or answered
  with no confidence, gets no outline: the classical detector's outline is never shown or applied alone. The crop telemetry says why the model had no part
  (`crop.fallback`: `not_loaded`, `failed`, `unsupported`, `save_data` or `desktop`).
- Bytes, first visit with nothing cached: the WASM (3.45 MB with brotli on Vercel, measured on 2026-12-04) and the
  model (1.82 MB raw; Vercel compresses octet-stream, about 1.6 MB with brotli), plus the 21 KB runtime chunk: about
  5.1 MB once. A device that used the receipt-to-CSV page already has the WASM. Locally, `next start` sent the WASM
  gzip-compressed (3.84 MB) and the model uncompressed.
- CPU and memory. Checks run 6 a second, one at a time, and stop while the page is hidden, the camera is closed or
  the batch is full. The camera and the review sheet share one worker; it is terminated, freeing the session, 30 s
  after the last of them lets go, which covers the step from the shutter to the review sheet.
- Not used: the `.ort` form of the model (1,925,824 bytes, 1.63 MB with brotli, no smaller than the `.onnx`), and a
  reduced-operator runtime build (scanic-ml ships one at 1.5 MB, 527 KB gzip). The latter would be a second runtime
  binary, built by a third party or by us from source in CI, and the OCR models would need their operators too; worth
  it only if the 3.45 MB matters on the phone test.

## Hosting and security

- The model files are committed under
  [`apps/web/public/ocr/sumoocr-tiny-1.0.0-09471fb/`](../../apps/web/public/ocr/sumoocr-tiny-1.0.0-09471fb) and
  [`apps/web/public/ocr/doccornernet-lean-0.2.0-1c936ca/`](../../apps/web/public/ocr/doccornernet-lean-0.2.0-1c936ca)
  with the upstream `LICENSE` (Apache-2.0 and MIT) and a `NOTICE` (for the corner model: source repository, commit
  and SHA-256, and the MIT notice of the DocCornerNet code it came from), unmodified, and served with `Cache-Control: public, max-age=31536000, immutable`.
  A new model or release gets a new path. `.prettierignore` and `.gitattributes` keep the formatter and git from
  rewriting them.
- The ORT WASM binary is emitted by the bundler under `/_next/static/media/` with a content hash, so it is cached as
  immutable and always matches the pinned `onnxruntime-web` version. The worker fetches it from that URL only.
- `script-src` carries `'wasm-unsafe-eval'` ([csp.ts](../../apps/web/lib/csp.ts)). It is global because a worker obeys
  the CSP of its own script's response. `worker-src 'self'` is enough: the Turbopack worker bootstrap is a same-origin
  script, not a `blob:` URL.
- No cross-origin isolation and no WebGPU.
- Checked on a production build (`next start`) with the CSP enforcing: the worker bootstrap, the self-fetched
  hashed WASM (one copy emitted, fetched once) and the models load with no violation.
- Transfer size. `next start`, and so the Docker image, serves `.onnx` (`application/octet-stream`) and `.wasm`
  (`application/wasm`, 14.8 MB raw) uncompressed: 16.7 MB unless a proxy in front compresses them. On Vercel both are brotli-compressed: measured on production
  (`fdebc17`, 2026-12-04) the WASM is 3.45 MB and the models 1.41 MB, about 4.9 MB in all
  (`Content-Encoding: br` on all three files).

## Phone testing

`crypto.subtle` (the checksum) needs a secure context, so a phone cannot use the dev server's LAN address over HTTP.

- Android: connect over USB and run `adb reverse tcp:3011 tcp:3011`; `http://localhost:3011/dev/ocr-local` on the
  phone is then a secure context.
- iPhone or any phone: a Vercel preview build with `OCR_LOCAL_HARNESS=1` set for the Preview environment serves the
  harness over HTTPS. `harnessEnabled` ([harness-enabled.ts](../../apps/web/lib/ocr-local/harness-enabled.ts)) keeps
  it a 404 when `VERCEL_ENV` is `production`, flag or not.

## How to test it

Unit tests in [`packages/ocr-local/tests`](../../packages/ocr-local/tests) mirror `src` and run without WebAssembly on
small synthetic tensors and maps; `models.test.ts` recomputes the committed files' SHA-256.
[`bench/run.ts`](../../packages/ocr-local/bench/run.ts) runs the full pipeline in Bun with ONNX Runtime Web's own
WASM build over bench fixtures, and scores key-token recall and, given the Python reference output (`--ref`), line
parity and CER over the matched lines. `--stack` reads the images as one long receipt, through `inputSize` like the
worker, with and without tiles; `--stack --sweep` repeats the tiled read with the tile edges at 20 places and reports
the range of lines, of lines read twice and of key tokens found.
