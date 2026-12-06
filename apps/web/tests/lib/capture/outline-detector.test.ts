import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutlineDetector, type WorkerLike } from "@/lib/capture/outline-detector";

class FakeWorker extends EventTarget implements WorkerLike {
  posted: unknown[] = [];
  terminated = false;
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
const bitmap = () => ({ width: 256, height: 144, close: vi.fn() });

function stubBitmaps() {
  const make = vi.fn(async () => bitmap());
  vi.stubGlobal("createImageBitmap", make);
  return make;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("createOutlineDetector", () => {
  it("sends a shrunk frame to the worker and returns its answer", async () => {
    const make = stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(make).toHaveBeenCalledWith(video, expect.objectContaining({ resizeWidth: 256 }));
    const found = { quad: null, confidence: 0, level: "none" };
    worker.reply(found);
    await expect(pending).resolves.toEqual(found);
  });

  it("skips a check while the previous one is still running", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const first = detector.detect(video);
    await expect(detector.detect(video)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply(null);
    await first;
    expect(worker.posted).toHaveLength(1);
  });

  it("gives up on a worker that stalls and stops using it", async () => {
    vi.useFakeTimers();
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.advanceTimersByTimeAsync(2500);
    // The stalled check ends as an unanswered one; the worker is dropped.
    await expect(pending).resolves.toBeDefined();
    expect(worker.terminated).toBe(true);
  });

  it("drops a worker that errors", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.dispatchEvent(new Event("error"));
    await pending;
    expect(worker.terminated).toBe(true);
  });
});
