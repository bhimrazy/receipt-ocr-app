import type { ErrorKind, PageResult, WorkerReply } from "@receipt-ocr/ocr-local";

export type ClientErrorKind = ErrorKind | "timeout";

export class LocalOcrError extends Error {
  constructor(readonly kind: ClientErrorKind) {
    super(`on-device OCR failed: ${kind}`);
    this.name = "LocalOcrError";
  }
}

/** The first run downloads and compiles the runtime and models; later runs only read. */
const FIRST_RUN_TIMEOUT_MS = 20_000;
const WARM_TIMEOUT_MS = 10_000;

/**
 * A module worker running on-device OCR. Load this module with a dynamic `import()` on the user's
 * action, so nothing is fetched or compiled on page load. A timeout terminates the worker; the
 * next call starts a fresh one.
 */
export function createLocalOcr() {
  let worker: Worker | null = null;
  let warm = false;
  let nextId = 0;

  const start = () =>
    (worker ??= new Worker(new URL("./ocr.worker.ts", import.meta.url), { type: "module" }));

  function stop() {
    worker?.terminate();
    worker = null;
    warm = false;
  }

  function request<T>(send: (w: Worker) => void, accept: (reply: WorkerReply) => T | undefined) {
    const w = start();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          stop();
          reject(new LocalOcrError("timeout"));
        },
        warm ? WARM_TIMEOUT_MS : FIRST_RUN_TIMEOUT_MS,
      );
      const finish = () => {
        clearTimeout(timer);
        w.removeEventListener("message", onMessage);
        w.removeEventListener("error", onError);
      };
      const onMessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (data.type === "error") {
          finish();
          reject(new LocalOcrError(data.kind));
          return;
        }
        const value = accept(data);
        if (value === undefined) return;
        finish();
        warm = true;
        resolve(value);
      };
      // A worker script that fails to load or throws at the top level.
      const onError = () => {
        finish();
        stop();
        reject(new LocalOcrError("runtime"));
      };
      w.addEventListener("message", onMessage);
      w.addEventListener("error", onError);
      send(w);
    });
  }

  return {
    /** Downloads, verifies and compiles everything; resolves with the time the worker spent. */
    init: () =>
      request(
        (w) => w.postMessage({ type: "init" }),
        (reply) => (reply.type === "ready" ? reply.initMs : undefined),
      ),
    /** Reads one image. The bitmap is transferred to the worker and unusable afterwards. */
    read(bitmap: ImageBitmap) {
      const id = ++nextId;
      return request<{ result: PageResult; decodeMs: number }>(
        (w) => w.postMessage({ type: "read", id, bitmap }, [bitmap]),
        (reply) =>
          reply.type === "result" && reply.id === id
            ? { result: reply.result, decodeMs: reply.decodeMs }
            : undefined,
      );
    },
    dispose: stop,
  };
}

export type LocalOcr = ReturnType<typeof createLocalOcr>;
