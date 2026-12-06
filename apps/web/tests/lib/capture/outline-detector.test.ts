import type { Detection, Quad } from "@receipt-ocr/vision";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createOutlineDetector,
  modelAllowed,
  type WorkerLike,
} from "@/lib/capture/outline-detector";
import type { OutlineReply, OutlineRequest } from "@/lib/capture/outline-protocol";

class FakeWorker extends EventTarget implements WorkerLike {
  posted: OutlineRequest[] = [];
  terminated = false;
  postMessage(message: unknown) {
    this.posted.push(message as OutlineRequest);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: Partial<OutlineReply> & { id: number }) {
    this.dispatchEvent(
      new MessageEvent("message", { data: { classical: null, model: null, ...data } }),
    );
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const paper = rect(0.2, 0.1, 0.8, 0.9);
const classical = (quad: Quad): Detection => ({ quad, confidence: 0.9, level: "suggest" });

const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
const photo = { width: 4000, height: 3000 } as ImageBitmap;

/** createImageBitmap that honours the resize, as browsers that pass the support check do. */
function stubBitmaps() {
  const make = vi.fn(
    async (_source: unknown, options?: { resizeWidth?: number; resizeHeight?: number }) => ({
      width: options?.resizeWidth ?? 256,
      height: options?.resizeHeight ?? 144,
      close: vi.fn(),
    }),
  );
  vi.stubGlobal("createImageBitmap", make);
  return make;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("createOutlineDetector, live checks", () => {
  it("sends the shrunk frame and the model's square, and gates the two answers", async () => {
    const make = stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(make).toHaveBeenCalledWith(video, expect.objectContaining({ resizeWidth: 256 }));
    expect(make).toHaveBeenCalledWith(
      video,
      expect.objectContaining({ resizeWidth: 224, resizeHeight: 224 }),
    );
    const sent = worker.posted[0]!;
    expect(sent.frame).not.toBeNull();
    expect(sent.square).not.toBeNull();
    expect(sent.wait).toBe(false);
    worker.reply({ id: sent.id, classical: classical(paper), model: { quad: paper, score: 1 } });
    await expect(pending).resolves.toMatchObject({
      quad: paper,
      level: "apply",
      detector: "model",
    });
  });

  it("sends no square with the model off, and answers with the classical detection", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker, useModel: false });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.posted[0]!.square).toBeNull();
    const found = { ...classical(paper), level: "apply" as const };
    worker.reply({ id: worker.posted[0]!.id, classical: found });
    await expect(pending).resolves.toEqual({ ...found, detector: "classical" });
  });

  it("skips a check while the previous one is still running", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const first = detector.detect(video);
    await expect(detector.detect(video)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.posted[0]!.id });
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
    await expect(pending).resolves.toBeNull();
    expect(worker.terminated).toBe(true);
  });

  it("drops a worker that errors", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.dispatchEvent(new Event("error"));
    await expect(pending).resolves.toBeNull();
    expect(worker.terminated).toBe(true);
  });
});

describe("createOutlineDetector, still photos", () => {
  it("asks the worker for the model only, waits for it, and gates with the page's detection", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(rect(0, 0, 1, 1)),
    });
    const pending = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    const sent = worker.posted[0]!;
    expect(sent.frame).toBeNull();
    expect(sent.wait).toBe(true);
    worker.reply({ id: sent.id, model: { quad: paper, score: 1 } });
    // The classical outline takes in the whole frame: the model's quad is offered, not applied.
    await expect(pending).resolves.toMatchObject({
      quad: paper,
      level: "suggest",
      detector: "model",
    });
  });

  it("keeps camera checks and still photos apart by request id", async () => {
    stubBitmaps();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(paper),
    });
    const live = detector.detect(video);
    const still = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    const stillRequest = worker.posted.find((r) => r.frame === null)!;
    const liveRequest = worker.posted.find((r) => r.frame !== null)!;
    worker.reply({ id: stillRequest.id, model: { quad: paper, score: 1 } });
    worker.reply({ id: liveRequest.id, classical: null });
    await expect(still).resolves.toMatchObject({ level: "apply" });
    await expect(live).resolves.toMatchObject({ quad: null, detector: "classical" });
  });

  it("falls back to the classical detection, with its own level, when the model can't answer", async () => {
    stubBitmaps();
    const found = { ...classical(paper), level: "apply" as const };
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
    });
    const pending = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.posted[0]!.id, model: null });
    await expect(pending).resolves.toEqual({ ...found, detector: "classical" });

    const offline = createOutlineDetector({
      createWorker: () => null,
      classicalStill: () => found,
    });
    await expect(offline.detectStill(photo)).resolves.toEqual({ ...found, detector: "classical" });
  });

  it("gives a stalled model the wait budget, then uses the classical detection", async () => {
    vi.useFakeTimers();
    stubBitmaps();
    const found = classical(paper);
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
    });
    const pending = detector.detectStill(photo);
    await vi.advanceTimersByTimeAsync(3000);
    expect(worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(pending).resolves.toEqual({ ...found, detector: "classical" });
    expect(worker.terminated).toBe(true);
  });
});

describe("modelAllowed", () => {
  it("runs the model where the runtime works, unless the browser asks to save data", () => {
    expect(modelAllowed({ unsupported: null, connection: undefined })).toBe(true);
    expect(modelAllowed({ unsupported: null, connection: { saveData: false } })).toBe(true);
    expect(modelAllowed({ unsupported: null, connection: { saveData: true } })).toBe(false);
    expect(modelAllowed({ unsupported: "no-simd", connection: undefined })).toBe(false);
  });
});
