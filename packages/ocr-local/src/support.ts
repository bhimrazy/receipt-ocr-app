/** A module using one SIMD instruction (`i8x16.popcnt`), the probe wasm-feature-detect uses. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

export type Unsupported = "no-wasm" | "no-simd" | "no-offscreen-canvas" | "no-worker";

type Scope = {
  WebAssembly?: { validate(bytes: BufferSource): boolean };
  OffscreenCanvas?: unknown;
  Worker?: unknown;
};

/** Why on-device OCR can't run here, or null when it can. Checked before anything downloads. */
export function unsupportedReason(scope: Scope = globalThis as Scope): Unsupported | null {
  if (typeof scope.WebAssembly !== "object") return "no-wasm";
  if (!scope.WebAssembly.validate(SIMD_PROBE)) return "no-simd";
  if (typeof scope.OffscreenCanvas !== "function") return "no-offscreen-canvas";
  if (typeof scope.Worker !== "function") return "no-worker";
  return null;
}
