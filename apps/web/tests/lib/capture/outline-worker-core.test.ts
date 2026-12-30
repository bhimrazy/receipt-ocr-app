import type { CornerModel } from "@receipt-ocr/ocr-local/corners-runtime";
import type { Detection, ModelCorners, Pixels, Quad } from "@receipt-ocr/vision";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MODEL_WAIT_MS } from "@/lib/capture/outline-protocol";
import { createOutlineWorker } from "@/lib/capture/outline-worker-core";

const quad: Quad = [
  { x: 0.2, y: 0.1 },
  { x: 0.8, y: 0.1 },
  { x: 0.8, y: 0.9 },
  { x: 0.2, y: 0.9 },
];
const answer: ModelCorners = { quad, score: 1 };
const found: Detection = { quad, confidence: 0.9, level: "suggest" };

type Fake = { width: number; height: number; close: ReturnType<typeof vi.fn<() => void>> };
const bitmap = (width = 224, height = 224): Fake => ({ width, height, close: vi.fn<() => void>() });
const pixels = (w: number, h: number) => ({
  data: new Uint8ClampedArray(w * h * 4),
  width: w,
  height: h,
});

/** A model whose load resolves when the test says so. */
function deferredModel(run: CornerModel["run"] = async () => answer) {
  let resolve!: (m: CornerModel) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<CornerModel>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    load: vi.fn(() => promise),
    ready: () => resolve({ run }),
    fail: () => reject(new Error("no")),
  };
}

let clock = 0;
const setup = (
  load: () => Promise<CornerModel>,
  readPixels: (b: Fake, w: number, h: number) => Pixels | null = (_, w, h) => pixels(w, h),
) =>
  createOutlineWorker<Fake>({ loadModel: load, readPixels, now: () => clock, detect: () => found });

/** `frame` is checked by the classical detector, and by the model too with `model`; `square` is a still. */
const request = (
  id: number,
  {
    frame,
    square,
    model = false,
    wait = false,
  }: { frame?: Fake; square?: Fake; model?: boolean; wait?: boolean },
) => ({ id, image: (frame ?? square)!, classical: !!frame, model: model || !!square, wait });

afterEach(() => {
  vi.useRealTimers();
  clock = 0;
});

describe("createOutlineWorker", () => {
  it("answers the classical check at once and starts the model in the background", async () => {
    const model = deferredModel();
    const worker = setup(model.load);
    const frame = bitmap(256, 192);
    const reply = await worker.handle(request(1, { frame, model: true }));
    expect(reply).toEqual({ id: 1, classical: found, model: null, modelState: "loading" });
    expect(model.load).toHaveBeenCalledTimes(1);
    expect(frame.close).toHaveBeenCalled();

    model.ready();
    await vi.waitFor(async () =>
      expect((await worker.handle(request(2, { square: bitmap() }))).model).toEqual(answer),
    );
    expect(model.load).toHaveBeenCalledTimes(1);
  });

  it("reports off when the model was not asked for", async () => {
    const worker = setup(deferredModel().load);
    expect((await worker.handle(request(1, { frame: bitmap(256, 192) }))).modelState).toBe("off");
  });

  it("lets a still wait for a loading model, but only until MODEL_WAIT_MS after the load began", async () => {
    vi.useFakeTimers();
    const model = deferredModel();
    const worker = setup(model.load);
    await worker.handle(request(1, { square: bitmap() }));
    clock = MODEL_WAIT_MS - 500;
    const still = worker.handle(request(2, { square: bitmap(), wait: true }));
    await vi.advanceTimersByTimeAsync(499);
    model.ready();
    await expect(still).resolves.toMatchObject({ model: answer, modelState: "ready" });
  });

  it("gives up on the wait when the budget runs out", async () => {
    vi.useFakeTimers();
    const worker = setup(deferredModel().load);
    await worker.handle(request(1, { square: bitmap() }));
    clock = MODEL_WAIT_MS - 300;
    const still = worker.handle(request(2, { square: bitmap(), wait: true }));
    await vi.advanceTimersByTimeAsync(300);
    await expect(still).resolves.toMatchObject({ model: null, modelState: "loading" });
    clock = MODEL_WAIT_MS + 1;
    await expect(
      worker.handle(request(3, { square: bitmap(), wait: true })),
    ).resolves.toMatchObject({
      model: null,
    });
  });

  it("never tries again after a failed load", async () => {
    const model = deferredModel();
    const worker = setup(model.load);
    await worker.handle(request(1, { square: bitmap() }));
    model.fail();
    await vi.waitFor(async () =>
      expect((await worker.handle(request(2, { square: bitmap() }))).modelState).toBe("failed"),
    );
    expect(model.load).toHaveBeenCalledTimes(1);
  });

  it("latches failed after a run that throws, and keeps answering the classical check", async () => {
    const model = deferredModel(async () => {
      throw new Error("wasm trap");
    });
    const worker = setup(model.load);
    model.ready();
    await worker.handle(request(1, { square: bitmap() }));
    await vi.waitFor(async () =>
      expect((await worker.handle(request(2, { square: bitmap() }))).modelState).toBe("failed"),
    );
    const reply = await worker.handle(request(3, { frame: bitmap(256, 192), model: true }));
    expect(reply).toMatchObject({ classical: found, model: null, modelState: "failed" });
  });

  it("runs the model one call at a time when checks overlap", async () => {
    let running = 0;
    let most = 0;
    const model = deferredModel(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return answer;
    });
    const worker = setup(model.load);
    model.ready();
    await worker.handle(request(1, { square: bitmap() }));
    await vi.waitFor(async () =>
      expect((await worker.handle(request(2, { square: bitmap() }))).model).toEqual(answer),
    );
    most = 0;
    const replies = await Promise.all(
      [3, 4, 5].map((id) => worker.handle(request(id, { square: bitmap(), wait: id === 4 }))),
    );
    expect(replies.every((r) => r.model)).toBe(true);
    expect(most).toBe(1);
  });

  it("reports ready with no answer when the square cannot be read", async () => {
    const model = deferredModel();
    const worker = setup(model.load, (_b, w, h) => (w === 224 && h === 224 ? null : pixels(w, h)));
    model.ready();
    await worker.handle(request(1, { square: bitmap() }));
    await vi.waitFor(async () =>
      expect(await worker.handle(request(2, { square: bitmap() }))).toMatchObject({
        model: null,
        modelState: "ready",
      }),
    );
  });

  it("draws the model's square from the frame the classical check used", async () => {
    const run = vi.fn<CornerModel["run"]>(async () => answer);
    const model = deferredModel(run);
    const read = vi.fn((_: Fake, w: number, h: number) => pixels(w, h));
    const worker = setup(model.load, read);
    model.ready();
    await worker.handle(request(1, { frame: bitmap(192, 256), model: true }));
    const frame = bitmap(192, 256);
    await vi.waitFor(async () =>
      expect((await worker.handle(request(2, { frame, model: true }))).model).toEqual(answer),
    );
    expect(read).toHaveBeenCalledWith(frame, 192, 256);
    expect(read).toHaveBeenCalledWith(frame, 224, 224);
    expect(run).toHaveBeenLastCalledWith(expect.any(Uint8ClampedArray), 224, 224);
    expect(run.mock.lastCall![0]).toHaveLength(224 * 224 * 4);
  });
});
