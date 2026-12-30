import {
  errorDetail,
  type ErrorKind,
  type PageResult,
  type UprightResult,
  type WorkerReply,
  type WorkerRequest,
} from "@receipt-ocr/ocr-local";

export type ClientErrorKind = ErrorKind | "timeout" | "disposed";

export class LocalOcrError extends Error {
  constructor(
    readonly kind: ClientErrorKind,
    readonly detail?: string,
  ) {
    super(`on-device OCR failed: ${kind}`);
    this.name = "LocalOcrError";
  }
}

/** What the client needs of a worker, so tests can pass a fake. */
export type WorkerLike = Pick<
  Worker,
  "postMessage" | "terminate" | "addEventListener" | "removeEventListener"
>;

type Options = {
  createWorker?: () => WorkerLike;
  /**
   * The first request downloads and compiles the runtime and models; later ones only read. Each
   * download progress event starts the timeout again, so a slow download that is still moving
   * never times out.
   */
  firstTimeoutMs?: number;
  warmTimeoutMs?: number;
  /** Download progress of the runtime and models, in decoded bytes. */
  onProgress?: (loaded: number, total: number) => void;
};

const defaultWorker = () =>
  new Worker(new URL("./ocr.worker.ts", import.meta.url), { type: "module" });

type Pending = {
  resolve(reply: WorkerReply): void;
  reject(error: Error): void;
  timer: number;
  /** Starts this request's timeout, or starts it again. */
  arm(): void;
};

/** One worker and the requests sent to it. Closing it settles every one of them. */
type Session = { worker: WorkerLike; pending: Map<number, Pending>; warm: boolean };

/**
 * A module worker running on-device OCR. Load this module with a dynamic `import()` on the user's
 * action, so nothing is fetched or compiled on page load. Requests run one at a time, and each
 * one's timeout starts when it is sent, not when it was queued. A timeout or a worker crash
 * terminates that worker and fails its requests; the next request starts a fresh worker.
 */
export function createLocalOcr({
  createWorker = defaultWorker,
  firstTimeoutMs = 20_000,
  warmTimeoutMs = 10_000,
  onProgress,
}: Options = {}) {
  let session: Session | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let nextId = 0;
  // Bumped by dispose(), so requests still queued behind it fail instead of starting a worker.
  let generation = 0;

  function close(s: Session, kind: ClientErrorKind) {
    if (session === s) session = null;
    s.worker.terminate();
    for (const p of s.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new LocalOcrError(kind));
    }
    s.pending.clear();
  }

  function open(): Session {
    if (session) return session;
    const s: Session = { worker: createWorker(), pending: new Map(), warm: false };
    s.worker.addEventListener("message", (event) => {
      const reply = (event as MessageEvent<WorkerReply>).data;
      const p = s.pending.get(reply.id);
      if (!p) return;
      if (reply.type === "progress") {
        p.arm();
        onProgress?.(reply.loaded, reply.total);
        return;
      }
      s.pending.delete(reply.id);
      clearTimeout(p.timer);
      if (reply.type === "error") {
        p.reject(new LocalOcrError(reply.kind, reply.detail));
        return;
      }
      s.warm = true;
      p.resolve(reply);
    });
    // The script failed to load or threw at the top level: nothing in flight will answer.
    s.worker.addEventListener("error", () => close(s, "runtime"));
    session = s;
    return s;
  }

  function send(request: (id: number) => WorkerRequest, transfer: Transferable[] = []) {
    const s = open();
    const id = ++nextId;
    return new Promise<WorkerReply>((resolve, reject) => {
      const budget = s.warm ? warmTimeoutMs : firstTimeoutMs;
      const p: Pending = {
        resolve,
        reject,
        timer: 0,
        arm() {
          clearTimeout(p.timer);
          p.timer = setTimeout(() => close(s, "timeout"), budget) as unknown as number;
        },
      };
      p.arm();
      s.pending.set(id, p);
      try {
        s.worker.postMessage(request(id), transfer);
      } catch (error) {
        // Nothing reached the worker (a detached or closed bitmap cannot be cloned), so the
        // worker is healthy: drop this request without letting its timer kill the worker.
        clearTimeout(p.timer);
        s.pending.delete(id);
        reject(new LocalOcrError("image", errorDetail(error)));
      }
    });
  }

  function enqueue<T>(task: () => Promise<T>, dropped?: () => void): Promise<T> {
    const queuedIn = generation;
    const run = queue.then(() => {
      if (queuedIn !== generation) {
        dropped?.();
        throw new LocalOcrError("disposed");
      }
      return task();
    });
    queue = run.catch(() => undefined);
    return run;
  }

  return {
    /** Downloads, verifies and compiles everything; resolves with the time the worker spent. */
    init: () =>
      enqueue(async () => {
        const reply = await send((id) => ({ type: "init", id }));
        return reply.type === "ready" ? reply.initMs : 0;
      }),
    /**
     * Reads one image. The client owns the bitmap from here: it is transferred to the worker, or
     * closed if the read never reaches it (closing a transferred bitmap does nothing).
     */
    read: (bitmap: ImageBitmap) =>
      enqueue(
        async () => {
          try {
            const reply = await send((id) => ({ type: "read", id, bitmap }), [bitmap]);
            if (reply.type !== "result") throw new LocalOcrError("runtime");
            return { result: reply.result as PageResult, decodeMs: reply.decodeMs };
          } finally {
            bitmap.close();
          }
        },
        () => bitmap.close(),
      ),
    /** Which way up a page is (see `detectUpright`). Owns and closes the bitmap, like `read`. */
    upright: (bitmap: ImageBitmap) =>
      enqueue(
        async () => {
          try {
            const reply = await send((id) => ({ type: "upright", id, bitmap }), [bitmap]);
            if (reply.type !== "upright") throw new LocalOcrError("runtime");
            return reply.result as UprightResult;
          } finally {
            bitmap.close();
          }
        },
        () => bitmap.close(),
      ),
    /** Stops the worker; requests in flight or queued fail with `disposed`. */
    dispose() {
      generation++;
      if (session) close(session, "disposed");
    },
  };
}

export type LocalOcr = ReturnType<typeof createLocalOcr>;
