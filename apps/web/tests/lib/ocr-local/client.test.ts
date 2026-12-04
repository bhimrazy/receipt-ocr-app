import type { PageResult, WorkerReply, WorkerRequest } from "@receipt-ocr/ocr-local";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalOcr, LocalOcrError } from "@/lib/ocr-local/client";

class FakeWorker extends EventTarget {
  posted: WorkerRequest[] = [];
  terminated = false;
  postMessage(message: WorkerRequest) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: WorkerReply) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  crash() {
    this.dispatchEvent(new Event("error"));
  }
  last() {
    return this.posted.at(-1)!;
  }
}

const bitmap = () => ({}) as ImageBitmap;
const result = (lines: number) => ({ lines: Array(lines).fill(null) }) as unknown as PageResult;
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup() {
  const workers: FakeWorker[] = [];
  const ocr = createLocalOcr({
    createWorker: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    },
    firstTimeoutMs: 2000,
    warmTimeoutMs: 1000,
  });
  return { ocr, workers };
}

/** Sends `init` and answers it, so the worker is warm. */
async function warmUp({ ocr, workers }: ReturnType<typeof setup>) {
  const init = ocr.init();
  await flush();
  workers[0]!.reply({ type: "ready", id: workers[0]!.last().id, initMs: 5 });
  await expect(init).resolves.toBe(5);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createLocalOcr", () => {
  it("answers each request from the reply with its id", async () => {
    const t = setup();
    await warmUp(t);
    const read = t.ocr.read(bitmap());
    await flush();
    const w = t.workers[0]!;
    expect(w.last().type).toBe("read");
    w.reply({ type: "result", id: w.last().id + 99, result: result(9), decodeMs: 1 });
    w.reply({ type: "result", id: w.last().id, result: result(2), decodeMs: 1 });
    await expect(read).resolves.toMatchObject({ result: { lines: [null, null] } });
    expect(t.workers).toHaveLength(1);
  });

  it("sends one read at a time, and starts each timeout when the read is sent", async () => {
    const t = setup();
    await warmUp(t);
    const w = t.workers[0]!;
    const a = t.ocr.read(bitmap());
    const b = t.ocr.read(bitmap());
    await flush();
    expect(w.posted.filter((m) => m.type === "read")).toHaveLength(1);

    // A takes 800 ms of B's would-be budget; B still gets its full 1000 ms.
    await vi.advanceTimersByTimeAsync(800);
    w.reply({ type: "result", id: w.last().id, result: result(1), decodeMs: 0 });
    await expect(a).resolves.toBeDefined();
    await flush();
    expect(w.posted.filter((m) => m.type === "read")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(800);
    w.reply({ type: "result", id: w.last().id, result: result(3), decodeMs: 0 });
    await expect(b).resolves.toMatchObject({ result: { lines: [null, null, null] } });
  });

  it("routes an error to its own request, with the worker's kind and detail", async () => {
    const t = setup();
    await warmUp(t);
    const w = t.workers[0]!;
    const read = t.ocr.read(bitmap());
    await flush();
    const id = w.last().id;
    w.reply({ type: "error", id: id + 1, kind: "oom", detail: "RangeError" });
    w.reply({ type: "error", id, kind: "image", detail: "ImageReadError" });
    await expect(read).rejects.toMatchObject({ kind: "image", detail: "ImageReadError" });
    expect(w.terminated).toBe(false);
  });

  it("on a timeout, terminates that worker only and starts a fresh one next time", async () => {
    const t = setup();
    await warmUp(t);
    const stale = t.workers[0]!;
    const read = t.ocr.read(bitmap());
    const failed = expect(read).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(stale.terminated).toBe(true);

    const next = t.ocr.init();
    await flush();
    const fresh = t.workers[1]!;
    // The fresh worker is cold again, so it gets the first-run budget (2000 ms, not 1000).
    await vi.advanceTimersByTimeAsync(1500);
    // A late reply from the old worker changes nothing.
    stale.reply({ type: "ready", id: fresh.last().id, initMs: 1 });
    fresh.reply({ type: "ready", id: fresh.last().id, initMs: 7 });
    await expect(next).resolves.toBe(7);
    expect(fresh.terminated).toBe(false);
  });

  it("fails what is in flight when the worker crashes", async () => {
    const t = setup();
    const init = t.ocr.init();
    await flush();
    t.workers[0]!.crash();
    await expect(init).rejects.toBeInstanceOf(LocalOcrError);
    await expect(init).rejects.toMatchObject({ kind: "runtime" });
    expect(t.workers[0]!.terminated).toBe(true);
  });

  it("dispose fails the request in flight and the ones queued behind it", async () => {
    const t = setup();
    await warmUp(t);
    const a = t.ocr.read(bitmap());
    const b = t.ocr.read(bitmap());
    const failedA = expect(a).rejects.toMatchObject({ kind: "disposed" });
    const failedB = expect(b).rejects.toMatchObject({ kind: "disposed" });
    await flush();
    t.ocr.dispose();
    await failedA;
    await failedB;
    expect(t.workers).toHaveLength(1);
    expect(t.workers[0]!.terminated).toBe(true);
  });
});
