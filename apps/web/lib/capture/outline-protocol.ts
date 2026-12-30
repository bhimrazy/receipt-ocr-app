import type { Detection, GatedDetection, ModelCorners } from "@receipt-ocr/vision";

/**
 * One check: `frame` (already shrunk to `detectQuad`'s size) for the classical detector, and
 * `square` (the whole frame stretched to the corner model's 224 x 224) for the model. Either may
 * be null. `wait` lets a still photo wait for a model that is still loading.
 */
export type OutlineRequest = {
  id: number;
  frame: ImageBitmap | null;
  square: ImageBitmap | null;
  wait: boolean;
};

/** The worker's model after a check: not asked for, still loading, ready, or failed for good. */
export type WorkerModelState = "off" | "loading" | "ready" | "failed";

export type OutlineReply = {
  id: number;
  /** Null when no frame was sent or the classical check failed. */
  classical: Detection | null;
  /** Null when no square was sent, or the model is loading, failed or could not read the square. */
  model: ModelCorners | null;
  modelState: WorkerModelState;
};

/** Sent once, when the model's load ends either way, even if no check is waiting for a reply. */
export type ModelSettled = { settled: true };
export type WorkerMessage = OutlineReply | ModelSettled;

/**
 * Why the classical detector decided alone: the model was switched off for everyone (`off`),
 * was still loading or timed out (`not_loaded`), failed in this session (`failed`), ended the
 * page on an earlier visit (`crashed`), cannot run in this browser (`unsupported`), was skipped
 * for Save-Data (`save_data`), or for a library photo on a device without touch where the model
 * was not already cached (`desktop`). Sent with the crop telemetry.
 */
export const MODEL_FALLBACKS = [
  "off",
  "not_loaded",
  "failed",
  "crashed",
  "unsupported",
  "save_data",
  "desktop",
] as const;
export type ModelFallback = (typeof MODEL_FALLBACKS)[number];

/** A gated detection, with the reason when the model had no part in it. */
export type OutlineDetection = GatedDetection & { fallback?: ModelFallback };

/** The corner model's input: the whole frame stretched to a square, no letterbox. */
export const MODEL_SIZE = 224;
/** How long a still photo may wait for the model, counted from the start of its load. */
export const MODEL_WAIT_MS = 2000;
