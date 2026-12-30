import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutlineDetector, type WorkerLike } from "@/lib/capture/outline-detector";
import { FRAME_TIMEOUT_MS } from "@/lib/capture/video-frame";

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

  it("misses one check, and keeps the worker, when the video cannot give a frame", async () => {
    const make = stubBitmaps();
    make.mockRejectedValueOnce(new DOMException("no frame", "InvalidStateError"));
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    await expect(detector.detect(video)).resolves.toBeNull();
    expect(worker.terminated).toBe(false);
    void detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
  });

  it("carries on after a frame that never comes, and closes one that comes too late", async () => {
    vi.useFakeTimers();
    const make = stubBitmaps();
    let arrive!: (b: ReturnType<typeof bitmap>) => void;
    make.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const stuck = detector.detect(video);
    await vi.advanceTimersByTimeAsync(FRAME_TIMEOUT_MS);
    await expect(stuck).resolves.toBeNull();
    expect(worker.terminated).toBe(false);
    void detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    const late = bitmap();
    arrive(late);
    await vi.waitFor(() => expect(late.close).toHaveBeenCalled());
    expect(worker.posted).toHaveLength(1);
  });

  it("reads nothing while the video has no picture", async () => {
    const make = stubBitmaps();
    const detector = createOutlineDetector({ createWorker: () => new FakeWorker() });
    const black = { ...video, readyState: 1 } as HTMLVideoElement;
    await expect(detector.detect(black)).resolves.toBeNull();
    expect(make).not.toHaveBeenCalled();
  });
});
