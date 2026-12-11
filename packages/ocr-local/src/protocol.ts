import { ModelIntegrityError, ModelShapeError } from "./load";
import type { PageResult } from "./pipeline";
import type { UprightResult } from "./upright";

/** Main thread to worker. Every request has an id its reply carries; the bitmap is transferred. */
export type WorkerRequest =
  | { type: "init"; id: number }
  | { type: "read"; id: number; bitmap: ImageBitmap }
  | { type: "upright"; id: number; bitmap: ImageBitmap };

export type ErrorKind = "model-integrity" | "oom" | "image" | "runtime";

/**
 * Worker to main thread. `progress` comes before the answer while the runtime and model download
 * (decoded bytes); exactly one of the others answers each request.
 */
export type WorkerReply =
  | { type: "progress"; id: number; loaded: number; total: number }
  | { type: "ready"; id: number; initMs: number }
  | { type: "result"; id: number; result: PageResult; decodeMs: number }
  | { type: "upright"; id: number; result: UprightResult }
  | { type: "error"; id: number; kind: ErrorKind; detail: string };

/** The image could not be drawn or read back (a canvas over the browser's size limit, for one). */
export class ImageReadError extends Error {
  constructor() {
    super("could not read the image's pixels");
    this.name = "ImageReadError";
  }
}

// Allocation failures as V8, Safari and ONNX Runtime word them.
const OUT_OF_MEMORY =
  /out of memory|failed to allocate|bad_alloc|allocation failed|maximum memory size/i;

export function errorKind(error: unknown): ErrorKind {
  if (error instanceof ModelIntegrityError) return "model-integrity";
  if (error instanceof ImageReadError) return "image";
  if (error instanceof Error && OUT_OF_MEMORY.test(error.message)) return "oom";
  return "runtime";
}

/** A short token for telemetry: the error's class name, never its message. */
export function errorDetail(error: unknown): string {
  if (error instanceof ModelShapeError) return `shape-${error.model}`;
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z]{1,40}$/.test(name) ? name : "unknown";
}
