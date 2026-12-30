import type { Detection, Quad } from "@receipt-ocr/vision";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOutlineDetector as createDetector,
  MODEL_CACHE,
  modelOffReason,
  SHARED_IDLE_MS,
  type OutlineDetector,
  type WorkerLike,
} from "@/lib/capture/outline-detector";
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
    this.dispatchEvent(new MessageEvent("message", { data: reply }));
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

beforeEach(() => stubBitmaps());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("createOutlineDetector, live checks", () => {
  it("sends the shrunk frame and the model's square, and gates the two answers", async () => {
    const make = vi.mocked(createImageBitmap);
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(make).toHaveBeenCalledWith(video, expect.objectContaining({ resizeWidth: 256 }));
    expect(make).toHaveBeenCalledWith(
      video,
      expect.objectContaining({ resizeWidth: 224, resizeHeight: 224 }),
    );
    const sent = worker.last();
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

  it("sends no square with the model off, and says why the classical detection decided", async () => {
    const worker = new FakeWorker();
    const detector = createOutlineDetector({ createWorker: () => worker, modelOff: "save_data" });
    const pending = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.last().square).toBeNull();
    const found = classical(paper, "apply");
    worker.reply({ id: worker.last().id, classical: found, modelState: "off" });
    await expect(pending).resolves.toEqual({
      ...found,
      detector: "classical",
      fallback: "save_data",
    });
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
    // Ready, but no answer for this frame (the square could not be read).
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
    const next = detector.detect(video);
    await vi.waitFor(() => expect(pool.made).toHaveLength(2));
    await vi.waitFor(() => expect(pool.made[1]!.posted).toHaveLength(1));
    pool.made[1]!.reply({ id: pool.made[1]!.last().id, model: { quad: paper, score: 1 } });
    await expect(next).resolves.toMatchObject({ detector: "model" });

    // It stalls too: no third worker, and the model counts as failed from then on.
    const again = detector.detect(video);
    await vi.advanceTimersByTimeAsync(2500);
    await again;
    expect(pool.made[1]!.terminated).toBe(true);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    await expect(detector.detect(video)).resolves.toMatchObject({
      detector: "classical",
      fallback: "failed",
    });
    expect(pool.made).toHaveLength(2);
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
      detector: "classical",
      fallback: "failed",
    });

    const none = createOutlineDetector({ createWorker: () => null, classicalStill: () => found });
    await expect(none.detectStill(photo)).resolves.toMatchObject({
      level: "apply",
      detector: "classical",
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
    await vi.advanceTimersByTimeAsync(4500);
    await expect(first).resolves.toEqual({
      ...found,
      detector: "classical",
      fallback: "not_loaded",
    });
    expect(pool.made[0]!.terminated).toBe(true);

    const second = detector.detectStill(photo);
    await vi.advanceTimersByTimeAsync(4500);
    await expect(second).resolves.toMatchObject({ ...found, fallback: "failed" });
    expect(pool.made[1]!.terminated).toBe(true);

    // No worker is left, so the third photo does not wait at all.
    await expect(detector.detectStill(photo)).resolves.toMatchObject({
      ...found,
      fallback: "failed",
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

  it("sends no square after an earlier crash, in the camera and for a still, and says so", async () => {
    const worker = new FakeWorker();
    const beginLoad = vi.fn(() => leave(Promise.resolve("crashed")));
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
      beginLoad,
    });
    await expect(detector.detectStill(photo)).resolves.toEqual({
      ...found,
      detector: "classical",
      fallback: "crashed",
    });
    expect(worker.posted).toHaveLength(0);
    const live = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.last().square).toBeNull();
    worker.reply({ id: worker.last().id, classical: found, modelState: "off" });
    await expect(live).resolves.toMatchObject({ level: "apply", fallback: "crashed" });
    expect(beginLoad).toHaveBeenCalledTimes(1);
  });

  it("runs the classical check alone while another tab loads the model, then sends squares", async () => {
    let give!: (refusal: null) => void;
    const worker = new FakeWorker();
    const detector = createOutlineDetector({
      createWorker: () => worker,
      classicalStill: () => found,
      beginLoad: () => leave(new Promise((resolve) => (give = resolve))),
    });
    const first = detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.last().square).toBeNull();
    worker.reply({ id: worker.last().id, classical: found, modelState: "off" });
    await expect(first).resolves.toMatchObject({ fallback: "not_loaded" });
    await expect(detector.detectStill(photo)).resolves.toMatchObject({ fallback: "not_loaded" });
    expect(worker.posted).toHaveLength(1);
    give(null);
    void detector.detect(video);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.last().square).not.toBeNull();
  });

  it("ends the load when the worker says it settled, and keeps sending squares", async () => {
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
    expect(worker.last().square).not.toBeNull();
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
  const fake = () => ({ detect: vi.fn(), detectStill: vi.fn(), close: vi.fn() }) as OutlineDetector;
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
