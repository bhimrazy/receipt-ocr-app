import { describe, expect, it } from "vitest";
import { unsupportedReason } from "../src/support";

class Fake {}

describe("unsupportedReason", () => {
  it("accepts a scope with SIMD WebAssembly, OffscreenCanvas and Worker", () => {
    // Node's WebAssembly has SIMD, so the probe module itself validates here.
    expect(unsupportedReason({ WebAssembly, OffscreenCanvas: Fake, Worker: Fake })).toBeNull();
  });

  it("names the first missing piece", () => {
    expect(unsupportedReason({ OffscreenCanvas: Fake, Worker: Fake })).toBe("no-wasm");
    const noSimd = { validate: () => false };
    expect(unsupportedReason({ WebAssembly: noSimd, OffscreenCanvas: Fake, Worker: Fake })).toBe(
      "no-simd",
    );
    expect(unsupportedReason({ WebAssembly, Worker: Fake })).toBe("no-offscreen-canvas");
    expect(unsupportedReason({ WebAssembly, OffscreenCanvas: Fake })).toBe("no-worker");
  });
});
