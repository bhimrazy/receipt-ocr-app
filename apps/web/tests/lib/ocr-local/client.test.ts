import type { PageResult, WorkerReply, WorkerRequest } from "@receipt-ocr/ocr-local";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalOcr, LocalOcrError } from "@/lib/ocr-local/client";

class FakeWorker extends EventTarget {
  posted: WorkerRequest[] = [];
  terminated = false;
  /** Set to make the next postMessage throw, as a real one does for an uncloneable message. */
  refuse = false;
  postMessage(message: WorkerRequest) {
    if (this.refuse) {
      this.refuse = false;
      throw new DOMException("could not be cloned", "DataCloneError");
    }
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

const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap & { close: () => void };
const result = (lines: number) => ({ lines: Array(lines).fill(null) }) as unknown as PageResult;
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(onProgress?: (loaded: number, total: number) => void) {
  const workers: FakeWorker[] = [];
  const ocr = createLocalOcr({
    onProgress,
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

  it("answers an upright check with the worker's result and closes its bitmap", async () => {
    const t = setup();
    await warmUp(t);
    const image = bitmap();
    const upright = t.ocr.upright(image);
    await flush();
    const w = t.workers[0]!;
    expect(w.last().type).toBe("upright");
    const answer = { sure: true, turn: 90, read: 3, votes: { forward: 3, flipped: 0 }, ms: 5 };
    w.reply({ type: "upright", id: w.last().id, result: answer } as WorkerReply);
    await expect(upright).resolves.toEqual(answer);
    expect(image.close).toHaveBeenCalled();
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

  it("reports download progress without answering init", async () => {
    const seen: number[] = [];
    const t = setup((loaded) => seen.push(loaded));
    let settled = false;
    const init = t.ocr.init().finally(() => (settled = true));
    await flush();
    const w = t.workers[0]!;
    const id = w.last().id;
    w.reply({ type: "progress", id, loaded: 10, total: 100 });
    w.reply({ type: "progress", id: id + 1, loaded: 99, total: 100 });
    w.reply({ type: "progress", id, loaded: 60, total: 100 });
    await flush();
    expect(settled).toBe(false);
    expect(seen).toEqual([10, 60]);
    w.reply({ type: "ready", id, initMs: 3 });
    await expect(init).resolves.toBe(3);
  });

  it("times out a first load only after the download stops moving", async () => {
    const t = setup();
    const init = t.ocr.init();
    await flush();
    const w = t.workers[0]!;
    const id = w.last().id;
    // Three 1.5 s gaps add up to more than the 2 s first-run budget, but none is longer.
    for (const loaded of [10, 20, 30]) {
      await vi.advanceTimersByTimeAsync(1500);
      w.reply({ type: "progress", id, loaded, total: 100 });
    }
    expect(w.terminated).toBe(false);
    const failed = expect(init).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(2000);
    await failed;
    expect(w.terminated).toBe(true);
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
    const queued = bitmap();
    const a = t.ocr.read(bitmap());
    const b = t.ocr.read(queued);
    const failedA = expect(a).rejects.toMatchObject({ kind: "disposed" });
    const failedB = expect(b).rejects.toMatchObject({ kind: "disposed" });
    await flush();
    t.ocr.dispose();
    await failedA;
    await failedB;
    expect(t.workers).toHaveLength(1);
    expect(t.workers[0]!.terminated).toBe(true);
    // The queued read never reached a worker, so its bitmap is released here.
    expect(queued.close).toHaveBeenCalled();
  });

  it("fails a read whose message cannot be sent, closes its bitmap and keeps the worker", async () => {
    const t = setup();
    await warmUp(t);
    const w = t.workers[0]!;
    w.refuse = true;
    const image = bitmap();
    await expect(t.ocr.read(image)).rejects.toMatchObject({ kind: "image" });
    expect(image.close).toHaveBeenCalled();
    // No stale timer is left to kill the healthy worker later.
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.terminated).toBe(false);
    const next = t.ocr.read(bitmap());
    await flush();
    w.reply({ type: "result", id: w.last().id, result: result(1), decodeMs: 0 });
    await expect(next).resolves.toBeDefined();
    expect(t.workers).toHaveLength(1);
  });
});
