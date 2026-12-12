/**
 * The ONNX Runtime binary at the URL the bundler emits for the pinned package. Every user of the
 * runtime (OCR, corner model, prefetch) asks for this one URL, so a device downloads and caches
 * one copy. A function, so nothing resolves until a browser asks.
 */
export const ortWasmUrl = () =>
  new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url);
