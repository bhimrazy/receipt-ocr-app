import { describe, expect, it } from "vitest";
import { unsupportedReason } from "../src/support";

class Fake {}

/** A Worker constructor that reads `options.type` (module workers) and then rejects the URL. */
class ModuleWorker {
  constructor(_url: string, options?: { type?: string }) {
    void options?.type;
    throw new SyntaxError("bad URL");
  }
}
/** An engine without module workers: it never looks at `options.type`. */
class ClassicWorker {
  constructor() {
    throw new SyntaxError("bad URL");
  }
}

const crypto = { subtle: { digest: () => undefined } };
const full = { WebAssembly, OffscreenCanvas: Fake, Worker: ModuleWorker, crypto };

describe("unsupportedReason", () => {
  it("accepts a scope with SIMD WebAssembly, OffscreenCanvas, module workers and SubtleCrypto", () => {
    // Node's WebAssembly has SIMD, so the probe module itself validates here.
    expect(unsupportedReason(full)).toBeNull();
  });

  it("names the first missing piece", () => {
    expect(unsupportedReason({ ...full, WebAssembly: undefined })).toBe("no-wasm");
    expect(unsupportedReason({ ...full, WebAssembly: { validate: () => false } })).toBe("no-simd");
    expect(unsupportedReason({ ...full, OffscreenCanvas: undefined })).toBe("no-offscreen-canvas");
    expect(unsupportedReason({ ...full, Worker: undefined })).toBe("no-worker");
    expect(unsupportedReason({ ...full, Worker: ClassicWorker })).toBe("no-module-worker");
    expect(unsupportedReason({ ...full, crypto: {} })).toBe("no-secure-context");
  });
});
