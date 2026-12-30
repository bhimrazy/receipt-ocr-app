import { CROP_MARGIN, growQuad, type Detection, type Quad } from "@receipt-ocr/vision";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOutlineDetector as createDetector,
  MODEL_CACHE,
  modelOffReason,
  SHARED_IDLE_MS,
  type OutlineDetector,
  type WorkerLike,
} from "@/lib/capture/outline-detector";
import { FRAME_TIMEOUT_MS } from "@/lib/capture/video-frame";
import type { ModelFallback, OutlineReply, OutlineRequest } from "@/lib/capture/outline-protocol";

const renderStill = vi.hoisted(() => ({ detection: null as Detection | null }));
vi.mock("@/lib/capture/render", () => ({ detectOnBitmap: () => renderStill.detection }));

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
    const reply = { classical: null, model: null, modelState: "loading", ...data };
    if (data.model && !data.modelState) reply.modelState = "ready";
    // The worker says its load is over before any reply that tells how it went.
    if (reply.modelState === "ready" || reply.modelState === "failed") this.settle();
    this.dispatchEvent(new MessageEvent("message", { data: reply }));
  }
  settle() {
    this.dispatchEvent(new MessageEvent("message", { data: { settled: true } }));
  }
  last() {
    return this.posted.at(-1)!;
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const paper = rect(0.2, 0.1, 0.8, 0.9);
/** What the page draws and crops for `paper`. */
const outline = growQuad(paper, CROP_MARGIN);
const classical = (quad: Quad, level: Detection["level"] = "suggest"): Detection => ({
  quad,
  confidence: 0.9,
  level,
});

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

/** Leave to load the model, given at once unless a test says otherwise. */
const leave = (granted: Promise<ModelFallback | null> = Promise.resolve(null)) => ({
  granted,
  end: vi.fn<() => void>(),
});
const createOutlineDetector = (options: Parameters<typeof createDetector>[0]) =>
  createDetector({ beginLoad: () => leave(), ...options });

/** Workers handed out in order, so a test can see a restart. */
function workers() {
  const made: FakeWorker[] = [];
  return {
    made,
    create: () => {
      const w = new FakeWorker();
      made.push(w);
      return w;
    },
  };
}

/** One camera check, posted and still unanswered. */
async function check(detector: OutlineDetector, worker: FakeWorker) {
  const before = worker.posted.length;
  const pending = detector.detect(video);
  await vi.waitFor(() => expect(worker.posted).toHaveLength(before + 1));
  return { pending, sent: worker.last() };
}

/** One camera check the worker answers at once; the first one also asks for leave to load. */
async function answered(
  detector: OutlineDetector,
  worker: FakeWorker,
  reply: Partial<OutlineReply> = {},
) {
  const { pending, sent } = await check(detector, worker);
  worker.reply({ id: sent.id, ...reply });
  return pending;
}

beforeEach(() => stubBitmaps());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("createOutlineDetector, live checks", () => {
  it("reads the video once per check, for both detectors, and gates the two answers", async () => {
    const make = vi.mocked(createImageBitmap);
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    await answered(detector, worker);
    const { pending, sent } = await check(detector, worker);
    expect(make).toHaveBeenCalledTimes(2);
    expect(make).toHaveBeenLastCalledWith(video, expect.objectContaining({ resizeWidth: 256 }));
    expect(sent).toMatchObject({ classical: true, model: true, wait: false });
    worker.reply({ id: sent.id, classical: classical(paper), model: { quad: paper, score: 1 } });
    await expect(pending).resolves.toMatchObject({
      quad: outline,
      level: "apply",
      detector: "model",
    });
  });

  it("never asks for a model that is off, and says why the classical detection decided", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker, modelOff: "save_data" });
    const found = classical(paper, "apply");
    await answered(detector, worker, { modelState: "off" });
    await expect(
      answered(detector, worker, { classical: found, modelState: "off" }),
    ).resolves.toEqual({ ...found, quad: outline, detector: "classical", fallback: "save_data" });
    expect(worker.posted.every((request) => !request.model)).toBe(true);
  });

  it("lets the classical detection apply while the model is still loading", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id, classical: classical(paper, "apply") });
    await expect(pending).resolves.toMatchObject({
      level: "apply",
      detector: "classical",
      fallback: "not_loaded",
    });
  });

  it("shows no outline, not the classical one, when the ready model gave no answer", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    // Ready, but no answer for this frame (the image could not be read).
    worker.reply({
      id: worker.last().id,
      classical: classical(paper, "apply"),
      modelState: "ready",
    });
    await expect(pending).resolves.toMatchObject({ quad: null, level: "none", detector: "model" });
  });

  it("skips a check while the previous one is still running", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const first = detector.detect(video);
    await expect(detector.detect(video)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id });
    await first;
    expect(worker.posted).toHaveLength(1);
  });

  it("drops a stalled worker, starts one new worker, and gives up after that", async () => {
    vi.useFakeTimers();
    const pool = workers();
    const detector = createOutlineDetector({ createWorker: pool.create });
    const stalled = detector.detect(video);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(stalled).resolves.toBeNull();
    expect(pool.made[0]!.terminated).toBe(true);

    // The next check starts a second worker, which answers.
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made).toHaveLength(2));
    const second = pool.made[1]!;
    await vi.waitFor(() => expect(second.posted).toHaveLength(1));
    second.reply({ id: second.last().id });
    await vi.advanceTimersByTimeAsync(0);
    await expect(
      answered(detector, second, { model: { quad: paper, score: 1 } }),
    ).resolves.toMatchObject({ detector: "model" });

    // It stalls too: no third worker. The model itself never failed, and the reason says so.
    const again = detector.detect(video);
    await vi.advanceTimersByTimeAsync(2500);
    await again;
    expect(second.terminated).toBe(true);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    await expect(detector.detect(video)).resolves.toMatchObject({
      detector: "classical",
      fallback: "worker_lost",
    });
    expect(pool.made).toHaveLength(2);
  });

  it("forgives a stall after 20 good answers, so a later one still gets a new worker", async () => {
    vi.useFakeTimers();
    const pool = workers();
    const detector = createOutlineDetector({ createWorker: pool.create });
    const stall = async () => {
      const stalled = detector.detect(video);
      await vi.advanceTimersByTimeAsync(2500);
      await stalled;
    };
    await stall();
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made[1]?.posted).toHaveLength(1));
    const second = pool.made[1]!;
    second.reply({ id: second.last().id });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 1; i < 20; i++) await answered(detector, second, { modelState: "ready" });
    await stall();
    expect(second.terminated).toBe(true);
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made).toHaveLength(3));
  });

  it("keeps a worker whose answer arrived while the page was frozen", async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const { pending, sent } = await check(detector, worker);
    // The page thaws: the overdue timer runs first, then the answer that was already waiting.
    vi.advanceTimersToNextTimer();
    worker.reply({ id: sent.id, classical: classical(paper) });
    await expect(pending).resolves.toMatchObject({ quad: outline });
    await vi.advanceTimersByTimeAsync(100);
    expect(worker.terminated).toBe(false);
  });

  it("does not take a worker busy loading the model for a stalled one, but does afterwards", async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(paper),
    });
    await answered(detector, worker);
    for (let i = 0; i < 2; i++) {
      const { pending, sent } = await check(detector, worker);
      expect(sent.model).toBe(true);
      await vi.advanceTimersByTimeAsync(2500);
      await expect(pending).resolves.toBeNull();
    }
    expect(worker.terminated).toBe(false);
    // A photo doesn't wait on a load that has already taken this long.
    const asked = worker.posted.length;
    await expect(detector.detectStill(photo)).resolves.toMatchObject({ fallback: "not_loaded" });
    expect(worker.posted).toHaveLength(asked);

    worker.settle();
    const { pending } = await check(detector, worker);
    await vi.advanceTimersByTimeAsync(2500);
    await pending;
    expect(worker.terminated).toBe(true);
  });

  it("gives up on a model that hangs while loading, for this page, and keeps the classical outline", async () => {
    vi.useFakeTimers();
    // Its own copy of the module: what the page remembers must not reach the other tests.
    vi.resetModules();
    const { createOutlineDetector: create, modelOffReason: offReason } =
      await import("@/lib/capture/outline-detector");
    const works = { unsupported: null, connection: undefined };
    const pool = workers();
    const beginLoad = vi.fn(() => leave());
    const detector = create({ createWorker: pool.create, beginLoad });
    const first = pool.made[0]!;
    await answered(detector, first);
    const miss = async () => {
      const { pending } = await check(detector, first);
      await vi.advanceTimersByTimeAsync(2500);
      await expect(pending).resolves.toBeNull();
    };
    for (let i = 0; i < 7; i++) await miss();
    expect(first.terminated).toBe(false);
    expect(offReason(works)).toBeNull();
    await miss();
    expect(first.terminated).toBe(true);

    // The new worker is not asked for the model again, so it can't hang the same way.
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(pool.made[1]?.posted).toHaveLength(1));
    const second = pool.made[1]!;
    expect(second.last().model).toBe(false);
    second.reply({ id: second.last().id, classical: classical(paper), modelState: "off" });
    await expect(pending).resolves.toMatchObject({ quad: outline, fallback: "failed" });
    expect(beginLoad).toHaveBeenCalledTimes(1);
    // Nor is the detector of the next camera opening.
    expect(offReason(works)).toBe("failed");
  });

  it("does not take a slow download, a frozen page or an ordinary stall for a hung model", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createOutlineDetector: create, modelOffReason: offReason } =
      await import("@/lib/capture/outline-detector");
    const pool = workers();
    const detector = create({ createWorker: pool.create, beginLoad: () => leave() });
    const worker = pool.made[0]!;
    const miss = async (w: FakeWorker) => {
      const { pending } = await check(detector, w);
      await vi.advanceTimersByTimeAsync(2500);
      await pending;
    };
    // The model downloads for a minute; the worker answers all along, now and then late.
    await answered(detector, worker);
    for (let i = 0; i < 12; i++) {
      await miss(worker);
      await answered(detector, worker);
    }
    // Then the phone freezes the page for a minute with a check under way.
    const { pending } = await check(detector, worker);
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(2500);
    await pending;
    expect(worker.terminated).toBe(false);

    // Loaded: a stall now drops the worker, and the next one is still asked for the model.
    worker.settle();
    await miss(worker);
    expect(worker.terminated).toBe(true);
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made[1]?.posted).toHaveLength(1));
    const second = pool.made[1]!;
    second.reply({ id: second.last().id });
    await vi.advanceTimersByTimeAsync(0);
    await check(detector, second);
    expect(second.last().model).toBe(true);
    expect(offReason({ unsupported: null, connection: undefined })).toBeNull();
  });

  it("misses one check, and keeps the worker and its model, when the video cannot give a frame", async () => {
    const make = vi.mocked(createImageBitmap);
    const pool = workers();
    const detector = createOutlineDetector({ createWorker: pool.create });
    await answered(detector, pool.made[0]!);
    make.mockRejectedValueOnce(new DOMException("no frame", "InvalidStateError"));
    await expect(detector.detect(video)).resolves.toBeNull();
    const black = { ...video, readyState: 1 } as HTMLVideoElement;
    await expect(detector.detect(black)).resolves.toBeNull();
    await check(detector, pool.made[0]!);
    expect(pool.made).toHaveLength(1);
    expect(pool.made[0]!.terminated).toBe(false);
  });

  it("carries on after a frame that never comes, and closes one that comes too late", async () => {
    vi.useFakeTimers();
    let arrive!: (bitmap: ImageBitmap) => void;
    vi.mocked(createImageBitmap).mockReturnValueOnce(
      new Promise((resolve) => (arrive = resolve as typeof arrive)) as never,
    );
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const stuck = detector.detect(video);
    await vi.advanceTimersByTimeAsync(FRAME_TIMEOUT_MS);
    await expect(stuck).resolves.toBeNull();
    expect(worker.terminated).toBe(false);
    await check(detector, worker);
    const late = { width: 256, height: 144, close: vi.fn<() => void>() };
    arrive(late as unknown as ImageBitmap);
    await vi.waitFor(() => expect(late.close).toHaveBeenCalled());
    expect(worker.posted).toHaveLength(1);
  });

  it("drops a worker that errors, and the next check starts another", async () => {
    const pool = workers();
    const detector = createOutlineDetector({ createWorker: pool.create });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(pool.made[0]!.posted).toHaveLength(1));
    pool.made[0]!.dispatchEvent(new Event("error"));
    await expect(pending).resolves.toBeNull();
    expect(pool.made[0]!.terminated).toBe(true);
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made).toHaveLength(2));
  });
});

describe("createOutlineDetector, still photos", () => {
  it("asks the worker for the model only, waits for it, and gates with the page's detection", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(rect(0, 0, 1, 1)),
    });
    const pending = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    const sent = worker.last();
    expect(sent).toMatchObject({ classical: false, model: true, wait: true });
    worker.reply({ id: sent.id, model: { quad: paper, score: 1 } });
    // The classical outline takes in the whole frame: the model's quad is offered, not applied.
    await expect(pending).resolves.toMatchObject({
      quad: outline,
      level: "suggest",
      detector: "model",
    });
  });

  it("keeps camera checks and still photos apart by request id", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(paper),
    });
    const live = detector.detect(video);
    const still = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    const stillRequest = worker.posted.find((r) => !r.classical)!;
    const liveRequest = worker.posted.find((r) => r.classical)!;
    worker.reply({ id: stillRequest.id, model: { quad: paper, score: 1 } });
    worker.reply({ id: liveRequest.id, classical: null, modelState: "ready" });
    await expect(still).resolves.toMatchObject({ level: "apply" });
    await expect(live).resolves.toMatchObject({ quad: null, detector: "model" });
  });

  it("falls back to the classical detection, with its own level, when the model is not loaded", async () => {
    const found = classical(paper, "apply");
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
    });
    const pending = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id, modelState: "failed" });
    await expect(pending).resolves.toEqual({
      ...found,
      quad: outline,
      detector: "classical",
      fallback: "failed",
    });

    const none = createOutlineDetector({ createWorker: () => null, classicalStill: () => found });
    await expect(none.detectStill(photo)).resolves.toMatchObject({
      level: "apply",
      detector: "classical",
      fallback: "unsupported",
    });
  });

  it("drops a worker that never answers a still, retries once, then stops waiting", async () => {
    vi.useFakeTimers();
    const pool = workers();
    const found = classical(paper);
    const detector = createOutlineDetector({
      createWorker: pool.create,
      classicalStill: () => found,
    });
    const first = detector.detectStill(photo);
    await vi.waitFor(() => expect(pool.made[0]!.posted).toHaveLength(1));
    pool.made[0]!.settle();
    await vi.advanceTimersByTimeAsync(4500);
    await expect(first).resolves.toEqual({
      ...found,
      quad: outline,
      detector: "classical",
      fallback: "not_loaded",
    });
    expect(pool.made[0]!.terminated).toBe(true);

    const second = detector.detectStill(photo);
    await vi.waitFor(() => expect(pool.made[1]?.posted).toHaveLength(1));
    pool.made[1]!.settle();
    await vi.advanceTimersByTimeAsync(4500);
    await expect(second).resolves.toMatchObject({
      ...found,
      quad: outline,
      fallback: "worker_lost",
    });
    expect(pool.made[1]!.terminated).toBe(true);

    // No worker is left, so the third photo does not wait at all.
    await expect(detector.detectStill(photo)).resolves.toMatchObject({
      ...found,
      quad: outline,
      fallback: "worker_lost",
    });
    expect(pool.made).toHaveLength(2);
  });

  it("gives a timed-out still the classical detection, even when the model was ready", async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const found = classical(paper, "apply");
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
    });
    const first = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id, model: { quad: paper, score: 1 } });
    await first;
    const second = detector.detectStill(photo);
    await vi.advanceTimersByTimeAsync(4500);
    await expect(second).resolves.toEqual({
      ...found,
      quad: outline,
      detector: "classical",
      fallback: "not_loaded",
    });
  });

  it("gives a still no outline when the ready model answered without one", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => classical(paper, "apply"),
    });
    const pending = detector.detectStill(photo);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id, modelState: "ready" });
    await expect(pending).resolves.toMatchObject({ quad: null, level: "none", detector: "model" });
  });

  it("falls back to the classical detection when the photo cannot be posted", async () => {
    const worker = new FakeWorker();
    worker.postMessage = () => {
      throw new DOMException("could not clone", "DataCloneError");
    };
    const found = classical(paper);
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
    });
    await expect(detector.detectStill(photo)).resolves.toMatchObject({ detector: "classical" });
  });
});

describe("createOutlineDetector, leave to load the model", () => {
  const found = classical(paper, "apply");

  it("never asks for the model after an earlier crash, in the camera and for a still, and says so", async () => {
    const worker = new FakeWorker();
    const beginLoad = vi.fn(() => leave(Promise.resolve("crashed")));
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
      beginLoad,
    });
    await expect(detector.detectStill(photo)).resolves.toEqual({
      ...found,
      quad: outline,
      detector: "classical",
      fallback: "crashed",
    });
    expect(worker.posted).toHaveLength(0);
    const live = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.last().model).toBe(false);
    worker.reply({ id: worker.last().id, classical: found, modelState: "off" });
    await expect(live).resolves.toMatchObject({ level: "apply", fallback: "crashed" });
    expect(beginLoad).toHaveBeenCalledTimes(1);
  });

  it("runs the classical check alone while another tab loads the model, then asks for it", async () => {
    let give!: (refusal: null) => void;
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
      beginLoad: () => leave(new Promise((resolve) => (give = resolve))),
    });
    const first = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.last().model).toBe(false);
    worker.reply({ id: worker.last().id, classical: found, modelState: "off" });
    await expect(first).resolves.toMatchObject({ fallback: "not_loaded" });
    await expect(detector.detectStill(photo)).resolves.toMatchObject({ fallback: "not_loaded" });
    expect(worker.posted).toHaveLength(1);
    give(null);
    void detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.last().model).toBe(true);
  });

  it("ends the load when the worker says it settled, and keeps asking for the model", async () => {
    const worker = new FakeWorker();
    const load = leave();
    const detector = createOutlineDetector({ createWorker: () => worker, beginLoad: () => load });
    const first = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.reply({ id: worker.last().id });
    await first;
    expect(load.end).not.toHaveBeenCalled();
    worker.dispatchEvent(new MessageEvent("message", { data: { settled: true } }));
    expect(load.end).toHaveBeenCalledTimes(1);
    void detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.last().model).toBe(true);
  });

  it("ends the load with its worker, and asks again for the next one", async () => {
    const pool = workers();
    const loads = [leave(), leave()];
    const beginLoad = vi.fn(() => loads[beginLoad.mock.calls.length - 1]!);
    const detector = createOutlineDetector({ createWorker: pool.create, beginLoad });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(pool.made[0]!.posted).toHaveLength(1));
    pool.made[0]!.dispatchEvent(new Event("error"));
    await pending;
    expect(loads[0]!.end).toHaveBeenCalled();
    void detector.detect(video);
    await vi.waitFor(() => expect(pool.made[1]?.posted).toHaveLength(1));
    expect(beginLoad).toHaveBeenCalledTimes(2);
    detector.close();
    expect(loads[1]!.end).toHaveBeenCalled();
  });

  it("asks for nothing when closed while a photo or frame is being prepared", async () => {
    const beginLoad = vi.fn(() => leave());
    for (const check of ["detect", "detectStill"] as const) {
      const detector = createOutlineDetector({
        createWorker: () => new FakeWorker(),
        classicalStill: () => found,
        beginLoad,
      });
      const pending = check === "detect" ? detector.detect(video) : detector.detectStill(photo);
      detector.close();
      await pending;
    }
    expect(beginLoad).not.toHaveBeenCalled();
  });
});

describe("modelOffReason", () => {
  it("runs the model where the runtime works, unless the browser asks to save data", () => {
    expect(modelOffReason({ unsupported: null, connection: undefined })).toBeNull();
    expect(modelOffReason({ unsupported: null, connection: { saveData: false } })).toBeNull();
    expect(modelOffReason({ unsupported: null, connection: { saveData: true } })).toBe("save_data");
    expect(modelOffReason({ unsupported: "no-simd", connection: undefined })).toBe("unsupported");
  });

  it("is off for everyone when the build sets NEXT_PUBLIC_CORNER_MODEL=off", () => {
    vi.stubGlobal("navigator", {});
    vi.stubEnv("NEXT_PUBLIC_CORNER_MODEL", "off");
    expect(modelOffReason()).toBe("off");
    vi.stubEnv("NEXT_PUBLIC_CORNER_MODEL", "");
    expect(modelOffReason()).not.toBe("off");
  });
});

describe("acquireOutlineDetector", () => {
  const fake = (lostAt: () => number | null = () => null) =>
    ({ detect: vi.fn(), detectStill: vi.fn(), lostAt, close: vi.fn() }) as OutlineDetector;
  const load = async () => {
    vi.resetModules();
    return import("@/lib/capture/outline-detector");
  };

  it("shares one detector between holders and closes it SHARED_IDLE_MS after the last lets go", async () => {
    vi.useFakeTimers();
    const { acquireOutlineDetector } = await load();
    const made = fake();
    const create = vi.fn(() => made);
    const camera = acquireOutlineDetector(create);
    const review = acquireOutlineDetector(create);
    expect(create).toHaveBeenCalledTimes(1);
    expect(review.detector).toBe(camera.detector);
    camera.release();
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS);
    expect(made.close).not.toHaveBeenCalled();
    review.release();
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS - 1);
    expect(made.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(made.close).toHaveBeenCalledTimes(1);
    // Afterwards a new holder gets a new detector.
    acquireOutlineDetector(create);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("keeps the detector when someone takes it again before the timer, and ignores a second release", async () => {
    vi.useFakeTimers();
    const { acquireOutlineDetector } = await load();
    const made = fake();
    const first = acquireOutlineDetector(() => made);
    first.release();
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS / 2);
    const second = acquireOutlineDetector(() => fake());
    expect(second.detector).toBe(made);
    // A second release of the first hold must not count against the second.
    first.release();
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS * 2);
    expect(made.close).not.toHaveBeenCalled();
    second.release();
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS);
    expect(made.close).toHaveBeenCalledTimes(1);
  });

  it("replaces a detector that lost its worker, but not at every photo", async () => {
    vi.useFakeTimers();
    const { acquireOutlineDetector } = await load();
    let lostAt: number | null = null;
    const dead = fake(() => lostAt);
    const fresh = fake();
    const camera = acquireOutlineDetector(() => dead);
    lostAt = Date.now();
    camera.release();
    const next = () => acquireOutlineDetector(() => fresh);
    // Photos of the review keep it from idling out.
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS / 2);
    const early = next();
    expect(early.detector).toBe(dead);
    await vi.advanceTimersByTimeAsync(SHARED_IDLE_MS / 2);
    // Never from under someone still using it.
    const held = next();
    expect(held.detector).toBe(dead);
    held.release();
    early.release();
    expect(next().detector).toBe(fresh);
    expect(dead.close).toHaveBeenCalledTimes(1);
  });
});

describe("detectStillPhoto", () => {
  it("uses the classical detector alone on a desktop with no cached model, with no worker", async () => {
    vi.resetModules();
    const { detectStillPhoto } = await import("@/lib/capture/outline-detector");
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("location", { href: "https://app.test/app/upload" });
    vi.stubGlobal("caches", { has: async () => false });
    const worker = vi.fn();
    vi.stubGlobal("Worker", worker);
    renderStill.detection = classical(paper, "apply");
    await expect(detectStillPhoto(photo)).resolves.toEqual({
      ...renderStill.detection,
      quad: outline,
      detector: "classical",
      fallback: "desktop",
    });
    expect(worker).not.toHaveBeenCalled();
  });

  it("matches the service worker's model cache name", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const sw = readFileSync(path.join(import.meta.dirname, "../../../public/sw.js"), "utf8");
    expect(sw).toContain(`const MODEL_CACHE = "${MODEL_CACHE}";`);
  });
});
