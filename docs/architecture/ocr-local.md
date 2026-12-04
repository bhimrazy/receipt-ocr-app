# packages/ocr-local

On-device OCR: a PP-OCR-family text detector and line recogniser, run in the browser with ONNX Runtime Web on one
WebAssembly thread. It never calls our API or a server model. Today only the development harness at `/dev/ocr-local`
uses it (a 404 in production builds). The planned public `/receipt-to-csv` page will be its first user
([plan](../plans/2026-12-04-try-it-and-photo-check.md)).

The first and only model is SumoOCR tiny 1.0.0 (Docsumo, Apache-2.0, fine-tuned from PaddleOCR PP-OCRv6 tiny): 758
Latin-script classes, so no Devanagari.

## Public API

From `@receipt-ocr/ocr-local` ([`src/index.ts`](../../packages/ocr-local/src/index.ts)), with no ONNX Runtime import:

| Export                                      | Does                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ModelDescriptor`, `SUMOOCR_TINY`           | One model: served path, file sizes and SHA-256, licence, scripts, detector and recogniser rules        |
| `readPage(pixels, model, decoder, engine)`  | Page RGBA to lines (text, mean and lowest confidence, box in page pixels) in reading order, plus times |
| `Engine`                                    | The two model calls; ONNX Runtime in the browser, a stub in tests                                      |
| `CtcDecoder`                                | Greedy CTC decoding with the space bias and the case and space confidence rules of the reference       |
| `unsupportedReason()`                       | `no-wasm`, `no-simd`, `no-offscreen-canvas`, `no-worker` or null; checked before anything downloads    |
| `WorkerRequest`, `WorkerReply`, `ErrorKind` | The worker protocol                                                                                    |

From `@receipt-ocr/ocr-local/runtime` ([`src/runtime.ts`](../../packages/ocr-local/src/runtime.ts)), the only module
that imports `onnxruntime-web/wasm`: `loadModel(descriptor)` fetches the three model files, refuses any whose SHA-256
differs (`ModelIntegrityError`), and creates both sessions with `numThreads = 1` and no proxy worker.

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
| [`apps/web/lib/ocr-local`](../../apps/web/lib/ocr-local)        | The module worker and its client (timeouts: 20 s first run, 10 s warm)                      |

Geometry that is not model-specific lives in `packages/vision` (`minAreaRect`, `rectCorners`, `convexHull`,
`homography`, `warpQuad`), which stays dependency-free.

## Data flow

```mermaid
flowchart LR
  page[page, dynamic import on click] --> client[lib/ocr-local/client.ts]
  client -- "ImageBitmap (transferred)" --> worker[ocr.worker.ts, module worker]
  worker --> canvas[OffscreenCanvas to RGBA]
  canvas --> prep[resize to multiples of 32, long side 1280 at most]
  prep --> det[det.onnx, ONNX Runtime WASM]
  det --> boxes[DB post-processing, unclip]
  boxes --> crops[line crops at 40 px]
  crops --> rec[rec.onnx, one line at a time]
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

## How to test it

Unit tests in [`packages/ocr-local/tests`](../../packages/ocr-local/tests) mirror `src` and run without WebAssembly on
small synthetic tensors and maps; `models.test.ts` recomputes the committed files' SHA-256.
[`bench/run.ts`](../../packages/ocr-local/bench/run.ts) runs the full pipeline in Bun with ONNX Runtime Web's own
WASM build over bench fixtures, and scores key-token recall and, given the Python reference output (`--ref`), line
parity and CER.
