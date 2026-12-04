import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../src/models";
import { FIRST_VISIT_BYTES, FIRST_VISIT_SIZE_COPY, ORT_WASM_BYTES } from "../src/payload";

const require = createRequire(import.meta.url);
const publicDir = path.join(import.meta.dirname, "../../../apps/web/public", SUMOOCR_TINY.baseUrl);

describe("first-visit payload", () => {
  it("matches the installed ONNX Runtime WASM, so an upgrade must update it", () => {
    const wasm = require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm");
    const pkg = JSON.parse(
      readFileSync(path.join(path.dirname(wasm), "../package.json"), "utf8"),
    ) as { version: string };
    expect(pkg.version).toBe("1.31.1");
    expect(statSync(wasm).size).toBe(ORT_WASM_BYTES);
  });

  it("adds up the runtime and the committed model files", () => {
    const models = Object.values(SUMOOCR_TINY.files).map(
      (f) => statSync(path.join(publicDir, f.name)).size,
    );
    expect(FIRST_VISIT_BYTES).toBe(ORT_WASM_BYTES + models.reduce((a, b) => a + b, 0));
  });

  it("states no size until the launch gate has measured the compressed transfer", () => {
    expect(FIRST_VISIT_SIZE_COPY).toBeNull();
  });
});
