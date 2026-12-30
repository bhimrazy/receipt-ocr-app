import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCornerModel } from "../../src/corners/runtime";

const ort = vi.hoisted(() => ({
  create: vi.fn(),
  run: vi.fn(),
  inputs: [] as { data: Float32Array; dims: number[] }[],
}));
vi.mock("onnxruntime-web/wasm", () => ({
  env: { wasm: {} },
  InferenceSession: { create: ort.create },
  Tensor: class {
    constructor(_type: string, data: Float32Array, dims: number[]) {
      ort.inputs.push({ data, dims });
    }
    dispose() {}
  },
}));
vi.mock("../../src/load", () => ({ fetchVerified: async () => new ArrayBuffer(4) }));

const tensor = (data: number[]) => ({
  getData: async () => Float32Array.from(data),
  dispose: vi.fn(),
});
const answer = () => ({
  coords: tensor([0.2, 0.1, 0.8, 0.1, 0.8, 0.9, 0.2, 0.9]),
  score_logit: tensor([-5]),
});

beforeEach(() => {
  ort.inputs = [];
  ort.run.mockReset();
  ort.create.mockReset().mockResolvedValue({ inputNames: ["image"], run: ort.run });
});

describe("loadCornerModel", () => {
  it("is ready only after the model has run once on a blank frame", async () => {
    let finish!: (out: ReturnType<typeof answer>) => void;
    ort.run.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const ready = vi.fn();
    const loading = loadCornerModel().then(ready);
    await vi.waitFor(() => expect(ort.run).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ready).not.toHaveBeenCalled();
    expect(ort.inputs[0]!.dims).toEqual([1, 224, 224, 3]);
    expect(new Set(ort.inputs[0]!.data).size).toBe(3); // One value per channel: every pixel is black.
    finish(answer());
    await loading;
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("fails the load when the first run fails or answers in the wrong shape", async () => {
    ort.run.mockRejectedValueOnce(new Error("wasm trap"));
    await expect(loadCornerModel()).rejects.toThrow("wasm trap");
    ort.run.mockResolvedValueOnce({ ...answer(), coords: tensor([0]) });
    await expect(loadCornerModel()).rejects.toThrow("unexpected corner model output shape");
  });
});
