import { SUMOOCR_TINY } from "./models";

/**
 * Size of `onnxruntime-web` 1.31.1's `ort-wasm-simd-threaded.wasm`, the runtime the worker fetches.
 * A test compares it with the installed file, so an upgrade fails until this is updated.
 */
export const ORT_WASM_BYTES = 14_848_852;

/** Bytes a first visit downloads, decoded: the runtime and the model's three files. The progress bar's total. */
export const FIRST_VISIT_BYTES =
  ORT_WASM_BYTES +
  SUMOOCR_TINY.files.det.bytes +
  SUMOOCR_TINY.files.rec.bytes +
  SUMOOCR_TINY.files.classes.bytes;

/**
 * The first-visit download as the page may state it ("about N MB"). It is the compressed transfer
 * size, which no build can know: set it only from the launch gate's `curl` against the deployment,
 * and record that check in `docs/architecture/ocr-local.md`. Until then the page states no size.
 */
export const FIRST_VISIT_SIZE_COPY: string | null = null;
