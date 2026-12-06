import type { Detection, ModelCorners } from "@receipt-ocr/vision";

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

export type OutlineReply = {
  id: number;
  /** Null when no frame was sent or the classical check failed. */
  classical: Detection | null;
  /** Null when no square was sent, or the model is loading, failed or could not run. */
  model: ModelCorners | null;
};

/** The corner model's input: the whole frame stretched to a square, no letterbox. */
export const MODEL_SIZE = 224;
/** How long a still photo may wait for the model, counted from the start of its load. */
export const MODEL_WAIT_MS = 2000;
