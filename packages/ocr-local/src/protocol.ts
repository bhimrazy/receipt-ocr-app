import type { PageResult } from "./pipeline";

/** Main thread to worker. The bitmap is transferred, not copied. */
export type WorkerRequest = { type: "init" } | { type: "read"; id: number; bitmap: ImageBitmap };

export type ErrorKind = "model-integrity" | "oom" | "runtime";

/** Worker to main thread. */
export type WorkerReply =
  | { type: "ready"; initMs: number }
  | { type: "result"; id: number; result: PageResult; decodeMs: number }
  | { type: "error"; id?: number; kind: ErrorKind };
