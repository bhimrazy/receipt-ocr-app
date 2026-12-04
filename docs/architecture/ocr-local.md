# packages/ocr-local

On-device OCR: a PP-OCR-family text detector and line recogniser, run in the browser with ONNX Runtime Web on one
WebAssembly thread. It never calls our API or a server model. Today only the development harness at `/dev/ocr-local`
uses it: it runs in development and on Vercel preview builds with `OCR_LOCAL_HARNESS=1`, and is a 404 in production. The planned public `/receipt-to-csv` page will be its first user
([plan](../plans/2026-12-04-try-it-and-photo-check.md)).

The first and only model is SumoOCR tiny 1.0.0 (Docsumo, Apache-2.0, fine-tuned from PaddleOCR PP-OCRv6 tiny): 758
Latin-script classes, so no Devanagari.

## Public API

From `@receipt-ocr/ocr-local` ([`src/index.ts`](../../packages/ocr-local/src/index.ts)), with no ONNX Runtime import:

| Export                                      | Does                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ModelDescriptor`, `SUMOOCR_TINY`           | One model: served path, file sizes and SHA-256, licence, scripts, detector and recogniser rules        |
| `readPage(pixels, model, decoder, engine)`  | Page RGBA to lines (text, mean and lowest confidence, box in page pixels) in reading order, plus times |
| `inputSize`, `MAX_INPUT_SIDE`               | The size a caller draws an image at before reading: 2,560 px on the long side at most                  |
| `Engine`                                    | The two model calls; ONNX Runtime in the browser, a stub in tests                                      |
| `CtcDecoder`                                | Greedy CTC decoding with the space bias and the case and space confidence rules of the reference       |
| `unsupportedReason()`                       | `no-wasm`, `no-simd`, `no-offscreen-canvas`, `no-worker`, `no-module-worker`, `no-secure-context`      |
| `WorkerRequest`, `WorkerReply`, `ErrorKind` | The worker protocol: every reply carries its request id; errors carry a kind and a detail code         |

From `@receipt-ocr/ocr-local/runtime` ([`src/runtime.ts`](../../packages/ocr-local/src/runtime.ts)), the only module
that imports `onnxruntime-web/wasm`: `loadModel(descriptor)` fetches the three model files, refetches once past the
HTTP cache on a SHA-256 mismatch and then refuses the file (`ModelIntegrityError`), and creates both sessions with
`numThreads = 1` and no proxy worker. Each model call checks its output shape (`ModelShapeError`).

### Pipeline limits

- **Input cap.** The worker draws the image at no more than 2,560 px on the long side (`inputSize`): a 12 MP photo
  would cost far more memory, and iOS refuses canvases over about 16.7 MP. A canvas or `getImageData` failure is an
  `image` error, not a crash.
- **Long receipts.** A page taller than 2.5 widths is detected in tiles two widths tall that overlap by a quarter
  width (`pageTiles`). A box belongs to the tile whose kept band holds its centre, so a line in an overlap is read
  once. Without tiles a 420 x 5,429 px stack of the 14 synthetic receipts reached the detector at 96 x 1,280 and
  gave 0 of 114 key tokens; with tiles it gave 114 of 114.
- **Line aspect.** A box wider than 50 times its height (a rule, a barcode, merged rows) is skipped and counted in
  `skipped`, so one bad box cannot make a recogniser input thousands of columns wide.

### Errors

`ErrorKind` is `model-integrity`, `oom` (only messages that say the WASM heap ran out), `image` or `runtime`. The
detail code is `shape-det`, `shape-rec`, the error's class name, or `unknown`; never a message, which could carry
receipt text. The client adds `timeout` and `disposed`. It runs one request at a time, and each timeout starts when
that request is sent. A timeout or crash ends only that worker; the next read starts a new one, with the cold-start
budget.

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
  worker --> canvas[OffscreenCanvas to RGBA, long side 2560 at most]
  canvas --> tiles[tiles if taller than 2.5 widths]
  tiles --> prep[resize to multiples of 32, long side 1280 at most]
  prep --> det[det.onnx, ONNX Runtime WASM]
  det --> boxes[DB post-processing, unclip]
  boxes --> crops[line crops at 40 px]
  crops --> rec[rec.onnx, one line at a time, aspect 50 at most]
  rec --> ctc[CTC decode, drop lines under 0.85]
  ctc --> client
  static[(same-origin static files)] -. "models: /ocr/sumoocr-tiny-1.0.0-09471fb/<br/>runtime: /_next/static/media/*.wasm" .-> worker
```

## Hosting and security

- The model files are committed under
  [`apps/web/public/ocr/sumoocr-tiny-1.0.0-09471fb/`](../../apps/web/public/ocr/sumoocr-tiny-1.0.0-09471fb) with the
  upstream `LICENSE` and `NOTICE`, unmodified, and served with `Cache-Control: public, max-age=31536000, immutable`.
  A new model or release gets a new path. `.prettierignore` and `.gitattributes` keep the formatter and git from
  rewriting them.
- The ORT WASM binary is emitted by the bundler under `/_next/static/media/` with a content hash, so it is cached as
  immutable and always matches the pinned `onnxruntime-web` version.
- `script-src` carries `'wasm-unsafe-eval'` ([csp.ts](../../apps/web/lib/csp.ts)). It is global because a worker obeys
  the CSP of its own script's response. `worker-src 'self'` is enough: the Turbopack worker bootstrap is a same-origin
  script, not a `blob:` URL.
- No cross-origin isolation and no WebGPU.
- Checked on a production build (`next start`) with the CSP enforcing: the worker bootstrap, the hashed WASM URL and
  both models load with no violation. `next start` serves `.onnx` (`application/octet-stream`) and `.wasm`
  (`application/wasm`, 14.8 MB raw) uncompressed; whether Vercel's CDN compresses them is not yet checked.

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
parity and CER over the matched lines. `--stack` reads the images as one long receipt with and without tiles.
